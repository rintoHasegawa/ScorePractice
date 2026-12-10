import { describe, expect, test } from 'vitest'
import { distanceBetween, midpointOf } from './geometry.ts'

describe('distanceBetween', () => {
  test('同じ点どうしの距離は 0 になる', () => {
    expect(distanceBetween({ x: 10, y: 20 }, { x: 10, y: 20 })).toBe(0)
  })

  test('横に並んだ 2 点の距離は，x の差になる', () => {
    expect(distanceBetween({ x: 10, y: 5 }, { x: 70, y: 5 })).toBeCloseTo(60)
  })

  test('3:4 の位置にある 2 点の距離は 5 の倍数になる', () => {
    expect(distanceBetween({ x: 0, y: 0 }, { x: 30, y: 40 })).toBeCloseTo(50)
  })

  test('2 点の順を入れ替えても距離は同じ', () => {
    const a = { x: -3, y: 7 }
    const b = { x: 12, y: -1 }
    expect(distanceBetween(a, b)).toBeCloseTo(distanceBetween(b, a))
  })
})

describe('midpointOf', () => {
  test('2 点の中点は，x・y それぞれの平均になる', () => {
    expect(midpointOf({ x: 0, y: 0 }, { x: 100, y: 40 })).toEqual({ x: 50, y: 20 })
  })

  test('同じ点どうしの中点は，その点になる', () => {
    expect(midpointOf({ x: 7, y: 9 }, { x: 7, y: 9 })).toEqual({ x: 7, y: 9 })
  })

  test('負の座標を含んでも中点を求められる', () => {
    const mid = midpointOf({ x: -10, y: 5 }, { x: 11, y: -6 })
    expect(mid.x).toBeCloseTo(0.5)
    expect(mid.y).toBeCloseTo(-0.5)
  })
})
