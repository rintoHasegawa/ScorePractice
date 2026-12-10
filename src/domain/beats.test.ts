import { describe, expect, test } from 'vitest'
import { BEAT_EPSILON, BEATS_PER_WHOLE_NOTE, isSameBeat, wholeNotesToBeats } from './beats.ts'

// 拍数は 4 分音符 = 1（SPEC_02「設計の方針」「再生用データ」）．

describe('BEATS_PER_WHOLE_NOTE', () => {
  test('全音符 1 つは 4 拍になる', () => {
    expect(BEATS_PER_WHOLE_NOTE).toBe(4)
  })
})

describe('wholeNotesToBeats', () => {
  test('全音符（1）は 4 拍になる', () => {
    expect(wholeNotesToBeats(1)).toBeCloseTo(4)
  })

  test('4 分音符（1/4）は 1 拍になる', () => {
    expect(wholeNotesToBeats(1 / 4)).toBeCloseTo(1)
  })

  test('付点 4 分音符（3/8）は 1.5 拍になる', () => {
    expect(wholeNotesToBeats(3 / 8)).toBeCloseTo(1.5)
  })

  test('8 分音符の 3 連符（1/12）は 1/3 拍になる', () => {
    expect(wholeNotesToBeats(1 / 12)).toBeCloseTo(1 / 3)
  })

  test('6/8 拍子の 1 小節（6/8）は 3 拍になる', () => {
    expect(wholeNotesToBeats(6 / 8)).toBeCloseTo(3)
  })

  test('長さ 0 は 0 拍になる', () => {
    expect(wholeNotesToBeats(0)).toBe(0)
  })
})

describe('isSameBeat', () => {
  test('同じ値は同じ位置とみなす', () => {
    expect(isSameBeat(2, 2)).toBe(true)
  })

  test('小数の計算の誤差（0.1 + 0.2 と 0.3）は同じ位置とみなす', () => {
    expect(isSameBeat(0.1 + 0.2, 0.3)).toBe(true)
  })

  test('3 連符を 3 つ足した位置は，次の拍と同じ位置とみなす', () => {
    expect(isSameBeat(1 / 3 + 1 / 3 + 1 / 3, 1)).toBe(true)
  })

  test('128 分音符の 3 連符ほどの差（1/96 拍）は別の位置とみなす', () => {
    expect(isSameBeat(1, 1 + 1 / 96)).toBe(false)
  })

  test('許す差ちょうどだけ離れた位置は別の位置とみなす', () => {
    expect(isSameBeat(0, BEAT_EPSILON)).toBe(false)
  })

  test('許す差より少しだけ離れた位置は同じ位置とみなす', () => {
    expect(isSameBeat(5, 5 + BEAT_EPSILON / 2)).toBe(true)
  })

  test('引数の順を入れ替えても結果は同じ', () => {
    expect(isSameBeat(3 + BEAT_EPSILON / 2, 3)).toBe(isSameBeat(3, 3 + BEAT_EPSILON / 2))
  })
})
