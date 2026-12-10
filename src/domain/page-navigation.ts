// 見るだけモードのページ送りの計算（次に表示するページ，先に描いておくページ）．
// ページ番号は 1 始まり．1 画面に並べるページ数（pagesPerView）を引数に取り，
// 見開き表示（優先度 B．2 ページずつ送る）を後から足せるようにしている．

/** ページを送る向き */
export type PageDirection = 'previous' | 'next'

/** 1 画面に 1 ページだけ表示するときの，1 画面あたりのページ数 */
export const SINGLE_PAGES_PER_VIEW = 1

/** 引数のページ数と 1 画面あたりのページ数が前提を満たすかを確かめる */
function assertPageCounts(pageCount: number, pagesPerView: number): void {
  if (!Number.isInteger(pageCount) || pageCount < 1) {
    throw new Error(`pageCount は 1 以上の整数にしてください: ${pageCount}`)
  }
  if (!Number.isInteger(pagesPerView) || pagesPerView < 1) {
    throw new Error(`pagesPerView は 1 以上の整数にしてください: ${pagesPerView}`)
  }
}

/** ページ番号を 1〜pageCount の範囲に収める */
export function clampPageNumber(pageNumber: number, pageCount: number): number {
  assertPageCounts(pageCount, SINGLE_PAGES_PER_VIEW)
  return Math.min(Math.max(Math.round(pageNumber), 1), pageCount)
}

/**
 * ページを送った後の，画面の先頭のページ番号．端を越える送りは，端で止まる（同じ番号を返す）．
 * @param firstPage 今表示している画面の先頭のページ番号（1 始まり）
 * @param pagesPerView 1 画面に並べるページ数（1 ページ表示なら 1，見開きなら 2）
 */
export function movePage(
  firstPage: number,
  direction: PageDirection,
  pageCount: number,
  pagesPerView: number = SINGLE_PAGES_PER_VIEW,
): number {
  assertPageCounts(pageCount, pagesPerView)
  const current = clampPageNumber(firstPage, pageCount)
  if (direction === 'previous') return Math.max(current - pagesPerView, 1)
  const next = current + pagesPerView
  return next > pageCount ? current : next
}

/**
 * 1 画面に表示するページ番号の一覧（先頭のページから順に，最後のページを越えない分だけ）．
 * @param firstPage 画面の先頭のページ番号（1 始まり）
 */
export function pagesInView(
  firstPage: number,
  pageCount: number,
  pagesPerView: number = SINGLE_PAGES_PER_VIEW,
): number[] {
  assertPageCounts(pageCount, pagesPerView)
  const current = clampPageNumber(firstPage, pageCount)
  const pages: number[] = []
  for (let page = current; page < current + pagesPerView && page <= pageCount; page++) {
    pages.push(page)
  }
  return pages
}

/**
 * ページ送りで待たせないよう，先に描いておくページ番号の一覧．
 * 表示中の画面のページ，次の画面のページ，前の画面のページの順に並べる（描く順の優先度）．
 * 重複は除く．
 */
export function pagesToPrepare(
  firstPage: number,
  pageCount: number,
  pagesPerView: number = SINGLE_PAGES_PER_VIEW,
): number[] {
  const current = pagesInView(firstPage, pageCount, pagesPerView)
  const next = pagesInView(
    movePage(firstPage, 'next', pageCount, pagesPerView),
    pageCount,
    pagesPerView,
  )
  const previous = pagesInView(
    movePage(firstPage, 'previous', pageCount, pagesPerView),
    pageCount,
    pagesPerView,
  )
  return [...new Set([...current, ...next, ...previous])]
}
