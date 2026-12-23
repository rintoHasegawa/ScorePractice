// 練習モードの落ちる音符の領域（表示が「落ちる音符」「半々」のとき）．再生エンジン（src/features/playback/）の
// 再生位置と設定を，落ちる音符の表示（src/features/piano-roll/）につなぐ．ドラッグ・ホイールで動かすときの一時停止と，
// 移り先の小節の頭への移動を再生エンジンに頼む（SPEC_01「落ちる音符の表示」）．
import { useMemo } from 'react'
import type { LoopRange } from '../../domain/loop-range.ts'
import { keyboardRangeOf } from '../../domain/piano-keyboard.ts'
import { pianoRollTimelineOf, rollPositionOfStep } from '../../domain/piano-roll.ts'
import type { RollFallSpeed } from '../../domain/piano-roll.ts'
import { audiblePartsOf } from '../../domain/practice-settings.ts'
import type { HandSelection } from '../../domain/practice-settings.ts'
import { DEFAULT_BPM } from '../../domain/playback-score.ts'
import type { PlaybackScore } from '../../domain/playback-score.ts'
import { effectiveBaseBpm } from '../../domain/tempo.ts'
import PianoRoll from '../../features/piano-roll/PianoRoll.tsx'
import { playbackEngine } from '../../features/playback/playback-engine.ts'
import type { PlaybackSnapshot } from '../../features/playback/playback-engine.ts'

interface PracticeRollPaneProps {
  /** 読み込んだ楽譜の再生用データ．読み込み中・読み込めなかったときは null */
  playbackScore: PlaybackScore | null
  /** ループの範囲．null ならループなし */
  loop: LoopRange | null
  /** 手の切り替え（鳴らさない側の帯は，自分が弾く側として描く） */
  hands: HandSelection
  /** メロディを鳴らす設定か（オフならメロディの帯を出さない） */
  isMelodyEnabled: boolean
  /** 基準テンポの上書き（4 分音符 / 分）．null なら楽譜のとおり（縦の縮尺を決めるのに使う） */
  baseBpmOverride: number | null
  /** 落ちる速さ（縦の縮尺を決めるのに使う） */
  fallSpeed: RollFallSpeed
  /** この楽譜の再生の様子 */
  playback: PlaybackSnapshot
  /** ドラッグ・ホイールで再生位置を移したときに呼ばれる（半々の表示で，楽譜をカーソルの位置までスクロールするため） */
  onSeek?: () => void
}

/** 楽譜を読み込むまで出す案内 */
const LOADING_MESSAGE = '楽譜を読み込んでいます…'

/** 落ちる音符の領域 */
function PracticeRollPane({
  playbackScore,
  loop,
  hands,
  isMelodyEnabled,
  baseBpmOverride,
  fallSpeed,
  playback,
  onSeek,
}: PracticeRollPaneProps) {
  // 描くたびに作り直さないよう，元の値が変わったときだけ作る（再生中は 1 フレームごとに読むため）
  const timeline = useMemo(
    () => (playbackScore === null ? null : pianoRollTimelineOf(playbackScore, loop)),
    [playbackScore, loop],
  )
  // 鍵盤の範囲は，ループの有無・メロディのオン・オフで変わらないよう曲全体の音域（メロディを含む）から決める
  const keyboardRange = useMemo(
    () => keyboardRangeOf(playbackScore?.notes.map((note) => note.midi) ?? []),
    [playbackScore],
  )
  // 縦の縮尺はループ中も曲全体の最初のテンポで決める（ループ用の再生用データの頭のテンポにしない）
  const baseBpm =
    playbackScore === null ? DEFAULT_BPM : effectiveBaseBpm(playbackScore.tempos, baseBpmOverride)
  const isLoaded = playbackScore !== null && playback.score === playbackScore
  const positionBeats =
    timeline === null || playbackScore === null || !isLoaded
      ? 0
      : rollPositionOfStep(timeline, playbackScore, playback.stepIndex)

  // 一時停止した直後は playback（描いたときの値）が古いことがあるため，どちらも再生エンジンの今の様子で判断する
  const handlePauseRequest = () => {
    const { score, state } = playbackEngine.getSnapshot()
    if (score !== playbackScore) return
    if (state === 'playing' || state === 'counting') playbackEngine.pause()
  }
  const handleSeekRequest = (stepIndex: number) => {
    const { score, state } = playbackEngine.getSnapshot()
    if (score === null || score !== playbackScore) return
    if (state !== 'stopped' && state !== 'paused') return
    playbackEngine.seek(stepIndex)
    onSeek?.()
  }

  return (
    <div className="practice-mode__roll">
      <PianoRoll
        timeline={timeline}
        keyboardRange={keyboardRange}
        positionBeats={positionBeats}
        baseBpm={baseBpm}
        fallSpeed={fallSpeed}
        isPlaying={playback.state === 'playing'}
        isRunning={playback.state === 'playing' || playback.state === 'counting'}
        getLivePositionBeats={playbackEngine.getPositionBeats}
        audibleHands={audiblePartsOf(hands, isMelodyEnabled)}
        canMovePosition={isLoaded && playback.state !== 'loading'}
        onPauseRequest={handlePauseRequest}
        onSeekRequest={handleSeekRequest}
        message={playbackScore === null ? LOADING_MESSAGE : null}
      />
    </div>
  )
}

export default PracticeRollPane
