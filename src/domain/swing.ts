// スウィング（MusicXML の <sound><swing>）の計算．効いている区間で，拍の裏で始まる・終わる位置を first:second の比の位置へ遅らせる．
// 位置は小節の頭から数える．弱起の小節は，メトロノームと同じく小節の終わりから数える（SPEC_01「奏法の再生」）．
// 遅らせると同じ組の中の別の音を追い越す・音の長さが無くなる組は動かさない．
import { BEAT_EPSILON, isSameBeat, lastIndexAtOrBefore } from './beats.ts'
import { hasValidTimeSignature, isPickupMeasure, nominalMeasureDuration } from './metronome.ts'
import type { MeasureInfo } from './playback-score.ts'

/** スウィングの指定 1 つ */
export interface Swing {
  /** 組にする 2 音の前の音の比（<first>） */
  first: number
  /** 組にする 2 音の後の音の比（<second>） */
  second: number
  /** 組にする音 1 つの書かれた長さ（拍数．8 分音符 = 0.5，16 分音符 = 0.25） */
  unitBeats: number
}

/** スウィングが切り替わる位置 1 つ */
export interface SwingSegment {
  /** 切り替わる位置（再生順での曲頭からの拍数．スウィングを掛ける前の位置） */
  time: number
  /** ここから効くスウィング．null はスウィングしない（<straight/>） */
  swing: Swing | null
}

/** <swing-type> の音符の種類ごとの拍数 */
const SWING_TYPE_BEATS: Readonly<Record<string, number>> = {
  quarter: 1,
  eighth: 0.5,
  '16th': 0.25,
  '32nd': 0.125,
}

/** <swing-type> が無いときの種類（MusicXML の既定） */
const DEFAULT_SWING_TYPE = 'eighth'

/**
 * MusicXML の <swing> の中身からスウィングの指定を作る．
 * @param first <first> の値．<straight/> のときは null を渡す
 * @param second <second> の値
 * @param swingType <swing-type> の値（'eighth'・'16th' 等）．省略は null
 * @returns 指定．スウィングしない（<straight/>・比が不正・知らない種類）ときは null
 */
export function swingOf(
  first: number | null,
  second: number | null,
  swingType: string | null,
): Swing | null {
  if (first === null || second === null) return null
  if (!(first > 0) || !(second > 0) || !Number.isFinite(first) || !Number.isFinite(second)) {
    return null
  }
  const unitBeats = SWING_TYPE_BEATS[swingType ?? DEFAULT_SWING_TYPE]
  if (unitBeats === undefined) return null
  return { first, second, unitBeats }
}

/**
 * 小節の頭からの位置（拍数）にスウィングを掛ける．
 * 組にする 2 音の後の音の位置（8 分のスウィングなら拍の裏ちょうど）だけを，first:second の比の位置へ動かす．
 * それ以外の位置（拍の頭・3 連符の位置等）は動かさない．
 * @param swing null ならそのまま返す
 */
export function swingOffset(offsetBeats: number, swing: Swing | null): number {
  if (swing === null) return offsetBeats
  const pairBeats = swing.unitBeats * 2
  const pairIndex = Math.floor((offsetBeats + BEAT_EPSILON) / pairBeats)
  const inPair = offsetBeats - pairIndex * pairBeats
  if (!isSameBeat(inPair, swing.unitBeats)) return offsetBeats
  return pairIndex * pairBeats + (pairBeats * swing.first) / (swing.first + swing.second)
}

/**
 * 位置で効いているスウィング．
 * @param segments 位置の順に並べた切り替わり．最初の切り替わりより前はスウィングしない
 */
export function swingAt(segments: readonly SwingSegment[], time: number): Swing | null {
  const index = lastIndexAtOrBefore(segments, time, (segment) => segment.time)
  return index === null ? null : (segments[index]?.swing ?? null)
}

/**
 * スウィングの組を数える起点（再生順での曲頭からの拍数）．
 * ふつうは小節の頭．弱起の小節は，メトロノームと同じく小節の終わりから数えるため，
 * 小節の終わりから拍子どおりの 1 小節分さかのぼった位置（小節の頭より前）にする．
 * 拍子が正しくない小節は小節の頭にする
 */
export function swingOriginOf(measure: MeasureInfo): number {
  if (!hasValidTimeSignature(measure) || !isPickupMeasure(measure)) return measure.startTime
  return measure.startTime + measure.duration - nominalMeasureDuration(measure)
}

/**
 * 再生順の位置（拍数）にスウィングを掛ける．位置を含む小節の起点（swingOriginOf）から数えて，その位置で効いているスウィングを掛ける．
 * 小節の終わりちょうどの位置は，次の小節の頭として扱う（動かさない）．
 * @param measures 再生順の小節（頭の位置の順）
 * @param segments 位置の順に並べたスウィングの切り替わり
 * @param exemptTimes 動かさない組の後の音の本来の位置（位置の順．swingExemptTimes の結果）．省略はすべての組を動かす
 */
export function swingTime(
  time: number,
  measures: readonly MeasureInfo[],
  segments: readonly SwingSegment[],
  exemptTimes: readonly number[] = [],
): number {
  if (segments.length === 0) return time
  const swing = swingAt(segments, time)
  if (swing === null) return time
  const measure = measureContaining(measures, time)
  if (measure === null) return time
  const origin = swingOriginOf(measure)
  const swung = origin + swingOffset(time - origin, swing)
  if (isSameBeat(swung, time) || hasSameBeat(exemptTimes, time)) return time
  return swung
}

/**
 * 動かすと順序が崩れるスウィングの組の，後の音の本来の位置（位置の順．重なりなし）．swingTime に渡すと，その組を動かさない．
 * 組の後の音の本来の位置を u，動かした先を p として，次のどちらかに当たる組を返す
 * （first < second で p が u より前のときは，左右を逆にして同じ規則を当てる）．
 * - u と p の間（両端を除く）に，音の頭・音の終わり・カーソルの止まる位置のどれかがある（p ちょうどは含めない）
 * - u で始まる音が p 以前（p ちょうどを含む）に終わる．p が u より前のときは，u で終わる音が p 以後に始まる
 * u の候補は，音の頭・音の終わり・カーソルの止まる位置のうち，スウィングで動くもの．
 * 判定は両手の音で行う（片手再生でも同じ鳴り方にするため）．
 * @param notes 両手の音（位置と長さは拍数．スウィングを掛ける前）
 * @param stopTimes カーソルの止まる位置（拍数．スウィングを掛ける前）
 * @param measures 再生順の小節（頭の位置の順）
 * @param segments 位置の順に並べたスウィングの切り替わり
 */
export function swingExemptTimes(
  notes: readonly { time: number; duration: number }[],
  stopTimes: readonly number[],
  measures: readonly MeasureInfo[],
  segments: readonly SwingSegment[],
): number[] {
  if (segments.length === 0) return []
  const points = uniqueSortedBeats([
    ...notes.flatMap((note) => [note.time, note.time + note.duration]),
    ...stopTimes,
  ])
  const exempt: number[] = []
  for (const unit of points) {
    const swung = swingTime(unit, measures, segments)
    if (isSameBeat(swung, unit)) continue
    if (hasBeatBetween(points, Math.min(unit, swung), Math.max(unit, swung))) exempt.push(unit)
  }
  for (const note of notes) {
    const start = note.time
    const end = note.time + note.duration
    const swungStart = swingTime(start, measures, segments)
    // 後ろへ動かすと，頭が終わりに追いつく（長さが 0 以下になる）
    if (swungStart > start + BEAT_EPSILON && end < swungStart + BEAT_EPSILON) exempt.push(start)
    const swungEnd = swingTime(end, measures, segments)
    // 前へ動かすと，終わりが頭に追いつく
    if (swungEnd < end - BEAT_EPSILON && start > swungEnd - BEAT_EPSILON) exempt.push(end)
  }
  return uniqueSortedBeats(exempt)
}

/** 拍数を位置の順に並べ，同じ位置（isSameBeat）のものを 1 つにする */
function uniqueSortedBeats(times: readonly number[]): number[] {
  const sorted = [...times].sort((a, b) => a - b)
  const unique: number[] = []
  for (const time of sorted) {
    const last = unique[unique.length - 1]
    if (last === undefined || !isSameBeat(last, time)) unique.push(time)
  }
  return unique
}

/** 位置の順に並んだ拍数のうち，最初に lower より大きい（同じ位置を除く）ものの添字．無ければ長さ */
function firstIndexAbove(sorted: readonly number[], lower: number): number {
  let low = 0
  let high = sorted.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    const value = sorted[middle]
    if (value !== undefined && value < lower + BEAT_EPSILON) {
      low = middle + 1
    } else {
      high = middle
    }
  }
  return low
}

/** 位置の順に並んだ拍数に，lower と upper の間（両端とその同じ位置を除く）のものがあるか */
function hasBeatBetween(sorted: readonly number[], lower: number, upper: number): boolean {
  const value = sorted[firstIndexAbove(sorted, lower)]
  return value !== undefined && value < upper - BEAT_EPSILON
}

/** 位置の順に並んだ拍数に，time と同じ位置のものがあるか */
function hasSameBeat(sorted: readonly number[], time: number): boolean {
  const value = sorted[firstIndexAbove(sorted, time - 2 * BEAT_EPSILON)]
  return value !== undefined && isSameBeat(value, time)
}

/** 位置を含む小節（頭 ≦ 位置 < 終わり）．二分探索で探す．どの小節にも入らなければ null */
function measureContaining(measures: readonly MeasureInfo[], time: number): MeasureInfo | null {
  let low = 0
  let high = measures.length - 1
  let found: MeasureInfo | null = null
  while (low <= high) {
    const middle = Math.floor((low + high) / 2)
    const measure = measures[middle]
    if (measure === undefined) break
    if (measure.startTime <= time + BEAT_EPSILON) {
      found = measure
      low = middle + 1
    } else {
      high = middle - 1
    }
  }
  if (found === null) return null
  return time < found.startTime + found.duration - BEAT_EPSILON ? found : null
}
