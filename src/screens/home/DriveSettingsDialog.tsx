// Google ドライブとの同期の設定のダイアログ（SPEC_01「ホーム画面 > ドライブと同期」）．OAuth クライアント ID と，
// 楽譜のフォルダ（URL でも ID でもよい）を入力させ，確かめて（checkDriveSyncSettingsInput）正しければ知らせる．
// クライアント ID がアプリに組み込まれているときは，フォルダだけを入力させる．
import { useState } from 'react'
import type { FormEvent } from 'react'
import { checkDriveSyncSettingsInput } from '../../domain/drive-sync.ts'
import type { DriveSyncSettings } from '../../domain/drive-sync.ts'
import HomeDialog from './HomeDialog.tsx'

interface DriveSettingsDialogProps {
  /** 今の設定（まだ設定していなければ null） */
  current: DriveSyncSettings | null
  /** アプリに組み込まれたクライアント ID（あれば入力欄を出さずにこれを使う．無ければ null） */
  embeddedClientId: string | null
  /** 保存のボタンの文言（「ドライブと同期」から開いたときは「保存して同期」） */
  submitLabel: string
  /** 正しい設定で保存のボタンが押されたときに呼ばれる（ボタンを押した操作の中で呼ぶ） */
  onSave: (settings: DriveSyncSettings) => void
  onCancel: () => void
}

/** Google ドライブとの同期の設定のダイアログ */
function DriveSettingsDialog({
  current,
  embeddedClientId,
  submitLabel,
  onSave,
  onCancel,
}: DriveSettingsDialogProps) {
  const [clientIdInput, setClientIdInput] = useState(current?.clientId ?? '')
  const [folderInput, setFolderInput] = useState(current?.folderId ?? '')
  const [clientIdMessage, setClientIdMessage] = useState<string | null>(null)
  const [folderMessage, setFolderMessage] = useState<string | null>(null)

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const check = checkDriveSyncSettingsInput(embeddedClientId ?? clientIdInput, folderInput)
    if (!check.isValid) {
      setClientIdMessage(check.clientIdMessage)
      setFolderMessage(check.folderMessage)
      return
    }
    onSave(check.settings)
  }

  return (
    <HomeDialog title="ドライブの設定" testId="drive-settings-dialog" onClose={onCancel}>
      <form onSubmit={handleSubmit} noValidate>
        <p className="home-dialog__message">
          Google ドライブの楽譜のフォルダ（直下に ScorePractice.txt
          を置いたもの）から，楽譜を取り込みます． 設定はこの端末にだけ保存します．
        </p>
        {embeddedClientId === null && (
          <>
            <label className="home-dialog__field">
              <span>OAuth クライアント ID</span>
              <input
                className="home-dialog__input"
                type="text"
                value={clientIdInput}
                placeholder="例: 000000000000-xxxx.apps.googleusercontent.com"
                autoComplete="off"
                spellCheck={false}
                aria-label="OAuth クライアント ID"
                aria-invalid={clientIdMessage !== null}
                data-testid="drive-settings-client-id"
                autoFocus
                onChange={(event) => {
                  setClientIdInput(event.currentTarget.value)
                  setClientIdMessage(null)
                }}
              />
            </label>
            {clientIdMessage !== null && (
              <p
                className="home-dialog__field-error"
                role="alert"
                data-testid="drive-settings-client-id-error"
              >
                {clientIdMessage}
              </p>
            )}
          </>
        )}
        <label className="home-dialog__field">
          <span>楽譜のフォルダ（URL か ID）</span>
          <input
            className="home-dialog__input"
            type="text"
            value={folderInput}
            placeholder="例: https://drive.google.com/drive/folders/xxxxxxxxxx"
            autoComplete="off"
            spellCheck={false}
            aria-label="楽譜のフォルダ"
            aria-invalid={folderMessage !== null}
            data-testid="drive-settings-folder"
            autoFocus={embeddedClientId !== null}
            onChange={(event) => {
              setFolderInput(event.currentTarget.value)
              setFolderMessage(null)
            }}
          />
        </label>
        {folderMessage !== null && (
          <p
            className="home-dialog__field-error"
            role="alert"
            data-testid="drive-settings-folder-error"
          >
            {folderMessage}
          </p>
        )}
        <div className="home-dialog__buttons">
          <button
            type="button"
            className="home-dialog__button"
            data-testid="drive-settings-cancel"
            onClick={onCancel}
          >
            やめる
          </button>
          <button
            type="submit"
            className="home-dialog__button home-dialog__button--primary"
            data-testid="drive-settings-save"
          >
            {submitLabel}
          </button>
        </div>
      </form>
    </HomeDialog>
  )
}

export default DriveSettingsDialog
