import { describe, expect, test } from 'vitest'
import {
  AUTO_SCROLL_ANCHOR_RATIO,
  autoScrollTopFor,
  isOtherSystem,
  isRangeVisible,
} from './auto-scroll.ts'
import type { ScrollViewport } from './auto-scroll.ts'

// 練習モードの自動スクロール（SPEC_01「再生位置の表示と自動スクロール」）の計算を確かめる．
// カーソルが次の段に移ったら，その段が画面の上から 3 分の 1 あたりに来るようにスクロールする．
// 位置はすべて，楽譜の縦に長い 1 枚の上端からの px．

/** 表示範囲の高さ 900 px・中身の高さ 6000 px の楽譜を作る */
function viewport(overrides: Partial<ScrollViewport> = {}): ScrollViewport {
  return { scrollTopPx: 0, viewportHeightPx: 900, contentHeightPx: 6000, ...overrides }
}

describe('AUTO_SCROLL_ANCHOR_RATIO', () => {
  test('段を表示範囲の上から 3 分の 1 の位置に合わせる', () => {
    expect(AUTO_SCROLL_ANCHOR_RATIO).toBeCloseTo(1 / 3)
  })
})

describe('autoScrollTopFor', () => {
  test('段の上端が，表示範囲の上から 3 分の 1 の位置に来るスクロール位置になる', () => {
    // 段の上端 2000 px − 表示範囲 900 px の 3 分の 1（300 px）
    expect(autoScrollTopFor(2000, viewport())).toBeCloseTo(1700)
  })

  test('スクロールした後，段の上端は表示範囲の上から 3 分の 1 の位置に見える', () => {
    const v = viewport({ viewportHeightPx: 1000 })
    const top = autoScrollTopFor(2500, v)
    expect((2500 - top) / v.viewportHeightPx).toBeCloseTo(1 / 3)
  })

  test('今のスクロール位置によらず，同じ段には同じスクロール位置を返す', () => {
    expect(autoScrollTopFor(2000, viewport({ scrollTopPx: 3000 }))).toBeCloseTo(
      autoScrollTopFor(2000, viewport({ scrollTopPx: 0 })),
    )
  })

  test('楽譜の最初の段（上から 3 分の 1 より上にある段）では，上端を越えず 0 にする', () => {
    expect(autoScrollTopFor(100, viewport())).toBe(0)
  })

  test('段の上端がちょうど表示範囲の 3 分の 1 の高さにあるときは 0 になる', () => {
    expect(autoScrollTopFor(300, viewport())).toBeCloseTo(0)
  })

  test('楽譜の最後の段では，中身の下端を越えない位置に丸める', () => {
    // 最大のスクロール位置 = 6000 − 900 = 5100
    expect(autoScrollTopFor(5900, viewport())).toBeCloseTo(5100)
  })

  test('丸めがちょうど下端の境目のときは，下端の位置になる', () => {
    // 5400 − 300 = 5100（最大と同じ）
    expect(autoScrollTopFor(5400, viewport())).toBeCloseTo(5100)
  })

  test('中身が表示範囲より低い（スクロールできない）ときは 0 にする', () => {
    expect(autoScrollTopFor(500, viewport({ contentHeightPx: 600 }))).toBe(0)
  })
})

describe('isRangeVisible', () => {
  test('範囲全体が表示範囲の中にあれば見えている', () => {
    expect(isRangeVisible({ topPx: 1100, heightPx: 200 }, viewport({ scrollTopPx: 1000 }))).toBe(
      true,
    )
  })

  test('範囲の上端が表示範囲の上端ちょうどなら見えている', () => {
    expect(isRangeVisible({ topPx: 1000, heightPx: 200 }, viewport({ scrollTopPx: 1000 }))).toBe(
      true,
    )
  })

  test('範囲の下端が表示範囲の下端ちょうどなら見えている', () => {
    expect(isRangeVisible({ topPx: 1700, heightPx: 200 }, viewport({ scrollTopPx: 1000 }))).toBe(
      true,
    )
  })

  test('範囲の上端が表示範囲の上にはみ出していれば見えていない', () => {
    expect(isRangeVisible({ topPx: 999, heightPx: 200 }, viewport({ scrollTopPx: 1000 }))).toBe(
      false,
    )
  })

  test('範囲の下端が表示範囲の下にはみ出していれば見えていない', () => {
    expect(isRangeVisible({ topPx: 1701, heightPx: 200 }, viewport({ scrollTopPx: 1000 }))).toBe(
      false,
    )
  })

  test('範囲がまるごと表示範囲の外にあれば見えていない', () => {
    expect(isRangeVisible({ topPx: 3000, heightPx: 200 }, viewport({ scrollTopPx: 0 }))).toBe(false)
  })
})

describe('isOtherSystem', () => {
  test('前にカーソルを表示していなければ，別の段に移ったとみなす', () => {
    expect(isOtherSystem(null, 500)).toBe(true)
  })

  test('カーソルの上端が同じなら，同じ段のままとみなす', () => {
    expect(isOtherSystem(500, 500)).toBe(false)
  })

  test('カーソルの上端の差が 1 px までなら，描画の誤差として同じ段とみなす', () => {
    expect(isOtherSystem(500, 501)).toBe(false)
    expect(isOtherSystem(500, 499)).toBe(false)
  })

  test('カーソルの上端の差が 1 px を超えたら，別の段に移ったとみなす', () => {
    expect(isOtherSystem(500, 501.5)).toBe(true)
  })

  test('次の段（下）に移ったら，別の段とみなす', () => {
    expect(isOtherSystem(500, 700)).toBe(true)
  })

  test('前の段（上．繰り返しで戻ったとき）に移っても，別の段とみなす', () => {
    expect(isOtherSystem(700, 500)).toBe(true)
  })
})
