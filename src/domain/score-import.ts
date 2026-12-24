// 楽譜の取り込みの計画（SPEC_01「ホーム画面 > フォルダから追加」「取り込みの確認」）．フォルダから選ぶファイルの絞り込み
// （目印のファイル・隠しファイル・重複），保存済みのファイルとの比べ方（大きさ → ハッシュ），確認の一覧の組み立てを行う純粋な関数．
import { detectScoreFileKind } from './score-file.ts'
import type { ScoreFileKind } from './score-file.ts'
import { scoreTitleFromFileName } from './score-library.ts'
import type { ExistingScoreFilePlan, NewScorePlan, ScoreImportPlan } from './score-library.ts'

/** 選んだフォルダの直下に置く目印のファイルの名前（大文字・小文字は区別しない） */
export const FOLDER_MARKER_FILE_NAME = 'ScorePractice.txt'

/** フォルダから選んだファイル 1 つの情報（ファイルの中身には触れない） */
export interface FolderFileInfo {
  /**
   * 選んだフォルダからの相対パス（File.webkitRelativePath．先頭は選んだフォルダの名前．
   * 例: 「楽譜/月光/月光.mxl」）．区切りは「/」（「\」も区切りとみなす）
   */
  relativePath: string
  sizeBytes: number
}

/** 選んだフォルダの中で，同じ曲名・同じ種類のファイルが複数の場所にあったもの（どれも取り込まない） */
export interface ImportDuplicate {
  title: string
  kind: ScoreFileKind
  /** 重なったファイルの相対パス（選んだ順） */
  paths: string[]
}

/** フォルダから選んだファイルの絞り込みの結果 */
export type FolderSelection =
  | { hasMarker: false }
  | {
      hasMarker: true
      /** 取り込みの対象にするファイルの，渡した配列の添字（選んだ順） */
      fileIndices: number[]
      duplicates: ImportDuplicate[]
    }

/** 相対パスを，フォルダ・ファイルの名前に分ける（空の部分は除く） */
function pathSegmentsOf(relativePath: string): string[] {
  return relativePath.split(/[/\\]/).filter((segment) => segment.length > 0)
}

/**
 * 「フォルダから追加」で選んだフォルダの中から，取り込みの対象にするファイルを選ぶ．
 * - 選んだフォルダの直下に目印のファイル（FOLDER_MARKER_FILE_NAME）が無ければ，何も選ばない（hasMarker: false）
 * - 楽譜の拡張子のファイルだけを選ぶ．名前が「.」で始まるファイルと，そのようなフォルダの中のファイルは除く
 * - 同じ曲名（拡張子を除いたファイル名．フォルダの名前は使わない）・同じ種類のファイルが複数あれば，どれも選ばず duplicates に入れる
 */
export function selectFolderScoreFiles(files: readonly FolderFileInfo[]): FolderSelection {
  const markerName = FOLDER_MARKER_FILE_NAME.toLowerCase()
  const hasMarker = files.some((file) => {
    const segments = pathSegmentsOf(file.relativePath)
    // 先頭は選んだフォルダの名前のため，2 つに分かれるものが直下のファイル
    return segments.length === 2 && segments[1]?.toLowerCase() === markerName
  })
  if (!hasMarker) return { hasMarker: false }

  /** 「曲名 + 種類」ごとの，該当するファイルの添字 */
  const groups = new Map<string, { title: string; kind: ScoreFileKind; indices: number[] }>()
  for (const [index, file] of files.entries()) {
    const segments = pathSegmentsOf(file.relativePath)
    // 先頭（選んだフォルダ自身）は利用者が選んだものなので，隠しの判定から外す
    if (segments.slice(1).some((segment) => segment.startsWith('.'))) continue
    const name = segments.at(-1)
    if (name === undefined) continue
    const kind = detectScoreFileKind(name)
    if (kind === null) continue
    const title = scoreTitleFromFileName(name)
    const key = `${kind}\u0000${title}`
    const group = groups.get(key) ?? { title, kind, indices: [] }
    group.indices.push(index)
    groups.set(key, group)
  }

  const fileIndices: number[] = []
  const duplicates: ImportDuplicate[] = []
  for (const group of groups.values()) {
    const [first] = group.indices
    if (group.indices.length === 1 && first !== undefined) {
      fileIndices.push(first)
      continue
    }
    duplicates.push({
      title: group.title,
      kind: group.kind,
      paths: group.indices.map((index) => files[index]?.relativePath ?? ''),
    })
  }
  fileIndices.sort((a, b) => a - b)
  return { hasMarker: true, fileIndices, duplicates }
}

/** ファイルの同一性を比べるための情報 */
export interface FileFingerprint {
  sizeBytes: number
  /** 中身の SHA-256（16 進の小文字）．まだ計算していない・記録が無ければ null */
  sha256: string | null
}

/** 2 つのファイルを比べた結果．needs-hash は大きさが同じで，ハッシュが揃っていないため決められない */
export type FileComparison = 'same' | 'changed' | 'needs-hash'

/**
 * 選んだファイルと保存済みのファイルを比べる（大きさ → ハッシュの順）．大きさが違えば changed（ハッシュは要らない）．
 * 大きさが同じで両方のハッシュがあれば，その一致で決める．どちらかのハッシュが無ければ needs-hash
 */
export function compareFileFingerprints(
  selected: FileFingerprint,
  stored: FileFingerprint,
): FileComparison {
  if (selected.sizeBytes !== stored.sizeBytes) return 'changed'
  if (selected.sha256 === null || stored.sha256 === null) return 'needs-hash'
  return selected.sha256 === stored.sha256 ? 'same' : 'changed'
}

/** 取り込みの確認に並べる，取り込みの計画（ScoreImportPlan の既にある種類のファイルを，比べた結果で分けたもの） */
export interface ScoreImportReview {
  /** 新しい曲として取り込むもの */
  newScores: NewScorePlan[]
  /** 既にある曲に，その曲に無い種類のファイルとして足すもの */
  additions: ExistingScoreFilePlan[]
  /** 既にある曲の同じ種類のファイルと中身が違うもの（上書きするかを選ぶ） */
  changed: ExistingScoreFilePlan[]
  /** 既にある曲の同じ種類のファイルと同じもの（何もしない） */
  unchanged: ExistingScoreFilePlan[]
  /** 選んだフォルダの中で重なっていたため取り込まないもの */
  duplicates: ImportDuplicate[]
}

/**
 * 取り込みの計画と，既にある種類のファイルを比べた結果から，確認の一覧を作る
 * @param comparisons 比べた結果（キーは plan に渡したファイルの添字）．比べられなかった（失敗した）ファイルは
 *   入れない．入っていないファイルは，一覧から除く（呼び出し側が失敗を別に伝える）
 */
export function reviewScoreImport(
  plan: ScoreImportPlan,
  comparisons: ReadonlyMap<number, 'same' | 'changed'>,
  duplicates: readonly ImportDuplicate[],
): ScoreImportReview {
  return {
    newScores: plan.newScores,
    additions: plan.additions,
    changed: plan.replacements.filter(
      (replacement) => comparisons.get(replacement.file.fileIndex) === 'changed',
    ),
    unchanged: plan.replacements.filter(
      (replacement) => comparisons.get(replacement.file.fileIndex) === 'same',
    ),
    duplicates: [...duplicates],
  }
}

/** 確認の一覧の「新しく追加」に並べるファイル 1 つ */
export interface AddedImportFile {
  title: string
  kind: ScoreFileKind
  fileIndex: number
}

/** 確認の一覧の「新しく追加」に並べるファイル（新しい曲のファイルと，既にある曲に足すファイル．選んだ順） */
export function addedImportFilesOf(review: ScoreImportReview): AddedImportFile[] {
  const files: AddedImportFile[] = [
    ...review.newScores.flatMap((score) =>
      score.files.map((file) => ({
        title: score.title,
        kind: file.kind,
        fileIndex: file.fileIndex,
      })),
    ),
    ...review.additions.map((addition) => ({
      title: addition.title,
      kind: addition.file.kind,
      fileIndex: addition.file.fileIndex,
    })),
  ]
  return files.sort((a, b) => a.fileIndex - b.fileIndex)
}

/**
 * 取り込みで中身が要るファイル（新しい曲のファイル・既にある曲に足すファイル・上書きするファイル）の添字（小さい順．重なりなし）
 * @param overwrites 確認の一覧で上書きを選んだ「変更あり」
 */
export function importFileIndicesOf(
  review: ScoreImportReview,
  overwrites: readonly ExistingScoreFilePlan[],
): number[] {
  const indices = new Set([
    ...review.newScores.flatMap((score) => score.files.map((file) => file.fileIndex)),
    ...review.additions.map((addition) => addition.file.fileIndex),
    ...overwrites.map((overwrite) => overwrite.file.fileIndex),
  ])
  return [...indices].sort((a, b) => a - b)
}

/** 取り込みの確認の一覧と上書きするものから，excluded の添字のファイルを除いたもの */
export interface ExcludedImport {
  review: ScoreImportReview
  overwrites: ExistingScoreFilePlan[]
}

/**
 * 取り込みの確認の一覧と上書きするものから，取り込めなくなったファイル（ダウンロードできなかった等）を除く．
 * 新しい曲のファイルがすべて除かれたら，その曲も除く
 */
export function excludeImportFiles(
  review: ScoreImportReview,
  overwrites: readonly ExistingScoreFilePlan[],
  excluded: ReadonlySet<number>,
): ExcludedImport {
  const isKept = (plan: ExistingScoreFilePlan) => !excluded.has(plan.file.fileIndex)
  return {
    review: {
      newScores: review.newScores.flatMap((score) => {
        const files = score.files.filter((file) => !excluded.has(file.fileIndex))
        return files.length > 0 ? [{ ...score, files }] : []
      }),
      additions: review.additions.filter(isKept),
      changed: review.changed.filter(isKept),
      unchanged: review.unchanged.filter(isKept),
      duplicates: review.duplicates,
    },
    overwrites: overwrites.filter(isKept),
  }
}

/** 取り込みの入口（files = 「楽譜を追加」，folder = 「フォルダから追加」「ドライブと同期」） */
export type ImportSource = 'files' | 'folder'

/**
 * 確認の一覧を作った後に行うこと．
 * - confirm: 確認の一覧を出す（フォルダからは追加か変更があれば必ず．ファイルからは変更が 1 件でもあれば）
 * - import: 確認せずに取り込む（ファイルからで，追加だけのとき）
 * - up-to-date: 追加も変更も無く，同じものがある（「すべて最新です」と知らせる）
 * - nothing: 取り込めるものが何も無い
 * - not-compared: 追加も変更も無いが，保存済みのものと比べられなかったファイルがある（「すべて最新です」とも
 *   「取り込めるファイルが無い」とも言えないため，呼び出し側が伝える失敗のほかは何も知らせない）
 */
export type ImportNextStep = 'confirm' | 'import' | 'up-to-date' | 'nothing' | 'not-compared'

/**
 * 確認の一覧を作った後に行うことを決める
 * @param uncomparedCount 保存済みのものと比べられず，一覧から除いたファイルの数
 */
export function importNextStepOf(
  review: ScoreImportReview,
  source: ImportSource,
  uncomparedCount = 0,
): ImportNextStep {
  const hasAdditions = review.newScores.length > 0 || review.additions.length > 0
  const hasChanges = review.changed.length > 0
  if (!hasAdditions && !hasChanges) {
    if (uncomparedCount > 0) return 'not-compared'
    return review.unchanged.length > 0 ? 'up-to-date' : 'nothing'
  }
  if (source === 'folder' || hasChanges) return 'confirm'
  return 'import'
}
