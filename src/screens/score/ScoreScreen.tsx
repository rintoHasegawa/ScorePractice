// 楽譜画面．上部の共通部分（戻る・曲名・モードの切り替え）と，選んだモードの中身を表示する．
// 曲ごとの設定（モード・ページ・再生の設定）とアプリ全体の設定（カウント・楽譜の大きさ）を受け取って各モードに渡し，
// 変わったら保存する（SPEC_01「曲ごとに覚えておく設定」）．保存に失敗したらメッセージを出し，楽譜はそのまま使える．
import { useEffect, useRef, useState } from 'react'
import { AppError } from '../../domain/app-error.ts'
import type { PracticeSettings } from '../../domain/practice-settings.ts'
import { canUseMode, openingModeOf } from '../../domain/score-file.ts'
import type { OpenedScore, ScoreMode } from '../../domain/score-file.ts'
import { practiceSettingsOf } from '../../domain/score-settings.ts'
import type { RollFallSpeed } from '../../domain/piano-roll.ts'
import type { AppSettings, NotationSize, ScoreSettings } from '../../domain/score-settings.ts'
import { markScoreOpened, saveAppSettings } from '../../features/library/score-library-store.ts'
import { ScoreSettingsSaver } from '../../features/library/score-settings-saver.ts'
import { useScreenWakeLock } from '../../features/wake-lock/use-screen-wake-lock.ts'
import PracticeMode from './PracticeMode.tsx'
import ViewMode from './ViewMode.tsx'
import './ScoreScreen.css'

/** モードの切り替えボタンの表示名と，使えないときの説明 */
const MODE_OPTIONS: readonly { mode: ScoreMode; label: string; unavailableHint: string }[] = [
  { mode: 'view', label: '見るだけ', unavailableHint: 'この楽譜には PDF がありません' },
  { mode: 'practice', label: '練習', unavailableHint: 'この楽譜には MusicXML がありません' },
]

interface ScoreScreenProps {
  /** ライブラリでの曲の ID（設定の保存先） */
  scoreId: string
  score: OpenedScore
  /** 開いたときの曲ごとの設定（開いたときだけ使う） */
  initialSettings: ScoreSettings
  /** 開いたときのアプリ全体の設定（開いたときだけ使う） */
  initialAppSettings: AppSettings
  /** 戻るボタンが押されたときに呼ばれる */
  onBack: () => void
}

/** 楽譜画面 */
function ScoreScreen({
  scoreId,
  score,
  initialSettings,
  initialAppSettings,
  onBack,
}: ScoreScreenProps) {
  const [mode, setMode] = useState<ScoreMode>(() => openingModeOf(score, initialSettings.lastMode))
  /** 今の曲ごとの設定（モードを切り替えて部品を作り直すときの初期値に使う） */
  const [settings, setSettings] = useState<ScoreSettings>(initialSettings)
  const [appSettings, setAppSettings] = useState<AppSettings>(initialAppSettings)
  // 続けて変わった設定を前の変更に重ねるため，最新の値を描画を待たずに持つ
  const settingsRef = useRef(initialSettings)
  const appSettingsRef = useRef(initialAppSettings)
  const [storageError, setStorageError] = useState<string | null>(null)
  // 楽譜画面を開いている間は，画面を自動で消灯させない（練習中に画面が消えないように）
  const wakeLockStatus = useScreenWakeLock()
  const [saver] = useState(
    () =>
      new ScoreSettingsSaver(scoreId, (error: AppError) => {
        setStorageError(error.message)
      }),
  )

  const reportStorageError = (error: unknown) => {
    console.error(error)
    // 保存の失敗は score-library-store が AppError に包むため，それ以外は記録だけにとどめる
    if (error instanceof AppError) setStorageError(error.message)
  }

  // 開いた時刻を記録する（一覧の並び順）．画面を離れるとき・アプリが裏に回るときは，まだ書いていない設定を書く
  useEffect(() => {
    markScoreOpened(scoreId, Date.now()).catch(reportStorageError)
    const handleHidden = () => {
      if (document.visibilityState === 'hidden') saver.flush()
    }
    const handlePageHide = () => saver.flush()
    document.addEventListener('visibilitychange', handleHidden)
    window.addEventListener('pagehide', handlePageHide)
    return () => {
      document.removeEventListener('visibilitychange', handleHidden)
      window.removeEventListener('pagehide', handlePageHide)
      saver.flush()
    }
    // reportStorageError は state の更新だけを行うため，依存に含めない
  }, [scoreId, saver])

  const updateSettings = (change: Partial<ScoreSettings>) => {
    const next = { ...settingsRef.current, ...change }
    settingsRef.current = next
    setSettings(next)
    saver.schedule(next)
  }
  const updateAppSettings = (change: Partial<AppSettings>) => {
    const next = { ...appSettingsRef.current, ...change }
    appSettingsRef.current = next
    setAppSettings(next)
    saveAppSettings(next).catch(reportStorageError)
  }

  const changeMode = (next: ScoreMode) => {
    if (next === mode) return
    setMode(next)
    updateSettings({ lastMode: next })
  }

  return (
    <div className="score-screen" data-testid="score-screen" data-wake-lock={wakeLockStatus}>
      <header className="score-screen__header">
        <button type="button" className="score-screen__back-button" onClick={onBack}>
          ‹ 戻る
        </button>
        <h1 className="score-screen__title">{score.title}</h1>
        <div className="score-screen__modes" role="group" aria-label="モードの切り替え">
          {MODE_OPTIONS.map((option) => {
            const isAvailable = canUseMode(score, option.mode)
            return (
              <button
                key={option.mode}
                type="button"
                className="score-screen__mode-button"
                aria-pressed={mode === option.mode}
                disabled={!isAvailable}
                title={isAvailable ? undefined : option.unavailableHint}
                onClick={() => changeMode(option.mode)}
              >
                {option.label}
              </button>
            )
          })}
        </div>
      </header>
      {storageError !== null && (
        <div className="score-screen__storage-error" role="alert" data-testid="storage-error">
          <p className="score-screen__storage-error-text">{storageError}</p>
          <button
            type="button"
            className="score-screen__storage-error-dismiss"
            onClick={() => setStorageError(null)}
          >
            メッセージを閉じる
          </button>
        </div>
      )}
      <main className="score-screen__body" data-testid="score-body" data-mode={mode}>
        {mode === 'view' && score.pdf !== null && (
          <ViewMode
            pdfFile={score.pdf}
            initialPageNumber={settings.lastPdfPage}
            onPageChange={(lastPdfPage: number) => updateSettings({ lastPdfPage })}
          />
        )}
        {mode === 'practice' && score.musicXml !== null && (
          <PracticeMode
            musicXmlFile={score.musicXml}
            initialSettings={practiceSettingsOf(settings)}
            onSettingsChange={(practice: PracticeSettings) => updateSettings(practice)}
            initialCountInEnabled={appSettings.isCountInEnabled}
            onCountInChange={(isCountInEnabled: boolean) => updateAppSettings({ isCountInEnabled })}
            initialNotationSize={appSettings.notationSize}
            onNotationSizeChange={(notationSize: NotationSize) =>
              updateAppSettings({ notationSize })
            }
            initialRollFallSpeed={appSettings.rollFallSpeed}
            onRollFallSpeedChange={(rollFallSpeed: RollFallSpeed) =>
              updateAppSettings({ rollFallSpeed })
            }
          />
        )}
      </main>
    </div>
  )
}

export default ScoreScreen
