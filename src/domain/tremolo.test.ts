import { describe, expect, test } from 'vitest'
import {
  TREMOLO_BALANCE_EXPONENT,
  TREMOLO_INTERVAL_JITTER,
  TREMOLO_MAX_VELOCITY,
  TREMOLO_MIN_INTERVAL_SEC,
  TREMOLO_MIN_VELOCITY,
  TREMOLO_TARGET_INTERVAL_SEC,
  deterministicJitter,
  planTremolo,
  tremoloNoteSpans,
  tremoloPartScale,
  tremoloStrikeLengths,
} from './tremolo.ts'
import type { TremoloSpec, TremoloStrike } from './tremolo.ts'

// トレモロ（1 つの音符の斜線．SPEC_01「奏法の再生」）の計算を確かめる．
// - 斜線 1・2 本は書かれた刻み（8 分・16 分）で打つ．刻みが 0.07 秒より短いときと斜線 3 本は約 0.08 秒にする
// - 間隔には ±8% の揺らぎを付ける（合計の長さは変えない）．揺らぎは位置と打の順から決まる
// - 2 打目以降の強さは 0.7〜0.92
// - 2 組の音の数が違うときは，音の多い組を (少ない数 / 多い数) の 0.2 乗の割合で弱める

/** 1 分の秒数 */
const SECONDS_PER_MINUTE = 60

/** トレモロの指定を作る（♩= 120・斜線 1 本・2 拍・交互にしない） */
function spec(overrides: Partial<TremoloSpec> = {}): TremoloSpec {
  return {
    time: 0,
    duration: 2,
    strokes: 1,
    bpm: 120,
    isAlternating: false,
    startsWithSecond: false,
    salt: 0,
    ...overrides,
  }
}

/** 拍数を，テンポから秒にする */
function beatsToSec(beats: number, bpm: number): number {
  return (beats * SECONDS_PER_MINUTE) / bpm
}

/** 並びの合計 */
function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0)
}

describe('定数', () => {
  test('間隔の目安は 0.08 秒，下限は 0.07 秒', () => {
    expect([TREMOLO_TARGET_INTERVAL_SEC, TREMOLO_MIN_INTERVAL_SEC]).toEqual([0.08, 0.07])
  })

  test('2 打目以降の強さは 0.7〜0.92', () => {
    expect([TREMOLO_MIN_VELOCITY, TREMOLO_MAX_VELOCITY]).toEqual([0.7, 0.92])
  })
})

describe('deterministicJitter', () => {
  test('同じ添字と種からは，毎回同じ値になる', () => {
    expect(deterministicJitter(3, 42)).toBe(deterministicJitter(3, 42))
  })

  test('値は -1〜1 に収まる', () => {
    for (let salt = 0; salt < 50; salt += 1) {
      for (let index = 0; index < 50; index += 1) {
        const value = deterministicJitter(index, salt)
        expect(value).toBeGreaterThanOrEqual(-1)
        expect(value).toBeLessThanOrEqual(1)
      }
    }
  })

  test('添字が変わると値も変わる（打ごとに揺らぐ）', () => {
    const values = Array.from({ length: 20 }, (_, index) => deterministicJitter(index, 0))
    expect(new Set(values).size).toBe(values.length)
  })

  test('種が変わると値も変わる（トレモロごとに違う揺らぎになる）', () => {
    expect(deterministicJitter(0, 1)).not.toBe(deterministicJitter(0, 2))
  })
})

describe('tremoloStrikeLengths', () => {
  test('斜線 1 本は 8 分（0.5 拍）の刻みで打つ', () => {
    expect(tremoloStrikeLengths(2, 1, 120)).toEqual([0.5, 0.5, 0.5, 0.5])
  })

  test('斜線 2 本は 16 分（0.25 拍）の刻みで打つ', () => {
    expect(tremoloStrikeLengths(1, 2, 120)).toEqual([0.25, 0.25, 0.25, 0.25])
  })

  test('刻みで割り切れない長さでは，最後の 1 打が音の終わりまでになる', () => {
    expect(tremoloStrikeLengths(1.25, 1, 120)).toEqual([0.5, 0.5, expect.closeTo(0.25)])
  })

  test('刻みより短い音は 1 打だけになる', () => {
    expect(tremoloStrikeLengths(0.25, 1, 120)).toEqual([0.25])
  })

  test('割り切れる長さに小数の誤差があっても，最後に極端に短い 1 打は残らない', () => {
    expect(tremoloStrikeLengths(1.5 + 1e-9, 1, 120)).toHaveLength(3)
  })

  test('書かれた刻みがちょうど 0.07 秒なら，書かれた刻みで打つ', () => {
    // 16 分（0.25 拍）が 0.07 秒になるテンポ
    const bpm = (0.25 * SECONDS_PER_MINUTE) / TREMOLO_MIN_INTERVAL_SEC
    expect(tremoloStrikeLengths(1, 2, bpm)).toHaveLength(4)
  })

  test('書かれた刻みが 0.07 秒より短いときは，0.08 秒に最も近い間隔で等分する', () => {
    // ♩= 240 の 16 分は 0.0625 秒．1 拍（0.25 秒）を 0.08 秒に近い 3 打に分ける
    const lengths = tremoloStrikeLengths(1, 2, 240)
    expect(lengths).toEqual([1 / 3, 1 / 3, 1 / 3].map((value) => expect.closeTo(value)))
  })

  test('斜線 3 本（無拍）は，テンポによらず 0.08 秒に最も近い間隔で等分する', () => {
    // ♩= 60 の 1 拍（1 秒）は 0.08 秒に最も近い 12〜13 打になる
    const lengths = tremoloStrikeLengths(1, 3, 60)
    const intervalSec = beatsToSec(lengths[0] ?? 0, 60)
    expect(Math.abs(intervalSec - TREMOLO_TARGET_INTERVAL_SEC)).toBeLessThan(0.005)
  })

  test.each([40, 60, 97, 120, 180, 240, 300])(
    '斜線 3 本の間隔は，♩= %s でも 0.07 秒より短くならず，合計が音の長さになる',
    (bpm) => {
      const lengths = tremoloStrikeLengths(1.5, 3, bpm)
      for (const length of lengths) {
        expect(beatsToSec(length, bpm)).toBeGreaterThanOrEqual(TREMOLO_MIN_INTERVAL_SEC - 1e-9)
      }
      expect(sum(lengths)).toBeCloseTo(1.5)
    },
  )

  test('0.07 秒より短い音は，1 打だけにする', () => {
    // ♩= 120 の 0.1 拍は 0.05 秒
    expect(tremoloStrikeLengths(0.1, 3, 120)).toEqual([0.1])
  })

  test.each([0, -1, Number.NaN])('音の長さが %s ならエラーになる', (duration) => {
    expect(() => tremoloStrikeLengths(duration, 1, 120)).toThrow(Error)
  })

  test.each([0, -1, 1.5])('斜線の本数が %s ならエラーになる', (strokes) => {
    expect(() => tremoloStrikeLengths(1, strokes, 120)).toThrow(Error)
  })

  test.each([0, -60, Number.NaN])('テンポが %s ならエラーになる', (bpm) => {
    expect(() => tremoloStrikeLengths(1, 1, bpm)).toThrow(Error)
  })
})

describe('planTremolo', () => {
  test('最初の打は音の鳴り始める位置にある', () => {
    expect(planTremolo(spec({ time: 3 }))[0]?.time).toBe(3)
  })

  test('打の数は，揺らぎを付ける前の打の数と同じになる', () => {
    expect(planTremolo(spec({ duration: 2, strokes: 1 }))).toHaveLength(4)
  })

  test('打は位置の順に並び，すべて音の終わりより前にある', () => {
    const strikes = planTremolo(spec({ time: 1, duration: 3, strokes: 2 }))
    const times = strikes.map((s) => s.time)
    expect(times).toEqual([...times].sort((a, b) => a - b))
    expect(times.every((time) => time >= 1 && time < 4)).toBe(true)
  })

  test('間隔は揺らぐが，±8% の揺らぎ（と合計を合わせる縮め直し）の範囲に収まる', () => {
    const strikes = planTremolo(spec({ duration: 4, strokes: 2, salt: 123 }))
    const nominal = 0.25
    const lower = (nominal * (1 - TREMOLO_INTERVAL_JITTER)) / (1 + TREMOLO_INTERVAL_JITTER)
    const upper = (nominal * (1 + TREMOLO_INTERVAL_JITTER)) / (1 - TREMOLO_INTERVAL_JITTER)
    const intervals = strikes.slice(1).map((s, i) => s.time - (strikes[i]?.time ?? 0))
    expect(intervals.every((v) => v >= lower && v <= upper)).toBe(true)
    expect(new Set(intervals.map((v) => v.toFixed(6))).size).toBeGreaterThan(1)
  })

  test('揺らいでも，最後の打は音の終わりの 1 打分ほど前にある（合計の長さを変えない）', () => {
    for (let salt = 0; salt < 30; salt += 1) {
      const strikes = planTremolo(spec({ duration: 4, strokes: 2, salt }))
      const last = strikes[strikes.length - 1]?.time ?? 0
      const nominal = 0.25
      const lower = (nominal * (1 - TREMOLO_INTERVAL_JITTER)) / (1 + TREMOLO_INTERVAL_JITTER)
      const upper = (nominal * (1 + TREMOLO_INTERVAL_JITTER)) / (1 - TREMOLO_INTERVAL_JITTER)
      expect(4 - last).toBeGreaterThanOrEqual(lower)
      expect(4 - last).toBeLessThanOrEqual(upper)
    }
  })

  test('同じ指定からは，毎回同じ打ち方になる', () => {
    expect(planTremolo(spec({ salt: 7, strokes: 2 }))).toEqual(
      planTremolo(spec({ salt: 7, strokes: 2 })),
    )
  })

  test('揺らぎの種が違うと，打つ位置が変わる', () => {
    const a = planTremolo(spec({ salt: 1, strokes: 2 })).map((s) => s.time)
    const b = planTremolo(spec({ salt: 2, strokes: 2 })).map((s) => s.time)
    expect(a).not.toEqual(b)
  })

  test('2 打目以降の強さは 0.7〜0.92 に収まる', () => {
    for (let salt = 0; salt < 30; salt += 1) {
      for (const strike of planTremolo(spec({ duration: 4, strokes: 3, salt }))) {
        expect(strike.velocity).toBeGreaterThanOrEqual(TREMOLO_MIN_VELOCITY)
        expect(strike.velocity).toBeLessThanOrEqual(TREMOLO_MAX_VELOCITY)
      }
    }
  })

  test('交互にしないときは，すべての打がすべての音（all）を打つ', () => {
    expect(planTremolo(spec()).map((s) => s.part)).toEqual(['all', 'all', 'all', 'all'])
  })

  test('交互に打つときは，先に打つ組（first）から交互に打つ', () => {
    expect(planTremolo(spec({ isAlternating: true })).map((s) => s.part)).toEqual([
      'first',
      'second',
      'first',
      'second',
    ])
  })

  test('タイで続くトレモロで second から打ち始めるときは，second から交互に打つ', () => {
    expect(
      planTremolo(spec({ isAlternating: true, startsWithSecond: true })).map((s) => s.part),
    ).toEqual(['second', 'first', 'second', 'first'])
  })

  test('交互に打つ指定でも，打が 1 つだけなら両方の組（all）を打つ', () => {
    const strikes = planTremolo(spec({ duration: 0.25, isAlternating: true }))
    expect(strikes.map((s) => s.part)).toEqual(['all'])
  })

  test.each([0, -1])('音の長さが %s ならエラーになる', (duration) => {
    expect(() => planTremolo(spec({ duration }))).toThrow(Error)
  })
})

describe('tremoloPartScale', () => {
  test('2 組の音の数が同じなら弱めない', () => {
    expect(tremoloPartScale(1, 1)).toBe(1)
  })

  test('音の少ない組は弱めない', () => {
    expect(tremoloPartScale(1, 2)).toBe(1)
  })

  test('C2 と G2+C3 のように 1 音と 2 音なら，2 音の組を約 0.87 倍にする', () => {
    expect(tremoloPartScale(2, 1)).toBeCloseTo(0.5 ** TREMOLO_BALANCE_EXPONENT)
    expect(tremoloPartScale(2, 1)).toBeCloseTo(0.87, 2)
  })

  test('音の数の比が大きいほど弱める', () => {
    expect(tremoloPartScale(4, 1)).toBeLessThan(tremoloPartScale(2, 1))
  })

  test.each([
    [0, 1],
    [1, 0],
    [Number.NaN, 1],
  ])('音の数が %s・%s ならエラーになる', (part, other) => {
    expect(() => tremoloPartScale(part, other)).toThrow(Error)
  })
})

describe('tremoloNoteSpans', () => {
  /** 0・0.25・0.5・0.75 拍に交互に打つ打ち直し */
  const alternating: TremoloStrike[] = [
    { time: 0, part: 'first', velocity: 0.8 },
    { time: 0.25, part: 'second', velocity: 0.8 },
    { time: 0.5, part: 'first', velocity: 0.8 },
    { time: 0.75, part: 'second', velocity: 0.8 },
  ]

  test('組の音は自分の組の打だけを打つ', () => {
    expect(tremoloNoteSpans(alternating, 'second', 1, 0).map((s) => s.strikeIndex)).toEqual([1, 3])
  })

  test('各打は同じ組の次の打の頭から，重ねる長さだけ後まで鳴らす', () => {
    const [first] = tremoloNoteSpans(alternating, 'first', 1, 0.1)
    expect(first?.duration).toBeCloseTo(0.6)
  })

  test('最後の 1 打は音の終わりまで鳴らす', () => {
    const spans = tremoloNoteSpans(alternating, 'first', 1, 0.1)
    const last = spans[spans.length - 1]
    expect(last === undefined ? null : last.time + last.duration).toBeCloseTo(1)
  })

  test('重ねても，音の終わりより後までは伸ばさない', () => {
    const spans = tremoloNoteSpans(alternating, 'second', 1, 0.5)
    expect(spans.every((s) => s.time + s.duration <= 1 + 1e-9)).toBe(true)
  })

  test('重ねる長さが 0 なら，次の打の頭で切る', () => {
    const [first] = tremoloNoteSpans(alternating, 'first', 1, 0)
    expect(first?.duration).toBeCloseTo(0.5)
  })

  test('すべての音（all）は，どちらの組の打も打つ', () => {
    expect(tremoloNoteSpans(alternating, 'all', 1, 0)).toHaveLength(4)
  })

  test('両方の組を打つ打（all）は，どちらの組の音も打つ', () => {
    const strikes: TremoloStrike[] = [{ time: 0, part: 'all', velocity: 0.8 }]
    expect(tremoloNoteSpans(strikes, 'first', 1, 0)).toEqual([
      { time: 0, duration: 1, strikeIndex: 0 },
    ])
  })

  test('音の終わり以降の打は使わない', () => {
    expect(tremoloNoteSpans(alternating, 'all', 0.5, 0).map((s) => s.strikeIndex)).toEqual([0, 1])
  })

  test.each([-0.1, Number.NaN])('重ねる長さが %s ならエラーになる', (overlap) => {
    expect(() => tremoloNoteSpans(alternating, 'all', 1, overlap)).toThrow(Error)
  })
})
