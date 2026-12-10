import { describe, expect, test } from 'vitest'
import {
  SPREAD_GAP_PX,
  SPREAD_PAGES_PER_VIEW,
  firstPageOfView,
  layoutView,
  pageIndicatorText,
  pagesPerViewFor,
  placementRenderScale,
} from './page-spread.ts'
import type { PagePlacement, ViewPage } from './page-spread.ts'
import { MAX_CANVAS_PIXELS, fittedSizeOf } from './view-transform.ts'

// SPEC_01「見開き表示」: 表示領域が縦より横に長いときに自動で見開きにする（ページが 1 つの PDF は 1 ページ）．
// 組は 1・2，3・4，…（左が奇数）．奇数ページの最後は左に 1 ページだけ出し右を空ける．
// 2 ページは高さをそろえ，間を少しあけて並べ，まとめて表示領域に収める．ページ番号は「1-2 / 4」「5 / 5」．
// SPEC_02「PDF 表示」: 画面の解像度に合わせて描き，描く画素数には上限を設ける．

/** A4 縦（pt） */
const A4 = { width: 595, height: 842 }
/** A4 横（pt） */
const A4_LANDSCAPE = { width: 842, height: 595 }
/** タブレット縦向き相当の表示領域 */
const PORTRAIT = { width: 800, height: 1200 }
/** タブレット横向き相当の表示領域 */
const LANDSCAPE = { width: 1280, height: 700 }

/** 小数の比較の精度（小数点以下の桁数） */
const DIGITS = 6

/** A4 縦のページを，指定したページ番号で作る */
function a4Pages(...pageNumbers: number[]): ViewPage[] {
  return pageNumbers.map((pageNumber) => ({ pageNumber, size: A4 }))
}

describe('pagesPerViewFor', () => {
  test('横に長い表示領域で 2 ページ以上の PDF なら，見開き（2 ページ）になる', () => {
    expect(pagesPerViewFor(LANDSCAPE, 4)).toBe(2)
  })

  test('見開きのページ数は SPREAD_PAGES_PER_VIEW（2）と同じ', () => {
    expect(pagesPerViewFor(LANDSCAPE, 4)).toBe(SPREAD_PAGES_PER_VIEW)
    expect(SPREAD_PAGES_PER_VIEW).toBe(2)
  })

  test('横に長い表示領域で，ちょうど 2 ページの PDF も見開きになる', () => {
    expect(pagesPerViewFor(LANDSCAPE, 2)).toBe(2)
  })

  test('縦に長い表示領域では，1 ページ表示になる', () => {
    expect(pagesPerViewFor(PORTRAIT, 4)).toBe(1)
  })

  test('正方形の表示領域（縦より横に長くない）では，1 ページ表示になる', () => {
    expect(pagesPerViewFor({ width: 900, height: 900 }, 4)).toBe(1)
  })

  test('横が縦よりわずかに長いだけでも，見開きになる', () => {
    expect(pagesPerViewFor({ width: 901, height: 900 }, 4)).toBe(2)
  })

  test('ページが 1 つしかない PDF は，横に長い表示領域でも 1 ページ表示になる', () => {
    expect(pagesPerViewFor(LANDSCAPE, 1)).toBe(1)
  })
})

describe('firstPageOfView', () => {
  test('見開きで偶数ページを指すと，その組の左（奇数）のページになる', () => {
    expect(firstPageOfView(4, 4, 2)).toBe(3)
  })

  test('見開きで奇数ページを指すと，そのページのまま', () => {
    expect(firstPageOfView(3, 4, 2)).toBe(3)
  })

  test('見開きで 1 ページ目・2 ページ目は，どちらも 1 ページ目の組になる', () => {
    expect(firstPageOfView(1, 4, 2)).toBe(1)
    expect(firstPageOfView(2, 4, 2)).toBe(1)
  })

  test('総ページ数が奇数のとき，見開きで最後のページを指すと，最後のページだけの画面になる', () => {
    expect(firstPageOfView(5, 5, 2)).toBe(5)
  })

  test('1 ページ表示では，指したページのまま', () => {
    expect(firstPageOfView(4, 4, 1)).toBe(4)
    expect(firstPageOfView(2, 4, 1)).toBe(2)
  })

  test('1 画面あたりのページ数を省くと，1 ページ表示として扱う', () => {
    expect(firstPageOfView(4, 4)).toBe(4)
  })

  test('最後のページより大きい番号は，最後のページを含む画面になる', () => {
    expect(firstPageOfView(9, 4, 2)).toBe(3)
    expect(firstPageOfView(9, 4, 1)).toBe(4)
  })

  test('1 より小さい番号は，最初の画面になる', () => {
    expect(firstPageOfView(0, 4, 2)).toBe(1)
    expect(firstPageOfView(-3, 4, 1)).toBe(1)
  })

  test('1 画面あたりのページ数が 0 なら，エラーになる', () => {
    expect(() => firstPageOfView(1, 4, 0)).toThrow(Error)
  })

  test('1 画面あたりのページ数が小数なら，エラーになる', () => {
    expect(() => firstPageOfView(1, 4, 1.5)).toThrow(Error)
  })
})

describe('pageIndicatorText', () => {
  test('1 ページ表示では「1 / 4」の形になる', () => {
    expect(pageIndicatorText(1, 4, 1)).toBe('1 / 4')
  })

  test('1 画面あたりのページ数を省くと，1 ページ表示の形になる', () => {
    expect(pageIndicatorText(3, 4)).toBe('3 / 4')
  })

  test('見開きでは「1-2 / 4」の形になる', () => {
    expect(pageIndicatorText(1, 4, 2)).toBe('1-2 / 4')
  })

  test('見開きの最後の組（偶数ページの PDF）は「3-4 / 4」になる', () => {
    expect(pageIndicatorText(3, 4, 2)).toBe('3-4 / 4')
  })

  test('総ページ数が奇数のときの最後の画面（1 ページだけ）は「5 / 5」になる', () => {
    expect(pageIndicatorText(5, 5, 2)).toBe('5 / 5')
  })

  test('ページが 1 つの PDF は「1 / 1」になる', () => {
    expect(pageIndicatorText(1, 1, 1)).toBe('1 / 1')
  })
})

describe('layoutView', () => {
  test('1 つの枠に 1 ページを並べると，ページ全体が収まる大きさ（fittedSizeOf）と同じになる', () => {
    const layout = layoutView(a4Pages(1), 1, PORTRAIT)
    const fitted = fittedSizeOf(A4, PORTRAIT)
    expect(layout.size.width).toBeCloseTo(fitted.width, DIGITS)
    expect(layout.size.height).toBeCloseTo(fitted.height, DIGITS)
    expect(layout.placements).toHaveLength(1)
    expect(layout.placements[0]?.width).toBeCloseTo(fitted.width, DIGITS)
    expect(layout.placements[0]?.height).toBeCloseTo(fitted.height, DIGITS)
  })

  test('横向きで 1 つの枠に 1 ページを並べても，fittedSizeOf と同じになる', () => {
    const layout = layoutView(a4Pages(1), 1, LANDSCAPE)
    const fitted = fittedSizeOf(A4, LANDSCAPE)
    expect(layout.size.width).toBeCloseTo(fitted.width, DIGITS)
    expect(layout.size.height).toBeCloseTo(fitted.height, DIGITS)
  })

  test('見開きでは，2 ページが左から順に（左がはじめのページ）並ぶ', () => {
    const layout = layoutView(a4Pages(3, 4), 2, LANDSCAPE)
    expect(layout.placements.map((p) => p.pageNumber)).toEqual([3, 4])
    const [left, right] = layout.placements
    expect(left?.x).toBeCloseTo(0, DIGITS)
    expect(right?.x ?? 0).toBeGreaterThan(left?.x ?? 0)
  })

  test('見開きの 2 ページは，同じ高さで上端がそろう', () => {
    const [left, right] = layoutView(a4Pages(1, 2), 2, LANDSCAPE).placements
    expect(left?.height).toBeCloseTo(right?.height ?? -1, DIGITS)
    expect(left?.y).toBeCloseTo(right?.y ?? -1, DIGITS)
  })

  test('見開きの 2 ページの間は SPREAD_GAP_PX（8 px）あく', () => {
    expect(SPREAD_GAP_PX).toBe(8)
    const [left, right] = layoutView(a4Pages(1, 2), 2, LANDSCAPE).placements
    if (left === undefined || right === undefined) throw new Error('2 ページが並んでいない')
    expect(right.x - (left.x + left.width)).toBeCloseTo(SPREAD_GAP_PX, DIGITS)
  })

  test('間の幅を指定すると，その幅だけあく', () => {
    const [left, right] = layoutView(a4Pages(1, 2), 2, LANDSCAPE, 20).placements
    if (left === undefined || right === undefined) throw new Error('2 ページが並んでいない')
    expect(right.x - (left.x + left.width)).toBeCloseTo(20, DIGITS)
  })

  test('見開きの 2 ページは重ならない', () => {
    const [left, right] = layoutView(a4Pages(1, 2), 2, LANDSCAPE).placements
    if (left === undefined || right === undefined) throw new Error('2 ページが並んでいない')
    expect(right.x).toBeGreaterThanOrEqual(left.x + left.width)
  })

  test('見開きの全体の大きさは，2 ページと間の幅を合わせた大きさになる', () => {
    const layout = layoutView(a4Pages(1, 2), 2, LANDSCAPE)
    const [left, right] = layout.placements
    if (left === undefined || right === undefined) throw new Error('2 ページが並んでいない')
    expect(layout.size.width).toBeCloseTo(right.x + right.width - left.x, DIGITS)
    expect(layout.size.height).toBeCloseTo(left.height, DIGITS)
  })

  test('見開きの全体は，表示領域に収まる', () => {
    const layout = layoutView(a4Pages(1, 2), 2, LANDSCAPE)
    expect(layout.size.width).toBeLessThanOrEqual(LANDSCAPE.width + 1e-6)
    expect(layout.size.height).toBeLessThanOrEqual(LANDSCAPE.height + 1e-6)
  })

  test('A4 縦の見開きを横長の表示領域に置くと，高さが表示領域いっぱいになる', () => {
    const layout = layoutView(a4Pages(1, 2), 2, LANDSCAPE)
    expect(layout.size.height).toBeCloseTo(LANDSCAPE.height, DIGITS)
  })

  test('横に狭い表示領域で見開きにすると，幅が表示領域いっぱいになり，高さは収まる', () => {
    const narrow = { width: 900, height: 800 }
    const layout = layoutView(a4Pages(1, 2), 2, narrow)
    expect(layout.size.width).toBeCloseTo(narrow.width, DIGITS)
    expect(layout.size.height).toBeLessThanOrEqual(narrow.height + 1e-6)
  })

  test('見開きの 1 ページの縦横の比は，元のページと同じ', () => {
    const [left] = layoutView(a4Pages(1, 2), 2, LANDSCAPE).placements
    if (left === undefined) throw new Error('ページが並んでいない')
    expect(left.width / left.height).toBeCloseTo(A4.width / A4.height, DIGITS)
  })

  test('総ページ数が奇数のときの最後の画面では，1 ページだけが左の位置に置かれる', () => {
    const layout = layoutView(a4Pages(5), 2, LANDSCAPE)
    expect(layout.placements).toHaveLength(1)
    expect(layout.placements[0]?.pageNumber).toBe(5)
    expect(layout.placements[0]?.x).toBeCloseTo(0, DIGITS)
  })

  test('最後の 1 ページだけの画面は，2 ページの画面と同じ大きさ・同じ全体の幅になる（右の枠が空く）', () => {
    const pair = layoutView(a4Pages(3, 4), 2, LANDSCAPE)
    const single = layoutView(a4Pages(5), 2, LANDSCAPE)
    expect(single.size.width).toBeCloseTo(pair.size.width, DIGITS)
    expect(single.size.height).toBeCloseTo(pair.size.height, DIGITS)
    expect(single.placements[0]?.width).toBeCloseTo(pair.placements[0]?.width ?? -1, DIGITS)
    expect(single.placements[0]?.height).toBeCloseTo(pair.placements[0]?.height ?? -1, DIGITS)
  })

  test('最後の 1 ページだけの画面でも，右に空いた枠の分だけ全体の幅がページより広い', () => {
    const single = layoutView(a4Pages(5), 2, LANDSCAPE)
    const placement = single.placements[0]
    if (placement === undefined) throw new Error('ページが並んでいない')
    expect(single.size.width).toBeGreaterThan(placement.width * 2)
  })

  test('大きさの違うページ（縦と横）を並べても，高さがそろう', () => {
    const pages: ViewPage[] = [
      { pageNumber: 1, size: A4 },
      { pageNumber: 2, size: A4_LANDSCAPE },
    ]
    const [left, right] = layoutView(pages, 2, LANDSCAPE).placements
    if (left === undefined || right === undefined) throw new Error('2 ページが並んでいない')
    expect(left.height).toBeCloseTo(right.height, DIGITS)
    expect(right.width / right.height).toBeCloseTo(A4_LANDSCAPE.width / A4_LANDSCAPE.height, DIGITS)
    expect(left.width / left.height).toBeCloseTo(A4.width / A4.height, DIGITS)
  })

  test('大きさの違うページを並べても，全体が表示領域に収まる', () => {
    const pages: ViewPage[] = [
      { pageNumber: 1, size: A4 },
      { pageNumber: 2, size: A4_LANDSCAPE },
    ]
    const layout = layoutView(pages, 2, LANDSCAPE)
    expect(layout.size.width).toBeLessThanOrEqual(LANDSCAPE.width + 1e-6)
    expect(layout.size.height).toBeLessThanOrEqual(LANDSCAPE.height + 1e-6)
    const fillsWidth = Math.abs(layout.size.width - LANDSCAPE.width) < 1e-6
    const fillsHeight = Math.abs(layout.size.height - LANDSCAPE.height) < 1e-6
    expect(fillsWidth || fillsHeight).toBe(true)
  })

  test('置き場所には，ページの元の大きさ（pt）が入る', () => {
    const [left] = layoutView(a4Pages(1, 2), 2, LANDSCAPE).placements
    expect(left?.pageSize).toEqual(A4)
  })

  test('並べるページが 0 個なら，エラーになる', () => {
    expect(() => layoutView([], 2, LANDSCAPE)).toThrow(Error)
  })

  test('並べるページが枠の数より多いなら，エラーになる', () => {
    expect(() => layoutView(a4Pages(1, 2), 1, LANDSCAPE)).toThrow(Error)
  })

  test('表示領域の大きさが 0 なら，エラーになる', () => {
    expect(() => layoutView(a4Pages(1, 2), 2, { width: 0, height: 700 })).toThrow(Error)
  })

  test('ページの大きさが 0 なら，エラーになる', () => {
    expect(() =>
      layoutView([{ pageNumber: 1, size: { width: 0, height: 0 } }], 1, LANDSCAPE),
    ).toThrow(Error)
  })
})

describe('placementRenderScale', () => {
  /** 横向きの見開きの左のページの置き場所 */
  function leftPlacement(): PagePlacement {
    const placement = layoutView(a4Pages(1, 2), 2, LANDSCAPE).placements[0]
    if (placement === undefined) throw new Error('ページが並んでいない')
    return placement
  }

  test('拡大率 1・解像度 1 では，置き場所の高さ ÷ ページの高さの倍率で描く', () => {
    const placement = leftPlacement()
    expect(placementRenderScale(placement, 1, 1)).toBeCloseTo(
      placement.height / placement.pageSize.height,
      DIGITS,
    )
  })

  test('拡大率に比例して大きく描く', () => {
    const placement = leftPlacement()
    const base = placementRenderScale(placement, 1, 1)
    expect(placementRenderScale(placement, 2, 1)).toBeCloseTo(base * 2, DIGITS)
  })

  test('画面の解像度に比例して大きく描く', () => {
    const placement = leftPlacement()
    const base = placementRenderScale(placement, 1, 1)
    expect(placementRenderScale(placement, 1, 2)).toBeCloseTo(base * 2, DIGITS)
  })

  test('拡大率 4・高い解像度でも，描く画素数が上限を超えない', () => {
    const placement = leftPlacement()
    const scale = placementRenderScale(placement, 4, 3)
    const pixels = placement.pageSize.width * scale * placement.pageSize.height * scale
    expect(pixels).toBeLessThanOrEqual(MAX_CANVAS_PIXELS * (1 + 1e-9))
  })
})
