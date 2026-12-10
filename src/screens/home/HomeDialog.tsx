// ホーム画面のダイアログの枠（曲ごとの操作・曲名の変更・削除や差し替えの確認）．画面全体を暗くした上に，
// 中央に小さな画面を重ねる．外側を押す・Esc キーで閉じる（作りは練習モードの設定画面と同じ）．
import { useEffect, useEffectEvent, useId } from 'react'
import type { ReactNode } from 'react'
import './HomeDialog.css'

interface HomeDialogProps {
  /** ダイアログの見出し */
  title: string
  /** e2e のテストがダイアログを特定するための data-testid */
  testId: string
  /** 閉じる操作（外側を押す・Esc キー）で呼ばれる */
  onClose: () => void
  children: ReactNode
}

/** ホーム画面のダイアログの枠 */
function HomeDialog({ title, testId, onClose, children }: HomeDialogProps) {
  const titleId = useId()
  const handleEscape = useEffectEvent(() => onClose())

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') handleEscape()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  return (
    <div
      className="home-dialog__backdrop"
      onClick={(event) => {
        // 画面の外側（暗くした部分）を押したら閉じる
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="home-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid={testId}
      >
        <h2 id={titleId} className="home-dialog__title">
          {title}
        </h2>
        {children}
      </div>
    </div>
  )
}

export default HomeDialog
