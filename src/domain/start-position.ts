// 再生を始める位置の計算（SPEC_01「再生を始める位置」）．タップされた楽譜上の小節を，再生位置（steps の添字）に直す．
import type { PlaybackScore } from './playback-score.ts'

/**
 * 楽譜上の小節（sourceIndex）の頭にあたる再生位置（PlaybackScore.steps の添字）．
 * 繰り返しで同じ小節を 2 度以上通る曲では，最初に通る位置にする．
 * その小節にカーソルの止まる位置が無いとき（表示されない音符だけの小節等）は，その後で最初に止まる位置にする．
 * 再生順にその小節が無い・その後に止まる位置が無いときは null．
 */
export function stepIndexOfSourceMeasure(score: PlaybackScore, sourceIndex: number): number | null {
  const measureIndex = score.measures.findIndex((measure) => measure.sourceIndex === sourceIndex)
  if (measureIndex < 0) return null
  const stepIndex = score.steps.findIndex((step) => step.measureIndex >= measureIndex)
  return stepIndex < 0 ? null : stepIndex
}
