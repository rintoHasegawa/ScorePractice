// メトロノームとカウントの拍の位置（SPEC_01「メトロノームとカウント」）．小節の拍子から，クリック音を鳴らす位置を求める純粋な関数．
// 位置は拍数（4 分音符 = 1）で持つ．6/8 拍子は 8 分音符ごとに 6 回，3/4 拍子は 4 分音符ごとに 3 回鳴らす．
import { BEATS_PER_WHOLE_NOTE, BEAT_EPSILON } from './beats.ts'
import type { MeasureInfo } from './playback-score.ts'

/** クリック音 1 つ */
export interface MetronomeClick {
  /** 鳴らす位置（再生順での曲頭からの拍数） */
  time: number
  /** 小節の 1 拍目か（音を変える） */
  isDownbeat: boolean
}

/** カウント（再生を始める前の 1 小節分のクリック音）の並び */
export interface CountInPattern {
  /** クリック音．offset はカウントの頭からの拍数（4 分音符 = 1） */
  clicks: { offset: number; isDownbeat: boolean }[]
  /** カウントの長さ（拍数．4 分音符 = 1）．カウントの頭からこの長さの後に再生を始める */
  duration: number
}

/** 拍子の分子・分母として正しい値か（正の整数） */
function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value > 0
}

/** 拍子が正しいか（分子・分母とも正の整数）を確かめる */
function assertTimeSignature(measure: Pick<MeasureInfo, 'beatsPerMeasure' | 'beatUnit'>): void {
  if (!isPositiveInteger(measure.beatsPerMeasure)) {
    throw new Error(`拍子の分子が不正です: ${measure.beatsPerMeasure}`)
  }
  assertBeatUnit(measure.beatUnit)
}

/** 拍子の分母が正しいか（正の整数）を確かめる */
function assertBeatUnit(beatUnit: number): void {
  if (!isPositiveInteger(beatUnit)) {
    throw new Error(`拍子の分母が不正です: ${beatUnit}`)
  }
}

/** 拍子が正しいか（分子・分母とも正の整数） */
export function hasValidTimeSignature(
  measure: Pick<MeasureInfo, 'beatsPerMeasure' | 'beatUnit'>,
): boolean {
  return isPositiveInteger(measure.beatsPerMeasure) && isPositiveInteger(measure.beatUnit)
}

/** 拍子の 1 拍の長さ（拍数．4 分音符 = 1．6/8 拍子なら 0.5） */
export function beatLengthOf(beatUnit: number): number {
  assertBeatUnit(beatUnit)
  return BEATS_PER_WHOLE_NOTE / beatUnit
}

/** 拍子どおりの 1 小節の長さ（拍数．4 分音符 = 1） */
export function nominalMeasureDuration(
  measure: Pick<MeasureInfo, 'beatsPerMeasure' | 'beatUnit'>,
): number {
  assertTimeSignature(measure)
  return measure.beatsPerMeasure * beatLengthOf(measure.beatUnit)
}

/** 弱起の小節か（楽譜の最初の小節で，拍子より短い） */
export function isPickupMeasure(measure: MeasureInfo): boolean {
  return (
    measure.sourceIndex === 0 && measure.duration < nominalMeasureDuration(measure) - BEAT_EPSILON
  )
}

/**
 * 1 つの小節で鳴らすクリック音．
 * - 通常の小節は，小節の頭から拍ごとに鳴らし，頭を 1 拍目とする
 * - 弱起の小節（楽譜の最初の短い小節）は，小節の終わりから数えて足りる分だけ鳴らす
 *   （例: 3/4 で 1 拍の弱起は，3 拍目として 1 回．1 拍目の音にはしない）
 * - 途中や最後の短い小節（弱起と組になる最後の小節等）は，小節の頭から入る分だけ鳴らす
 */
export function measureClicks(measure: MeasureInfo): MetronomeClick[] {
  const beatLength = beatLengthOf(measure.beatUnit)
  const end = measure.startTime + measure.duration
  const clicks: MetronomeClick[] = []
  if (isPickupMeasure(measure)) {
    const count = Math.floor(measure.duration / beatLength + BEAT_EPSILON)
    const firstBeat = measure.beatsPerMeasure - count
    for (let index = 0; index < count; index += 1) {
      clicks.push({
        time: end - (count - index) * beatLength,
        isDownbeat: firstBeat + index === 0,
      })
    }
    return clicks
  }
  // 拍子より長い小節（変換の誤り等）も，小節の中に入る分だけ鳴らす
  for (let index = 0; index * beatLength < measure.duration - BEAT_EPSILON; index += 1) {
    clicks.push({ time: measure.startTime + index * beatLength, isDownbeat: index === 0 })
  }
  return clicks
}

/** 再生順の小節すべてで鳴らすクリック音（位置の順） */
export function metronomeClicks(measures: readonly MeasureInfo[]): MetronomeClick[] {
  return measures.flatMap(measureClicks)
}

/**
 * カウントの並び．再生を始める位置の小節の拍子で，拍子どおりの 1 小節分を鳴らす
 * （小節の途中から始める場合も，弱起の小節から始める場合も，1 小節分を鳴らす）．
 * @param measure 再生を始める位置の小節
 */
export function countInPattern(
  measure: Pick<MeasureInfo, 'beatsPerMeasure' | 'beatUnit'>,
): CountInPattern {
  const beatLength = beatLengthOf(measure.beatUnit)
  const duration = nominalMeasureDuration(measure)
  const clicks = Array.from({ length: measure.beatsPerMeasure }, (_, index) => ({
    offset: index * beatLength,
    isDownbeat: index === 0,
  }))
  return { clicks, duration }
}
