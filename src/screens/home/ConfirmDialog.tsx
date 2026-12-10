// 確かめてから行う操作（楽譜の削除・ファイルの差し替え）の確認のダイアログ．
// ブラウザ標準の confirm() は使わず，アプリの中に出す（タブレットで押しやすい大きさにするため）．
import type { ReactNode } from 'react'
import HomeDialog from './HomeDialog.tsx'

interface ConfirmDialogProps {
  title: string
  testId: string
  /** 何を行うかの説明 */
  children: ReactNode
  /** 行うボタンの名前（例: 「削除する」） */
  confirmLabel: string
  /** 行わないボタンの名前（例: 「やめる」） */
  cancelLabel: string
  /** 行うボタンを危ない操作の色にするか（削除） */
  isDanger?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** 確認のダイアログ */
function ConfirmDialog({
  title,
  testId,
  children,
  confirmLabel,
  cancelLabel,
  isDanger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <HomeDialog title={title} testId={testId} onClose={onCancel}>
      {children}
      <div className="home-dialog__buttons">
        {/* 誤って押しても何も起きない側に，最初の入力の焦点を置く */}
        <button type="button" className="home-dialog__button" autoFocus onClick={onCancel}>
          {cancelLabel}
        </button>
        <button
          type="button"
          className={`home-dialog__button ${isDanger ? 'home-dialog__button--danger' : 'home-dialog__button--primary'}`}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </HomeDialog>
  )
}

export default ConfirmDialog
