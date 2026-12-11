// トレモロ（1 つの音符の，斜線による細かい打ち直し）の計算．音の長さの間，同じ音を一定の間隔で打ち直す（SPEC_01「奏法の再生」）．
import { BEAT_EPSILON } from './beats.ts'

/** 打ち直しの間隔の下限（秒）．速いテンポで機関銃のように聞こえないようにする */
export const TREMOLO_MIN_INTERVAL_SEC = 0.08

/** 2 打目以降の強さ（1 打目に対する割合） */
export const TREMOLO_REPEAT_VELOCITY = 0.85

/** 1 分の秒数 */
const SECONDS_PER_MINUTE = 60

/** 斜線 1 本のときの間隔（拍数．8 分音符） */
const ONE_STROKE_INTERVAL_BEATS = 0.5

/** 打ち直し 1 打（位置と長さは拍数） */
export interface TremoloStrike {
  /** 鳴り始める位置（拍数） */
  time: number
  /** 長さ（拍数） */
  duration: number
}

/**
 * 打ち直しの間隔（拍数）．斜線の本数どおり（1 = 8 分，2 = 16 分，3 = 32 分）を基本とし，
 * 実時間で TREMOLO_MIN_INTERVAL_SEC より短くなるときは，下限を超えるまで 2 倍にする（拍の刻みに乗せたままにするため）．
 * @param strokes 斜線の本数（1 以上の整数）
 * @param bpm その位置の楽譜のテンポ（4 分音符 / 分）
 */
export function tremoloIntervalBeats(strokes: number, bpm: number): number {
  if (!Number.isInteger(strokes) || strokes < 1) {
    throw new Error(`トレモロの斜線の本数が不正です: ${strokes}`)
  }
  if (!(bpm > 0)) throw new Error(`テンポが不正です: ${bpm}`)
  const minBeats = (TREMOLO_MIN_INTERVAL_SEC * bpm) / SECONDS_PER_MINUTE
  let interval = ONE_STROKE_INTERVAL_BEATS / 2 ** (strokes - 1)
  while (interval < minBeats) interval *= 2
  return interval
}

/**
 * 音の長さの間の打ち直しを並べる．頭から間隔ごとに打ち，最後の 1 打は音の終わりまでとする．
 * 長さが間隔以下なら 1 打だけ（そのままの音）になる．
 * @param time 音の鳴り始める位置（拍数）
 * @param duration 音の長さ（拍数．正の数）
 * @param intervalBeats 打ち直しの間隔（拍数．tremoloIntervalBeats の結果）
 */
export function tremoloStrikes(
  time: number,
  duration: number,
  intervalBeats: number,
): TremoloStrike[] {
  if (!(duration > 0)) throw new Error(`音の長さが不正です: ${duration}`)
  if (!(intervalBeats > 0)) throw new Error(`トレモロの間隔が不正です: ${intervalBeats}`)
  // 割り切れる長さで最後に極端に短い 1 打が残らないよう，誤差を見込んで数える
  const count = Math.max(1, Math.ceil((duration - BEAT_EPSILON) / intervalBeats))
  const strikes: TremoloStrike[] = []
  for (let index = 0; index < count; index += 1) {
    const start = time + index * intervalBeats
    const end = index === count - 1 ? time + duration : start + intervalBeats
    strikes.push({ time: start, duration: end - start })
  }
  return strikes
}
