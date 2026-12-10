// 見るだけモードの見開き表示の計算（見開きにするかの判定，画面の先頭のページ，ページの並べ方，ページ番号の表示）．
// 見開きは 1・2 ページ目，3・4 ページ目，…の組で並べ，左を奇数ページにする（SPEC_01「見るだけモード」）．
import type { Size } from './geometry.ts'
import { SINGLE_PAGES_PER_VIEW, clampPageNumber, pagesInView } from './page-navigation.ts'
import { canvasPixelRatio } from './view-transform.ts'

/** 見開き表示のときの，1 画面あたりのページ数 */
export const SPREAD_PAGES_PER_VIEW = 2

/** 見開きで並べたページの間の余白（拡大率 1 のときの CSS ピクセル） */
export const SPREAD_GAP_PX = 8

/**
 * 1 画面に並べるページ数を決める．表示領域が縦より横に長いとき（端末が横向きのとき）は見開き（2），
 * それ以外は 1．ページが 1 つしかない PDF は並べるものが無いため，横向きでも 1 とする．
 * @param containerSize 表示領域の大きさ（CSS ピクセル）
 */
export function pagesPerViewFor(containerSize: Size, pageCount: number): number {
  if (pageCount < SPREAD_PAGES_PER_VIEW) return SINGLE_PAGES_PER_VIEW
  return containerSize.width > containerSize.height ? SPREAD_PAGES_PER_VIEW : SINGLE_PAGES_PER_VIEW
}

/**
 * あるページを含む画面の先頭のページ番号．見開きなら，そのページを含む組の左（奇数）のページ．
 * 範囲外のページ番号は 1〜pageCount に収めてから求める．
 * @param pageNumber 1 始まりのページ番号
 * @param pagesPerView 1 画面に並べるページ数
 */
export function firstPageOfView(
  pageNumber: number,
  pageCount: number,
  pagesPerView: number = SINGLE_PAGES_PER_VIEW,
): number {
  if (!Number.isInteger(pagesPerView) || pagesPerView < 1) {
    throw new Error(`pagesPerView は 1 以上の整数にしてください: ${pagesPerView}`)
  }
  const page = clampPageNumber(pageNumber, pageCount)
  return Math.floor((page - 1) / pagesPerView) * pagesPerView + 1
}

/**
 * ページ番号の表示（「1 / 4」，見開きなら「1-2 / 4」）．
 * 見開きでも，ページが 1 つだけの画面（総ページ数が奇数のときの最後）は「5 / 5」とする．
 * @param firstPage 画面の先頭のページ番号（1 始まり）
 */
export function pageIndicatorText(
  firstPage: number,
  pageCount: number,
  pagesPerView: number = SINGLE_PAGES_PER_VIEW,
): string {
  const pages = pagesInView(firstPage, pageCount, pagesPerView)
  const first = pages[0]
  const last = pages[pages.length - 1]
  const range = first === last ? `${first}` : `${first}-${last}`
  return `${range} / ${pageCount}`
}

/** 画面に並べるページ 1 つ */
export interface ViewPage {
  /** 1 始まりのページ番号 */
  pageNumber: number
  /** ページの大きさ（PDF の pt） */
  size: Size
}

/** 並べたページ 1 つの置き場所（拡大率 1 のときの，並べた全体の左上から見た CSS ピクセル） */
export interface PagePlacement {
  pageNumber: number
  /** ページの大きさ（PDF の pt） */
  pageSize: Size
  x: number
  y: number
  width: number
  height: number
}

/** 1 画面に並べたページの全体の大きさと，各ページの置き場所 */
export interface ViewLayout {
  /** 並べた全体の大きさ（拡大率 1 のときの CSS ピクセル）．この全体を 1 枚のページとして拡大・移動する */
  size: Size
  placements: PagePlacement[]
}

/** 大きさが正の値かを確かめる */
function assertPositiveSize(size: Size, name: string): void {
  if (!(size.width > 0 && size.height > 0)) {
    throw new Error(`${name} の幅と高さは正の値にしてください: ${size.width} x ${size.height}`)
  }
}

/**
 * 1 画面に並べるページの置き場所を求める．ページは左から順に，同じ高さにそろえて間をあけて並べ，
 * 並べた全体が表示領域に収まる大きさにする（ページの大きさが違う PDF でも，高さがそろう）．
 * ページが枠の数より少ないとき（総ページ数が奇数のときの最後の見開き）は，右の枠を空ける．
 * 空ける枠の幅は最後のページと同じにし，ページは見開きの左の位置に置く．
 * 1 ページだけを 1 つの枠に並べるときは，fittedSizeOf と同じ大きさになる．
 * @param pages 並べるページ（左から順．1 つ以上，slotCount 以下）
 * @param slotCount 枠の数（1 画面あたりのページ数）
 * @param containerSize 表示領域の大きさ（CSS ピクセル）
 * @param gapPx ページの間の余白（CSS ピクセル）
 */
export function layoutView(
  pages: readonly ViewPage[],
  slotCount: number,
  containerSize: Size,
  gapPx: number = SPREAD_GAP_PX,
): ViewLayout {
  if (pages.length === 0 || pages.length > slotCount) {
    throw new Error(`並べるページの数が枠の数に合いません: ${pages.length} / ${slotCount}`)
  }
  assertPositiveSize(containerSize, 'containerSize')
  for (const page of pages) assertPositiveSize(page.size, `${page.pageNumber} ページ目の大きさ`)

  // 高さを 1 にそろえたときの各枠の幅（空ける枠は最後のページと同じ幅）
  const aspectRatios = pages.map((page) => page.size.width / page.size.height)
  const lastAspectRatio = aspectRatios[aspectRatios.length - 1] ?? 1
  const slotAspectRatios = [
    ...aspectRatios,
    ...Array.from({ length: slotCount - pages.length }, () => lastAspectRatio),
  ]
  const totalAspectRatio = slotAspectRatios.reduce((sum, ratio) => sum + ratio, 0)
  // 表示領域が極端に狭いときでも，ページの幅が残るよう余白を幅の半分までに抑える
  const totalGapPx = Math.min(gapPx * (slotCount - 1), containerSize.width / 2)
  const slotGapPx = slotCount > 1 ? totalGapPx / (slotCount - 1) : 0
  const heightPx = Math.min(
    containerSize.height,
    (containerSize.width - totalGapPx) / totalAspectRatio,
  )

  const placements: PagePlacement[] = []
  let x = 0
  pages.forEach((page, index) => {
    const width = heightPx * (aspectRatios[index] ?? 1)
    placements.push({
      pageNumber: page.pageNumber,
      pageSize: page.size,
      x,
      y: 0,
      width,
      height: heightPx,
    })
    x += width + slotGapPx
  })
  return {
    size: { width: heightPx * totalAspectRatio + totalGapPx, height: heightPx },
    placements,
  }
}

/**
 * 並べたページを canvas に描くときの倍率（1 pt を canvas の何画素で描くか）．
 * 拡大率と画面の解像度に合わせ，画素数の上限を超えないようにする（pageRenderScale と同じ考え方）．
 * @param placement layoutView で求めたページの置き場所
 * @param zoom 拡大率（並べた全体が収まる大きさが 1）
 * @param devicePixelRatio 画面の解像度（window.devicePixelRatio）
 */
export function placementRenderScale(
  placement: PagePlacement,
  zoom: number,
  devicePixelRatio: number,
): number {
  const scale = (placement.height / placement.pageSize.height) * zoom
  const cssSize = {
    width: placement.pageSize.width * scale,
    height: placement.pageSize.height * scale,
  }
  return scale * canvasPixelRatio(cssSize, devicePixelRatio)
}
