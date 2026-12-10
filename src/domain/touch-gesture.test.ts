import { describe, expect, test } from 'vitest'
import { EDGE_TAP_RATIO, classifyStroke, isDoubleTap, tapZoneAt } from './touch-gesture.ts'

// SPEC_01「見るだけモード」:
// - 左右にスワイプ → 前後のページへ
// - 画面の左端・右端（端から画面幅の 2 割ほど）をタップ → 前後のページへ
// - ダブルタップ → 拡大の解除

describe('tapZoneAt', () => {
  const width = 800

  test('端の範囲は画面幅の 2 割', () => {
    expect(EDGE_TAP_RATIO).toBeCloseTo(0.2)
  })

  test('左端をタップすると，前のページ', () => {
    expect(tapZoneAt(10, width)).toBe('previous')
  })

  test('右端をタップすると，次のページ', () => {
    expect(tapZoneAt(790, width)).toBe('next')
  })

  test('中央をタップすると，ページ送りではない', () => {
    expect(tapZoneAt(400, width)).toBe('center')
  })

  test('左端ちょうど（x = 0）は前のページ', () => {
    expect(tapZoneAt(0, width)).toBe('previous')
  })

  test('右端ちょうど（x = 幅）は次のページ', () => {
    expect(tapZoneAt(width, width)).toBe('next')
  })

  test('左から 2 割の少し手前は前のページ', () => {
    expect(tapZoneAt(159, width)).toBe('previous')
  })

  test('左から 2 割ちょうどの位置は中央として扱う', () => {
    expect(tapZoneAt(160, width)).toBe('center')
  })

  test('右から 2 割ちょうどの位置は中央として扱う', () => {
    expect(tapZoneAt(640, width)).toBe('center')
  })

  test('右から 2 割より少し端寄りは次のページ', () => {
    expect(tapZoneAt(641, width)).toBe('next')
  })

  test('横向きの幅（1280）でも 2 割を端として扱う', () => {
    expect(tapZoneAt(255, 1280)).toBe('previous')
    expect(tapZoneAt(640, 1280)).toBe('center')
    expect(tapZoneAt(1025, 1280)).toBe('next')
  })

  test('幅が 0 だとエラーになる', () => {
    expect(() => tapZoneAt(0, 0)).toThrow(Error)
  })

  test('幅が負だとエラーになる', () => {
    expect(() => tapZoneAt(0, -100)).toThrow(Error)
  })
})

describe('classifyStroke', () => {
  const start = { x: 400, y: 600 }

  test('ほとんど動かさずにすぐ離すとタップ', () => {
    expect(classifyStroke(start, { x: 403, y: 602 }, 100)).toEqual({ kind: 'tap' })
  })

  test('移動が 12 px ちょうどならタップ', () => {
    expect(classifyStroke(start, { x: 412, y: 600 }, 100)).toEqual({ kind: 'tap' })
  })

  test('移動が 12 px を少し超えるとタップではない', () => {
    expect(classifyStroke(start, { x: 413, y: 600 }, 100).kind).not.toBe('tap')
  })

  test('指を右から左へ動かすと，次のページへのスワイプ', () => {
    expect(classifyStroke(start, { x: 250, y: 610 }, 200)).toEqual({
      kind: 'swipe',
      direction: 'next',
    })
  })

  test('指を左から右へ動かすと，前のページへのスワイプ', () => {
    expect(classifyStroke(start, { x: 550, y: 590 }, 200)).toEqual({
      kind: 'swipe',
      direction: 'previous',
    })
  })

  test('横の移動が 50 px ちょうどならスワイプ', () => {
    expect(classifyStroke(start, { x: 350, y: 600 }, 200)).toEqual({
      kind: 'swipe',
      direction: 'next',
    })
  })

  test('横の移動が 50 px に届かないとスワイプではない', () => {
    expect(classifyStroke(start, { x: 351, y: 600 }, 200)).toEqual({ kind: 'other' })
  })

  test('縦の移動はスワイプではない', () => {
    expect(classifyStroke(start, { x: 400, y: 400 }, 200)).toEqual({ kind: 'other' })
  })

  test('横の移動が縦の 1.5 倍ちょうどならスワイプ', () => {
    expect(classifyStroke(start, { x: 250, y: 700 }, 200)).toEqual({
      kind: 'swipe',
      direction: 'next',
    })
  })

  test('横の移動が縦の 1.5 倍に届かない斜めの動きはスワイプではない', () => {
    expect(classifyStroke(start, { x: 250, y: 701 }, 200)).toEqual({ kind: 'other' })
  })
})

describe('isDoubleTap', () => {
  const first = { point: { x: 400, y: 600 }, timeMs: 1000 }

  test('前回のタップが無ければダブルタップではない', () => {
    expect(isDoubleTap(null, first)).toBe(false)
  })

  test('同じ場所をすぐにもう一度タップするとダブルタップ', () => {
    expect(isDoubleTap(first, { point: { x: 402, y: 601 }, timeMs: 1150 })).toBe(true)
  })

  test('間隔が 300 ms ちょうどならダブルタップ', () => {
    expect(isDoubleTap(first, { point: { x: 400, y: 600 }, timeMs: 1300 })).toBe(true)
  })

  test('間隔が 300 ms を超えるとダブルタップではない', () => {
    expect(isDoubleTap(first, { point: { x: 400, y: 600 }, timeMs: 1301 })).toBe(false)
  })

  test('位置の差が 40 px ちょうどならダブルタップ', () => {
    expect(isDoubleTap(first, { point: { x: 440, y: 600 }, timeMs: 1100 })).toBe(true)
  })

  test('位置の差が 40 px を超えるとダブルタップではない', () => {
    expect(isDoubleTap(first, { point: { x: 441, y: 600 }, timeMs: 1100 })).toBe(false)
  })

  test('時刻が前回より前（逆行）ならダブルタップではない', () => {
    expect(isDoubleTap(first, { point: { x: 400, y: 600 }, timeMs: 900 })).toBe(false)
  })
})
