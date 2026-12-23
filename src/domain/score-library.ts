// ライブラリ（SPEC_01「ホーム画面 > ライブラリ」）の楽譜 1 曲の情報（SPEC_02「保存」の ScoreRecord）と，
// それを扱う純粋な関数（一覧の並び順，曲名の検査，選んだファイルを曲にまとめる計算，保存されていた値の検査）．
import { detectScoreFileKind, scoreFileProblemOf, titleFromFileName } from './score-file.ts'
import type { ScoreFileKind } from './score-file.ts'
import { DEFAULT_SCORE_SETTINGS, normalizeScoreSettings } from './score-settings.ts'
import type { ScoreSettings } from './score-settings.ts'

/** 楽譜 1 曲の情報と設定（ファイルの中身は別に保存する） */
export interface ScoreRecord {
  /** 取り込み時に作る一意な ID（crypto.randomUUID()） */
  id: string
  title: string
  hasPdf: boolean
  hasMusicXml: boolean
  /** 取り込んだ時刻（ミリ秒．Date.now()） */
  addedAt: number
  /** 最後に開いた時刻（ミリ秒．まだ開いていなければ取り込んだ時刻） */
  lastOpenedAt: number
  settings: ScoreSettings
}

/** 曲名の長さの上限（文字数） */
export const MAX_SCORE_TITLE_LENGTH = 100

/** 曲名の検査の結果 */
export type ScoreTitleCheck = { isValid: true; title: string } | { isValid: false; message: string }

/** 新しく取り込む楽譜の情報を作る（設定は既定値．最後に開いた時刻は取り込んだ時刻とする） */
export function newScoreRecord(
  id: string,
  title: string,
  kinds: readonly ScoreFileKind[],
  nowMs: number,
): ScoreRecord {
  return {
    id,
    title,
    hasPdf: kinds.includes('pdf'),
    hasMusicXml: kinds.includes('musicxml'),
    addedAt: nowMs,
    lastOpenedAt: nowMs,
    settings: DEFAULT_SCORE_SETTINGS,
  }
}

/** 楽譜がその種類のファイルを持つか */
export function hasScoreFile(
  record: Pick<ScoreRecord, 'hasPdf' | 'hasMusicXml'>,
  kind: ScoreFileKind,
): boolean {
  return kind === 'pdf' ? record.hasPdf : record.hasMusicXml
}

/**
 * 楽譜にファイルを追加・差し替えた後の情報．MusicXML を入れたときは，小節の番号がずれうるため
 * ループの範囲を消す（SPEC_02「保存」）
 */
export function withScoreFile(record: ScoreRecord, kind: ScoreFileKind): ScoreRecord {
  if (kind === 'pdf') return { ...record, hasPdf: true }
  return { ...record, hasMusicXml: true, settings: { ...record.settings, loop: null } }
}

/** 設定以外の項目がすべて同じか */
export function hasSameScoreInfo(a: ScoreRecord, b: ScoreRecord): boolean {
  return (
    a.title === b.title &&
    a.hasPdf === b.hasPdf &&
    a.hasMusicXml === b.hasMusicXml &&
    a.addedAt === b.addedAt &&
    a.lastOpenedAt === b.lastOpenedAt
  )
}

/** 値が，上書きしたもののままなら上書きする前の値に戻す（その後に変わっていれば今の値を残す） */
function restoredValue<T>(current: T, written: T, previous: T): T {
  return current === written ? previous : current
}

/**
 * 古い情報で上書きしてしまった曲の，設定以外の項目を元に戻した情報（別のタブで変えた曲名等を消さないため）．
 * 上書きの後にさらに変わった項目と，設定は，今の値のまま残す
 * @param current 今の情報
 * @param written 上書きした情報
 * @param previous 上書きする直前の情報
 */
export function withOverwriteUndone(
  current: ScoreRecord,
  written: ScoreRecord,
  previous: ScoreRecord,
): ScoreRecord {
  return {
    ...current,
    title: restoredValue(current.title, written.title, previous.title),
    hasPdf: restoredValue(current.hasPdf, written.hasPdf, previous.hasPdf),
    hasMusicXml: restoredValue(current.hasMusicXml, written.hasMusicXml, previous.hasMusicXml),
    addedAt: restoredValue(current.addedAt, written.addedAt, previous.addedAt),
    lastOpenedAt: restoredValue(current.lastOpenedAt, written.lastOpenedAt, previous.lastOpenedAt),
  }
}

/** 一覧の並び順（最後に開いた順．同じなら取り込んだのが新しい順，それも同じなら曲名の順）に並べた新しい配列 */
export function sortScoresByLastOpened(records: readonly ScoreRecord[]): ScoreRecord[] {
  return [...records].sort(
    (a, b) =>
      b.lastOpenedAt - a.lastOpenedAt || b.addedAt - a.addedAt || a.title.localeCompare(b.title),
  )
}

/** 曲名を検査する．前後の空白を除き，空・長すぎる場合は理由を返す */
export function checkScoreTitle(input: string): ScoreTitleCheck {
  const title = input.trim()
  if (title.length === 0) return { isValid: false, message: '曲名を入力してください．' }
  if (title.length > MAX_SCORE_TITLE_LENGTH) {
    return {
      isValid: false,
      message: `曲名は ${MAX_SCORE_TITLE_LENGTH} 文字以内にしてください（今は ${title.length} 文字）．`,
    }
  }
  return { isValid: true, title }
}

/** ファイル名から，新しく取り込む楽譜の曲名を作る（拡張子を除き，長すぎる分は切る） */
export function scoreTitleFromFileName(fileName: string): string {
  const title = titleFromFileName(fileName).trim()
  const usable = title.length > 0 ? title : fileName
  return usable.slice(0, MAX_SCORE_TITLE_LENGTH)
}

/**
 * 保存されていた値を楽譜 1 曲の情報として検査する．欠かせない項目（id・曲名・ファイルの有無・時刻）の形が
 * 違えば null（一覧に出さない）．設定は normalizeScoreSettings で既定値に直す
 */
export function parseScoreRecord(value: unknown): ScoreRecord | null {
  if (typeof value !== 'object' || value === null) return null
  const source: Partial<Record<keyof ScoreRecord, unknown>> = value
  const { id, title, hasPdf, hasMusicXml, addedAt, lastOpenedAt } = source
  if (typeof id !== 'string' || id.length === 0 || typeof title !== 'string') return null
  if (typeof hasPdf !== 'boolean' || typeof hasMusicXml !== 'boolean') return null
  if (typeof addedAt !== 'number' || !Number.isFinite(addedAt)) return null
  const openedAt =
    typeof lastOpenedAt === 'number' && Number.isFinite(lastOpenedAt) ? lastOpenedAt : addedAt
  return {
    id,
    title,
    hasPdf,
    hasMusicXml,
    addedAt,
    lastOpenedAt: openedAt,
    settings: normalizeScoreSettings(source.settings),
  }
}

/** 取り込むファイルの情報（ファイルの中身には触れない） */
export interface ImportFileInfo {
  name: string
  sizeBytes: number
}

/** 取り込めなかったファイルと，その理由（画面に出す日本語の文面） */
export interface ImportRejection {
  fileName: string
  message: string
}

/** 取り込むファイル 1 つ（fileIndex は planScoreImport に渡した配列の添字） */
export interface ImportFileRef {
  fileIndex: number
  kind: ScoreFileKind
}

/** 新しい曲として取り込むもの */
export interface NewScorePlan {
  title: string
  files: ImportFileRef[]
}

/** 既にある曲に入れるファイル 1 つ */
export interface ExistingScoreFilePlan {
  scoreId: string
  /** 入れる先の曲の曲名 */
  title: string
  file: ImportFileRef
}

/** 選んだファイルの取り込み方 */
export interface ScoreImportPlan {
  /** 取り込まないファイル（対応していない種類・中身が空・同じ名前で同じ種類のファイルが選ばれた） */
  rejections: ImportRejection[]
  /** 新しい曲として取り込むもの（選んだ順） */
  newScores: NewScorePlan[]
  /** 同じ曲名の曲に，その曲に無い種類のファイルとして足すもの（確かめずに足す） */
  additions: ExistingScoreFilePlan[]
  /** 同じ曲名の曲に既にある種類のファイル（差し替えるかを利用者に確かめる） */
  replacements: ExistingScoreFilePlan[]
}

/**
 * 「楽譜を追加」で選んだファイルを，曲ごとにまとめる（SPEC_01「ホーム画面 > ライブラリ」）．
 * - 拡張子を除いたファイル名が同じ PDF と MusicXML は 1 曲にまとめ，ファイル名を曲名にする
 * - 同じ曲名の曲が既にあれば（複数あるときは最後に開いたもの），新しい曲を作らずその曲に入れる．
 *   その曲に無い種類なら足し（additions），既にある種類なら差し替えるかを確かめる（replacements）
 * - 対応していない種類・中身が空のファイルと，同じ名前・同じ種類で 2 つ目以降に選ばれたファイルは取り込まない
 * @param existing ライブラリにある曲（順は問わない）
 */
export function planScoreImport(
  files: readonly ImportFileInfo[],
  existing: readonly ScoreRecord[],
): ScoreImportPlan {
  const rejections: ImportRejection[] = []
  /** 曲名ごとに，種類ごとのファイル（選んだ順で最初のもの） */
  const groups = new Map<string, Map<ScoreFileKind, number>>()
  for (const [fileIndex, file] of files.entries()) {
    const problem = scoreFileProblemOf(file.name, file.sizeBytes, null)
    const kind = detectScoreFileKind(file.name)
    if (problem !== null || kind === null) {
      rejections.push({ fileName: file.name, message: problem ?? '' })
      continue
    }
    const title = scoreTitleFromFileName(file.name)
    const group = groups.get(title) ?? new Map<ScoreFileKind, number>()
    const sameKindIndex = group.get(kind)
    if (sameKindIndex !== undefined) {
      rejections.push({
        fileName: file.name,
        message:
          `「${file.name}」は，同じ名前の「${files[sameKindIndex]?.name ?? ''}」と一緒に選ばれたため追加しませんでした．` +
          '追加したいほうを 1 つだけ選び直してください．',
      })
      continue
    }
    group.set(kind, fileIndex)
    groups.set(title, group)
  }

  const recentFirst = sortScoresByLastOpened(existing)
  const newScores: NewScorePlan[] = []
  const additions: ExistingScoreFilePlan[] = []
  const replacements: ExistingScoreFilePlan[] = []
  for (const [title, group] of groups) {
    const refs = [...group].map(([kind, fileIndex]) => ({ fileIndex, kind }))
    refs.sort((a, b) => a.fileIndex - b.fileIndex)
    const target = recentFirst.find((record) => record.title === title)
    if (target === undefined) {
      newScores.push({ title, files: refs })
      continue
    }
    for (const file of refs) {
      const plan = { scoreId: target.id, title: target.title, file }
      if (hasScoreFile(target, file.kind)) replacements.push(plan)
      else additions.push(plan)
    }
  }
  newScores.sort((a, b) => (a.files[0]?.fileIndex ?? 0) - (b.files[0]?.fileIndex ?? 0))
  return { rejections, newScores, additions, replacements }
}
