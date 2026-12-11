// スウィング（MusicXML の <sound><swing>）の計算．効いている区間で，拍の裏で始まる・終わる位置を first:second の比の位置へ遅らせる．
// 位置は小節の頭から数える（SPEC_01「奏法の再生」）．
import { BEAT_EPSILON, isSameBeat } from './beats.ts'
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
  let swing: Swing | null = null
  for (const segment of segments) {
    if (segment.time > time + BEAT_EPSILON) break
    swing = segment.swing
  }
  return swing
}

/**
 * 再生順の位置（拍数）にスウィングを掛ける．位置を含む小節の頭から数えて，その位置で効いているスウィングを掛ける．
 * 小節の終わりちょうどの位置は，次の小節の頭として扱う（動かさない）．
 * @param measures 再生順の小節（頭の位置の順）
 * @param segments 位置の順に並べたスウィングの切り替わり
 */
export function swingTime(
  time: number,
  measures: readonly MeasureInfo[],
  segments: readonly SwingSegment[],
): number {
  if (segments.length === 0) return time
  const swing = swingAt(segments, time)
  if (swing === null) return time
  const measure = measureContaining(measures, time)
  if (measure === null) return time
  return measure.startTime + swingOffset(time - measure.startTime, swing)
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
