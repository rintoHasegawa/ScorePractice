// 一覧の 1 曲の操作のダイアログ（行の右端のメニューボタンから開く）．曲名の変更，PDF・MusicXML の追加・差し替え，削除．
import { SCORE_FILE_KIND_LABELS } from '../../domain/score-file.ts'
import type { ScoreFileKind } from '../../domain/score-file.ts'
import { hasScoreFile } from '../../domain/score-library.ts'
import type { ScoreRecord } from '../../domain/score-library.ts'
import { ACCEPT_BY_KIND } from './file-accept.ts'
import FileInputButton from './FileInputButton.tsx'
import HomeDialog from './HomeDialog.tsx'

/** ファイルの追加・差し替えのボタンに添える説明 */
const REPLACE_NOTES: Readonly<Record<ScoreFileKind, string>> = {
  pdf: '今の PDF を，選んだファイルに入れ替えます',
  musicxml: '今の MusicXML を入れ替えます．この曲のループの範囲は消えます',
}

interface ScoreActionsDialogProps {
  record: ScoreRecord
  onRename: () => void
  /** ファイルの追加・差し替えでファイルが選ばれたときに呼ばれる（複数選ばれたときは最初の 1 つ） */
  onFileSelected: (kind: ScoreFileKind, file: File) => void
  onDelete: () => void
  onClose: () => void
}

/** 1 曲の操作のダイアログ */
function ScoreActionsDialog({
  record,
  onRename,
  onFileSelected,
  onDelete,
  onClose,
}: ScoreActionsDialogProps) {
  const fileButtonOf = (kind: ScoreFileKind) => {
    const label = SCORE_FILE_KIND_LABELS[kind]
    const hasKind = hasScoreFile(record, kind)
    const action = hasKind ? '差し替え' : '追加'
    const name = `${label} を${action}`
    return (
      <FileInputButton
        className="home-dialog__action"
        accept={ACCEPT_BY_KIND[kind]}
        inputLabel={`${label} の${action}に使うファイル`}
        testId={`score-action-${kind}`}
        onFilesSelected={(files) => {
          const [file] = files
          if (file !== undefined) onFileSelected(kind, file)
        }}
      >
        <span>{name}</span>
        {hasKind && <span className="home-dialog__action-note">{REPLACE_NOTES[kind]}</span>}
      </FileInputButton>
    )
  }

  return (
    <HomeDialog title={`「${record.title}」の操作`} testId="score-actions-dialog" onClose={onClose}>
      <div className="home-dialog__actions" data-score-id={record.id}>
        <button
          type="button"
          className="home-dialog__action"
          data-testid="score-action-rename"
          autoFocus
          onClick={onRename}
        >
          曲名を変更
        </button>
        {fileButtonOf('pdf')}
        {fileButtonOf('musicxml')}
        <button
          type="button"
          className="home-dialog__action home-dialog__action--danger"
          data-testid="score-action-delete"
          onClick={onDelete}
        >
          この曲を削除
        </button>
      </div>
      <div className="home-dialog__buttons">
        <button type="button" className="home-dialog__button" onClick={onClose}>
          やめる
        </button>
      </div>
    </HomeDialog>
  )
}

export default ScoreActionsDialog
