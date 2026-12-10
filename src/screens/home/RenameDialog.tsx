// 曲名の変更のダイアログ．入力した曲名を確かめ（checkScoreTitle），正しければ知らせる．
import { useState } from 'react'
import type { FormEvent } from 'react'
import { checkScoreTitle } from '../../domain/score-library.ts'
import HomeDialog from './HomeDialog.tsx'

interface RenameDialogProps {
  /** 今の曲名 */
  currentTitle: string
  /** 正しい曲名（前後の空白を除いたもの）で「変更する」が押されたときに呼ばれる */
  onRename: (title: string) => void
  onCancel: () => void
}

/** 曲名の変更のダイアログ */
function RenameDialog({ currentTitle, onRename, onCancel }: RenameDialogProps) {
  const [input, setInput] = useState(currentTitle)
  const [message, setMessage] = useState<string | null>(null)

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const check = checkScoreTitle(input)
    if (!check.isValid) {
      setMessage(check.message)
      return
    }
    onRename(check.title)
  }

  return (
    <HomeDialog title="曲名の変更" testId="rename-dialog" onClose={onCancel}>
      <form onSubmit={handleSubmit} noValidate>
        <label className="home-dialog__field">
          <span>新しい曲名</span>
          <input
            className="home-dialog__input"
            type="text"
            value={input}
            aria-label="新しい曲名"
            aria-invalid={message !== null}
            autoFocus
            onChange={(event) => {
              setInput(event.currentTarget.value)
              setMessage(null)
            }}
          />
        </label>
        {message !== null && (
          <p className="home-dialog__field-error" role="alert">
            {message}
          </p>
        )}
        <div className="home-dialog__buttons">
          <button type="button" className="home-dialog__button" onClick={onCancel}>
            やめる
          </button>
          <button type="submit" className="home-dialog__button home-dialog__button--primary">
            変更する
          </button>
        </div>
      </form>
    </HomeDialog>
  )
}

export default RenameDialog
