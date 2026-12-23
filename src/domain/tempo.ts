// テンポの変更の計算（SPEC_01「テンポ」）．テンポの割合（50%〜100%，5% 刻み）と，基準テンポの上書き．
// 割合は小数（0.5〜1.0）で持つが，刻みの足し引きは整数の百分率で行い，小数の誤差をためない．
import { tempoAt } from './playback-timeline.ts'
import { DEFAULT_BPM } from './playback-score.ts'
import type { TempoMark } from './playback-score.ts'

/** テンポの割合の下限（50%） */
export const MIN_TEMPO_RATE = 0.5
/** テンポの割合の上限（100% = 基準テンポ） */
export const MAX_TEMPO_RATE = 1
/** テンポの割合の刻み（5%） */
export const TEMPO_RATE_STEP = 0.05

/** 基準テンポの下限（4 分音符 / 分） */
export const MIN_BASE_BPM = 20
/** 基準テンポの上限（4 分音符 / 分） */
export const MAX_BASE_BPM = 300

/** 割合を百分率に直す倍率 */
const PERCENT = 100

/** テンポの割合を変える向き（1 = 速く，-1 = 遅く） */
export type TempoRateDirection = 1 | -1

/** テンポの割合を，下限・上限の中に収め，5% の刻みにそろえる */
export function normalizeTempoRate(rate: number): number {
  if (!Number.isFinite(rate)) throw new Error(`テンポの割合が不正です: ${rate}`)
  const stepPercent = Math.round(TEMPO_RATE_STEP * PERCENT)
  const minSteps = Math.round((MIN_TEMPO_RATE * PERCENT) / stepPercent)
  const maxSteps = Math.round((MAX_TEMPO_RATE * PERCENT) / stepPercent)
  const steps = Math.min(maxSteps, Math.max(minSteps, Math.round(rate / TEMPO_RATE_STEP)))
  // 整数の百分率を 100 で割って作るため，0.85 等が 0.8500000000000001 のような値にならない
  return (steps * stepPercent) / PERCENT
}

/** テンポの割合を 1 刻み（5%）変える．下限・上限で止まる */
export function stepTempoRate(rate: number, direction: TempoRateDirection): number {
  return normalizeTempoRate(normalizeTempoRate(rate) + direction * TEMPO_RATE_STEP)
}

/** テンポの割合をその向きにまだ変えられるか（下限・上限に達していないか） */
export function canStepTempoRate(rate: number, direction: TempoRateDirection): boolean {
  return stepTempoRate(rate, direction) !== normalizeTempoRate(rate)
}

/** テンポの割合の百分率（整数．0.8 → 80） */
export function tempoRatePercent(rate: number): number {
  return Math.round(rate * PERCENT)
}

/** 基準テンポを下限・上限の中に収め，整数に丸める */
export function clampBaseBpm(bpm: number): number {
  if (!Number.isFinite(bpm)) throw new Error(`基準テンポが不正です: ${bpm}`)
  return Math.min(MAX_BASE_BPM, Math.max(MIN_BASE_BPM, Math.round(bpm)))
}

/**
 * 楽譜に書かれたテンポを，再生に使うテンポにする．
 * 書かれていない（null）・0 以下・有限でないテンポは，書かれていないものとして DEFAULT_BPM にする（SPEC_01「テンポ」）
 * @param bpm 書かれたテンポ（4 分音符 / 分）
 */
export function writtenBpmOrDefault(bpm: number | null): number {
  if (bpm === null || !Number.isFinite(bpm) || bpm <= 0) return DEFAULT_BPM
  return bpm
}

/** MusicXML の拍の単位（<beat-unit>）の，4 分音符を 1 とした長さ */
const BEAT_UNIT_QUARTERS: ReadonlyMap<string, number> = new Map([
  ['long', 16],
  ['breve', 8],
  ['whole', 4],
  ['half', 2],
  ['quarter', 1],
  ['eighth', 1 / 2],
  ['16th', 1 / 4],
  ['32nd', 1 / 8],
  ['64th', 1 / 16],
])

/**
 * 楽譜に書かれた速度の数字（付点 4 分音符 = 60 等）を，4 分音符 / 分に直す．
 * @param beatUnit 拍の単位（MusicXML の <beat-unit>．'quarter' 等）
 * @param dotCount 拍の単位の付点の数
 * @param perMinute 1 分あたりの拍の数
 * @returns 4 分音符 / 分．知らない単位・0 以下・有限でない数字は null
 */
export function quarterBpmOf(beatUnit: string, dotCount: number, perMinute: number): number | null {
  const quarters = BEAT_UNIT_QUARTERS.get(beatUnit)
  if (quarters === undefined || !Number.isFinite(perMinute) || perMinute <= 0) return null
  // 付点 1 つで 1.5 倍，2 つで 1.75 倍になる
  return perMinute * quarters * (2 - 0.5 ** dotCount)
}

/** 楽譜に書かれた基準テンポ（曲の最初のテンポ．MusicXML に無ければ再生用データに 120 が入っている） */
export function scoreBaseBpm(tempos: readonly TempoMark[]): number {
  return tempoAt(tempos, 0)
}

/** 使う基準テンポ（上書きしていればその値，していなければ楽譜のテンポ） */
export function effectiveBaseBpm(
  tempos: readonly TempoMark[],
  baseBpmOverride: number | null,
): number {
  return baseBpmOverride ?? scoreBaseBpm(tempos)
}

/**
 * 楽譜に書かれたテンポに掛ける倍率．テンポの割合と，基準テンポの上書きを合わせたもの．
 * 基準テンポを上書きしたときは，曲の最初のテンポが上書きした値になるよう，途中のテンポの変化にも同じ比を掛ける．
 */
export function tempoFactor(
  tempos: readonly TempoMark[],
  tempoRate: number,
  baseBpmOverride: number | null,
): number {
  const baseScale = baseBpmOverride === null ? 1 : baseBpmOverride / scoreBaseBpm(tempos)
  return tempoRate * baseScale
}

/**
 * 指定の位置で実際に鳴るテンポ（4 分音符 / 分．表示用に整数に丸める）．
 * @param time 位置（拍数）
 */
export function displayedBpmAt(
  tempos: readonly TempoMark[],
  time: number,
  tempoRate: number,
  baseBpmOverride: number | null,
): number {
  return Math.round(tempoAt(tempos, time) * tempoFactor(tempos, tempoRate, baseBpmOverride))
}
