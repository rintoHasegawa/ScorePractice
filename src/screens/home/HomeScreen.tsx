// ホーム画面（ライブラリ）．取り込んだ楽譜を最後に開いた順に一覧で表示し，タップで開く（SPEC_01「ホーム画面 > ライブラリ」）．
// 「楽譜を追加」で PDF と MusicXML をまとめて選んで取り込む．曲ごとの操作（曲名の変更・ファイルの追加と差し替え・削除）は，
// 各行の右端のメニューボタンから開く．
import { useEffect, useState } from 'react'
import { AppError } from '../../domain/app-error.ts'
import { SCORE_FILE_KIND_LABELS, scoreFileProblemOf } from '../../domain/score-file.ts'
import type { ScoreFileKind } from '../../domain/score-file.ts'
import { planScoreImport, sortScoresByLastOpened } from '../../domain/score-library.ts'
import type { ImportFileRef, ScoreRecord } from '../../domain/score-library.ts'
import {
  createScore,
  deleteScore,
  listScores,
  renameScore,
  saveScoreFile,
} from '../../features/library/score-library-store.ts'
import ConfirmDialog from './ConfirmDialog.tsx'
import { ACCEPT_ANY_SCORE_FILE } from './file-accept.ts'
import FileInputButton from './FileInputButton.tsx'
import RenameDialog from './RenameDialog.tsx'
import ScoreActionsDialog from './ScoreActionsDialog.tsx'
import './HomeScreen.css'

/** 一覧の読み込みの状態 */
type ListState =
  | { status: 'loading' }
  | { status: 'loaded'; records: ScoreRecord[] }
  | { status: 'failed'; message: string }

/** 差し替えるかを確かめているファイル 1 つ */
interface PendingReplacement {
  scoreId: string
  title: string
  kind: ScoreFileKind
  file: File
}

/** 開いているダイアログ */
type DialogState =
  | { kind: 'actions'; record: ScoreRecord }
  | { kind: 'rename'; record: ScoreRecord }
  | { kind: 'delete'; record: ScoreRecord }
  | { kind: 'replace'; items: PendingReplacement[] }

interface HomeScreenProps {
  /**
   * 一覧の曲がタップされたときに呼ばれる．曲を読み出して楽譜画面に移る．
   * 読み出せなかったときは AppError で失敗する（ホーム画面にとどまってメッセージを出す）
   */
  onOpenScore: (record: ScoreRecord) => Promise<void>
}

/** 選んだファイルの配列から，取り込みの計画が指すファイルを取り出す */
function fileAt(files: readonly File[], ref: ImportFileRef): File {
  const file = files[ref.fileIndex]
  if (file === undefined) throw new Error(`選んだファイルの添字が不正です: ${ref.fileIndex}`)
  return file
}

/** 保存の失敗を，対象のファイル名を添えたメッセージにする（AppError 以外は投げ直す） */
function storageFailureMessage(fileNames: readonly string[], error: unknown): string {
  if (!(error instanceof AppError)) throw error
  console.error(error)
  if (fileNames.length === 0) return error.message
  const names = fileNames.map((name) => `「${name}」`).join('，')
  return `${names}を保存できませんでした．${error.message}`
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

  /** 「楽譜を追加」で選ばれたファイルを取り込む */
  const handleAddFiles = (files: File[]) => {
    startMessages()
    runTask(async () => {
      const messages: string[] = []
      let createdCount = 0
      let filledCount = 0
      try {
        const existing = await listScores()
        const plan = planScoreImport(
          files.map((file) => ({ name: file.name, sizeBytes: file.size })),
          existing,
        )
        messages.push(...plan.rejections.map((rejection) => rejection.message))
        for (const newScore of plan.newScores) {
          const inputs = newScore.files.map((ref) => ({
            kind: ref.kind,
            file: fileAt(files, ref),
          }))
          try {
            await createScore(newScore.title, inputs, Date.now())
            createdCount += 1
          } catch (error: unknown) {
            messages.push(
              storageFailureMessage(
                inputs.map((input) => input.file.name),
                error,
              ),
            )
          }
        }
        for (const addition of plan.additions) {
          const file = fileAt(files, addition.file)
          try {
            await saveScoreFile(addition.scoreId, { kind: addition.file.kind, file })
            filledCount += 1
          } catch (error: unknown) {
            messages.push(storageFailureMessage([file.name], error))
          }
        }
        if (plan.replacements.length > 0) {
          setDialog({
            kind: 'replace',
            items: plan.replacements.map((replacement) => ({
              scoreId: replacement.scoreId,
              title: replacement.title,
              kind: replacement.file.kind,
              file: fileAt(files, replacement.file),
            })),
          })
        }
      } catch (error: unknown) {
        messages.push(storageFailureMessage([], error))
      }
      await reload()
      setErrors(messages)
      setNotice(addedNoticeOf(createdCount, filledCount))
      setImportCount((count) => count + 1)
    })
  }

  /** 同じ名前の曲に既にある種類のファイルを，確かめた上で差し替える */
  const handleReplaceConfirmed = (items: readonly PendingReplacement[]) => {
    setDialog(null)
    runTask(async () => {
      const messages: string[] = []
      const replacedTitles: string[] = []
      for (const item of items) {
        try {
          await saveScoreFile(item.scoreId, { kind: item.kind, file: item.file })
          replacedTitles.push(`「${item.title}」の ${SCORE_FILE_KIND_LABELS[item.kind]}`)
        } catch (error: unknown) {
          messages.push(storageFailureMessage([item.file.name], error))
        }
      }
      await reload()
      setErrors((prev) => [...prev, ...messages])
      if (replacedTitles.length > 0) setNotice(`${replacedTitles.join('，')}を差し替えました．`)
      setImportCount((count) => count + 1)
    })
  }

  const handleReplaceCancelled = () => {
    setDialog(null)
    setImportCount((count) => count + 1)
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

  const handleRename = (record: ScoreRecord, title: string) => {
    setDialog(null)
    startMessages()
    runTask(async () => {
      try {
        await renameScore(record.id, title)
        setNotice(`曲名を「${title}」に変更しました．`)
      } catch (error: unknown) {
        if (!(error instanceof AppError)) throw error
        console.error(error)
        setErrors([error.message])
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
        if (!(error instanceof AppError)) throw error
        console.error(error)
        setErrors([error.message])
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
        if (!(error instanceof AppError)) throw error
        console.error(error)
        setErrors([error.message])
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
        <FileInputButton
          className="home-screen__add-button"
          accept={ACCEPT_ANY_SCORE_FILE}
          inputLabel="追加する楽譜のファイル"
          isMultiple
          isDisabled={isBusy}
          testId="add-score-button"
          onFilesSelected={handleAddFiles}
        >
          楽譜を追加
        </FileInputButton>
      </header>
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
      {dialog?.kind === 'replace' && (
        <ConfirmDialog
          title="ファイルの差し替え"
          testId="replace-confirm-dialog"
          confirmLabel="差し替える"
          cancelLabel="差し替えない"
          onConfirm={() => handleReplaceConfirmed(dialog.items)}
          onCancel={handleReplaceCancelled}
        >
          <p className="home-dialog__message">
            次の曲には，同じ種類のファイルが既にあります．選んだファイルに差し替えますか？
            （MusicXML を差し替えると，その曲のループの範囲は消えます）
          </p>
          <ul className="home-dialog__list">
            {dialog.items.map((item) => (
              <li key={`${item.scoreId}:${item.kind}`}>
                「{item.title}」の {SCORE_FILE_KIND_LABELS[item.kind]} → {item.file.name}
              </li>
            ))}
          </ul>
        </ConfirmDialog>
      )}
    </main>
  )
}

/** 取り込みの結果の知らせ．何も取り込まなかったときは null */
function addedNoticeOf(createdCount: number, filledCount: number): string | null {
  const parts = [
    ...(createdCount > 0 ? [`${createdCount} 曲を追加しました．`] : []),
    ...(filledCount > 0 ? [`${filledCount} つのファイルを，同じ名前の曲に加えました．`] : []),
  ]
  return parts.length > 0 ? parts.join('') : null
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
