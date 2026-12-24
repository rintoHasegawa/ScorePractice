// e2e で見るだけモード（PDF の表示）を操作し，描かれた様子を測るための補助関数．
// タップ・スワイプ・ピンチは helpers/touch.ts の指の操作を表示領域の位置に当てて使う．
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { OPEN_TIMEOUT_MS } from './notation.ts'
import { tapPoint } from './practice.ts'
import { boxOf, openTouchSession, pinch, swipe } from './touch.ts'

/** ダブルタップと見なされないよう，続けてタップするときにあける時間（ミリ秒．判定は 300 ms 以内） */
export const TAP_INTERVAL_MS = 450

/** タップ・スワイプの後の待ち方 */
export interface GestureOptions {
  /** true なら，操作の後にダブルタップと見なされないよう TAP_INTERVAL_MS だけ間をあける（既定は false） */
  pauseAfter?: boolean
}

/** 見るだけモードの各部品 */
export function viewer(page: Page): {
  region: Locator
  surface: Locator
  pageContainer: Locator
  indicator: Locator
} {
  const region = page.getByRole('region', { name: '見るだけモード' })
  return {
    region,
    surface: region.getByTestId('pdf-viewer-surface'),
    pageContainer: region.getByTestId('pdf-page'),
    indicator: region.getByTestId('pdf-page-indicator'),
  }
}

/** PDF を開き終えて，最初のページが描かれるまで待つ（読み込めない PDF では使わない） */
export async function waitForPdfOpen(page: Page): Promise<void> {
  await expect(viewer(page).pageContainer).toHaveAttribute('data-rendered-page', /^\d+$/, {
    timeout: OPEN_TIMEOUT_MS,
  })
}

/** 表示領域の中で，横方向の割合 ratioX・縦の中央の点（ビューポート基準） */
export async function pointInSurface(
  page: Page,
  ratioX: number,
): Promise<{ x: number; y: number }> {
  const box = await boxOf(viewer(page).surface)
  return { x: box.x + box.width * ratioX, y: box.y + box.height / 2 }
}

/** 指定があれば，ダブルタップと見なされないよう間をあける */
async function pauseIfAsked(page: Page, options: GestureOptions): Promise<void> {
  if (options.pauseAfter === true) await page.waitForTimeout(TAP_INTERVAL_MS)
}

/** 表示領域の横方向の割合 ratioX の位置をタップする */
export async function tapAt(
  page: Page,
  ratioX: number,
  options: GestureOptions = {},
): Promise<void> {
  const point = await pointInSurface(page, ratioX)
  await page.touchscreen.tap(point.x, point.y)
  await pauseIfAsked(page, options)
}

/**
 * 表示領域の横方向の割合 ratioX の位置をダブルタップする．
 * 2 回のタップを続けて送る．1 回目の処理が済むのを待ってから 2 回目を送ると，画面の処理が重いときに
 * 間隔が延び，アプリがダブルタップとみなす上限（300 ms）を超えることがある
 */
export async function doubleTapAt(page: Page, ratioX: number): Promise<void> {
  const session = await openTouchSession(page)
  const point = await pointInSurface(page, ratioX)
  await Promise.all([tapPoint(session, point), tapPoint(session, point)])
}

/** 指を右から左へ動かす（次のページへのスワイプ） */
export async function swipeToNext(page: Page, options: GestureOptions = {}): Promise<void> {
  const session = await openTouchSession(page)
  await swipe(session, await pointInSurface(page, 0.7), await pointInSurface(page, 0.3))
  await pauseIfAsked(page, options)
}

/** 指を左から右へ動かす（前のページへのスワイプ） */
export async function swipeToPrevious(page: Page, options: GestureOptions = {}): Promise<void> {
  const session = await openTouchSession(page)
  await swipe(session, await pointInSurface(page, 0.3), await pointInSurface(page, 0.7))
  await pauseIfAsked(page, options)
}

/** 表示領域の中央で指を広げて拡大する（間隔 100 px → 300 px．拡大率は約 3 倍） */
export async function zoomIn(page: Page): Promise<void> {
  const session = await openTouchSession(page)
  await pinch(session, await pointInSurface(page, 0.5), 100, 300)
}

/** 今の拡大率（data-zoom の値） */
export async function currentZoom(page: Page): Promise<number> {
  return Number(await viewer(page).pageContainer.getAttribute('data-zoom'))
}

/** 描かれたページの canvas のうち，白でない画素の割合 */
export async function nonWhiteRatio(canvas: Locator): Promise<number> {
  return canvas.evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) throw new Error('canvas ではありません')
    const context = element.getContext('2d')
    if (context === null) throw new Error('2d の描画面を取れません')
    const { data } = context.getImageData(0, 0, element.width, element.height)
    let nonWhite = 0
    for (let index = 0; index < data.length; index += 4) {
      const isWhite = data[index] > 240 && data[index + 1] > 240 && data[index + 2] > 240
      const isOpaque = data[index + 3] > 0
      if (isOpaque && !isWhite) nonWhite++
    }
    return nonWhite / (data.length / 4)
  })
}

/** 描かれたページの canvas の画素の中身（ページの違いを比べる用） */
export async function canvasDataUrl(canvas: Locator): Promise<string> {
  return canvas.evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) throw new Error('canvas ではありません')
    return element.toDataURL()
  })
}
