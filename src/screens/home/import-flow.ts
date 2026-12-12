// 取り込みの計画のとおりに保存する流れと，その結果のメッセージ（「楽譜を追加」「フォルダから追加」「ドライブと同期」で共通．
// SPEC_01「ホーム画面 > 取り込みの確認」）．
import { AppError } from '../../domain/app-error.ts'
import { SCORE_FILE_KIND_LABELS } from '../../domain/score-file.ts'
import type { ImportDuplicate, ScoreImportReview } from '../../domain/score-import.ts'
import type { ExistingScoreFilePlan } from '../../domain/score-library.ts'
import { createScore, saveScoreFile } from '../../features/library/score-library-store.ts'

/** 保存の失敗を，対象のファイル名を添えたメッセージにする（AppError 以外は投げ直す） */
export function storageFailureMessage(fileNames: readonly string[], error: unknown): string {
  if (!(error instanceof AppError)) throw error
  console.error(error)
  if (fileNames.length === 0) return error.message
  const names = fileNames.map((name) => `「${name}」`).join('，')
  return `${names}を保存できませんでした．${error.message}`
}

/** 重複で取り込めなかったもののメッセージ */
export function duplicateMessageOf(duplicate: ImportDuplicate): string {
  const paths = duplicate.paths.map((path) => `「${path}」`).join('，')
  return (
    `「${duplicate.title}」の ${SCORE_FILE_KIND_LABELS[duplicate.kind]} が複数の場所（${paths}）にあるため，` +
    'どれも取り込みませんでした．残したいものを 1 つにしてから，もう一度取り込んでください．'
  )
}

/** 取り込みを行った結果 */
export interface ImportSummary {
  createdCount: number
  /** 既にある曲に，その曲に無い種類として加えたファイルの数 */
  filledCount: number
  overwrittenCount: number
  /** 保存済みのものと同じため何もしなかったファイルの数 */
  unchangedCount: number
  /** 保存できなかったファイルのメッセージ */
  messages: string[]
}

/** 計画の fileIndex から，取り込むファイルとその表示名を引く口 */
export interface ImportFileSource {
  /** 中身（計画にあるのに無ければプログラムの誤りとして投げる） */
  fileOf: (fileIndex: number) => File
  /** 画面に出す名前（フォルダ・ドライブからは相対パス） */
  nameOf: (fileIndex: number) => string
}

/**
 * 計画のとおりに，新しい曲を作り，既にある曲にファイルを加え，overwrites を上書きする
 * （1 件が保存できなくても，ほかは続ける）
 */
export async function importPlanned(
  source: ImportFileSource,
  review: ScoreImportReview,
  overwrites: readonly ExistingScoreFilePlan[],
): Promise<ImportSummary> {
  const summary: ImportSummary = {
    createdCount: 0,
    filledCount: 0,
    overwrittenCount: 0,
    unchangedCount: review.unchanged.length,
    messages: [],
  }
  for (const newScore of review.newScores) {
    const inputs = newScore.files.map((ref) => ({
      kind: ref.kind,
      file: source.fileOf(ref.fileIndex),
    }))
    try {
      await createScore(newScore.title, inputs, Date.now())
      summary.createdCount += 1
    } catch (error: unknown) {
      summary.messages.push(
        storageFailureMessage(
          newScore.files.map((ref) => source.nameOf(ref.fileIndex)),
          error,
        ),
      )
    }
  }
  const saveInto = async (plans: readonly ExistingScoreFilePlan[]): Promise<number> => {
    let savedCount = 0
    for (const plan of plans) {
      const file = source.fileOf(plan.file.fileIndex)
      try {
        await saveScoreFile(plan.scoreId, { kind: plan.file.kind, file })
        savedCount += 1
      } catch (error: unknown) {
        summary.messages.push(storageFailureMessage([source.nameOf(plan.file.fileIndex)], error))
      }
    }
    return savedCount
  }
  summary.filledCount = await saveInto(review.additions)
  summary.overwrittenCount = await saveInto(overwrites)
  return summary
}

/** 取り込みの結果の知らせ．何もしなかったときは null */
export function importedNoticeOf(summary: ImportSummary): string | null {
  const parts = [
    ...(summary.createdCount > 0 ? [`${summary.createdCount} 曲を追加しました．`] : []),
    ...(summary.filledCount > 0
      ? [`${summary.filledCount} つのファイルを，同じ名前の曲に加えました．`]
      : []),
    ...(summary.overwrittenCount > 0
      ? [`${summary.overwrittenCount} つのファイルを上書きしました．`]
      : []),
    ...(summary.unchangedCount > 0
      ? [`${summary.unchangedCount} つのファイルは保存済みのものと同じため，そのままにしました．`]
      : []),
  ]
  return parts.length > 0 ? parts.join('') : null
}
