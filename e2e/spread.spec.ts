import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { addAndOpen, backToHome, expectHomeScreen, openFromList } from './helpers/library.ts'
import { fixturePath } from './helpers/notation.ts'
import { boxOf, openTouchSession, pinch, swipe } from './helpers/touch.ts'

// 見るだけモードの見開き表示（SPEC_01「見開き表示」，SPEC_02「PDF 表示（見るだけモード）」）を確かめる．
// 表示領域が縦より横に長いときに 2 ページを並べ，2 ページずつ送る．
// PDF は src/test-fixtures/ の自作のもの（scripts/generate-test-pdf.py で生成）:
// - four-pages.pdf: A4 縦の 4 ページ / three-pages.pdf: A4 縦の 3 ページ / one-page.pdf: A4 縦の 1 ページ
// - mixed-sizes.pdf: 1 ページ目が A4 縦，2 ページ目が A4 横

/** 横向き（タブレットを横に置いたとき相当） */
const LANDSCAPE = { width: 1280, height: 800 }
/** 縦向き（playwright.config.ts の既定と同じ） */
const PORTRAIT = { width: 800, height: 1280 }

/** ダブルタップと見なされないよう，続けてタップするときにあける時間（ミリ秒．判定は 300 ms 以内） */
const TAP_INTERVAL_MS = 450

/** 見るだけモードの各部品 */
function viewer(page: Page): { surface: Locator; pageContainer: Locator; indicator: Locator } {
  const region = page.getByRole('region', { name: '見るだけモード' })
  return {
    surface: region.getByTestId('pdf-viewer-surface'),
    pageContainer: region.getByTestId('pdf-page'),
    indicator: region.getByTestId('pdf-page-indicator'),
  }
}

/** ページの画像（canvas） */
function pageImage(page: Page, pageNumber: number): Locator {
  return page.getByRole('img', { name: `楽譜の ${pageNumber} ページ目` })
}

/** 見開きで pages のページが描かれ，ページ番号の表示が indicatorText になっていることを確かめる */
async function expectSpread(
  page: Page,
  pages: readonly number[],
  indicatorText: string,
): Promise<void> {
  const { surface, pageContainer, indicator } = viewer(page)
  await expect(surface).toHaveAttribute('data-spread', 'true')
  await expect(indicator).toHaveText(indicatorText)
  await expect(pageContainer).toHaveAttribute('data-rendered-pages', pages.join(','))
  await expect(pageContainer).toHaveAttribute('data-rendered-page', String(pages[0]))
  for (const pageNumber of pages) await expect(pageImage(page, pageNumber)).toBeVisible()
}

/** 1 ページ表示で pageNumber ページ目が描かれ，ページ番号の表示が「N / pageCount」になっていることを確かめる */
async function expectSingle(page: Page, pageNumber: number, pageCount: number): Promise<void> {
  const { surface, pageContainer, indicator } = viewer(page)
  await expect(surface).toHaveAttribute('data-spread', 'false')
  await expect(indicator).toHaveText(`${pageNumber} / ${pageCount}`)
  await expect(pageContainer).toHaveAttribute('data-rendered-pages', String(pageNumber))
  await expect(pageImage(page, pageNumber)).toBeVisible()
}

/** 表示領域の中で，横方向の割合 ratioX・縦の中央の点（ビューポート基準） */
async function pointInSurface(page: Page, ratioX: number): Promise<{ x: number; y: number }> {
  const box = await boxOf(viewer(page).surface)
  return { x: box.x + box.width * ratioX, y: box.y + box.height / 2 }
}

/** 表示領域の横方向の割合 ratioX の位置をタップし，ダブルタップと見なされないよう間をあける */
async function tapAt(page: Page, ratioX: number): Promise<void> {
  const point = await pointInSurface(page, ratioX)
  await page.touchscreen.tap(point.x, point.y)
  await page.waitForTimeout(TAP_INTERVAL_MS)
}

/** 右端をタップする（次の画面へ） */
async function tapRight(page: Page): Promise<void> {
  await tapAt(page, 0.95)
}

/** 左端をタップする（前の画面へ） */
async function tapLeft(page: Page): Promise<void> {
  await tapAt(page, 0.05)
}

/** 指を右から左へ動かす（次の画面へのスワイプ） */
async function swipeToNext(page: Page): Promise<void> {
  const session = await openTouchSession(page)
  await swipe(session, await pointInSurface(page, 0.7), await pointInSurface(page, 0.3))
  await page.waitForTimeout(TAP_INTERVAL_MS)
}

/** 指を左から右へ動かす（前の画面へのスワイプ） */
async function swipeToPrevious(page: Page): Promise<void> {
  const session = await openTouchSession(page)
  await swipe(session, await pointInSurface(page, 0.3), await pointInSurface(page, 0.7))
  await page.waitForTimeout(TAP_INTERVAL_MS)
}

/** 表示領域の中央で指を広げて拡大する（間隔 100 px → 300 px．拡大率は約 3 倍） */
async function zoomIn(page: Page): Promise<void> {
  const session = await openTouchSession(page)
  await pinch(session, await pointInSurface(page, 0.5), 100, 300)
}

/** 今の拡大率（data-zoom の値） */
async function currentZoom(page: Page): Promise<number> {
  return Number(await viewer(page).pageContainer.getAttribute('data-zoom'))
}

/** 中央でダブルタップする */
async function doubleTapCenter(page: Page): Promise<void> {
  const point = await pointInSurface(page, 0.5)
  await page.touchscreen.tap(point.x, point.y)
  await page.touchscreen.tap(point.x, point.y)
}

/** 要素の枠が，表示領域の枠に収まっているか（1 px の誤差を許す） */
async function isInsideSurface(page: Page, locator: Locator): Promise<boolean> {
  const surfaceBox = await boxOf(viewer(page).surface)
  const box = await boxOf(locator)
  return (
    box.x >= surfaceBox.x - 1 &&
    box.y >= surfaceBox.y - 1 &&
    box.x + box.width <= surfaceBox.x + surfaceBox.width + 1 &&
    box.y + box.height <= surfaceBox.y + surfaceBox.height + 1
  )
}

/** 描かれたページの canvas のうち，白でない画素の割合 */
async function nonWhiteRatio(canvas: Locator): Promise<number> {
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
async function canvasDataUrl(canvas: Locator): Promise<string> {
  return canvas.evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) throw new Error('canvas ではありません')
    return element.toDataURL()
  })
}

/** テスト用の PDF を「楽譜を追加」で加えて開く */
async function openFixturePdf(page: Page, fileName: string): Promise<void> {
  await addAndOpen(page, fixturePath(fileName))
}

/** 4 ページの PDF を横向きで開き，1・2 ページ目の見開きが描かれるまで待つ */
async function openFourPagesSpread(page: Page): Promise<void> {
  await openFixturePdf(page, 'four-pages.pdf')
  await expectSpread(page, [1, 2], '1-2 / 4')
}

test.beforeEach(async ({ page }) => {
  await page.goto('./')
  await expectHomeScreen(page)
})

test.describe('横向きの見開きの表示', () => {
  test.use({ viewport: LANDSCAPE })

  test('横向きで 4 ページの PDF を開くと，1・2 ページ目が並んで「1-2 / 4」と表示される', async ({
    page,
  }) => {
    await openFixturePdf(page, 'four-pages.pdf')
    await expectSpread(page, [1, 2], '1-2 / 4')
  })

  test('見開きでは，左に奇数ページ（1 ページ目），右に偶数ページ（2 ページ目）が並ぶ', async ({
    page,
  }) => {
    await openFourPagesSpread(page)
    const left = await boxOf(pageImage(page, 1))
    const right = await boxOf(pageImage(page, 2))
    expect(left.x).toBeLessThan(right.x)
  })

  test('見開きの 2 ページは重ならず，間が少しあいている', async ({ page }) => {
    await openFourPagesSpread(page)
    const left = await boxOf(pageImage(page, 1))
    const right = await boxOf(pageImage(page, 2))
    const gap = right.x - (left.x + left.width)
    expect(gap).toBeGreaterThan(0)
    expect(gap).toBeLessThan(LANDSCAPE.width * 0.05)
  })

  test('見開きの 2 ページは，高さと上端がそろう', async ({ page }) => {
    await openFourPagesSpread(page)
    const left = await boxOf(pageImage(page, 1))
    const right = await boxOf(pageImage(page, 2))
    expect(Math.abs(left.height - right.height)).toBeLessThan(1)
    expect(Math.abs(left.y - right.y)).toBeLessThan(1)
  })

  test('見開きの 2 ページは，どちらも表示領域に収まる', async ({ page }) => {
    await openFourPagesSpread(page)
    expect(await isInsideSurface(page, pageImage(page, 1))).toBe(true)
    expect(await isInsideSurface(page, pageImage(page, 2))).toBe(true)
  })

  test('見開きの 2 つの canvas は，どちらも真っ白ではなく，中身が違う', async ({ page }) => {
    await openFourPagesSpread(page)
    const left = pageImage(page, 1)
    const right = pageImage(page, 2)
    expect(await nonWhiteRatio(left)).toBeGreaterThan(0.001)
    expect(await nonWhiteRatio(right)).toBeGreaterThan(0.001)
    expect(await canvasDataUrl(left)).not.toBe(await canvasDataUrl(right))
  })

  test('開いた直後は拡大していない（拡大率 1）', async ({ page }) => {
    await openFourPagesSpread(page)
    await expect(viewer(page).pageContainer).toHaveAttribute('data-zoom', '1.00')
  })
})

test.describe('見開きのページ送り', () => {
  test.use({ viewport: LANDSCAPE })

  test('右端をタップすると，2 ページ進んで「3-4 / 4」になる', async ({ page }) => {
    await openFourPagesSpread(page)
    await tapRight(page)
    await expectSpread(page, [3, 4], '3-4 / 4')
  })

  test('指を右から左へ動かすと，2 ページ進んで「3-4 / 4」になる', async ({ page }) => {
    await openFourPagesSpread(page)
    await swipeToNext(page)
    await expectSpread(page, [3, 4], '3-4 / 4')
  })

  test('左端をタップすると，2 ページ戻って「1-2 / 4」になる', async ({ page }) => {
    await openFourPagesSpread(page)
    await tapRight(page)
    await expectSpread(page, [3, 4], '3-4 / 4')
    await tapLeft(page)
    await expectSpread(page, [1, 2], '1-2 / 4')
  })

  test('指を左から右へ動かすと，2 ページ戻って「1-2 / 4」になる', async ({ page }) => {
    await openFourPagesSpread(page)
    await swipeToNext(page)
    await expectSpread(page, [3, 4], '3-4 / 4')
    await swipeToPrevious(page)
    await expectSpread(page, [1, 2], '1-2 / 4')
  })

  test('最後の画面で右端をタップしても，最後の画面のまま', async ({ page }) => {
    await openFourPagesSpread(page)
    await tapRight(page)
    await expectSpread(page, [3, 4], '3-4 / 4')
    await tapRight(page)
    await expectSpread(page, [3, 4], '3-4 / 4')
  })

  test('最後の画面で次へスワイプしても，最後の画面のまま', async ({ page }) => {
    await openFourPagesSpread(page)
    await swipeToNext(page)
    await expectSpread(page, [3, 4], '3-4 / 4')
    await swipeToNext(page)
    await expectSpread(page, [3, 4], '3-4 / 4')
  })

  test('最初の画面で左端をタップしても，最初の画面のまま', async ({ page }) => {
    await openFourPagesSpread(page)
    await tapLeft(page)
    await expectSpread(page, [1, 2], '1-2 / 4')
  })

  test('最初の画面で前へスワイプしても，最初の画面のまま', async ({ page }) => {
    await openFourPagesSpread(page)
    await swipeToPrevious(page)
    await expectSpread(page, [1, 2], '1-2 / 4')
  })

  test('送った先の 2 つの canvas も，真っ白ではない', async ({ page }) => {
    await openFourPagesSpread(page)
    await tapRight(page)
    await expectSpread(page, [3, 4], '3-4 / 4')
    expect(await nonWhiteRatio(pageImage(page, 3))).toBeGreaterThan(0.001)
    expect(await nonWhiteRatio(pageImage(page, 4))).toBeGreaterThan(0.001)
  })
})

test.describe('総ページ数が奇数の PDF の見開き', () => {
  test.use({ viewport: LANDSCAPE })

  /** 3 ページの PDF を開き，最後の画面（3 ページ目だけ）まで送る */
  async function openThreePagesAtLast(page: Page): Promise<void> {
    await openFixturePdf(page, 'three-pages.pdf')
    await expectSpread(page, [1, 2], '1-2 / 3')
    await tapRight(page)
    await expectSpread(page, [3], '3 / 3')
  }

  test('最後の画面は 3 ページ目だけになり，「3 / 3」と表示される', async ({ page }) => {
    await openThreePagesAtLast(page)
    await expect(page.getByRole('img', { name: /^楽譜の \d+ ページ目$/ })).toHaveCount(1)
  })

  test('最後の 1 ページは，表示領域の左側に置かれる（右が空く）', async ({ page }) => {
    await openThreePagesAtLast(page)
    const surfaceBox = await boxOf(viewer(page).surface)
    const box = await boxOf(pageImage(page, 3))
    expect(box.x + box.width).toBeLessThanOrEqual(surfaceBox.x + surfaceBox.width / 2 + 1)
  })

  test('最後の 1 ページは，2 ページの画面のページと同じ高さで表示される', async ({ page }) => {
    await openFixturePdf(page, 'three-pages.pdf')
    await expectSpread(page, [1, 2], '1-2 / 3')
    const pairHeight = (await boxOf(pageImage(page, 1))).height
    await tapRight(page)
    await expectSpread(page, [3], '3 / 3')
    const singleHeight = (await boxOf(pageImage(page, 3))).height
    expect(Math.abs(singleHeight - pairHeight)).toBeLessThan(1)
  })

  test('最後の画面で右端をタップしても，最後の画面のまま', async ({ page }) => {
    await openThreePagesAtLast(page)
    await tapRight(page)
    await expectSpread(page, [3], '3 / 3')
  })

  test('最後の画面から左端をタップすると，「1-2 / 3」に戻る', async ({ page }) => {
    await openThreePagesAtLast(page)
    await tapLeft(page)
    await expectSpread(page, [1, 2], '1-2 / 3')
  })
})

test.describe('大きさの違うページの見開き', () => {
  test.use({ viewport: LANDSCAPE })

  test('縦長と横長のページを並べても，高さがそろい，全体が表示領域に収まる', async ({ page }) => {
    await openFixturePdf(page, 'mixed-sizes.pdf')
    await expectSpread(page, [1, 2], '1-2 / 2')
    const left = await boxOf(pageImage(page, 1))
    const right = await boxOf(pageImage(page, 2))
    expect(Math.abs(left.height - right.height)).toBeLessThan(1)
    expect(right.width).toBeGreaterThan(left.width)
    expect(await isInsideSurface(page, pageImage(page, 1))).toBe(true)
    expect(await isInsideSurface(page, pageImage(page, 2))).toBe(true)
  })
})

test.describe('見開きにしない場合', () => {
  test('縦向きでは見開きにせず，1 ページだけを「1 / 4」と表示する', async ({ page }) => {
    await openFixturePdf(page, 'four-pages.pdf')
    await expectSingle(page, 1, 4)
    await expect(page.getByRole('img', { name: /^楽譜の \d+ ページ目$/ })).toHaveCount(1)
  })

  test('縦向きでは，端のタップで 1 ページずつ送られる', async ({ page }) => {
    await openFixturePdf(page, 'four-pages.pdf')
    await expectSingle(page, 1, 4)
    await tapRight(page)
    await expectSingle(page, 2, 4)
  })

  test.describe('横向き', () => {
    test.use({ viewport: LANDSCAPE })

    test('ページが 1 つしかない PDF は，横向きでも 1 ページで「1 / 1」と表示する', async ({
      page,
    }) => {
      await openFixturePdf(page, 'one-page.pdf')
      await expectSingle(page, 1, 1)
    })
  })
})

test.describe('画面の向きを変える', () => {
  test('縦向きで 4 ページ目を見ているときに横向きにすると，「3-4 / 4」になる', async ({ page }) => {
    await openFixturePdf(page, 'four-pages.pdf')
    for (const pageNumber of [2, 3, 4]) {
      await tapRight(page)
      await expectSingle(page, pageNumber, 4)
    }
    await page.setViewportSize(LANDSCAPE)
    await expectSpread(page, [3, 4], '3-4 / 4')
  })

  test('縦向きの 4 ページ目から横向きにして，縦向きに戻すと 4 ページ目に戻る', async ({ page }) => {
    await openFixturePdf(page, 'four-pages.pdf')
    for (const pageNumber of [2, 3, 4]) {
      await tapRight(page)
      await expectSingle(page, pageNumber, 4)
    }
    await page.setViewportSize(LANDSCAPE)
    await expectSpread(page, [3, 4], '3-4 / 4')
    await page.setViewportSize(PORTRAIT)
    await expectSingle(page, 4, 4)
  })

  test('横向きで「3-4 / 4」に送ってから縦向きにすると，左の 3 ページ目になる', async ({ page }) => {
    await page.setViewportSize(LANDSCAPE)
    await openFourPagesSpread(page)
    await tapRight(page)
    await expectSpread(page, [3, 4], '3-4 / 4')
    await page.setViewportSize(PORTRAIT)
    await expectSingle(page, 3, 4)
  })

  test('縦向きから横向きに変えると，見開きの 2 ページ全体が表示領域に収まる', async ({ page }) => {
    await openFixturePdf(page, 'four-pages.pdf')
    await expectSingle(page, 1, 4)
    await page.setViewportSize(LANDSCAPE)
    await expectSpread(page, [1, 2], '1-2 / 4')
    await expect.poll(() => isInsideSurface(page, pageImage(page, 1))).toBe(true)
    await expect.poll(() => isInsideSurface(page, pageImage(page, 2))).toBe(true)
  })
})

test.describe('見開きの拡大', () => {
  test.use({ viewport: LANDSCAPE })

  test('見開きで指を広げると，拡大される', async ({ page }) => {
    await openFourPagesSpread(page)
    await zoomIn(page)
    await expect.poll(() => currentZoom(page)).toBeGreaterThan(1.5)
  })

  test('拡大すると，2 ページがまとめて同じ倍率で大きくなり，並びは保たれる', async ({ page }) => {
    await openFourPagesSpread(page)
    const leftBefore = await boxOf(pageImage(page, 1))
    const rightBefore = await boxOf(pageImage(page, 2))
    await zoomIn(page)
    await expect.poll(() => currentZoom(page)).toBeGreaterThan(1.5)
    // 指を離した後の描き直しが落ち着くまで待つ
    await page.waitForTimeout(TAP_INTERVAL_MS)
    const zoom = await currentZoom(page)
    const leftAfter = await boxOf(pageImage(page, 1))
    const rightAfter = await boxOf(pageImage(page, 2))
    expect(leftAfter.height / leftBefore.height).toBeCloseTo(zoom, 1)
    expect(rightAfter.height / rightBefore.height).toBeCloseTo(zoom, 1)
    expect(Math.abs(leftAfter.y - rightAfter.y)).toBeLessThan(1)
    const gapBefore = rightBefore.x - (leftBefore.x + leftBefore.width)
    const gapAfter = rightAfter.x - (leftAfter.x + leftAfter.width)
    expect(gapAfter).toBeCloseTo(gapBefore * zoom, 0)
  })

  test('拡大中にスワイプしても，ページは送られない', async ({ page }) => {
    await openFourPagesSpread(page)
    await zoomIn(page)
    await expect.poll(() => currentZoom(page)).toBeGreaterThan(1.5)
    await swipeToNext(page)
    await expectSpread(page, [1, 2], '1-2 / 4')
    expect(await currentZoom(page)).toBeGreaterThan(1.5)
  })

  test('拡大中に指 1 本で動かすと，2 ページがまとめて動く', async ({ page }) => {
    await openFourPagesSpread(page)
    await zoomIn(page)
    await expect.poll(() => currentZoom(page)).toBeGreaterThan(1.5)
    await page.waitForTimeout(TAP_INTERVAL_MS)
    const leftBefore = await boxOf(pageImage(page, 1))
    const rightBefore = await boxOf(pageImage(page, 2))
    await swipeToNext(page)
    await expect
      .poll(async () => (await boxOf(pageImage(page, 1))).x)
      .toBeLessThan(leftBefore.x - 50)
    const leftAfter = await boxOf(pageImage(page, 1))
    const rightAfter = await boxOf(pageImage(page, 2))
    expect(rightAfter.x - leftAfter.x).toBeCloseTo(rightBefore.x - leftBefore.x, 0)
  })

  test('拡大中にダブルタップすると，拡大が解除され，2 ページ全体が表示領域に収まる', async ({
    page,
  }) => {
    await openFourPagesSpread(page)
    await zoomIn(page)
    await expect.poll(() => currentZoom(page)).toBeGreaterThan(1.5)
    await page.waitForTimeout(TAP_INTERVAL_MS)
    await doubleTapCenter(page)
    await expect(viewer(page).pageContainer).toHaveAttribute('data-zoom', '1.00')
    await expect.poll(() => isInsideSurface(page, pageImage(page, 1))).toBe(true)
    await expect.poll(() => isInsideSurface(page, pageImage(page, 2))).toBe(true)
    await expectSpread(page, [1, 2], '1-2 / 4')
  })
})

test.describe('見開きで最後に見ていたページ', () => {
  test('横向きで「3-4 / 4」に送ってホーム画面に戻り，開き直すと「3-4 / 4」から表示される', async ({
    page,
  }) => {
    await page.setViewportSize(LANDSCAPE)
    await openFourPagesSpread(page)
    await tapRight(page)
    await expectSpread(page, [3, 4], '3-4 / 4')
    await backToHome(page)
    await openFromList(page, 'four-pages')
    await expectSpread(page, [3, 4], '3-4 / 4')
  })

  test('横向きで「3-4 / 4」に送った後，縦向きで開き直すと左の 3 ページ目から表示される', async ({
    page,
  }) => {
    await page.setViewportSize(LANDSCAPE)
    await openFourPagesSpread(page)
    await tapRight(page)
    await expectSpread(page, [3, 4], '3-4 / 4')
    await backToHome(page)
    await page.setViewportSize(PORTRAIT)
    await openFromList(page, 'four-pages')
    await expectSingle(page, 3, 4)
  })

  test('縦向きで 4 ページ目を見て戻り，横向きで開き直すと，4 ページ目を含む「3-4 / 4」が表示される', async ({
    page,
  }) => {
    await openFixturePdf(page, 'four-pages.pdf')
    for (const pageNumber of [2, 3, 4]) {
      await tapRight(page)
      await expectSingle(page, pageNumber, 4)
    }
    await backToHome(page)
    await page.setViewportSize(LANDSCAPE)
    await openFromList(page, 'four-pages')
    await expectSpread(page, [3, 4], '3-4 / 4')
  })
})
