// Google ドライブとの同期（SPEC_01「ホーム画面 > ドライブと同期」）の計算．設定の検査（フォルダの URL から ID を取り出す等），
// Drive API の返す値の検査，一覧から取り込みの計画を作る純粋な関数．通信は src/features/drive-sync/ が行う．
import { selectFolderScoreFiles } from './score-import.ts'
import type { FileFingerprint, ImportDuplicate } from './score-import.ts'
import { planScoreImport } from './score-library.ts'
import type { ScoreImportPlan, ScoreRecord } from './score-library.ts'

/** 同期の設定（この端末に保存する） */
export interface DriveSyncSettings {
  /** Google Cloud で作った OAuth クライアント ID（ウェブ アプリケーション） */
  clientId: string
  /** 楽譜のフォルダの ID */
  folderId: string
}

/** OAuth クライアント ID の末尾（Google Cloud が発行する ID は必ずこれで終わる） */
const CLIENT_ID_SUFFIX = '.apps.googleusercontent.com'

/** OAuth クライアント ID の形（末尾が決まっていて，空白を含まない）かを確かめる */
function isClientId(text: string): boolean {
  return text.endsWith(CLIENT_ID_SUFFIX) && !/\s/.test(text)
}

/**
 * ビルド時の環境変数の値から，アプリに組み込まれた OAuth クライアント ID を決める（前後の空白は除く）．
 * 未設定・空文字と，クライアント ID の形でない値は null（組み込みなし．利用者が設定のダイアログで入れる）
 */
export function embeddedDriveClientIdOf(envValue: string | undefined): string | null {
  const clientId = envValue?.trim() ?? ''
  return isClientId(clientId) ? clientId : null
}

/** ドライブのファイル・フォルダの ID に使われる文字だけの並び（短すぎるものは ID とみなさない） */
const DRIVE_ID_PATTERN = /^[A-Za-z0-9_-]{10,}$/

/** フォルダの URL の中の「/folders/<ID>」 */
const FOLDER_PATH_PATTERN = /\/folders\/([A-Za-z0-9_-]+)/

/**
 * 入力されたフォルダの URL または ID から，フォルダの ID を取り出す．取り出せなければ null．
 * 受け付ける形: ID そのもの，「https://drive.google.com/drive/folders/<ID>?usp=sharing」
 * 「https://drive.google.com/drive/u/0/folders/<ID>」「https://drive.google.com/open?id=<ID>」
 */
export function parseDriveFolderId(input: string): string | null {
  const text = input.trim()
  if (DRIVE_ID_PATTERN.test(text)) return text
  let url: URL
  try {
    url = new URL(text)
  } catch {
    // URL の形でもないため，ID を取り出せない
    return null
  }
  if (url.hostname !== 'drive.google.com') return null
  const fromPath = FOLDER_PATH_PATTERN.exec(url.pathname)?.[1]
  const candidate = fromPath ?? url.searchParams.get('id')
  return candidate !== null && DRIVE_ID_PATTERN.test(candidate) ? candidate : null
}

/** 設定の入力の検査の結果（項目ごとに，正しくなければ理由） */
export type DriveSyncSettingsCheck =
  | { isValid: true; settings: DriveSyncSettings }
  | { isValid: false; clientIdMessage: string | null; folderMessage: string | null }

/** 設定のダイアログの入力（クライアント ID・フォルダの URL または ID）を検査する */
export function checkDriveSyncSettingsInput(
  clientIdInput: string,
  folderInput: string,
): DriveSyncSettingsCheck {
  const clientId = clientIdInput.trim()
  const folderId = parseDriveFolderId(folderInput)
  const clientIdMessage =
    clientId.length === 0
      ? 'OAuth クライアント ID を入力してください．'
      : !isClientId(clientId)
        ? `OAuth クライアント ID は「${CLIENT_ID_SUFFIX}」で終わる文字列です．Google Cloud の「認証情報」からコピーし直してください．`
        : null
  const folderMessage =
    folderInput.trim().length === 0
      ? '楽譜のフォルダの URL か ID を入力してください．'
      : folderId === null
        ? 'フォルダの URL か ID として読み取れませんでした．Google ドライブでフォルダを開いたときのアドレスを，そのまま貼り付けてください．'
        : null
  if (clientIdMessage !== null || folderMessage !== null || folderId === null) {
    return { isValid: false, clientIdMessage, folderMessage }
  }
  return { isValid: true, settings: { clientId, folderId } }
}

/**
 * 保存されていた値を同期の設定として検査する．形が違えば null（設定が済んでいないものとして扱う）
 * @param embeddedClientId アプリに組み込まれたクライアント ID．あれば，保存されていた ID より優先する（保存されていた ID は問わない）
 */
export function parseDriveSyncSettings(
  value: unknown,
  embeddedClientId: string | null = null,
): DriveSyncSettings | null {
  if (typeof value !== 'object' || value === null) return null
  const source: Partial<Record<keyof DriveSyncSettings, unknown>> = value
  const { folderId } = source
  const clientId = embeddedClientId ?? source.clientId
  if (typeof clientId !== 'string' || typeof folderId !== 'string') return null
  const check = checkDriveSyncSettingsInput(clientId, folderId)
  return check.isValid ? check.settings : null
}

/** フォルダの MIME タイプ */
export const DRIVE_FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder'

/** Google のアプリで作る種類（ドキュメント・ショートカット等）の MIME タイプの頭．中身をそのままダウンロードできない */
const GOOGLE_APPS_MIME_PREFIX = 'application/vnd.google-apps.'

/** Drive API が返すファイル・フォルダ 1 つの扱い（folder: 中をたどる，file: 取り込みの候補，ignored: 無視する） */
export type DriveItemKind = 'folder' | 'file' | 'ignored'

/** MIME タイプから，ファイル・フォルダの扱いを決める（ショートカットや Google ドキュメント等は無視する） */
export function driveItemKindOf(mimeType: string): DriveItemKind {
  if (mimeType === DRIVE_FOLDER_MIME_TYPE) return 'folder'
  if (mimeType.startsWith(GOOGLE_APPS_MIME_PREFIX)) return 'ignored'
  return 'file'
}

/**
 * Drive API のフォルダの直下の一覧の検索条件（'<ID>' in parents and trashed = false）．
 * ID は検索の文字列の中に入れるため，「\」と「'」を「\」で逃がす
 */
export function driveChildrenQuery(folderId: string): string {
  const escaped = folderId.replace(/[\\']/g, (char) => `\\${char}`)
  return `'${escaped}' in parents and trashed = false`
}

/** Drive API の size（10 進の文字列）を数にする．無い・数でなければ null */
export function parseDriveSizeBytes(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null
  const sizeBytes = Number(value)
  return Number.isSafeInteger(sizeBytes) ? sizeBytes : null
}

/** Drive API の sha256Checksum を，保存済みの記録と同じ形（16 進の小文字 64 文字）にする．無い・形が違えば null */
export function normalizeDriveSha256(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const hex = value.trim().toLowerCase()
  return /^[0-9a-f]{64}$/.test(hex) ? hex : null
}

/**
 * フォルダ・ファイルの名前の並びから，相対パス（区切りは「/」）を作る．ドライブの名前には「/」「\」を使えるため，
 * 区切りと紛れないよう全角の「／」「＼」に置き換える
 */
export function driveRelativePathOf(names: readonly string[]): string {
  return names.map((name) => name.replace(/\//g, '／').replace(/\\/g, '＼')).join('/')
}

/** ドライブの楽譜のフォルダの下にあるファイル 1 つ */
export interface DriveFileEntry {
  id: string
  /** ファイルの名前 */
  name: string
  /** 楽譜のフォルダからの相対パス（先頭は楽譜のフォルダの名前．区切りは「/」．例: 「楽譜/月光/月光.mxl」） */
  relativePath: string
  mimeType: string
  sizeBytes: number
  /** 中身の SHA-256（16 進の小文字）．ドライブが返さなければ null */
  sha256: string | null
}

/** ドライブの一覧から作った取り込みの計画 */
export type DriveSyncPlan =
  | { kind: 'not-score-folder' }
  | {
      kind: 'planned'
      /** 取り込みの対象のファイル（計画の fileIndex が指す） */
      entries: DriveFileEntry[]
      plan: ScoreImportPlan
      duplicates: ImportDuplicate[]
    }

/**
 * ドライブの楽譜のフォルダの一覧から，取り込みの計画を作る（「フォルダから追加」と同じ決まりで絞り込み
 * （selectFolderScoreFiles），曲にまとめる（planScoreImport））
 * @param existing ライブラリにある曲
 */
export function planDriveSync(
  files: readonly DriveFileEntry[],
  existing: readonly ScoreRecord[],
): DriveSyncPlan {
  const selection = selectFolderScoreFiles(
    files.map((file) => ({ relativePath: file.relativePath, sizeBytes: file.sizeBytes })),
  )
  if (!selection.hasMarker) return { kind: 'not-score-folder' }
  const entries = selection.fileIndices.flatMap((index) => {
    const file = files[index]
    return file === undefined ? [] : [file]
  })
  const plan = planScoreImport(
    entries.map((entry) => ({ name: entry.name, sizeBytes: entry.sizeBytes })),
    existing,
  )
  return { kind: 'planned', entries, plan, duplicates: selection.duplicates }
}

/** ドライブのファイルの，比べるための情報 */
export function driveFingerprintOf(entry: DriveFileEntry): FileFingerprint {
  return { sizeBytes: entry.sizeBytes, sha256: entry.sha256 }
}
