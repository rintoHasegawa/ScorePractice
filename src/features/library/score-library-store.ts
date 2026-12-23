// 楽譜と設定の保存（SPEC_02「保存」）．IndexedDB（idb で包む）に，データベース名 score-practice で
// scores（曲の情報と設定）・files（ファイルの中身）・appSettings（アプリ全体の設定）の 3 つのストアを置く．
// 失敗は AppError（storage-failed）に包み直して投げる．
import { openDB } from 'idb'
import type { DBSchema, IDBPDatabase, IDBPTransaction, StoreNames } from 'idb'
import { AppError } from '../../domain/app-error.ts'
import type { ScoreFileKind } from '../../domain/score-file.ts'
import { parseDriveSyncSettings } from '../../domain/drive-sync.ts'
import type { DriveSyncSettings } from '../../domain/drive-sync.ts'
import { compareFileFingerprints } from '../../domain/score-import.ts'
import type { FileFingerprint } from '../../domain/score-import.ts'
import {
  hasSameScoreInfo,
  newScoreRecord,
  parseScoreRecord,
  withOverwriteUndone,
  withScoreFile,
} from '../../domain/score-library.ts'
import type { ScoreRecord } from '../../domain/score-library.ts'
import { normalizeAppSettings } from '../../domain/score-settings.ts'
import type { AppSettings, ScoreSettings } from '../../domain/score-settings.ts'
import { sha256Of } from './file-hash.ts'

/** データベースの名前 */
const DB_NAME = 'score-practice'

/**
 * データベースの構造の版．構造を変えるときは 1 つ上げ，MIGRATIONS に移行の処理を足す
 * （SPEC_02「保存」）
 */
const DB_VERSION = 1

/** files ストアに入れる，楽譜ファイル 1 つ */
interface StoredFile {
  scoreId: string
  kind: ScoreFileKind
  /** 取り込んだときのファイル名（読み込めないときのメッセージに使う） */
  name: string
  /** ファイルの MIME タイプ（分からなければ空文字） */
  type: string
  blob: Blob
  /**
   * 中身の大きさ（バイト）．保存するときに記録する（後から足した項目のため，それより前に保存されたファイルには無い．
   * 無ければ blob.size を使う）
   */
  sizeBytes?: number
  /**
   * 中身の SHA-256（16 進の小文字）．保存するときに記録する（後から足した項目のため，それより前に保存されたファイルには無い．
   * 無ければ，比べるときに中身から計算して書き足す）
   */
  sha256?: string
}

/** データベースの構造．保存されていた値は形を確かめてから使うため，scores・appSettings の値は unknown で読む */
interface LibrarySchema extends DBSchema {
  scores: { key: string; value: unknown }
  files: { key: [string, ScoreFileKind]; value: StoredFile }
  appSettings: { key: string; value: unknown }
}

type LibraryDatabase = IDBPDatabase<LibrarySchema>
type UpgradeTransaction = IDBPTransaction<
  LibrarySchema,
  StoreNames<LibrarySchema>[],
  'versionchange'
>
type WriteTransaction = IDBPTransaction<LibrarySchema, StoreNames<LibrarySchema>[], 'readwrite'>

/**
 * 版ごとの移行の処理．添字 n の処理で，版 n から n + 1 へ移す（版 0 は「まだデータベースが無い」）．
 * 古い版のデータベースを開くと，その版から DB_VERSION までの処理を順に行う
 */
const MIGRATIONS: readonly ((db: LibraryDatabase, transaction: UpgradeTransaction) => void)[] = [
  // 0 → 1: 最初の構造
  (db) => {
    db.createObjectStore('scores', { keyPath: 'id' })
    db.createObjectStore('files', { keyPath: ['scoreId', 'kind'] })
    db.createObjectStore('appSettings')
  },
]

/** appSettings ストアのキー（設定名）．AppSettings の項目と対応させる */
const APP_SETTING_KEYS: Readonly<Record<keyof AppSettings, string>> = {
  isCountInEnabled: 'countIn',
  notationSize: 'notationSize',
  rollFallSpeed: 'rollFallSpeed',
}

/** appSettings ストアの，Google ドライブとの同期の設定（DriveSyncSettings）のキー */
const DRIVE_SYNC_SETTINGS_KEY = 'driveSync'

/** 保存の失敗の理由ごとのメッセージ */
const QUOTA_MESSAGE =
  '端末の空き容量が足りないため，保存できませんでした．不要な楽譜を削除してから，やり直してください．'
const WRITE_MESSAGE =
  '楽譜や設定を端末に保存できませんでした．アプリを開き直して，やり直してください．'
const READ_MESSAGE = '保存した楽譜を読み出せませんでした．アプリを開き直してください．'
const DELETED_MESSAGE =
  'この楽譜はライブラリから削除されています．ホーム画面の一覧を確かめてください．'

let databasePromise: Promise<LibraryDatabase> | null = null

/**
 * 開いてある接続（開き終わるまで・閉じた後は null）．ページが閉じる直前の書き込みは，
 * 開くのを待たずにこれで書き込みの要求まで出す（writeNow）
 */
let openedDatabase: LibraryDatabase | null = null

/** データベースを開く（1 度開いたら使い回す．開けなかったときは次に呼ばれたとき開き直す） */
function database(): Promise<LibraryDatabase> {
  if (databasePromise === null) {
    databasePromise = openDB<LibrarySchema>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion, _newVersion, transaction) {
        for (let version = oldVersion; version < DB_VERSION; version += 1) {
          MIGRATIONS[version]?.(db, transaction)
        }
      },
      // 別のタブで新しい版のアプリが開かれたら，移行を妨げないようこの接続を閉じる（次の操作で開き直す）
      blocking() {
        void databasePromise?.then((db) => db.close())
        databasePromise = null
        openedDatabase = null
      },
      // ブラウザの判断で接続が切られたときも，次の操作で開き直す
      terminated() {
        databasePromise = null
        openedDatabase = null
      },
    })
    const opening = databasePromise
    opening.then(
      (db) => {
        // 開き終わるまでに閉じる・開き直すことになっていれば，その接続は使わない
        if (databasePromise === opening) openedDatabase = db
      },
      () => undefined,
    )
    databasePromise.catch(() => {
      // 失敗は呼んだ側（run）が受けて AppError にする．ここでは次に開き直せるようにするだけ
      databasePromise = null
    })
  }
  return databasePromise
}

/** 例外が容量不足によるものか */
function isQuotaError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return error.name === 'QuotaExceededError'
}

/** 保存先の操作の失敗を AppError（storage-failed）に包み直す（AppError はそのまま） */
function storageErrorOf(error: unknown, isWrite: boolean): AppError {
  if (error instanceof AppError) return error
  const message = isQuotaError(error) ? QUOTA_MESSAGE : isWrite ? WRITE_MESSAGE : READ_MESSAGE
  return new AppError('storage-failed', message, { cause: error })
}

/** 最後に受け付けた操作（操作を受け付けた順に 1 つずつ行うため，次の操作はこれの後に始める） */
let lastOperation: Promise<unknown> = Promise.resolve()

/** 処理を，受け付けた順に 1 つずつ行う列に加える */
function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const result = lastOperation.then(operation)
  // 失敗しても次の操作は続ける（失敗は result を待つ呼び出し側が受ける）
  lastOperation = result.catch(() => undefined)
  return result
}

/**
 * データベースの操作を，受け付けた順に 1 つずつ行う（設定の書き込みの後に一覧を読む等で，順序が入れ替わらないように）．
 * 失敗は AppError（storage-failed）に包み直す
 * @param isWrite 書き込みか（失敗のメッセージを変える．書き込みの前には永続化を求める）
 */
function run<T>(isWrite: boolean, operation: (db: LibraryDatabase) => Promise<T>): Promise<T> {
  return enqueue(async () => {
    try {
      const db = await database()
      if (isWrite) requestPersistentStorage()
      return await operation(db)
    } catch (error: unknown) {
      throw storageErrorOf(error, isWrite)
    }
  })
}

/**
 * 開いてある接続があれば，その場で（同期的に）書き込みを始め，書き込みの要求まで出す．
 * 要求が出ていれば，ページが閉じる直前（pagehide 等）でも，ブラウザはその書き込みを最後まで行う．
 * 受け付け順の待ち（run）を通らないが，IndexedDB は範囲の重なる書き込みを始めた順に行うため，
 * 先に始めた書き込みの後・後から始める操作（一覧の読み出し等）の前に行われる
 * @param write 書き込みの中で要求を出す（同期的に出すこと）
 * @returns 書き込みの完了（失敗は AppError）．開いてある接続が無ければ null（呼び出し側が run で書く）
 */
function writeNow(
  storeNames: StoreNames<LibrarySchema>[],
  write: (transaction: WriteTransaction) => Promise<unknown>[],
): Promise<void> | null {
  const db = openedDatabase
  if (db === null) return null
  let transaction: WriteTransaction
  try {
    transaction = db.transaction(storeNames, 'readwrite')
  } catch (error: unknown) {
    // 接続が閉じかけている等で始められないときは，run で開き直して書く
    console.error(error)
    openedDatabase = null
    return null
  }
  requestPersistentStorage()
  let requests: Promise<unknown>[]
  try {
    requests = write(transaction)
    // これ以上の要求は無いため，すぐに確定させる（ページが閉じるまでに済みやすくする）
    transaction.commit()
  } catch (error: unknown) {
    // 要求を出せなかった（値が保存できない形等）ときは，途中まで出した要求も取り消す
    transaction.abort()
    transaction.done.catch(() => undefined)
    return Promise.reject(storageErrorOf(error, true))
  }
  return Promise.all([...requests, transaction.done]).then(
    () => undefined,
    (error: unknown) => {
      throw storageErrorOf(error, true)
    },
  )
}

let hasRequestedPersistence = false

/**
 * 初回の保存時に，ブラウザへデータの永続化を求める（ブラウザの判断で消されにくくなる）．
 * 使えない環境では何もしない．結果は保存に影響しないため，待たずに記録だけする
 */
function requestPersistentStorage(): void {
  if (hasRequestedPersistence) return
  hasRequestedPersistence = true
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage
  if (storage === undefined || typeof storage.persist !== 'function') return
  storage.persist().catch((error: unknown) => {
    // 永続化を断られても，保存はそのまま使える
    console.error(error)
  })
}

/** ライブラリにある曲の一覧（並び順はそのまま．形の壊れた記録は除く） */
export function listScores(): Promise<ScoreRecord[]> {
  return run(false, async (db) => {
    const values = await db.getAll('scores')
    return values.flatMap((value) => {
      const record = parseScoreRecord(value)
      return record === null ? [] : [record]
    })
  })
}

/** 楽譜に入れるファイル 1 つ */
export interface ScoreFileInput {
  kind: ScoreFileKind
  file: File
}

/** ファイルを保存する形にする（大きさと SHA-256 を添える．中身を読めなければ AppError） */
async function storedFileOf(scoreId: string, input: ScoreFileInput): Promise<StoredFile> {
  return {
    scoreId,
    kind: input.kind,
    name: input.file.name,
    type: input.file.type,
    blob: input.file,
    sizeBytes: input.file.size,
    sha256: await sha256Of(input.file, input.file.name),
  }
}

/**
 * 新しい曲として取り込む．曲の情報とファイルを 1 つの書き込みでまとめて保存する（途中で失敗したら何も残さない）
 * @param nowMs 取り込んだ時刻（ミリ秒）
 */
export function createScore(
  title: string,
  files: readonly ScoreFileInput[],
  nowMs: number,
): Promise<ScoreRecord> {
  return run(true, async (db) => {
    const record = newScoreRecord(
      crypto.randomUUID(),
      title,
      files.map((file) => file.kind),
      nowMs,
    )
    // ハッシュの計算を待つと IndexedDB の書き込みが自動で確定してしまうため，書き込みを始める前に済ませる
    const storedFiles = await Promise.all(files.map((file) => storedFileOf(record.id, file)))
    const transaction = db.transaction(['scores', 'files'], 'readwrite')
    await Promise.all([
      transaction.objectStore('scores').put(record),
      ...storedFiles.map((file) => transaction.objectStore('files').put(file)),
      transaction.done,
    ])
    return record
  })
}

/**
 * 開いた曲の情報の，これまでに始めた書き込みをすべて当てた後の値（曲の ID → 曲の情報）．
 * 曲ごとの設定を，読み直さずにその場で書くために持つ（saveScoreSettings）．
 * loadScore で読んだときに入れ，書き込みを始めるたびに同じ変更を当てる（deleteScore で消す）
 */
const knownRecords = new Map<string, ScoreRecord>()

/** 曲の情報を読み，変えて書き戻す（1 つの書き込みの中で行う）．曲が無ければ AppError */
async function updateRecord(
  db: LibraryDatabase,
  scoreId: string,
  change: (record: ScoreRecord) => ScoreRecord,
  file: StoredFile | null,
): Promise<ScoreRecord> {
  const transaction = db.transaction(['scores', 'files'], 'readwrite')
  // 書き込みを始めた時点で手元の値にも同じ変更を当てる（この後に始めるその場の書き込みが，この変更を消さないように）
  const known = knownRecords.get(scoreId)
  if (known !== undefined) knownRecords.set(scoreId, change(known))
  const scores = transaction.objectStore('scores')
  const record = parseScoreRecord(await scores.get(scoreId))
  if (record === null) {
    transaction.abort()
    // abort した書き込みの完了を待つと失敗になるため，その失敗は捨てる（理由は下の AppError で伝える）
    await transaction.done.catch(() => undefined)
    throw new AppError('storage-failed', DELETED_MESSAGE)
  }
  const next = change(record)
  await Promise.all([
    scores.put(next),
    ...(file === null ? [] : [transaction.objectStore('files').put(file)]),
    transaction.done,
  ])
  return next
}

/**
 * 既にある曲に，PDF または MusicXML を追加・差し替えする．MusicXML のときはループの範囲を消す（withScoreFile）
 * @returns 書き換えた後の曲の情報
 */
export function saveScoreFile(scoreId: string, input: ScoreFileInput): Promise<ScoreRecord> {
  return run(true, async (db) => {
    // ハッシュの計算を待つと IndexedDB の書き込みが自動で確定してしまうため，書き込みを始める前に済ませる
    const file = await storedFileOf(scoreId, input)
    return updateRecord(db, scoreId, (record) => withScoreFile(record, input.kind), file)
  })
}

/** 保存済みのファイルの SHA-256 を中身から計算し，記録に書き足す（記録の無い，前に保存されたファイル用） */
async function backfillStoredHash(db: LibraryDatabase, stored: StoredFile): Promise<string> {
  const sha256 = await sha256Of(stored.blob, stored.name)
  try {
    // 受け付け順に 1 つずつ行うため，読んでからここまでの間に同じファイルが書き換わることはない
    await db.put('files', { ...stored, sizeBytes: stored.blob.size, sha256 })
  } catch (error: unknown) {
    // 書き足せなくても比べた結果は使える（次に比べるときに計算し直す）
    console.error(error)
  }
  return sha256
}

/**
 * 既にある曲の同じ種類の保存済みのファイルと，大きさ → ハッシュの順に比べる（大きさが違えばハッシュは得ない）．
 * 大きさが同じときだけ ownHash で比べる側のハッシュを得て，それが null なら needs-content（保存済みの側のハッシュも計算しない）．
 * 保存済みのファイルにハッシュの記録が無ければ，中身から計算して書き足す．保存済みのファイルが無ければ changed
 */
async function compareStoredFileBy(
  db: LibraryDatabase,
  scoreId: string,
  kind: ScoreFileKind,
  sizeBytes: number,
  ownHash: () => Promise<string>,
): Promise<'same' | 'changed'>
async function compareStoredFileBy(
  db: LibraryDatabase,
  scoreId: string,
  kind: ScoreFileKind,
  sizeBytes: number,
  ownHash: () => Promise<string | null>,
): Promise<'same' | 'changed' | 'needs-content'>
async function compareStoredFileBy(
  db: LibraryDatabase,
  scoreId: string,
  kind: ScoreFileKind,
  sizeBytes: number,
  ownHash: () => Promise<string | null>,
): Promise<'same' | 'changed' | 'needs-content'> {
  const stored = await db.get('files', [scoreId, kind])
  if (stored === undefined || !(stored.blob instanceof Blob)) return 'changed'
  const storedSizeBytes = typeof stored.sizeBytes === 'number' ? stored.sizeBytes : stored.blob.size
  const storedHash = typeof stored.sha256 === 'string' ? stored.sha256 : null
  const bySize = compareFileFingerprints(
    { sizeBytes, sha256: null },
    { sizeBytes: storedSizeBytes, sha256: storedHash },
  )
  if (bySize !== 'needs-hash') return bySize
  const sha256 = await ownHash()
  if (sha256 === null) return 'needs-content'
  const storedHashToCompare = storedHash ?? (await backfillStoredHash(db, stored))
  const byHash = compareFileFingerprints(
    { sizeBytes, sha256 },
    { sizeBytes: storedSizeBytes, sha256: storedHashToCompare },
  )
  // 両方のハッシュを揃えたため needs-hash にはならない
  return byHash === 'same' ? 'same' : 'changed'
}

/**
 * 選んだファイルが，既にある曲の同じ種類の保存済みのファイルと同じかを比べる（大きさ → ハッシュの順．
 * 大きさが違えばハッシュは計算しない）．保存済みのファイルにハッシュの記録が無ければ，中身から計算して書き足す．
 * 保存済みのファイルが無ければ changed．中身を読めない・読み出せないときは AppError
 */
export function compareWithStoredFile(
  scoreId: string,
  kind: ScoreFileKind,
  file: File,
): Promise<'same' | 'changed'> {
  return run(false, (db) =>
    compareStoredFileBy(db, scoreId, kind, file.size, () => sha256Of(file, file.name)),
  )
}

/**
 * 中身を手元に持たないファイル（Google ドライブの一覧で，大きさとハッシュだけが分かっているもの）が，
 * 既にある曲の同じ種類の保存済みのファイルと同じかを比べる（大きさ → ハッシュの順）．
 * 大きさが同じで，fingerprint にハッシュが無ければ needs-content（中身を取り出して compareWithStoredFile で比べる）．
 * 保存済みのファイルにハッシュの記録が無ければ，中身から計算して書き足す．保存済みのファイルが無ければ changed．
 * 読み出せないときは AppError
 */
export function compareFingerprintWithStoredFile(
  scoreId: string,
  kind: ScoreFileKind,
  fingerprint: FileFingerprint,
): Promise<'same' | 'changed' | 'needs-content'> {
  return run(false, (db) =>
    compareStoredFileBy(db, scoreId, kind, fingerprint.sizeBytes, () =>
      Promise.resolve(fingerprint.sha256),
    ),
  )
}

/** 曲名を変える（title は checkScoreTitle で確かめたもの） */
export function renameScore(scoreId: string, title: string): Promise<ScoreRecord> {
  return run(true, (db) => updateRecord(db, scoreId, (record) => ({ ...record, title }), null))
}

/** 曲を開いた時刻を記録する（一覧の並び順に使う） */
export function markScoreOpened(scoreId: string, nowMs: number): Promise<ScoreRecord> {
  return run(true, (db) =>
    updateRecord(db, scoreId, (record) => ({ ...record, lastOpenedAt: nowMs }), null),
  )
}

/** 曲ごとの，最後に保存を頼まれた設定（曲の ID → 設定） */
const latestScoreSettings = new Map<string, ScoreSettings>()

/**
 * 手元の古い情報で上書きした曲の情報（別のタブで曲名を変えた・ファイルを足した・削除した等）を，元に戻す．
 * 曲が削除されていたら，復活させた記録を消す（ID は使い回さないため，後から消しても別の曲を消すことはない）．
 * 受け付け順の列（enqueue）の中で呼ぶ
 * @param written 上書きした情報
 * @param previous 上書きする直前の情報．削除されていたら null
 */
async function undoOverwrite(written: ScoreRecord, previous: ScoreRecord | null): Promise<void> {
  const db = await database()
  const transaction = db.transaction('scores', 'readwrite')
  // 書き込みを始めた時点で手元の値も直す（この後に始めるその場の書き込みが，また古い値で上書きしないように）
  if (previous === null) {
    knownRecords.delete(written.id)
    latestScoreSettings.delete(written.id)
    await Promise.all([transaction.store.delete(written.id), transaction.done])
    return
  }
  const known = knownRecords.get(written.id)
  if (known !== undefined) {
    knownRecords.set(written.id, withOverwriteUndone(known, written, previous))
  }
  const current = parseScoreRecord(await transaction.store.get(written.id))
  await Promise.all([
    ...(current === null
      ? []
      : [transaction.store.put(withOverwriteUndone(current, written, previous))]),
    transaction.done,
  ])
}

/**
 * 曲ごとの設定を保存する．開いた曲（loadScore で読んだ曲）で接続が開いていれば，その場で書き込みの要求まで出す
 * （ページが閉じる直前に呼ばれても保存されるように．SPEC_02「保存」）．
 * 手元の情報が別のタブでの変更より古かったと分かれば，書いた後で直す（読み直してから書くと，書く前にページが閉じうるため）．
 * 曲が削除されていたら AppError
 */
export function saveScoreSettings(scoreId: string, settings: ScoreSettings): Promise<ScoreRecord> {
  latestScoreSettings.set(scoreId, settings)
  const known = knownRecords.get(scoreId)
  if (known !== undefined) {
    const next = { ...known, settings }
    let previousValue: unknown
    const writing = writeNow(['scores'], (transaction) => {
      const scores = transaction.objectStore('scores')
      // 上書きする直前の値も読む（結果は待たずに，続けて書き込みの要求を出す）
      const reading = scores.get(scoreId).then((value) => {
        previousValue = value
      })
      // 書き込みの要求を出せずに取り消されたときの，読み出しの失敗は捨てる（書き込みの失敗として伝わる）
      reading.catch(() => undefined)
      return [reading, scores.put(next)]
    })
    if (writing !== null) {
      knownRecords.set(scoreId, next)
      // 失敗は下の列の中で受ける．前の操作を待つ間に，受け手の無い失敗として扱われないようにする
      writing.catch(() => undefined)
      // 直し終わるまで，後の操作（一覧の読み出し等）を待たせる
      return enqueue(async () => {
        await writing
        const isDeleted = previousValue === undefined
        const previous = parseScoreRecord(previousValue)
        // 記録はあるが形が壊れていたときは，元に戻さず上書きしたままにする
        if (!isDeleted && (previous === null || hasSameScoreInfo(previous, next))) return next
        try {
          await undoOverwrite(next, previous)
        } catch (error: unknown) {
          // 直せなくても，設定の保存そのものは済んでいる
          console.error(error)
        }
        if (previous === null) throw new AppError('storage-failed', DELETED_MESSAGE)
        return withOverwriteUndone(next, next, previous)
      })
    }
  }
  // その場で書けないときは受け付け順に書く．先に始めたその場の書き込みを古い値で戻さないよう，
  // 書く時点で最後に頼まれた設定を書く
  return run(true, (db) =>
    updateRecord(
      db,
      scoreId,
      (record) => ({ ...record, settings: latestScoreSettings.get(scoreId) ?? settings }),
      null,
    ),
  )
}

/** 曲を削除する（曲の情報と，PDF・MusicXML の中身をまとめて消す） */
export function deleteScore(scoreId: string): Promise<void> {
  knownRecords.delete(scoreId)
  latestScoreSettings.delete(scoreId)
  return run(true, async (db) => {
    const transaction = db.transaction(['scores', 'files'], 'readwrite')
    const files = transaction.objectStore('files')
    await Promise.all([
      transaction.objectStore('scores').delete(scoreId),
      files.delete([scoreId, 'pdf']),
      files.delete([scoreId, 'musicxml']),
      transaction.done,
    ])
  })
}

/** 曲の情報と，保存してあるファイル（無い側は null） */
export interface LoadedScore {
  record: ScoreRecord
  pdf: File | null
  musicXml: File | null
}

/** 保存したファイルを File に戻す（表示の部品はファイル名を持つ File を受け取るため） */
function fileOf(stored: StoredFile | undefined): File | null {
  if (stored === undefined || !(stored.blob instanceof Blob)) return null
  return new File([stored.blob], stored.name, { type: stored.type })
}

/** 曲を開くために，曲の情報とファイルの中身を読み出す．曲が無ければ AppError */
export function loadScore(scoreId: string): Promise<LoadedScore> {
  return run(false, async (db) => {
    const transaction = db.transaction(['scores', 'files'], 'readonly')
    const files = transaction.objectStore('files')
    const [value, pdf, musicXml] = await Promise.all([
      transaction.objectStore('scores').get(scoreId),
      files.get([scoreId, 'pdf']),
      files.get([scoreId, 'musicxml']),
    ])
    await transaction.done
    const record = parseScoreRecord(value)
    if (record === null) {
      throw new AppError('storage-failed', DELETED_MESSAGE)
    }
    // 受け付け順に行うため，読んだ値はこれまでに始めた書き込みをすべて含む
    knownRecords.set(scoreId, record)
    return { record, pdf: fileOf(pdf), musicXml: fileOf(musicXml) }
  })
}

/** アプリ全体の設定を読み出す（保存されていない・形の違う項目は既定値） */
export function loadAppSettings(): Promise<AppSettings> {
  return run(false, async (db) => {
    const store = db.transaction('appSettings', 'readonly').objectStore('appSettings')
    const [isCountInEnabled, notationSize, rollFallSpeed] = await Promise.all([
      store.get(APP_SETTING_KEYS.isCountInEnabled),
      store.get(APP_SETTING_KEYS.notationSize),
      store.get(APP_SETTING_KEYS.rollFallSpeed),
    ])
    return normalizeAppSettings({ isCountInEnabled, notationSize, rollFallSpeed })
  })
}

/** 最後に保存を頼まれたアプリ全体の設定（まだ頼まれていなければ null） */
let latestAppSettings: AppSettings | null = null

/** アプリ全体の設定を書く要求を出す */
function putAppSettings(transaction: WriteTransaction, settings: AppSettings): Promise<unknown>[] {
  const store = transaction.objectStore('appSettings')
  return [
    store.put(settings.isCountInEnabled, APP_SETTING_KEYS.isCountInEnabled),
    store.put(settings.notationSize, APP_SETTING_KEYS.notationSize),
    store.put(settings.rollFallSpeed, APP_SETTING_KEYS.rollFallSpeed),
  ]
}

/**
 * アプリ全体の設定を保存する．接続が開いていれば，その場で書き込みの要求まで出す
 * （ページが閉じる直前に呼ばれても保存されるように．SPEC_02「保存」）
 */
export function saveAppSettings(settings: AppSettings): Promise<void> {
  latestAppSettings = settings
  const writing = writeNow(['appSettings'], (transaction) => putAppSettings(transaction, settings))
  if (writing !== null) return writing
  // その場で書けないときは受け付け順に書く．先に始めたその場の書き込みを古い値で戻さないよう，
  // 書く時点で最後に頼まれた設定を書く
  return run(true, async (db) => {
    const transaction = db.transaction(['appSettings'], 'readwrite')
    await Promise.all([
      ...putAppSettings(transaction, latestAppSettings ?? settings),
      transaction.done,
    ])
  })
}

/**
 * Google ドライブとの同期の設定を読み出す（まだ設定していない・形が違えば null）
 * @param embeddedClientId アプリに組み込まれたクライアント ID（保存されていた ID より優先する．無ければ null）
 */
export function loadDriveSyncSettings(
  embeddedClientId: string | null,
): Promise<DriveSyncSettings | null> {
  return run(false, async (db) =>
    parseDriveSyncSettings(await db.get('appSettings', DRIVE_SYNC_SETTINGS_KEY), embeddedClientId),
  )
}

/** Google ドライブとの同期の設定を保存する */
export function saveDriveSyncSettings(settings: DriveSyncSettings): Promise<void> {
  return run(true, async (db) => {
    await db.put(
      'appSettings',
      { clientId: settings.clientId, folderId: settings.folderId },
      DRIVE_SYNC_SETTINGS_KEY,
    )
  })
}
