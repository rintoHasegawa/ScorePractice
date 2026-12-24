// 練習モード（MusicXML の表示と再生）．楽譜を表示部品（src/features/notation/）で描き，取り出した再生用データを
// 再生エンジン（src/features/playback/）に渡す．再生位置を受け取って楽譜のカーソルを動かし，自動スクロールを切り替える．
// タップされた小節へ再生位置を移す（再生中・カウント中なら，その小節から続けて再生する．ループの設定中は，ループの開始・終了の指定として扱う）．
// 再生の設定（手・テンポ・メトロノーム・コード・メロディ・ループ）とカウントのオン・オフを持ち，再生エンジンに渡す．
// 楽譜の大きさ（小・中・大）を持ち，変えたら楽譜を描き直す．落ちる音符の落ちる速さを持ち，落ちる音符の表示に渡す．
// 読み込めなかったときは理由を表示する（スタイルは PracticeMode.css）．
import { useEffect, useMemo, useState } from 'react'
import type { AppError } from '../../domain/app-error.ts'
import { hasPlayableChords } from '../../domain/chords.ts'
import {
  IDLE_LOOP_SELECTION,
  START_LOOP_SELECTION,
  isInLoopRange,
  isSameLoopRange,
  loopRangeOf,
  selectLoopMeasure,
} from '../../domain/loop-range.ts'
import type { LoopRange, LoopSelection } from '../../domain/loop-range.ts'
import { hasMelody, melodyNoteCountOf } from '../../domain/melody.ts'
import type { RollFallSpeed } from '../../domain/piano-roll.ts'
import {
  DEFAULT_IS_COUNT_IN_ENABLED,
  DEFAULT_PRACTICE_SETTINGS,
  isChordsEnabledIn,
  isMelodyEnabledIn,
} from '../../domain/practice-settings.ts'
import type { HandSelection, PracticeSettings } from '../../domain/practice-settings.ts'
import {
  isNotationVisible,
  isPianoRollVisible,
  practiceViewOf,
} from '../../domain/practice-view.ts'
import type { PracticeView } from '../../domain/practice-view.ts'
import type { PlaybackScore } from '../../domain/playback-score.ts'
import {
  DEFAULT_APP_SETTINGS,
  NOTATION_SCALES,
  fitLoopToScore,
} from '../../domain/score-settings.ts'
import type { NotationSize } from '../../domain/score-settings.ts'
import { stepIndexOfSourceMeasure } from '../../domain/start-position.ts'
import {
  canStepTempoRate,
  displayedBpmAt,
  scoreBaseBpm,
  stepTempoRate,
  tempoRatePercent,
} from '../../domain/tempo.ts'
import type { TempoRateDirection } from '../../domain/tempo.ts'
import NotationViewer from '../../features/notation/NotationViewer.tsx'
import type { CursorRevealRequest } from '../../features/notation/NotationViewer.tsx'
import PlaybackPanel from '../../features/playback/PlaybackPanel.tsx'
import type { LoopButtonState } from '../../features/playback/PlaybackPanel.tsx'
import { playbackEngine } from '../../features/playback/playback-engine.ts'
import type { PlaybackSnapshot } from '../../features/playback/playback-engine.ts'
import { usePlayback } from '../../features/playback/use-playback.ts'
import PracticeRollPane from './PracticeRollPane.tsx'
import PracticeSettingsDialog from './PracticeSettingsDialog.tsx'
import './PracticeMode.css'

interface PracticeModeProps {
  /** 表示・再生する MusicXML */
  musicXmlFile: File
  /** 再生の設定の初期値（開いたときだけ使う．省略なら両手・100%・楽譜のとおりのテンポ） */
  initialSettings?: PracticeSettings
  /** 再生の設定を変えたときに呼ばれる（曲ごとに保存する）．保存されていたループの範囲が楽譜に合わず消したときも呼ばれる */
  onSettingsChange?: (settings: PracticeSettings) => void
  /** カウントを鳴らすかの初期値（アプリ全体の設定．開いたときだけ使う．省略ならオン） */
  initialCountInEnabled?: boolean
  /** カウントのオン・オフを変えたときに呼ばれる（アプリ全体の設定として保存する） */
  onCountInChange?: (isEnabled: boolean) => void
  /** 楽譜の大きさの初期値（アプリ全体の設定．開いたときだけ使う．省略なら中） */
  initialNotationSize?: NotationSize
  /** 楽譜の大きさを変えたときに呼ばれる（アプリ全体の設定として保存する） */
  onNotationSizeChange?: (size: NotationSize) => void
  /** 落ちる速さの初期値（アプリ全体の設定．開いたときだけ使う．省略なら標準） */
  initialRollFallSpeed?: RollFallSpeed
  /** 落ちる速さを変えたときに呼ばれる（アプリ全体の設定として保存する） */
  onRollFallSpeedChange?: (speed: RollFallSpeed) => void
}

/** ループの設定中に出す案内 */
const LOOP_GUIDE_TEXTS: Record<Exclude<LoopSelection['phase'], 'idle'>, string> = {
  'selecting-start': '開始の小節をタップ',
  'selecting-end': '終了の小節をタップ',
}

/** 楽譜の読み込みの状態 */
type NotationState =
  | { status: 'loading' }
  | { status: 'loaded'; playbackScore: PlaybackScore }
  | { status: 'failed'; error: AppError }

interface LoadedState {
  file: File
  state: NotationState
}

/** 再生エンジンがこの楽譜をまだ読み込んでいないときに見せる様子 */
const NOT_LOADED_PLAYBACK: PlaybackSnapshot = {
  score: null,
  state: 'stopped',
  stepIndex: 0,
  error: null,
}

/** 練習モードの中身 */
function PracticeMode({
  musicXmlFile,
  initialSettings = DEFAULT_PRACTICE_SETTINGS,
  onSettingsChange,
  initialCountInEnabled = DEFAULT_IS_COUNT_IN_ENABLED,
  onCountInChange,
  initialNotationSize = DEFAULT_APP_SETTINGS.notationSize,
  onNotationSizeChange,
  initialRollFallSpeed = DEFAULT_APP_SETTINGS.rollFallSpeed,
  onRollFallSpeedChange,
}: PracticeModeProps) {
  const [loaded, setLoaded] = useState<LoadedState | null>(null)
  const [settings, setSettings] = useState<PracticeSettings>(initialSettings)
  const [isCountInEnabled, setIsCountInEnabled] = useState(initialCountInEnabled)
  const [notationSize, setNotationSize] = useState<NotationSize>(initialNotationSize)
  const [rollFallSpeed, setRollFallSpeed] = useState<RollFallSpeed>(initialRollFallSpeed)
  /** ループの設定の途中の様子（開始・終了の小節のタップ待ち） */
  const [loopSelection, setLoopSelection] = useState<LoopSelection>(IDLE_LOOP_SELECTION)
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  /** 再生位置に合わせて自動でスクロールするか（再生中に手でスクロールすると止める） */
  const [isFollowing, setIsFollowing] = useState(true)
  const [revealRequest, setRevealRequest] = useState<CursorRevealRequest | null>(null)
  // 想定していない例外（再生エンジンの誤り）は，描画中に投げ直して画面全体のエラー表示に回す
  const [unexpectedError, setUnexpectedError] = useState<unknown>(null)
  if (unexpectedError !== null) throw unexpectedError
  const engineSnapshot = usePlayback()
  // ファイルが変わった直後は，前のファイルの状態を見せない
  const notation: NotationState =
    loaded !== null && loaded.file === musicXmlFile ? loaded.state : { status: 'loading' }
  const playbackScore = notation.status === 'loaded' ? notation.playbackScore : null
  // 再生エンジンが別の楽譜（前に開いた楽譜等）の様子を持っている間は，この楽譜の様子として扱わない
  const playback =
    playbackScore !== null && engineSnapshot.score === playbackScore
      ? engineSnapshot
      : NOT_LOADED_PLAYBACK
  const view = practiceViewOf(settings)

  // 再生の設定を再生エンジンに渡す（再生中でもすぐ効く）
  useEffect(() => {
    playbackEngine.setHands(settings.hands)
  }, [settings.hands])
  useEffect(() => {
    playbackEngine.setTempo(settings.tempoRate, settings.baseBpmOverride)
  }, [settings.tempoRate, settings.baseBpmOverride])
  useEffect(() => {
    playbackEngine.setMetronomeEnabled(settings.metronome)
  }, [settings.metronome])
  const isChordsEnabled = isChordsEnabledIn(settings)
  useEffect(() => {
    playbackEngine.setChordsEnabled(isChordsEnabled)
  }, [isChordsEnabled])
  const isMelodyEnabled = isMelodyEnabledIn(settings)
  useEffect(() => {
    playbackEngine.setMelodyEnabled(isMelodyEnabled)
  }, [isMelodyEnabled])
  useEffect(() => {
    playbackEngine.setLoop(settings.loop)
  }, [settings.loop])
  useEffect(() => {
    playbackEngine.setCountInEnabled(isCountInEnabled)
  }, [isCountInEnabled])

  useEffect(() => {
    if (playbackScore === null) return
    playbackEngine.load(playbackScore)
    // 楽譜画面を離れるとき・別の楽譜を開くときは，音を止めて後片付けする
    return () => playbackEngine.unload()
  }, [playbackScore])

  const handleLoad = (playbackScore: PlaybackScore) => {
    setLoaded({ file: musicXmlFile, state: { status: 'loaded', playbackScore } })
    // 保存されていたループの範囲が楽譜の小節数を超えていたら（MusicXML が変わった等），ループなしにする
    const fittedLoop = fitLoopToScore(settings.loop, playbackScore)
    if (!isSameLoopRange(fittedLoop, settings.loop)) updateSettings({ loop: fittedLoop })
  }
  const handleError = (error: AppError) => {
    console.error(error)
    setLoaded({ file: musicXmlFile, state: { status: 'failed', error } })
  }

  /** 再生位置までスクロールし，自動スクロールを再開する */
  const followCursor = (isForced: boolean) => {
    setIsFollowing(true)
    setRevealRequest((prev) => ({ id: (prev?.id ?? 0) + 1, isForced }))
  }
  const handlePlayPause = () => {
    if (playback.state === 'playing' || playback.state === 'counting') {
      playbackEngine.pause()
      return
    }
    // ループの設定中に再生を押したら，設定を取りやめる（再生中の小節のタップは再生位置の移動に使うため）
    setLoopSelection(IDLE_LOOP_SELECTION)
    followCursor(false)
    playbackEngine.play().catch((error: unknown) => setUnexpectedError(error))
  }
  const handleStop = () => {
    playbackEngine.stop()
    followCursor(false)
  }
  const isPlaying = playback.state === 'playing' || playback.state === 'counting'

  const updateSettings = (change: Partial<PracticeSettings>) => {
    const next = { ...settings, ...change }
    setSettings(next)
    onSettingsChange?.(next)
  }
  const handleHandsChange = (hands: HandSelection) => updateSettings({ hands })
  const handleTempoStep = (direction: TempoRateDirection) =>
    updateSettings({ tempoRate: stepTempoRate(settings.tempoRate, direction) })
  const handleBaseBpmOverrideChange = (baseBpmOverride: number | null) =>
    updateSettings({ baseBpmOverride })
  const handleMetronomeToggle = () => updateSettings({ metronome: !settings.metronome })
  const handleChordsToggle = () => updateSettings({ chords: !isChordsEnabled })
  const handleMelodyToggle = () => updateSettings({ melody: !isMelodyEnabled })
  const handleCountInChange = (isEnabled: boolean) => {
    setIsCountInEnabled(isEnabled)
    onCountInChange?.(isEnabled)
  }
  /** 表示（楽譜／落ちる音符／半々）を変える．再生・再生位置・ループはそのまま．楽譜が見えなくなるならループの設定を取りやめる */
  const handleViewChange = (nextView: PracticeView) => {
    if (!isNotationVisible(nextView)) setLoopSelection(IDLE_LOOP_SELECTION)
    updateSettings({ view: nextView })
  }
  const handleNotationSizeChange = (size: NotationSize) => {
    if (size === notationSize) return
    setNotationSize(size)
    onNotationSizeChange?.(size)
  }
  const handleRollFallSpeedChange = (speed: RollFallSpeed) => {
    if (speed === rollFallSpeed) return
    setRollFallSpeed(speed)
    onRollFallSpeedChange?.(speed)
  }
  /**
   * ループのボタン: 設定中なら取りやめ，ループがあれば解除し，無ければ設定を始める（SPEC_01「区間ループ」）．
   * ループの操作は止めた状態で行うため，再生中なら一時停止する（解除のときは再生エンジンが一時停止する）
   */
  const handleLoopPress = () => {
    if (loopSelection.phase !== 'idle') {
      setLoopSelection(IDLE_LOOP_SELECTION)
      return
    }
    if (settings.loop !== null) {
      updateSettings({ loop: null })
      return
    }
    // 音源の読み込み中も止める（止めないと，設定中のまま読み込みの後に再生が始まる）
    if (isPlaying || playback.state === 'loading') playbackEngine.pause()
    // ループの範囲は楽譜の小節をタップして選ぶため，落ちる音符だけの表示なら半々の表示に切り替える
    if (!isNotationVisible(view)) updateSettings({ view: 'split' })
    setLoopSelection(START_LOOP_SELECTION)
  }
  /**
   * ループの設定中（止まっている間だけ）は開始・終了の小節の指定とし，それ以外はタップされた小節の頭
   * （最初に通る位置）へ再生位置を移す（ループ中は範囲の外の小節を無視する）．
   * 再生中・カウント中のタップでは，その小節から続けて再生し，自動スクロールを再開する（SPEC_01「再生を始める位置」）
   */
  const handleMeasureTap = (sourceIndex: number) => {
    if (playbackScore === null || playback.score !== playbackScore) return
    if (loopSelection.phase !== 'idle') {
      const result = selectLoopMeasure(loopSelection, sourceIndex)
      setLoopSelection(result.selection)
      if (result.range !== null) updateSettings({ loop: result.range })
      return
    }
    if (settings.loop !== null && !isInLoopRange(settings.loop, sourceIndex)) return
    const stepIndex = stepIndexOfSourceMeasure(playbackScore, sourceIndex)
    if (stepIndex === null) return
    playbackEngine.seek(stepIndex)
    if (isPlaying) followCursor(false)
  }

  // 色を付ける範囲（ループの範囲．設定中は選んだ開始の小節）．描くたびに作り直さないよう，元の値が変わったときだけ作る
  const highlightRange = useMemo((): LoopRange | null => {
    if (settings.loop !== null) return settings.loop
    if (loopSelection.phase === 'selecting-end') {
      return loopRangeOf(loopSelection.start, loopSelection.start)
    }
    return null
  }, [settings.loop, loopSelection])

  if (notation.status === 'failed') {
    return (
      <section
        className="score-screen__placeholder"
        aria-label="練習モード"
        data-testid="practice-mode"
        data-status="failed"
      >
        <p className="score-screen__error" role="alert">
          {notation.error.message}
        </p>
      </section>
    )
  }

  const hasSteps = playbackScore !== null && playbackScore.steps.length > 0
  const currentStep = hasSteps ? playbackScore.steps[playback.stepIndex] : undefined
  const displayedBpm =
    playbackScore === null
      ? null
      : displayedBpmAt(
          playbackScore.tempos,
          currentStep?.time ?? 0,
          settings.tempoRate,
          settings.baseBpmOverride,
        )
  const baseBpm = playbackScore === null ? null : scoreBaseBpm(playbackScore.tempos)
  const hasChords = playbackScore !== null && hasPlayableChords(playbackScore)
  const hasMelodyPart = playbackScore !== null && hasMelody(playbackScore)
  const loopButtonState: LoopButtonState =
    loopSelection.phase !== 'idle' ? 'selecting' : settings.loop !== null ? 'on' : 'off'
  return (
    <section
      className={view === 'score' ? 'practice-mode' : `practice-mode practice-mode--${view}`}
      aria-label="練習モード"
      aria-busy={notation.status === 'loading'}
      data-testid="practice-mode"
      data-status={notation.status}
      // e2e のテストが表示（score・roll・split）を確かめるための値
      data-view={view}
      // e2e のテストが再生用データの概要を確かめるための値（読み込み前は出さない）
      data-measure-count={playbackScore?.measures.length}
      data-step-count={playbackScore?.steps.length}
      data-note-count={playbackScore?.notes.length}
      data-measure-order={playbackScore?.measures.map((measure) => measure.sourceIndex).join(',')}
      // e2e のテストが再生の様子を確かめるための値（再生状態・steps の添字・再生順の小節の添字・楽譜上の小節の番号）
      data-playback-state={playback.state}
      data-step-index={playbackScore === null ? undefined : playback.stepIndex}
      data-measure-index={currentStep?.measureIndex}
      data-source-measure={
        currentStep === undefined
          ? undefined
          : playbackScore?.measures[currentStep.measureIndex]?.sourceIndex
      }
      data-following={isFollowing}
      // e2e のテストが再生の設定を確かめるための値（手・テンポの割合・表示中のテンポ・楽譜の基準テンポ・基準テンポの上書き）
      data-hands={settings.hands}
      data-tempo-rate={settings.tempoRate}
      data-displayed-bpm={displayedBpm ?? undefined}
      data-score-base-bpm={baseBpm ?? undefined}
      data-base-bpm-override={settings.baseBpmOverride ?? undefined}
      // e2e のテストがループ・メトロノーム・カウントの設定を確かめるための値
      // （ループの設定の段階: idle・selecting-start・selecting-end．範囲が無ければ data-loop-start/end は出さない）
      data-loop-phase={loopSelection.phase}
      data-loop-selection-start={
        loopSelection.phase === 'selecting-end' ? loopSelection.start : undefined
      }
      data-loop-start={settings.loop?.start}
      data-loop-end={settings.loop?.end}
      data-metronome={settings.metronome}
      // e2e のテストがコードの設定を確かめるための値（コードを鳴らす設定か・楽譜に鳴らせるコード名があるか．後者は読み込み前は出さない）
      data-chords={isChordsEnabled}
      data-has-chords={playbackScore === null ? undefined : hasChords}
      // e2e のテストがメロディの設定を確かめるための値（メロディを鳴らす設定か・楽譜にメロディの音があるか・メロディの音の数．
      // 後の 2 つは読み込み前は出さない）
      data-melody={isMelodyEnabled}
      data-has-melody={playbackScore === null ? undefined : hasMelodyPart}
      data-melody-note-count={playbackScore === null ? undefined : melodyNoteCountOf(playbackScore)}
      data-count-in={isCountInEnabled}
      // e2e のテストが楽譜の大きさを確かめるための値（small・medium・large）
      data-notation-size={notationSize}
      // e2e のテストが落ちる速さを確かめるための値（fast・standard・slow・very-slow）
      data-roll-fall-speed={rollFallSpeed}
    >
      <div className="practice-mode__score">
        <NotationViewer
          file={musicXmlFile}
          scale={NOTATION_SCALES[notationSize]}
          onLoad={handleLoad}
          onError={handleError}
          cursorStepIndex={hasSteps ? playback.stepIndex : null}
          isAutoScrollEnabled={isFollowing && isPlaying}
          onUserScroll={() => setIsFollowing(false)}
          cursorRevealRequest={revealRequest}
          onMeasureTap={handleMeasureTap}
          highlightRange={highlightRange}
        />
        {loopSelection.phase !== 'idle' && (
          <p className="practice-mode__loop-guide" role="status" data-testid="loop-guide">
            {LOOP_GUIDE_TEXTS[loopSelection.phase]}
          </p>
        )}
        {notation.status === 'loading' && (
          <p className="practice-mode__loading">楽譜を読み込んでいます…</p>
        )}
        {!isFollowing && (
          <button
            type="button"
            className="practice-mode__follow-button"
            onClick={() => followCursor(true)}
          >
            再生位置へ
          </button>
        )}
      </div>
      {isPianoRollVisible(view) && (
        <PracticeRollPane
          playbackScore={playbackScore}
          loop={settings.loop}
          hands={settings.hands}
          isMelodyEnabled={isMelodyEnabled}
          baseBpmOverride={settings.baseBpmOverride}
          fallSpeed={rollFallSpeed}
          playback={playback}
          onSeek={() => followCursor(false)}
        />
      )}
      <PlaybackPanel
        playback={playback}
        isDisabled={!hasSteps}
        onPlayPause={handlePlayPause}
        onStop={handleStop}
        hands={settings.hands}
        onHandsChange={handleHandsChange}
        tempo={{
          percent: tempoRatePercent(settings.tempoRate),
          bpm: displayedBpm,
          canSlowDown: canStepTempoRate(settings.tempoRate, -1),
          canSpeedUp: canStepTempoRate(settings.tempoRate, 1),
        }}
        onTempoStep={handleTempoStep}
        loopState={loopButtonState}
        onLoopPress={handleLoopPress}
        isMetronomeEnabled={settings.metronome}
        onMetronomeToggle={handleMetronomeToggle}
        isChordsEnabled={isChordsEnabled}
        canUseChords={hasChords && hasSteps}
        onChordsToggle={handleChordsToggle}
        isMelodyEnabled={isMelodyEnabled}
        canUseMelody={hasMelodyPart && hasSteps}
        onMelodyToggle={handleMelodyToggle}
        onOpenSettings={() => setIsSettingsOpen(true)}
      />
      {isSettingsOpen && baseBpm !== null && (
        <PracticeSettingsDialog
          scoreBaseBpm={baseBpm}
          baseBpmOverride={settings.baseBpmOverride}
          onBaseBpmOverrideChange={handleBaseBpmOverrideChange}
          isCountInEnabled={isCountInEnabled}
          onCountInChange={handleCountInChange}
          notationSize={notationSize}
          onNotationSizeChange={handleNotationSizeChange}
          rollFallSpeed={rollFallSpeed}
          onRollFallSpeedChange={handleRollFallSpeedChange}
          view={view}
          onViewChange={handleViewChange}
          onClose={() => setIsSettingsOpen(false)}
        />
      )}
    </section>
  )
}

export default PracticeMode
