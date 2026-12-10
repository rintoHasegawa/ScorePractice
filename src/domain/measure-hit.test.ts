import { describe, expect, test } from 'vitest'
import { MEASURE_TAP_TOLERANCE_PX, measureAtPoint } from './measure-hit.ts'
import type { MeasureBox } from './measure-hit.ts'

// 楽譜の小節のタップ判定（SPEC_01「再生を始める位置」，SPEC_02「楽譜表示（練習モード）」）を確かめる．
// 小節の範囲は右手・左手の段とその間をまとめた四角形とし，その少し外側をタップしても最も近い小節を選ぶ．
// 位置はすべて，楽譜を描いている要素の左上からの px．

/** 小節の表示位置を 1 つ作る */
function box(
  sourceIndex: number,
  leftPx: number,
  topPx: number,
  widthPx = 200,
  heightPx = 150,
): MeasureBox {
  return { sourceIndex, leftPx, topPx, widthPx, heightPx }
}

/** 1 段に 3 小節（幅 200 px・高さ 150 px）を並べ，その下 100 px 空けて次の段に 3 小節を並べた楽譜 */
function twoSystems(): MeasureBox[] {
  return [
    box(0, 0, 0),
    box(1, 200, 0),
    box(2, 400, 0),
    box(3, 0, 250),
    box(4, 200, 250),
    box(5, 400, 250),
  ]
}

describe('MEASURE_TAP_TOLERANCE_PX', () => {
  test('小節の外側でもその小節とみなす距離は正の値である', () => {
    expect(MEASURE_TAP_TOLERANCE_PX).toBeGreaterThan(0)
  })
})

describe('measureAtPoint', () => {
  test('小節の中をタップすると，その小節になる', () => {
    expect(measureAtPoint(twoSystems(), { x: 300, y: 75 })).toBe(1)
  })

  test('下の段の小節の中をタップすると，下の段のその小節になる', () => {
    expect(measureAtPoint(twoSystems(), { x: 500, y: 300 })).toBe(5)
  })

  test('小節の左上の角ちょうどをタップすると，その小節になる', () => {
    expect(measureAtPoint([box(7, 100, 100)], { x: 100, y: 100 })).toBe(7)
  })

  test('小節の右下の角ちょうどをタップすると，その小節になる', () => {
    expect(measureAtPoint([box(7, 100, 100)], { x: 300, y: 250 })).toBe(7)
  })

  test('小節の上の少し外側（加線の音符のあたり）をタップすると，その小節になる', () => {
    expect(measureAtPoint(twoSystems(), { x: 300, y: -20 })).toBe(1)
  })

  test('小節の下の少し外側をタップすると，その小節になる', () => {
    expect(measureAtPoint(twoSystems(), { x: 100, y: 400 + 20 })).toBe(3)
  })

  test('段の間では，近い方の段の小節になる', () => {
    // 上の段の下端 150・下の段の上端 250．170 は上の段に近い
    expect(measureAtPoint(twoSystems(), { x: 100, y: 170 })).toBe(0)
    // 230 は下の段に近い
    expect(measureAtPoint(twoSystems(), { x: 100, y: 230 })).toBe(3)
  })

  test('小節の外側の距離が上限ちょうどなら，その小節になる', () => {
    expect(measureAtPoint([box(2, 0, 0)], { x: 100, y: -MEASURE_TAP_TOLERANCE_PX })).toBe(2)
  })

  test('小節の外側の距離が上限を超えると，どの小節にもならない', () => {
    expect(measureAtPoint([box(2, 0, 0)], { x: 100, y: -MEASURE_TAP_TOLERANCE_PX - 1 })).toBeNull()
  })

  test('角の外側では，縦横を合わせた距離で上限を判定する', () => {
    // 右下の角 (200, 150) から縦横 25 px ずつ離れた点は，距離が約 35 px で上限（32 px）を超える
    expect(measureAtPoint([box(2, 0, 0)], { x: 225, y: 175 })).toBeNull()
    // 縦横 20 px ずつなら約 28 px で上限の内
    expect(measureAtPoint([box(2, 0, 0)], { x: 220, y: 170 })).toBe(2)
  })

  test('上限の距離を指定すると，その距離で判定する', () => {
    expect(measureAtPoint([box(2, 0, 0)], { x: 100, y: -50 }, 60)).toBe(2)
    expect(measureAtPoint([box(2, 0, 0)], { x: 100, y: -50 }, 40)).toBeNull()
  })

  test('上限の距離に 0 を指定すると，小節の中だけを拾う', () => {
    expect(measureAtPoint([box(2, 0, 0)], { x: 100, y: 0 }, 0)).toBe(2)
    expect(measureAtPoint([box(2, 0, 0)], { x: 100, y: -1 }, 0)).toBeNull()
  })

  test('小節が 1 つも無いと，どの小節にもならない', () => {
    expect(measureAtPoint([], { x: 0, y: 0 })).toBeNull()
  })

  test('小節の並び順によらず，同じ点では同じ小節になる', () => {
    const reversed = [...twoSystems()].reverse()
    expect(measureAtPoint(reversed, { x: 300, y: 75 })).toBe(1)
    expect(measureAtPoint(reversed, { x: 100, y: 170 })).toBe(0)
  })

  test('上限の距離が負の値なら，プログラムの誤りとして投げる', () => {
    expect(() => measureAtPoint(twoSystems(), { x: 0, y: 0 }, -1)).toThrow()
  })
})
