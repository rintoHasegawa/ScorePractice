// アプリ全体の最上位コンポーネント．ホーム画面と楽譜画面を切り替える．
// 画面は 2 つだけのため，ルーティングのライブラリは使わず，Android の「戻る」には History API で対応する．
// ホーム画面（ライブラリの一覧）で選ばれた曲を，保存先から読み出して楽譜画面に渡す．
import { useEffect, useState } from 'react'
import type { OpenedScore } from './domain/score-file.ts'
import type { ScoreRecord } from './domain/score-library.ts'
import type { AppSettings, ScoreSettings } from './domain/score-settings.ts'
import { loadAppSettings, loadScore } from './features/library/score-library-store.ts'
import AppErrorBoundary from './screens/error/AppErrorBoundary.tsx'
import HomeScreen from './screens/home/HomeScreen.tsx'
import ScoreScreen from './screens/score/ScoreScreen.tsx'

/** 楽譜画面を表す履歴の状態（history.state に入れる） */
const SCORE_HISTORY_STATE = { screen: 'score' } as const

/** history.state が楽譜画面の履歴か */
function isScoreHistoryState(state: unknown): boolean {
  return (
    typeof state === 'object' &&
    state !== null &&
    'screen' in state &&
    state.screen === SCORE_HISTORY_STATE.screen
  )
}

/** 開いている曲（保存先から読み出したもの） */
interface OpenedLibraryScore {
  scoreId: string
  score: OpenedScore
  /** 開いたときの曲ごとの設定 */
  settings: ScoreSettings
  /** 開いたときのアプリ全体の設定 */
  appSettings: AppSettings
}

interface ScreenState {
  /** 開いている曲．ホーム画面に戻ったら null（次に開くときは保存先から読み直す） */
  opened: OpenedLibraryScore | null
  /** 楽譜画面を表示しているか */
  isScoreShown: boolean
}

/** アプリ全体 */
function App() {
  const [screen, setScreen] = useState<ScreenState>({ opened: null, isScoreShown: false })

  useEffect(() => {
    // 楽譜画面のまま再読み込みされると開いていた曲（メモリ上）は失われるため，履歴をホーム画面に戻す
    // （曲はライブラリに保存してあるため，一覧から開き直せる）
    if (isScoreHistoryState(window.history.state)) {
      window.history.replaceState(null, '')
    }
    const handlePopState = (event: PopStateEvent) => {
      const isScoreEntry = isScoreHistoryState(event.state)
      setScreen((prev) =>
        isScoreEntry && prev.opened !== null
          ? { ...prev, isScoreShown: true }
          : // ホーム画面に戻ったら開いていた曲を手放す（設定は楽譜画面を離れるときに保存済み）
            { opened: null, isScoreShown: false },
      )
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  /**
   * 一覧で選ばれた曲を，保存先から読み出して楽譜画面に移る．
   * 読み出せなかったときは AppError を投げる（ホーム画面がメッセージを出し，ホーム画面にとどまる）
   */
  const openScore = async (record: ScoreRecord): Promise<void> => {
    const [loaded, appSettings] = await Promise.all([loadScore(record.id), loadAppSettings()])
    // 楽譜画面の履歴を積むことで，Android の「戻る」でホーム画面に戻れるようにする
    window.history.pushState(SCORE_HISTORY_STATE, '')
    setScreen({
      opened: {
        scoreId: loaded.record.id,
        score: { title: loaded.record.title, pdf: loaded.pdf, musicXml: loaded.musicXml },
        settings: loaded.record.settings,
        appSettings,
      },
      isScoreShown: true,
    })
  }

  // 画面の戻るボタンも履歴を戻す．popstate を経由させ，Android の「戻る」と同じ流れにする
  const goBack = () => window.history.back()

  // エラー表示は押した直後に子を描き直すため，popstate を待たずに先にホーム画面へ切り替える
  // （待つと，楽譜画面が作り直されて一瞬見え，また例外を出すとエラー表示に戻ってしまう）．
  // 履歴は従来どおり戻し，後から届く popstate でもホーム画面のままになる
  const returnHome = () => {
    if (!screen.isScoreShown) return
    setScreen({ opened: null, isScoreShown: false })
    goBack()
  }

  const opened = screen.opened
  return (
    <AppErrorBoundary onReturnHome={returnHome}>
      {screen.isScoreShown && opened !== null ? (
        <ScoreScreen
          key={opened.scoreId}
          scoreId={opened.scoreId}
          score={opened.score}
          initialSettings={opened.settings}
          initialAppSettings={opened.appSettings}
          onBack={goBack}
        />
      ) : (
        <HomeScreen onOpenScore={openScore} />
      )}
    </AppErrorBoundary>
  )
}

export default App
