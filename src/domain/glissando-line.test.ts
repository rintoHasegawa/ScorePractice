import { describe, expect, test } from 'vitest'
import {
  floatingGlissandoEnd,
  GLISSANDO_LINE_MIN_WIDTH_SPACES,
  wavyLinePath,
} from './glissando-line.ts'
import type { Point } from './geometry.ts'

// 宙で終わるグリッサンドの波線（SPEC_01「楽譜の表示」のグリッサンドの線，SPEC_02「楽譜表示（練習モード）」）の計算を確かめる．
// - 右端は次の音符・休符（または小節の右端）の手前．間が狭くても五線の間隔の 1.5 倍の長さは取る
// - 右端の高さは，始まりの高さから段の差だけずらす（1 段 = 五線の間隔の半分．上へ正，画面の y は下へ増える）
// - 線は始まりの音符の右から終わりの高さへ向かう波線

/** 右端を求める材料を作る（五線の間隔 = 10，左端 (100, 50)，右端の目安 160，同じ高さ） */
function endInput(
  overrides: Partial<Parameters<typeof floatingGlissandoEnd>[0]> = {},
): Parameters<typeof floatingGlissandoEnd>[0] {
  return { start: { x: 100, y: 50 }, limitX: 160, staffSteps: 0, staffSpace: 10, ...overrides }
}

/** path の d から，点の座標の並び（M の点と，Q ごとの制御点・終点）を取り出す */
function parsePath(d: string): { move: Point; curves: { control: Point; end: Point }[] } {
  const tokens = d.trim().split(/\s+/)
  if (tokens[0] !== 'M') throw new Error(`M で始まっていません: ${d}`)
  const move = { x: Number(tokens[1]), y: Number(tokens[2]) }
  const curves: { control: Point; end: Point }[] = []
  for (let i = 3; i < tokens.length; i += 5) {
    if (tokens[i] !== 'Q') throw new Error(`Q ではない命令があります: ${d}`)
    curves.push({
      control: { x: Number(tokens[i + 1]), y: Number(tokens[i + 2]) },
      end: { x: Number(tokens[i + 3]), y: Number(tokens[i + 4]) },
    })
  }
  return { move, curves }
}

/** 点が，start から end へ向かう直線の左右どちらにあるか（外積の符号）と，直線からの距離 */
function sideOf(start: Point, end: Point, point: Point): { sign: number; distance: number } {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const cross = dx * (point.y - start.y) - dy * (point.x - start.x)
  return { sign: Math.sign(cross), distance: Math.abs(cross) / Math.hypot(dx, dy) }
}

describe('floatingGlissandoEnd', () => {
  test('次の音符まで十分に間があれば，右端の x は目安の位置になる', () => {
    expect(floatingGlissandoEnd(endInput()).x).toBeCloseTo(160)
  })

  test('間が狭ければ，五線の間隔の 1.5 倍の長さまで延ばす', () => {
    expect(floatingGlissandoEnd(endInput({ limitX: 105 })).x).toBeCloseTo(115)
  })

  test('目安の位置が左端より左でも，五線の間隔の 1.5 倍の長さは取る', () => {
    expect(floatingGlissandoEnd(endInput({ limitX: 80 })).x).toBeCloseTo(115)
  })

  test('目安の位置がちょうど 1.5 倍の長さなら，その位置になる', () => {
    const limitX = 100 + GLISSANDO_LINE_MIN_WIDTH_SPACES * 10
    expect(floatingGlissandoEnd(endInput({ limitX })).x).toBeCloseTo(limitX)
  })

  test('最小の長さは五線の間隔に比例する（楽譜の大きさを変えても同じ見た目）', () => {
    expect(floatingGlissandoEnd(endInput({ limitX: 0, staffSpace: 20 })).x).toBeCloseTo(130)
  })

  test('段の差が 0 なら，右端は左端と同じ高さ', () => {
    expect(floatingGlissandoEnd(endInput()).y).toBeCloseTo(50)
  })

  test('上へ 1 段なら，五線の間隔の半分だけ上（y が小さく）になる', () => {
    expect(floatingGlissandoEnd(endInput({ staffSteps: 1 })).y).toBeCloseTo(45)
  })

  test('下へ 7 段（1 オクターブ）なら，五線の間隔の 3.5 倍だけ下になる', () => {
    expect(floatingGlissandoEnd(endInput({ staffSteps: -7 })).y).toBeCloseTo(85)
  })

  test('15ma の中の E7 → D6（書かれた E5 → D4 と同じ 8 段下）は，五線の間隔の 4 倍だけ下になる', () => {
    expect(floatingGlissandoEnd(endInput({ staffSteps: 43 - 51 })).y).toBeCloseTo(90)
  })

  test('高さのずれは，右端の x に影響しない', () => {
    expect(floatingGlissandoEnd(endInput({ staffSteps: 10 })).x).toBeCloseTo(160)
  })

  test.each([0, -1, Number.NaN])('五線の間隔が %s ならエラーになる', (staffSpace) => {
    expect(() => floatingGlissandoEnd(endInput({ staffSpace }))).toThrow(Error)
  })
})

describe('wavyLinePath', () => {
  const start = { x: 0, y: 0 }
  const end = { x: 10, y: -4 }

  test('左端の点から描き始める', () => {
    expect(parsePath(wavyLinePath({ x: 3.5, y: 7.25 }, end, 1)).move).toEqual({ x: 3.5, y: 7.25 })
  })

  test('右端の点で描き終える', () => {
    const { curves } = parsePath(wavyLinePath(start, end, 1))
    const last = curves[curves.length - 1]?.end
    expect(last?.x).toBeCloseTo(10)
    expect(last?.y).toBeCloseTo(-4)
  })

  test('曲線の終点は，左端から右端への直線の上に順に並ぶ（線の向きに沿って進む）', () => {
    const { curves } = parsePath(wavyLinePath(start, end, 1))
    const distances = curves.map((c) => sideOf(start, end, c.end).distance)
    expect(distances.every((d) => d < 0.01)).toBe(true)
    const xs = curves.map((c) => c.end.x)
    expect(xs.slice(1).every((x, i) => x > (xs[i] ?? 0))).toBe(true)
  })

  test('直線ではなく，波になる（制御点が直線から離れる）', () => {
    const { curves } = parsePath(wavyLinePath(start, end, 1))
    expect(curves.every((c) => sideOf(start, end, c.control).distance > 0.05)).toBe(true)
  })

  test('波は直線の左右に交互に振れる', () => {
    const { curves } = parsePath(wavyLinePath(start, end, 1))
    const signs = curves.map((c) => sideOf(start, end, c.control).sign)
    expect(signs.slice(1).every((sign, i) => sign === -(signs[i] ?? 0))).toBe(true)
  })

  test('波の振れ幅は，五線の間隔より小さい（隣の線・間まで振れない）', () => {
    const { curves } = parsePath(wavyLinePath(start, end, 1))
    // 2 次ベジェ曲線の頂点は，制御点までの距離の半分
    expect(curves.every((c) => sideOf(start, end, c.control).distance / 2 < 1)).toBe(true)
  })

  test('短い線でも，少なくとも山と谷を 1 つずつ描く', () => {
    expect(
      parsePath(wavyLinePath(start, { x: 0.1, y: 0 }, 1)).curves.length,
    ).toBeGreaterThanOrEqual(2)
  })

  test('長い線ほど波の数が多い', () => {
    const short = parsePath(wavyLinePath(start, { x: 4, y: 0 }, 1)).curves.length
    const long = parsePath(wavyLinePath(start, { x: 20, y: 0 }, 1)).curves.length
    expect(long).toBeGreaterThan(short)
  })

  test('五線の間隔を 2 倍にすると，全体が 2 倍の大きさの同じ形になる', () => {
    const small = parsePath(wavyLinePath(start, end, 1))
    const large = parsePath(wavyLinePath(start, { x: 20, y: -8 }, 2))
    expect(large.curves.length).toBe(small.curves.length)
    large.curves.forEach((c, i) => {
      expect(c.control.x).toBeCloseTo((small.curves[i]?.control.x ?? 0) * 2, 1)
      expect(c.control.y).toBeCloseTo((small.curves[i]?.control.y ?? 0) * 2, 1)
    })
  })

  test('左端と右端が同じ点なら，移動だけで線は描かない', () => {
    expect(parsePath(wavyLinePath({ x: 5, y: 5 }, { x: 5, y: 5 }, 1)).curves).toEqual([])
  })

  test('数値は有限の値で書かれる（NaN・Infinity を含まない）', () => {
    expect(wavyLinePath(start, end, 1)).not.toMatch(/NaN|Infinity/)
  })

  test('同じ指定からは，毎回同じ形になる', () => {
    expect(wavyLinePath(start, end, 1)).toBe(wavyLinePath(start, end, 1))
  })

  test.each([0, -1, Number.NaN])('五線の間隔が %s ならエラーになる', (staffSpace) => {
    expect(() => wavyLinePath(start, end, staffSpace)).toThrow(Error)
  })
})
