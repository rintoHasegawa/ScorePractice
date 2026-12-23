// ホーム画面（ライブラリ）．取り込んだ楽譜を最後に開いた順に一覧で表示し，タップで開く（SPEC_01「ホーム画面 > ライブラリ」）．
// 「楽譜を追加」で PDF と MusicXML をまとめて選んで，「フォルダから追加」でフォルダの下の楽譜をまとめて取り込む
// （保存済みのものと比べ，変更があれば確認の一覧を出す）．「ドライブと同期」で Google ドライブの楽譜のフォルダから同じように取り込む．
// 曲ごとの操作（曲名の変更・ファイルの追加と差し替え・削除）は，
// 各行の右端のメニューボタンから開く．
import { useEffect, useState } from 'react'
import { AppError } from '../../domain/app-error.ts'
import { embeddedDriveClientIdOf } from '../../domain/drive-sync.ts'
import type { DriveSyncSettings } from '../../domain/drive-sync.ts'
import { SCORE_FILE_KIND_LABELS, scoreFileProblemOf } from '../../domain/score-file.ts'
import type { ScoreFileKind } from '../../domain/score-file.ts'
import {
  FOLDER_MARKER_FILE_NAME,
  importNextStepOf,
  reviewScoreImport,
  selectFolderScoreFiles,
} from '../../domain/score-import.ts'
import type { ImportDuplicate, ImportSource, ScoreImportReview } from '../../domain/score-import.ts'
import { samplesLibraryPaths } from '../../domain/score-compare.ts'
import { planScoreImport, sortScoresByLastOpened } from '../../domain/score-library.ts'
import type { ExistingScoreFilePlan, ScoreRecord } from '../../domain/score-library.ts'
import {
  driveAccessTokenSource,
  forgetDriveAccessToken,
} from '../../features/drive-sync/google-identity.ts'
import {
  compareWithStoredFile,
  deleteScore,
  listScores,
  loadDriveSyncSettings,
  renameScore,
  saveDriveSyncSettings,
  saveScoreFile,
} from '../../features/library/score-library-store.ts'
import { fetchSampleFile, fetchSamplesIndex } from '../compare/samples-client.ts'
import ConfirmDialog from './ConfirmDialog.tsx'
import DriveSettingsDialog from './DriveSettingsDialog.tsx'
import { importDriveSync, prepareDriveSync } from './drive-sync-flow.ts'
import type { DriveSyncProgress, DriveSyncSession } from './drive-sync-flow.ts'
import { ACCEPT_ANY_SCORE_FILE } from './file-accept.ts'
import FileInputButton from './FileInputButton.tsx'
import {
  duplicateMessageOf,
  importPlanned,
  importedNoticeOf,
  storageFailureMessage,
} from './import-flow.ts'
import type { ImportFileSource, ImportSummary } from './import-flow.ts'
import ImportReviewDialog from './ImportReviewDialog.tsx'
import RenameDialog from './RenameDialog.tsx'
import ScoreActionsDialog from './ScoreActionsDialog.tsx'
import './HomeScreen.css'

/** アプリに組み込まれた OAuth クライアント ID（組み込まれていなければ null） */
const EMBEDDED_CLIENT_ID = embeddedDriveClientIdOf(import.meta.env.VITE_GOOGLE_CLIENT_ID)

/** 一覧の読み込みの状態 */
type ListState =
  | { status: 'loading' }
  | { status: 'loaded'; records: ScoreRecord[] }
  | { status: 'failed'; message: string }

/** 開いているダイアログ */
type DialogState =
  | { kind: 'actions'; record: ScoreRecord }
  | { kind: 'rename'; record: ScoreRecord }
  | { kind: 'delete'; record: ScoreRecord }
  /** 取り込みの確認の一覧（files は計画の fileIndex が指すファイル） */
  | { kind: 'import-review'; files: File[]; review: ScoreImportReview }
  /** ドライブとの同期の設定（startsSync: 保存したら同期を始めるか．「ドライブと同期」から開いたとき） */
  | { kind: 'drive-settings'; startsSync: boolean }
  /** ドライブとの同期の確認の一覧 */
  | { kind: 'drive-review'; session: DriveSyncSession; review: ScoreImportReview }

interface HomeScreenProps {
  /**
   * 一覧の曲がタップされたときに呼ばれる．曲を読み出して楽譜画面に移る．
   * 読み出せなかったときは AppError で失敗する（ホーム画面にとどまってメッセージを出す）
   */
  onOpenScore: (record: ScoreRecord) => Promise<void>
}

/** 選んだフォルダが楽譜のフォルダでない（直下に目印のファイルが無い）ときのメッセージ */
const NOT_SCORE_FOLDER_MESSAGE =
  `選んだフォルダは楽譜のフォルダではないため，何も取り込みませんでした．` +
  `取り込みたいフォルダの直下に ${FOLDER_MARKER_FILE_NAME} という名前のファイル（中身は空でよい）を置いてから，選び直してください．`

/** 追加も変更も無く，選んだファイルがすべて保存済みのものと同じだったときの知らせ */
const UP_TO_DATE_NOTICE = 'すべて最新です（選んだ楽譜のファイルは，保存済みのものと同じでした）．'

/** 楽譜のフォルダの中に，取り込める楽譜のファイルが無かったときの知らせ */
const NO_SCORE_FILES_NOTICE = '選んだフォルダには，取り込める楽譜のファイルがありませんでした．'

/** 「samples から追加」で，samples/ に取り込める楽譜が無かったときの知らせ */
const NO_SAMPLES_NOTICE =
  'samples/ に楽譜がありませんでした（samples/ 直下の PDF と samples/claude/ の MusicXML を取り込みます）．'

/** ドライブの楽譜のフォルダの直下に目印のファイルが無いときのメッセージ */
const DRIVE_NOT_SCORE_FOLDER_MESSAGE =
  `ドライブの楽譜のフォルダの直下に ${FOLDER_MARKER_FILE_NAME} が無いため，何も取り込みませんでした．` +
  `「ドライブの設定」のフォルダが正しいかを確かめ，そのフォルダの直下に ${FOLDER_MARKER_FILE_NAME} という名前のファイル（中身は空でよい）を置いてから，やり直してください．`

/** ドライブの楽譜がすべて保存済みのものと同じだったときの知らせ */
const DRIVE_UP_TO_DATE_NOTICE =
  'すべて最新です（ドライブの楽譜のファイルは，保存済みのものと同じでした）．'

/** ドライブの楽譜のフォルダの中に，取り込める楽譜のファイルが無かったときの知らせ */
const DRIVE_NO_SCORE_FILES_NOTICE =
  'ドライブの楽譜のフォルダには，取り込める楽譜のファイルがありませんでした．'

/** 選んだファイルの配列を，取り込みの流れ（importPlanned）に渡す形にする */
function selectedFileSourceOf(files: readonly File[]): ImportFileSource {
  return {
    fileOf: (fileIndex) => fileAt(files, fileIndex),
    nameOf: (fileIndex) => displayNameOf(fileAt(files, fileIndex)),
  }
}

/** 同期の進み具合の表示 */
function driveProgressTextOf(progress: DriveSyncProgress): string {
  switch (progress.phase) {
    case 'signing-in':
      return 'Google にログインしています…'
    case 'listing':
      return `ドライブの一覧を取得しています…（フォルダ ${progress.folderCount} 個・ファイル ${progress.fileCount} 件）`
    case 'comparing':
      return '保存済みの楽譜と比べています…'
    case 'downloading':
      return `ドライブからダウンロードしています…（${progress.doneCount} / ${progress.totalCount} 件）`
  }
}

/** 選んだファイルの配列から，取り込みの計画が指すファイルを取り出す */
function fileAt(files: readonly File[], fileIndex: number): File {
  const file = files[fileIndex]
  if (file === undefined) throw new Error(`選んだファイルの添字が不正です: ${fileIndex}`)
  return file
}

/** 画面に出すファイルの名前（フォルダから選んだものは，選んだフォルダからの相対パス） */
function displayNameOf(file: File): string {
  return file.webkitRelativePath !== '' ? file.webkitRelativePath : file.name
}

/** 取り込みの計画を作った結果 */
type PreparedImport =
  | { kind: 'not-score-folder' }
  | {
      kind: 'planned'
      /** 計画の fileIndex が指すファイル */
      files: File[]
      review: ScoreImportReview
      /** 取り込まないファイル・比べられなかったファイルのメッセージ */
      messages: string[]
      /** 保存済みのものと比べられなかったファイルの数 */
      uncomparedCount: number
    }

/**
 * 選ばれたファイルから，取り込みの計画を作る（フォルダからは目印・隠しファイル・重複で絞り込む）．
 * 既にある曲と同じ種類のファイルは，保存済みのものと比べる（1 件が比べられなくても，ほかは続ける）．
 * 一覧を読み出せないときは AppError
 */
async function prepareImport(selected: File[], source: ImportSource): Promise<PreparedImport> {
  let files = selected
  let duplicates: ImportDuplicate[] = []
  if (source === 'folder') {
    const selection = selectFolderScoreFiles(
      selected.map((file) => ({ relativePath: displayNameOf(file), sizeBytes: file.size })),
    )
    if (!selection.hasMarker) return { kind: 'not-score-folder' }
    files = selection.fileIndices.map((index) => fileAt(selected, index))
    duplicates = selection.duplicates
  }
  const plan = planScoreImport(
    files.map((file) => ({ name: file.name, sizeBytes: file.size })),
    await listScores(),
  )
  const messages = plan.rejections.map((rejection) => rejection.message)
  const comparisons = new Map<number, 'same' | 'changed'>()
  for (const replacement of plan.replacements) {
    const file = fileAt(files, replacement.file.fileIndex)
    try {
      comparisons.set(
        replacement.file.fileIndex,
        await compareWithStoredFile(replacement.scoreId, replacement.file.kind, file),
      )
    } catch (error: unknown) {
      if (!(error instanceof AppError)) throw error
      console.error(error)
      messages.push(
        `「${displayNameOf(file)}」は，保存済みのものと比べられなかったため取り込みませんでした．${error.message}`,
      )
    }
  }
  return {
    kind: 'planned',
    files,
    review: reviewScoreImport(plan, comparisons, duplicates),
    messages,
    uncomparedCount: plan.replacements.length - comparisons.size,
  }
}

/** ホーム画面 */
function HomeScreen({ onOpenScore }: HomeScreenProps) {
  const [list, setList] = useState<ListState>({ status: 'loading' })
  /** 読み込めなかったファイル・失敗した操作のメッセージ */
  const [errors, setErrors] = useState<string[]>([])
  /** 終わった操作の知らせ（「2 曲を追加しました」等） */
  const [notice, setNotice] = useState<string | null>(null)
  /** 保存・読み出しの途中か（その間は操作を受け付けない） */
  const [isBusy, setIsBusy] = useState(false)
  /** 「楽譜を追加」の処理を終えた回数（e2e のテストが取り込みの終わりを待つために出す） */
  const [importCount, setImportCount] = useState(0)
  const [dialog, setDialog] = useState<DialogState | null>(null)
  /** ドライブとの同期の設定（undefined はまだ読み出していない．null は設定していない） */
  const [driveSettings, setDriveSettings] = useState<DriveSyncSettings | null | undefined>(
    undefined,
  )
  /** ドライブとの同期の進み具合（同期していなければ null） */
  const [driveProgress, setDriveProgress] = useState<DriveSyncProgress | null>(null)
  // 想定していない例外（プログラムの誤り）は，描画中に投げ直して画面全体のエラー表示に回す
  const [unexpectedError, setUnexpectedError] = useState<unknown>(null)
  if (unexpectedError !== null) throw unexpectedError

  /** 一覧を読み直す */
  const reload = async (): Promise<void> => {
    try {
      const records = await listScores()
      setList({ status: 'loaded', records: sortScoresByLastOpened(records) })
    } catch (error: unknown) {
      if (!(error instanceof AppError)) throw error
      console.error(error)
      setList({ status: 'failed', message: error.message })
    }
  }

  useEffect(() => {
    let isActive = true
    listScores().then(
      (records) => {
        if (isActive) setList({ status: 'loaded', records: sortScoresByLastOpened(records) })
      },
      (error: unknown) => {
        console.error(error)
        if (!isActive) return
        setList({
          status: 'failed',
          message:
            error instanceof AppError
              ? error.message
              : '保存した楽譜を読み出せませんでした．アプリを開き直してください．',
        })
      },
    )
    return () => {
      isActive = false
    }
  }, [])

  useEffect(() => {
    let isActive = true
    loadDriveSyncSettings(EMBEDDED_CLIENT_ID).then(
      (settings) => {
        if (isActive) setDriveSettings(settings)
      },
      (error: unknown) => {
        // 読み出せなくても，設定し直せば同期は使える（設定していないものとして扱う）
        console.error(error)
        if (isActive) setDriveSettings(null)
      },
    )
    return () => {
      isActive = false
    }
  }, [])

  /** 保存・読み出しを伴う操作を行う（途中は操作を受け付けず，想定外の例外はそのまま投げる） */
  const runTask = (task: () => Promise<void>) => {
    setIsBusy(true)
    task()
      .finally(() => setIsBusy(false))
      .catch((error: unknown) => setUnexpectedError(error))
  }

  const startMessages = () => {
    setErrors([])
    setNotice(null)
  }

  /**
   * 「楽譜を追加」「フォルダから追加」で選ばれたファイルの取り込みの計画を作り，確認の一覧を出すか，そのまま取り込む
   * （SPEC_01「ホーム画面 > 取り込みの確認」）
   */
  const startImport = (selected: File[], source: ImportSource) => {
    startMessages()
    runTask(() => runImport(selected, source))
  }

  /** 取り込みの計画を作り，確認の一覧を出すか，そのまま取り込む（startImport の中身．runTask の中で呼ぶ） */
  const runImport = async (selected: File[], source: ImportSource) => {
    const messages: string[] = []
    let summary: ImportSummary | null = null
    try {
      const prepared = await prepareImport(selected, source)
      if (prepared.kind === 'not-score-folder') {
        messages.push(NOT_SCORE_FOLDER_MESSAGE)
      } else {
        const { files, review } = prepared
        messages.push(...prepared.messages)
        const step = importNextStepOf(review, source, prepared.uncomparedCount)
        if (step === 'confirm') {
          setDialog({ kind: 'import-review', files, review })
        } else {
          messages.push(...review.duplicates.map(duplicateMessageOf))
          if (step === 'import') {
            summary = await importPlanned(selectedFileSourceOf(files), review, [])
            messages.push(...summary.messages)
          } else if (step === 'up-to-date') {
            setNotice(UP_TO_DATE_NOTICE)
          } else if (step === 'nothing' && source === 'folder' && review.duplicates.length === 0) {
            setNotice(NO_SCORE_FILES_NOTICE)
          }
        }
      }
    } catch (error: unknown) {
      messages.push(storageFailureMessage([], error))
    }
    await reload()
    setErrors(messages)
    if (summary !== null) setNotice(importedNoticeOf(summary))
    setImportCount((count) => count + 1)
  }

  /**
   * 開発サーバーだけの「samples から追加」．samples/ の PDF と変換した MusicXML を開発サーバーから読み，
   * 「楽譜を追加」と同じ流れで取り込む（開くアドレスが変わるとライブラリが空に見えるため，確かめる楽譜をすぐ戻せるように）
   */
  const startSamplesImport = () => {
    startMessages()
    runTask(async () => {
      let files: File[]
      try {
        const paths = samplesLibraryPaths(await fetchSamplesIndex())
        files = await Promise.all(paths.map((path) => fetchSampleFile(path)))
      } catch (error: unknown) {
        setErrors([storageFailureMessage([], error)])
        setImportCount((count) => count + 1)
        return
      }
      if (files.length === 0) {
        setNotice(NO_SAMPLES_NOTICE)
        setImportCount((count) => count + 1)
        return
      }
      await runImport(files, 'files')
    })
  }

  /** 確認の一覧で「取り込む」が押されたら，新しいものを追加し，チェックしたものを上書きする */
  const handleImportConfirmed = (
    files: readonly File[],
    review: ScoreImportReview,
    overwrites: readonly ExistingScoreFilePlan[],
  ) => {
    setDialog(null)
    runTask(async () => {
      const summary = await importPlanned(selectedFileSourceOf(files), review, overwrites)
      await reload()
      setErrors((prev) => [...prev, ...summary.messages])
      setNotice(importedNoticeOf(summary))
      setImportCount((count) => count + 1)
    })
  }

  const handleImportCancelled = () => {
    setDialog(null)
    setImportCount((count) => count + 1)
  }

  /**
   * ドライブとの同期を始める（SPEC_01「ホーム画面 > ドライブと同期」）．ログインの画面（ポップアップ）がブロックされないよう，
   * ボタンを押した操作の中で呼ぶ
   */
  const startDriveSync = (settings: DriveSyncSettings) => {
    startMessages()
    const tokens = driveAccessTokenSource(settings.clientId)
    runTask(async () => {
      const messages: string[] = []
      try {
        const prepared = await prepareDriveSync(settings, tokens, setDriveProgress)
        if (prepared.kind === 'not-score-folder') {
          messages.push(DRIVE_NOT_SCORE_FOLDER_MESSAGE)
        } else {
          const { session, review } = prepared
          messages.push(...prepared.messages)
          const step = importNextStepOf(review, 'folder', prepared.uncomparedCount)
          if (step === 'confirm') {
            setDialog({ kind: 'drive-review', session, review })
          } else {
            messages.push(...review.duplicates.map(duplicateMessageOf))
            if (step === 'up-to-date') setNotice(DRIVE_UP_TO_DATE_NOTICE)
            else if (step === 'nothing' && review.duplicates.length === 0)
              setNotice(DRIVE_NO_SCORE_FILES_NOTICE)
          }
        }
      } catch (error: unknown) {
        messages.push(storageFailureMessage([], error))
      }
      setDriveProgress(null)
      await reload()
      // 同期の間に出た設定の保存の失敗（handleDriveSettingsSaved）を消さないよう，後ろに足す（前の操作のものは始めに消してある）
      setErrors((prev) => [...prev, ...messages])
      setImportCount((count) => count + 1)
    })
  }

  /** 「ドライブと同期」が押されたら，設定が済んでいれば同期を始め，済んでいなければ設定のダイアログを出す */
  const handleDriveSyncClick = () => {
    if (driveSettings === undefined) return
    if (driveSettings === null) {
      setDialog({ kind: 'drive-settings', startsSync: true })
      return
    }
    startDriveSync(driveSettings)
  }

  /** 設定のダイアログで保存が押されたら，保存し，「ドライブと同期」から開いたときは同期を始める */
  const handleDriveSettingsSaved = (settings: DriveSyncSettings, startsSync: boolean) => {
    setDialog(null)
    if (settings.clientId !== driveSettings?.clientId) forgetDriveAccessToken()
    setDriveSettings(settings)
    if (!startsSync) startMessages()
    // 保存を待たずに同期を始める（待つとボタンを押した操作から離れ，ログインの画面がブロックされうるため）．
    // 「保存しました」の知らせは，書き込みが終わってから出す
    saveDriveSyncSettings(settings)
      .then(() => {
        if (!startsSync) setNotice('ドライブの設定を保存しました．')
      })
      .catch((error: unknown) => {
        if (!(error instanceof AppError)) {
          setUnexpectedError(error)
          return
        }
        console.error(error)
        setErrors((prev) => [...prev, error.message])
      })
    if (startsSync) startDriveSync(settings)
  }

  /** ドライブとの同期の確認の一覧で「取り込む」が押されたら，要るものだけをダウンロードして取り込む */
  const handleDriveReviewConfirmed = (
    session: DriveSyncSession,
    review: ScoreImportReview,
    overwrites: readonly ExistingScoreFilePlan[],
  ) => {
    setDialog(null)
    runTask(async () => {
      let summary: ImportSummary | null = null
      try {
        summary = await importDriveSync(session, review, overwrites, setDriveProgress)
      } catch (error: unknown) {
        const message = storageFailureMessage([], error)
        setErrors((prev) => [...prev, message])
      }
      setDriveProgress(null)
      await reload()
      if (summary !== null) {
        const { messages } = summary
        setErrors((prev) => [...prev, ...messages])
        setNotice(importedNoticeOf(summary))
      }
      setImportCount((count) => count + 1)
    })
  }

  /** 曲ごとの操作から，PDF または MusicXML を追加・差し替えする */
  const handleScoreFileSelected = (record: ScoreRecord, kind: ScoreFileKind, file: File) => {
    setDialog(null)
    startMessages()
    const problem = scoreFileProblemOf(file.name, file.size, kind)
    if (problem !== null) {
      setErrors([problem])
      return
    }
    const hasKind = kind === 'pdf' ? record.hasPdf : record.hasMusicXml
    runTask(async () => {
      try {
        await saveScoreFile(record.id, { kind, file })
        const label = SCORE_FILE_KIND_LABELS[kind]
        const loopNote =
          kind === 'musicxml' && record.settings.loop !== null ? 'ループの範囲は消しました．' : ''
        setNotice(
          `「${record.title}」の ${label} を${hasKind ? '差し替え' : '追加し'}ました．${loopNote}`,
        )
      } catch (error: unknown) {
        setErrors([storageFailureMessage([file.name], error)])
      }
      await reload()
    })
  }

  /** 利用者に伝える失敗（AppError）なら，そのメッセージだけを出す（それ以外はプログラムの誤りとして投げ直す） */
  const showAppError = (error: unknown) => {
    if (!(error instanceof AppError)) throw error
    console.error(error)
    setErrors([error.message])
  }

  const handleRename = (record: ScoreRecord, title: string) => {
    setDialog(null)
    startMessages()
    runTask(async () => {
      try {
        await renameScore(record.id, title)
        setNotice(`曲名を「${title}」に変更しました．`)
      } catch (error: unknown) {
        showAppError(error)
      }
      await reload()
    })
  }

  const handleDelete = (record: ScoreRecord) => {
    setDialog(null)
    startMessages()
    runTask(async () => {
      try {
        await deleteScore(record.id)
        setNotice(`「${record.title}」を削除しました．`)
      } catch (error: unknown) {
        showAppError(error)
      }
      await reload()
    })
  }

  const handleOpen = (record: ScoreRecord) => {
    startMessages()
    runTask(async () => {
      try {
        await onOpenScore(record)
      } catch (error: unknown) {
        showAppError(error)
        await reload()
      }
    })
  }

  return (
    <main
      className="home-screen"
      data-testid="home-screen"
      data-list-status={list.status}
      data-busy={isBusy}
      data-import-count={importCount}
      aria-busy={isBusy}
    >
      <header className="home-screen__header">
        <h1 className="home-screen__title">ScorePractice</h1>
        <div className="home-screen__add-buttons">
          <FileInputButton
            className="home-screen__add-button"
            accept={ACCEPT_ANY_SCORE_FILE}
            inputLabel="追加する楽譜のファイル"
            isMultiple
            isDisabled={isBusy}
            testId="add-score-button"
            onFilesSelected={(files) => startImport(files, 'files')}
          >
            楽譜を追加
          </FileInputButton>
          <FileInputButton
            className="home-screen__add-button home-screen__add-button--secondary"
            accept=""
            inputLabel="追加する楽譜のフォルダ"
            isDirectory
            isDisabled={isBusy}
            testId="add-folder-button"
            inputTestId="add-folder-input"
            onFilesSelected={(files) => startImport(files, 'folder')}
          >
            フォルダから追加
          </FileInputButton>
          <button
            type="button"
            className="home-screen__add-button home-screen__add-button--secondary"
            disabled={isBusy || driveSettings === undefined}
            data-testid="drive-sync-button"
            onClick={handleDriveSyncClick}
          >
            ドライブと同期
          </button>
          <button
            type="button"
            className="home-screen__add-button home-screen__add-button--secondary"
            aria-haspopup="dialog"
            disabled={isBusy || driveSettings === undefined}
            data-testid="drive-settings-button"
            onClick={() => setDialog({ kind: 'drive-settings', startsSync: false })}
          >
            ドライブの設定
          </button>
          {/* 開発サーバーだけ（本番のビルドでは import.meta.env.DEV が false になり，ボタンごと消える） */}
          {import.meta.env.DEV && (
            <button
              type="button"
              className="home-screen__add-button home-screen__add-button--secondary"
              disabled={isBusy}
              data-testid="add-samples-button"
              onClick={startSamplesImport}
            >
              samples から追加
            </button>
          )}
        </div>
      </header>
      {driveProgress !== null && (
        <p
          className="home-screen__progress"
          role="status"
          data-testid="drive-sync-progress"
          data-phase={driveProgress.phase}
        >
          {driveProgressTextOf(driveProgress)}
        </p>
      )}
      {errors.length > 0 && (
        <div className="home-screen__error" role="alert" data-testid="home-errors">
          <ul className="home-screen__error-list">
            {errors.map((message, index) => (
              // 同じ文面が並ぶこともあるため，順番を合わせてキーにする
              <li key={`${index}:${message}`} data-testid="home-error">
                {message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {notice !== null && (
        <p className="home-screen__notice" role="status" data-testid="home-notice">
          {notice}
        </p>
      )}
      <LibraryList
        list={list}
        isBusy={isBusy}
        onOpen={handleOpen}
        onOpenActions={(record) => setDialog({ kind: 'actions', record })}
      />
      {dialog?.kind === 'actions' && (
        <ScoreActionsDialog
          record={dialog.record}
          onRename={() => setDialog({ kind: 'rename', record: dialog.record })}
          onFileSelected={(kind, file) => handleScoreFileSelected(dialog.record, kind, file)}
          onDelete={() => setDialog({ kind: 'delete', record: dialog.record })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'rename' && (
        <RenameDialog
          currentTitle={dialog.record.title}
          onRename={(title) => handleRename(dialog.record, title)}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title="楽譜の削除"
          testId="delete-confirm-dialog"
          confirmLabel="削除する"
          cancelLabel="やめる"
          isDanger
          onConfirm={() => handleDelete(dialog.record)}
          onCancel={() => setDialog(null)}
        >
          <p className="home-dialog__message">
            「{dialog.record.title}」を削除しますか？ 保存してある PDF・MusicXML
            と，この曲の設定も消え，元に戻せません．
          </p>
        </ConfirmDialog>
      )}
      {dialog?.kind === 'import-review' && (
        <ImportReviewDialog
          review={dialog.review}
          fileNames={dialog.files.map(displayNameOf)}
          onConfirm={(overwrites) => handleImportConfirmed(dialog.files, dialog.review, overwrites)}
          onCancel={handleImportCancelled}
        />
      )}
      {dialog?.kind === 'drive-settings' && (
        <DriveSettingsDialog
          current={driveSettings ?? null}
          embeddedClientId={EMBEDDED_CLIENT_ID}
          submitLabel={dialog.startsSync ? '保存して同期' : '保存'}
          onSave={(settings) => handleDriveSettingsSaved(settings, dialog.startsSync)}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'drive-review' && (
        <ImportReviewDialog
          review={dialog.review}
          fileNames={dialog.session.entries.map((entry) => entry.relativePath)}
          onConfirm={(overwrites) =>
            handleDriveReviewConfirmed(dialog.session, dialog.review, overwrites)
          }
          onCancel={handleImportCancelled}
        />
      )}
    </main>
  )
}

interface LibraryListProps {
  list: ListState
  isBusy: boolean
  onOpen: (record: ScoreRecord) => void
  onOpenActions: (record: ScoreRecord) => void
}

/** 楽譜の一覧（読み込み中・読み出せない・空のときは，その旨の表示） */
function LibraryList({ list, isBusy, onOpen, onOpenActions }: LibraryListProps) {
  if (list.status === 'loading') {
    return <p className="home-screen__placeholder">楽譜の一覧を読み込んでいます…</p>
  }
  if (list.status === 'failed') {
    return (
      <p className="home-screen__error" role="alert" data-testid="library-error">
        {list.message}
      </p>
    )
  }
  if (list.records.length === 0) {
    return (
      <div className="home-screen__placeholder" data-testid="library-empty">
        <p className="home-screen__empty-title">まだ楽譜がありません</p>
        <p>
          「楽譜を追加」から，PDF や MusicXML のファイルを選んでください．
          まとめて選ぶこともできます（同じ名前の PDF と MusicXML は 1 曲になります）．
        </p>
      </div>
    )
  }
  return (
    <ul className="home-screen__list" aria-label="楽譜の一覧" data-testid="score-list">
      {list.records.map((record) => (
        <li
          key={record.id}
          className="home-screen__item"
          data-testid="score-list-item"
          data-score-id={record.id}
          data-title={record.title}
          data-has-pdf={record.hasPdf}
          data-has-musicxml={record.hasMusicXml}
        >
          <button
            type="button"
            className="home-screen__open"
            aria-label={`「${record.title}」を開く`}
            data-testid="score-list-open"
            disabled={isBusy}
            onClick={() => onOpen(record)}
          >
            <span className="home-screen__item-title" data-testid="score-list-title">
              {record.title}
            </span>
            <span className="home-screen__kinds">
              <KindMark kind="pdf" isPresent={record.hasPdf} />
              <KindMark kind="musicxml" isPresent={record.hasMusicXml} />
            </span>
          </button>
          <button
            type="button"
            className="home-screen__menu-button"
            aria-label={`「${record.title}」の操作`}
            aria-haspopup="dialog"
            data-testid="score-menu-button"
            disabled={isBusy}
            onClick={() => onOpenActions(record)}
          >
            ⋯
          </button>
        </li>
      ))}
    </ul>
  )
}

interface KindMarkProps {
  kind: ScoreFileKind
  isPresent: boolean
}

/** PDF／MusicXML の有無を示す印．無い側は薄く「なし」を添える */
function KindMark({ kind, isPresent }: KindMarkProps) {
  const label = SCORE_FILE_KIND_LABELS[kind]
  return (
    <span
      className={`home-screen__kind ${isPresent ? 'home-screen__kind--present' : 'home-screen__kind--absent'}`}
      data-testid={`score-kind-${kind}`}
      data-present={isPresent}
    >
      {isPresent ? label : `${label} なし`}
    </span>
  )
}

export default HomeScreen
