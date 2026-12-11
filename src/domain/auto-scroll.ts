// 練習モードの自動スクロールの計算（SPEC_01「再生位置の表示と自動スクロール」）．
// 位置はすべて，楽譜の縦に長い 1 枚の上端からの px で表す．

/** カーソルのある段の上端を，表示範囲の上からどの割合の位置に合わせるか（上から 3 分の 1） */
export const AUTO_SCROLL_ANCHOR_RATIO = 1 / 3

/** 同じ段とみなす，カーソルの上端の位置の差（px．描画の誤差を許す） */
const SAME_SYSTEM_TOLERANCE_PX = 1

/** 縦の範囲（px） */
export interface VerticalRange {
  /** 上端（楽譜の上端から） */
  topPx: number
  heightPx: number
}

/** スクロールする要素の今の様子（px） */
export interface ScrollViewport {
  /** 今のスクロール位置（表示範囲の上端） */
  scrollTopPx: number
  /** 表示範囲の高さ */
  viewportHeightPx: number
  /** スクロールする中身全体の高さ */
  contentHeightPx: number
}

/**
 * カーソルのある段を表示範囲の上から 3 分の 1 あたりに置くための，スクロール位置．
 * 中身の上端・下端を越えないよう丸める．
 * @param systemTopPx 段の上端（楽譜の上端から）
 */
export function autoScrollTopFor(systemTopPx: number, viewport: ScrollViewport): number {
  const maxScrollTop = Math.max(0, viewport.contentHeightPx - viewport.viewportHeightPx)
  const target = systemTopPx - viewport.viewportHeightPx * AUTO_SCROLL_ANCHOR_RATIO
  return Math.min(maxScrollTop, Math.max(0, target))
}

/** 範囲全体が表示範囲に収まっているか */
export function isRangeVisible(range: VerticalRange, viewport: ScrollViewport): boolean {
  return (
    range.topPx >= viewport.scrollTopPx &&
    range.topPx + range.heightPx <= viewport.scrollTopPx + viewport.viewportHeightPx
  )
}

/**
 * カーソルが別の段に移ったか．カーソルは段の上端から下端までの縦線のため，上端の位置で段を見分ける．
 * @param previousTopPx 前のカーソルの上端．前に表示していなければ null
 */
export function isOtherSystem(previousTopPx: number | null, topPx: number): boolean {
  return previousTopPx === null || Math.abs(previousTopPx - topPx) > SAME_SYSTEM_TOLERANCE_PX
}

/**
 * カーソルのある段を表示範囲に収めるための，スクロール位置．段の上端を上から 3 分の 1 あたりに置くと段の下端が
 * 表示範囲からはみ出すとき（半々の表示等で表示範囲が低いとき）は，段の下端が表示範囲の下端に来るまで上げる
 * （段が表示範囲より高いときは，段の上端を表示範囲の上端に合わせる）．中身の上端・下端を越えないよう丸める．
 * 段が収まるときは autoScrollTopFor と同じ位置になる
 * @param range 段の縦の範囲（楽譜の上端から）
 */
export function autoScrollTopForRange(range: VerticalRange, viewport: ScrollViewport): number {
  const anchored = range.topPx - viewport.viewportHeightPx * AUTO_SCROLL_ANCHOR_RATIO
  const bottomAligned = range.topPx + range.heightPx - viewport.viewportHeightPx
  const target = Math.min(range.topPx, Math.max(anchored, bottomAligned))
  const maxScrollTop = Math.max(0, viewport.contentHeightPx - viewport.viewportHeightPx)
  return Math.min(maxScrollTop, Math.max(0, target))
}
