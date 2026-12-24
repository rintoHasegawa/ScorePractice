// 「ドライブと同期」の流れ（SPEC_01「ホーム画面 > ドライブと同期」）．ドライブの一覧（drive-sync）と保存済みのもの（library）を
// つなぎ，取り込みの計画を作る．中身は，同じと分からなかったもの・取り込むものだけをダウンロードする．
import { AppError } from '../../domain/app-error.ts'
import { driveFingerprintOf, planDriveSync } from '../../domain/drive-sync.ts'
import type { DriveFileEntry, DriveSyncSettings } from '../../domain/drive-sync.ts'
import {
  excludeImportFiles,
  importFileIndicesOf,
  reviewScoreImport,
} from '../../domain/score-import.ts'
import type { ScoreImportReview } from '../../domain/score-import.ts'
import type { ExistingScoreFilePlan } from '../../domain/score-library.ts'
import {
  downloadDriveFile,
  fetchDriveFolder,
  listDriveFolderFiles,
} from '../../features/drive-sync/drive-api.ts'
import type { DriveAccessTokenSource } from '../../features/drive-sync/google-identity.ts'
import {
  compareFingerprintWithStoredFile,
  compareWithStoredFile,
  listScores,
} from '../../features/library/score-library-store.ts'
import { importPlanned } from './import-flow.ts'
import type { ImportFileSource, ImportSummary } from './import-flow.ts'

/** 同期の進み具合（画面に件数で出す） */
export type DriveSyncProgress =
  | { phase: 'signing-in' }
  | { phase: 'listing'; folderCount: number; fileCount: number }
  | { phase: 'comparing' }
  | { phase: 'downloading'; doneCount: number; totalCount: number }

/** 同期の途中の状態（確認の一覧に答えるまで持つ） */
export interface DriveSyncSession {
  tokens: DriveAccessTokenSource
  /** 取り込みの対象のファイル（計画の fileIndex が指す） */
  entries: DriveFileEntry[]
  /** ダウンロード済みのファイル（キーは計画の fileIndex） */
  downloaded: Map<number, File>
}

/** 同期の計画を作った結果 */
export type PreparedDriveSync =
  | { kind: 'not-score-folder' }
  | {
      kind: 'planned'
      session: DriveSyncSession
      review: ScoreImportReview
      /** 取り込まないファイル・比べられなかったファイルのメッセージ */
      messages: string[]
      /** 保存済みのものと比べられなかったファイルの数 */
      uncomparedCount: number
    }

/** 計画の添字のファイル（無ければプログラムの誤り） */
function entryAt(entries: readonly DriveFileEntry[], fileIndex: number): DriveFileEntry {
  const entry = entries[fileIndex]
  if (entry === undefined) throw new Error(`ドライブのファイルの添字が不正です: ${fileIndex}`)
  return entry
}

/**
 * ログインの失敗（drive-sign-in-failed）は 1 件ごとに飛ばさず，同期をやめる（ほかのファイルも同じく失敗するため）．
 * それ以外の AppError はメッセージにして返し，AppError でなければ投げ直す
 */
function skippableMessageOf(error: unknown): string {
  if (!(error instanceof AppError) || error.kind === 'drive-sign-in-failed') throw error
  console.error(error)
  return error.message
}

/**
 * ドライブの楽譜のフォルダの一覧を取り，取り込みの計画を作る（「フォルダから追加」と同じ決まりで絞り込む）．
 * 既にある曲と同じ種類のファイルは，ドライブが返す大きさとハッシュで保存済みのものと比べ，ハッシュが無いものだけを
 * ダウンロードして中身で比べる（1 件が比べられなくても，ほかは続ける）．
 * フォルダが見つからない・一覧が取れない・ログインできないときは AppError
 * @param tokens ボタンを押した操作の中で current を呼び始めておくこと（ポップアップがブロックされないように）
 */
export async function prepareDriveSync(
  settings: DriveSyncSettings,
  tokens: DriveAccessTokenSource,
  onProgress: (progress: DriveSyncProgress) => void,
): Promise<PreparedDriveSync> {
  onProgress({ phase: 'signing-in' })
  await tokens.current()
  onProgress({ phase: 'listing', folderCount: 0, fileCount: 0 })
  const folder = await fetchDriveFolder(settings.folderId, tokens)
  const files = await listDriveFolderFiles(folder, tokens, (progress) =>
    onProgress({ phase: 'listing', ...progress }),
  )
  const planned = planDriveSync(files, await listScores())
  if (planned.kind === 'not-score-folder') return { kind: 'not-score-folder' }

  onProgress({ phase: 'comparing' })
  const { entries, plan } = planned
  const messages = plan.rejections.map((rejection) => rejection.message)
  const comparisons = new Map<number, 'same' | 'changed'>()
  const needsContent: ExistingScoreFilePlan[] = []
  for (const replacement of plan.replacements) {
    const entry = entryAt(entries, replacement.file.fileIndex)
    try {
      const result = await compareFingerprintWithStoredFile(
        replacement.scoreId,
        replacement.file.kind,
        driveFingerprintOf(entry),
      )
      if (result === 'needs-content') needsContent.push(replacement)
      else comparisons.set(replacement.file.fileIndex, result)
    } catch (error: unknown) {
      messages.push(
        `「${entry.relativePath}」は，保存済みのものと比べられなかったため取り込みませんでした．${skippableMessageOf(error)}`,
      )
    }
  }

  // ドライブがハッシュを返さなかったものだけ，ダウンロードして中身で比べる
  const downloaded = new Map<number, File>()
  for (const [doneCount, replacement] of needsContent.entries()) {
    onProgress({ phase: 'downloading', doneCount, totalCount: needsContent.length })
    const entry = entryAt(entries, replacement.file.fileIndex)
    try {
      const file = await downloadDriveFile(entry, tokens)
      downloaded.set(replacement.file.fileIndex, file)
      comparisons.set(
        replacement.file.fileIndex,
        await compareWithStoredFile(replacement.scoreId, replacement.file.kind, file),
      )
    } catch (error: unknown) {
      messages.push(
        `「${entry.relativePath}」は，保存済みのものと比べられなかったため取り込みませんでした．${skippableMessageOf(error)}`,
      )
    }
  }

  return {
    kind: 'planned',
    session: { tokens, entries, downloaded },
    review: reviewScoreImport(plan, comparisons, planned.duplicates),
    messages,
    uncomparedCount: plan.replacements.length - comparisons.size,
  }
}

/**
 * 確認の一覧で選んだとおりに取り込む．まだダウンロードしていないもの（新しいもの・上書きするもの）をダウンロードし
 * （1 件が失敗しても，そのファイルだけを飛ばして続ける），保存する．ログインできなくなったときは AppError
 */
export async function importDriveSync(
  session: DriveSyncSession,
  review: ScoreImportReview,
  overwrites: readonly ExistingScoreFilePlan[],
  onProgress: (progress: DriveSyncProgress) => void,
): Promise<ImportSummary> {
  const { entries, downloaded, tokens } = session
  const toDownload = importFileIndicesOf(review, overwrites).filter(
    (fileIndex) => !downloaded.has(fileIndex),
  )
  const failed = new Set<number>()
  const downloadMessages: string[] = []
  for (const [doneCount, fileIndex] of toDownload.entries()) {
    onProgress({ phase: 'downloading', doneCount, totalCount: toDownload.length })
    const entry = entryAt(entries, fileIndex)
    try {
      downloaded.set(fileIndex, await downloadDriveFile(entry, tokens))
    } catch (error: unknown) {
      failed.add(fileIndex)
      downloadMessages.push(
        `「${entry.relativePath}」はダウンロードできなかったため取り込みませんでした．${skippableMessageOf(error)}`,
      )
    }
  }
  onProgress({ phase: 'downloading', doneCount: toDownload.length, totalCount: toDownload.length })

  const kept = excludeImportFiles(review, overwrites, failed)
  const source: ImportFileSource = {
    fileOf: (fileIndex) => {
      const file = downloaded.get(fileIndex)
      if (file === undefined) throw new Error(`ダウンロードしていないファイルです: ${fileIndex}`)
      return file
    },
    nameOf: (fileIndex) => entryAt(entries, fileIndex).relativePath,
  }
  const summary = await importPlanned(source, kept.review, kept.overwrites)
  return { ...summary, messages: [...downloadMessages, ...summary.messages] }
}
