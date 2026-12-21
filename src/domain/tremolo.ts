// トレモロ（1 つの音符の，斜線による細かい打ち直し）の計算．両手にあれば左手と右手，片手の和音なら低い音と残りの音の
// 2 組に分けて交互に打ち，間隔と強さに決まった揺らぎを付ける（SPEC_01「奏法の再生」）．
// 乱数は使わず，同じ楽譜からは毎回同じ結果になる．
import { BEAT_EPSILON, SECONDS_PER_MINUTE } from './beats.ts'

/** 1 打の間隔の目安（秒）．斜線 3 本（無拍のトレモロ）と，書かれた刻みが速すぎるときはこの速さにする */
export const TREMOLO_TARGET_INTERVAL_SEC = 0.08

/** 1 打の間隔の下限（秒）．書かれた刻みがこれより速いときは，目安の速さで打つ */
export const TREMOLO_MIN_INTERVAL_SEC = 0.07

/** 2 打目以降の強さの中心（1 打目に対する割合．1 打目の後で音量が急に落ちると切れ目に聞こえるので，大きくは下げない） */
export const TREMOLO_REPEAT_VELOCITY = 0.8

/** 2 打目以降の強さの，ゆるやかな山の高さ（真ん中で最も強くなる） */
export const TREMOLO_SWELL_VELOCITY = 0.08

/** 2 打目以降の強さの，打ごとの揺らぎの幅（±） */
export const TREMOLO_VELOCITY_JITTER = 0.04

/** 2 打目以降の強さの下限・上限 */
export const TREMOLO_MIN_VELOCITY = 0.7
export const TREMOLO_MAX_VELOCITY = 0.92

/**
 * 同じ高さを打ち直すとき，前の打を次の打の頭からさらに鳴らし続ける時間（秒）．
 * 切れ目を聞こえなくするため少し重ね，同じ高さの音が積み上がらないよう短くする
 */
export const TREMOLO_OVERLAP_SEC = 0.11

/**
 * 2 組の音の数が違うときに，音の多い組を弱める度合い（音の数の比のこの値乗を掛ける）．
 * 和音の組だけが目立たないようにする
 */
export const TREMOLO_BALANCE_EXPONENT = 0.2

/** 間隔の揺らぎの幅（±．間隔に対する割合） */
export const TREMOLO_INTERVAL_JITTER = 0.08

/** 斜線 1 本のときの間隔（拍数．8 分音符） */
const ONE_STROKE_INTERVAL_BEATS = 0.5

/** 書かれた刻み（拍の刻み）で打つ斜線の本数の上限．これより多い（3 本以上）は無拍のトレモロとして扱う */
const MAX_MEASURED_STROKES = 2

/** 間隔の揺らぎと強さの揺らぎを別の値にするための，揺らぎの種のずらし */
const VELOCITY_JITTER_SALT = 7919

/**
 * 打つ組．交互に打つとき，first = 先に打つ組（両手なら左手，片手なら一番低い音），second = もう一方の組．
 * all = すべての音（同時に打つとき）
 */
export type TremoloPart = 'first' | 'second' | 'all'

/** 打ち直し 1 打 */
export interface TremoloStrike {
  /** 鳴り始める位置（拍数） */
  time: number
  /** 打つ組 */
  part: TremoloPart
  /**
   * 打ち直しとして打つときの強さ（元の音に対する割合．0〜1）．
   * 各組の最初の 1 打は元の強さで鳴らす（タイで続くトレモロを除く．使う側で決める）ため，そのときは使わない
   */
  velocity: number
}

/** トレモロ 1 つの指定 */
export interface TremoloSpec {
  /** 音の鳴り始める位置（拍数） */
  time: number
  /** 音の長さ（拍数．正の数） */
  duration: number
  /** 斜線の本数（1 以上の整数．1 = 8 分，2 = 16 分，3 以上 = 無拍） */
  strokes: number
  /** その位置の楽譜のテンポ（4 分音符 / 分） */
  bpm: number
  /** 2 組に分けて交互に打つか */
  isAlternating: boolean
  /** 交互に打つとき，second の組から打ち始めるか（タイで続くトレモロで，前が first で終わったとき true） */
  startsWithSecond: boolean
  /** 揺らぎの種（同じ曲の中のトレモロごとに違う揺らぎにするため．整数） */
  salt: number
}

/** 揺らぎの種にするため，位置（拍数）を整数にするときの倍率 */
export const JITTER_SALT_PER_BEAT = 960

/**
 * 添字と種から決まる，-1〜1 の揺らぎ（整数のハッシュ．乱数は使わない）
 */
export function deterministicJitter(index: number, salt: number): number {
  let hash = Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(salt | 0, 0x85ebca6b)
  hash ^= hash >>> 15
  hash = Math.imul(hash, 0x2c1b3c6d)
  hash ^= hash >>> 12
  hash = Math.imul(hash, 0x297a2d39)
  hash ^= hash >>> 15
  return ((hash >>> 0) / 0xffffffff) * 2 - 1
}

/**
 * 各値に，添字ごとに決まった ±jitter の割合の揺らぎを掛ける（値 × (1 + jitter × deterministicJitter(添字, salt))）
 * @param jitter 揺らぎの幅（値に対する割合）
 * @param salt 揺らぎの種（整数）
 */
export function applyDeterministicJitter(
  values: readonly number[],
  jitter: number,
  salt: number,
): number[] {
  return values.map((value, index) => value * (1 + jitter * deterministicJitter(index, salt)))
}

/**
 * 揺らぎを付ける前の，各打の長さ（拍数）．
 * 斜線 1・2 本は書かれた刻み（8 分・16 分）で頭から打ち，最後の 1 打は音の終わりまでとする．
 * 書かれた刻みが実時間で TREMOLO_MIN_INTERVAL_SEC より短いときと，斜線 3 本以上のときは，
 * 音の長さを TREMOLO_TARGET_INTERVAL_SEC に最も近い間隔で等分する（下限より短くはしない）
 */
export function tremoloStrikeLengths(duration: number, strokes: number, bpm: number): number[] {
  if (!(duration > 0)) throw new Error(`音の長さが不正です: ${duration}`)
  if (!Number.isInteger(strokes) || strokes < 1) {
    throw new Error(`トレモロの斜線の本数が不正です: ${strokes}`)
  }
  if (!(bpm > 0)) throw new Error(`テンポが不正です: ${bpm}`)
  const secPerBeat = SECONDS_PER_MINUTE / bpm
  if (strokes <= MAX_MEASURED_STROKES) {
    const interval = ONE_STROKE_INTERVAL_BEATS / 2 ** (strokes - 1)
    if (interval * secPerBeat >= TREMOLO_MIN_INTERVAL_SEC - BEAT_EPSILON) {
      // 割り切れる長さで最後に極端に短い 1 打が残らないよう，誤差を見込んで数える
      const count = Math.max(1, Math.ceil((duration - BEAT_EPSILON) / interval))
      return Array.from({ length: count }, (_, index) =>
        index === count - 1 ? duration - index * interval : interval,
      )
    }
  }
  const durationSec = duration * secPerBeat
  let count = Math.max(1, Math.round(durationSec / TREMOLO_TARGET_INTERVAL_SEC))
  while (count > 1 && durationSec / count < TREMOLO_MIN_INTERVAL_SEC) count -= 1
  return Array.from({ length: count }, () => duration / count)
}

/** 2 打目以降の強さ．ゆるやかな山（真ん中で最も強い）に，打ごとの揺らぎを足す */
function repeatVelocity(index: number, count: number, salt: number): number {
  const progress = count > 1 ? index / (count - 1) : 0
  const velocity =
    TREMOLO_REPEAT_VELOCITY +
    TREMOLO_SWELL_VELOCITY * Math.sin(Math.PI * progress) +
    TREMOLO_VELOCITY_JITTER * deterministicJitter(index, salt + VELOCITY_JITTER_SALT)
  return Math.min(TREMOLO_MAX_VELOCITY, Math.max(TREMOLO_MIN_VELOCITY, velocity))
}

/**
 * トレモロの打ち直しを並べる．
 * 各打の長さに ±TREMOLO_INTERVAL_JITTER の揺らぎを付け，合計が音の長さになるよう縮め直す．
 * 交互に打つときは first・second を交互に割り当てる（打数が 1 つなら交互にせず all で 1 打）．
 * 強さはゆるやかな山（真ん中で最も強い）に打ごとの揺らぎを足したもの（TREMOLO_MIN_VELOCITY〜TREMOLO_MAX_VELOCITY）
 * @returns 位置の順の打ち直し（1 つ以上）
 */
export function planTremolo(spec: TremoloSpec): TremoloStrike[] {
  const lengths = tremoloStrikeLengths(spec.duration, spec.strokes, spec.bpm)
  const count = lengths.length
  const jittered = applyDeterministicJitter(lengths, TREMOLO_INTERVAL_JITTER, spec.salt)
  const scale = spec.duration / jittered.reduce((sum, length) => sum + length, 0)
  const isAlternating = spec.isAlternating && count > 1
  const strikes: TremoloStrike[] = []
  let time = spec.time
  jittered.forEach((length, index) => {
    const isFirst = (index + (spec.startsWithSecond ? 1 : 0)) % 2 === 0
    strikes.push({
      time,
      part: isAlternating ? (isFirst ? 'first' : 'second') : 'all',
      velocity: repeatVelocity(index, count, spec.salt),
    })
    time += length * scale
  })
  return strikes
}

/**
 * 交互に打つ 2 組の音の数が違うとき，組の強さに掛ける割合（音の少ない組は 1）．
 * 和音の組の音が重なって大きく聞こえ，一方だけが目立つのを防ぐ
 * @param partNoteCount その組の音の数（1 以上）
 * @param otherNoteCount もう一方の組の音の数（1 以上）
 */
export function tremoloPartScale(partNoteCount: number, otherNoteCount: number): number {
  if (!(partNoteCount >= 1) || !(otherNoteCount >= 1)) {
    throw new Error(`トレモロの組の音の数が不正です: ${partNoteCount}・${otherNoteCount}`)
  }
  if (partNoteCount <= otherNoteCount) return 1
  return (otherNoteCount / partNoteCount) ** TREMOLO_BALANCE_EXPONENT
}

/** 1 つの音の打ち直し 1 打（位置と長さは拍数） */
export interface TremoloNoteSpan {
  time: number
  duration: number
  /** planTremolo の結果の添字 */
  strikeIndex: number
}

/**
 * 1 つの音が打つ打ち直しを，位置と長さにする．各打は，その音が次に打たれた頭から overlapBeats だけ後まで
 * 鳴らし続け（切れ目を聞こえなくする），最後の 1 打は音の終わりまでとする．音の終わり以降の打は使わず，
 * 音の終わりより後までは伸ばさない
 * @param part その音の組（交互にしないトレモロでは all）
 * @param endTime その音の終わる位置（拍数）
 * @param overlapBeats 次の打と重ねる長さ（拍数．0 以上．TREMOLO_OVERLAP_SEC をその位置のテンポで直したもの）
 */
export function tremoloNoteSpans(
  strikes: readonly TremoloStrike[],
  part: TremoloPart,
  endTime: number,
  overlapBeats: number,
): TremoloNoteSpan[] {
  if (!(overlapBeats >= 0)) throw new Error(`重ねる長さが不正です: ${overlapBeats}`)
  const picked: { time: number; strikeIndex: number }[] = []
  strikes.forEach((strike, strikeIndex) => {
    if (strike.time >= endTime - BEAT_EPSILON) return
    if (strike.part === 'all' || part === 'all' || strike.part === part) {
      picked.push({ time: strike.time, strikeIndex })
    }
  })
  return picked.map((strike, index) => {
    const next = picked[index + 1]
    const end = next === undefined ? endTime : Math.min(endTime, next.time + overlapBeats)
    return { time: strike.time, duration: end - strike.time, strikeIndex: strike.strikeIndex }
  })
}
