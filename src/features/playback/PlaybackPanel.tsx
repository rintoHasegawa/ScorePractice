// 再生パネル（練習モードの画面の下に固定で置く）．再生／一時停止と停止，手の切り替え，テンポの変更，
// ループ・メトロノーム・コード・メロディ・その他の設定を開くボタンを並べ，音源の読み込みの失敗を表示する（並べ方は PlaybackPanel.css）．
import { HAND_SELECTIONS } from '../../domain/practice-settings.ts'
import type { HandSelection } from '../../domain/practice-settings.ts'
import type { TempoRateDirection } from '../../domain/tempo.ts'
import type { PlaybackSnapshot } from './playback-engine.ts'
import './PlaybackPanel.css'

/**
 * ループのボタンの様子．
 * - off: ループなし（押すと設定を始める）
 * - selecting: 開始・終了の小節のタップを待っている（押すと取りやめる）
 * - on: ループが設定されている（押すと解除する）
 */
export type LoopButtonState = 'off' | 'selecting' | 'on'

/** テンポの表示とボタンの様子（計算は呼ぶ側が src/domain/tempo.ts で行う） */
export interface TempoDisplay {
  /** テンポの割合の百分率（整数．50〜100） */
  percent: number
  /** 今の再生位置で実際に鳴るテンポ（4 分音符 / 分．整数）．楽譜を読み込む前は null */
  bpm: number | null
  /** 遅くできるか（下限に達していないか） */
  canSlowDown: boolean
  /** 速くできるか（上限に達していないか） */
  canSpeedUp: boolean
}

interface PlaybackPanelProps {
  /** 再生エンジンの今の様子 */
  playback: PlaybackSnapshot
  /** 楽譜を読み込み終えていない等で，再生できないか */
  isDisabled: boolean
  /** 再生／一時停止のボタンが押されたときに呼ばれる */
  onPlayPause: () => void
  /** 停止のボタンが押されたときに呼ばれる */
  onStop: () => void
  /** 今の手の切り替え */
  hands: HandSelection
  /** 手の切り替えのボタンが押されたときに呼ばれる */
  onHandsChange: (hands: HandSelection) => void
  /** テンポの表示 */
  tempo: TempoDisplay
  /** テンポの「−」「＋」が押されたときに呼ばれる（-1 = 遅く，1 = 速く） */
  onTempoStep: (direction: TempoRateDirection) => void
  /** ループのボタンの様子 */
  loopState: LoopButtonState
  /** ループのボタンが押されたときに呼ばれる */
  onLoopPress: () => void
  /** メトロノームを鳴らしているか */
  isMetronomeEnabled: boolean
  /** メトロノームのボタンが押されたときに呼ばれる */
  onMetronomeToggle: () => void
  /** コード名のコードを鳴らしているか */
  isChordsEnabled: boolean
  /** コードのボタンを押せるか（楽譜に鳴らせるコード名が無ければ false） */
  canUseChords: boolean
  /** コードのボタンが押されたときに呼ばれる */
  onChordsToggle: () => void
  /** メロディ（ピアノ以外のパートの音）を鳴らしているか */
  isMelodyEnabled: boolean
  /** メロディのボタンを押せるか（楽譜にメロディの音が無ければ false） */
  canUseMelody: boolean
  /** メロディのボタンが押されたときに呼ばれる */
  onMelodyToggle: () => void
  /** 「その他の設定」が押されたときに呼ばれる */
  onOpenSettings: () => void
}

/** ループのボタンの下に出す文字（何が起きるかを示す） */
const LOOP_BUTTON_TEXTS: Record<LoopButtonState, string> = {
  off: 'ループ',
  selecting: 'やめる',
  on: '解除',
}

/** 手の切り替えのボタンの表示 */
const HAND_LABELS: Record<HandSelection, string> = {
  both: '両手',
  right: '右手',
  left: '左手',
  none: 'なし',
}

/** 再生／一時停止のボタンの表示（再生状態で変わる） */
function playButtonLabelOf(state: PlaybackSnapshot['state']): { icon: string; label: string } {
  switch (state) {
    case 'loading':
      return { icon: '…', label: '読み込み中' }
    case 'playing':
    case 'counting':
      return { icon: '❚❚', label: '一時停止' }
    case 'stopped':
    case 'paused':
      return { icon: '▶', label: '再生' }
  }
}

/** テンポの表示の文字（例: 80%（♩= 96）） */
function tempoTextOf(tempo: TempoDisplay): string {
  return tempo.bpm === null ? `${tempo.percent}%` : `${tempo.percent}%（♩= ${tempo.bpm}）`
}

/** 再生パネル */
function PlaybackPanel({
  playback,
  isDisabled,
  onPlayPause,
  onStop,
  hands,
  onHandsChange,
  tempo,
  onTempoStep,
  loopState,
  onLoopPress,
  isMetronomeEnabled,
  onMetronomeToggle,
  isChordsEnabled,
  canUseChords,
  onChordsToggle,
  isMelodyEnabled,
  canUseMelody,
  onMelodyToggle,
  onOpenSettings,
}: PlaybackPanelProps) {
  const playButton = playButtonLabelOf(playback.state)
  const isLoading = playback.state === 'loading'
  return (
    <div
      className="playback-panel"
      role="group"
      aria-label="再生パネル"
      data-testid="playback-panel"
      data-playback-state={playback.state}
    >
      <div className="playback-panel__transport">
        <button
          type="button"
          className="playback-panel__button playback-panel__button--primary"
          aria-label={playButton.label}
          aria-busy={isLoading}
          disabled={isDisabled || isLoading}
          onClick={onPlayPause}
        >
          <span className="playback-panel__icon" aria-hidden="true">
            {playButton.icon}
          </span>
          <span className="playback-panel__label">{playButton.label}</span>
        </button>
        <button
          type="button"
          className="playback-panel__button"
          aria-label="停止"
          disabled={isDisabled}
          onClick={onStop}
        >
          <span className="playback-panel__icon" aria-hidden="true">
            ■
          </span>
          <span className="playback-panel__label">停止</span>
        </button>
      </div>
      <div className="playback-panel__practice">
        <div
          className="playback-panel__segmented"
          role="group"
          aria-label="鳴らす手"
          data-testid="hand-selector"
        >
          {HAND_SELECTIONS.map((selection) => (
            <button
              key={selection}
              type="button"
              className="playback-panel__segment"
              aria-pressed={hands === selection}
              data-hands={selection}
              onClick={() => onHandsChange(selection)}
            >
              {HAND_LABELS[selection]}
            </button>
          ))}
        </div>
        <div className="playback-panel__tempo" role="group" aria-label="テンポ">
          <button
            type="button"
            className="playback-panel__step-button"
            aria-label="テンポを遅く"
            disabled={!tempo.canSlowDown}
            onClick={() => onTempoStep(-1)}
          >
            −
          </button>
          <output className="playback-panel__tempo-value" data-testid="tempo-display">
            {tempoTextOf(tempo)}
          </output>
          <button
            type="button"
            className="playback-panel__step-button"
            aria-label="テンポを速く"
            disabled={!tempo.canSpeedUp}
            onClick={() => onTempoStep(1)}
          >
            ＋
          </button>
        </div>
      </div>
      <div className="playback-panel__options">
        <button
          type="button"
          className="playback-panel__button playback-panel__toggle"
          aria-label="ループ"
          aria-pressed={loopState !== 'off'}
          data-testid="loop-button"
          data-loop-state={loopState}
          disabled={isDisabled}
          onClick={onLoopPress}
        >
          <span className="playback-panel__icon" aria-hidden="true">
            ⟲
          </span>
          <span className="playback-panel__label">{LOOP_BUTTON_TEXTS[loopState]}</span>
        </button>
        <button
          type="button"
          className="playback-panel__button playback-panel__toggle"
          aria-label="メトロノーム"
          aria-pressed={isMetronomeEnabled}
          data-testid="metronome-button"
          onClick={onMetronomeToggle}
        >
          <span className="playback-panel__icon" aria-hidden="true">
            ♩
          </span>
          <span className="playback-panel__label">メトロノーム</span>
        </button>
        <button
          type="button"
          className="playback-panel__button playback-panel__toggle"
          aria-label="コード"
          aria-pressed={isChordsEnabled}
          data-testid="chords-button"
          disabled={!canUseChords}
          onClick={onChordsToggle}
        >
          <span className="playback-panel__icon" aria-hidden="true">
            ♬
          </span>
          <span className="playback-panel__label">コード</span>
        </button>
        <button
          type="button"
          className="playback-panel__button playback-panel__toggle"
          aria-label="メロディ"
          aria-pressed={isMelodyEnabled}
          data-testid="melody-button"
          disabled={!canUseMelody}
          onClick={onMelodyToggle}
        >
          <span className="playback-panel__icon" aria-hidden="true">
            ♪
          </span>
          <span className="playback-panel__label">メロディ</span>
        </button>
        <button
          type="button"
          className="playback-panel__button"
          aria-label="その他の設定"
          aria-haspopup="dialog"
          disabled={isDisabled}
          onClick={onOpenSettings}
        >
          <span className="playback-panel__icon" aria-hidden="true">
            ⚙
          </span>
          <span className="playback-panel__label">設定</span>
        </button>
      </div>
      {playback.error !== null && (
        <p className="playback-panel__error" role="alert">
          {playback.error.message}
        </p>
      )}
    </div>
  )
}

export default PlaybackPanel
