import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { addAndOpen, expectHomeScreen } from './helpers/library.ts'
import { boxOf, openTouchSession, pinch, swipe } from './helpers/touch.ts'

// 見るだけモード（SPEC_01「見るだけモード」の優先度 A，SPEC_02「PDF 表示」「エラーの扱い」）を確かめる．
// PDF は src/test-fixtures/ の自作のもの（four-pages.pdf: 各ページに「Page 1」〜「Page 4」）を使う．

const FIXTURE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../src/test-fixtures',
)
const FOUR_PAGES_PDF = path.join(FIXTURE_DIR, 'four-pages.pdf')
const BROKEN_PDF = path.join(FIXTURE_DIR, 'broken.pdf')

/** ダブルタップと見なされないよう，続けてタップするときにあける時間（ミリ秒．判定は 300 ms 以内） */
const TAP_INTERVAL_MS = 450

/** 「楽譜を追加」で PDF を加え，一覧から開く */
async function openPdf(page: Page, filePath: string): Promise<void> {
  await addAndOpen(page, filePath)
}

/** 見るだけモードの各部品 */
function viewer(page: Page): {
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

/** 4 ページの PDF を開き，1 ページ目が描かれるまで待つ */
async function openFourPages(page: Page): Promise<void> {
  await openPdf(page, FOUR_PAGES_PDF)
  await expectShowingPage(page, 1)
}

/** 指定したページが描かれて表示され，ページ番号もそのページになっていることを確かめる */
async function expectShowingPage(page: Page, pageNumber: number): Promise<void> {
  const { pageContainer, indicator } = viewer(page)
  await expect(indicator).toHaveText(`${pageNumber} / 4`)
  await expect(pageContainer).toHaveAttribute('data-rendered-page', String(pageNumber))
  await expect(page.getByRole('img', { name: `楽譜の ${pageNumber} ページ目` })).toBeVisible()
}

/** 表示領域の中で，横方向の割合 ratioX・縦の中央の点（ビューポート基準） */
async function pointInSurface(page: Page, ratioX: number): Promise<{ x: number; y: number }> {
  const box = await boxOf(viewer(page).surface)
  return { x: box.x + box.width * ratioX, y: box.y + box.height / 2 }
}

/** 表示領域の横方向の割合 ratioX の位置をタップする */
async function tapAt(page: Page, ratioX: number): Promise<void> {
  const point = await pointInSurface(page, ratioX)
  await page.touchscreen.tap(point.x, point.y)
}

/** 指を右から左へ動かす（次のページへのスワイプ） */
async function swipeToNext(page: Page): Promise<void> {
  const session = await openTouchSession(page)
  await swipe(session, await pointInSurface(page, 0.7), await pointInSurface(page, 0.3))
}

/** 指を左から右へ動かす（前のページへのスワイプ） */
async function swipeToPrevious(page: Page): Promise<void> {
  const session = await openTouchSession(page)
  await swipe(session, await pointInSurface(page, 0.3), await pointInSurface(page, 0.7))
}

/** 表示領域の中央で指を広げて拡大する（間隔 100 px → 300 px．拡大率は約 3 倍） */
async function zoomIn(page: Page): Promise<void> {
  const session = await openTouchSession(page)
  await pinch(session, await pointInSurface(page, 0.5), 100, 300)
}

/** 今の拡大率（data-zoom の値） */
async function currentZoom(page: Page): Promise<number> {
  const value = await viewer(page).pageContainer.getAttribute('data-zoom')
  return Number(value)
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

test.beforeEach(async ({ page }) => {
  await page.goto('./')
  await expectHomeScreen(page)
})

test.describe('PDF を開く', () => {
  test('PDF を開くと，見るだけモードで 1 ページ目が描かれ「1 / 4」と表示される', async ({
    page,
  }) => {
    await openPdf(page, FOUR_PAGES_PDF)
    await expect(viewer(page).region).toBeVisible()
    await expectShowingPage(page, 1)
  })

  test('描かれた 1 ページ目の canvas は真っ白ではない（文字や線が描かれている）', async ({
    page,
  }) => {
    await openFourPages(page)
    const canvas = page.getByRole('img', { name: '楽譜の 1 ページ目' })
    expect(await nonWhiteRatio(canvas)).toBeGreaterThan(0.001)
  })

  test('ページを送ると，前と違う中身の canvas が描かれる', async ({ page }) => {
    await openFourPages(page)
    const first = await canvasDataUrl(page.getByRole('img', { name: '楽譜の 1 ページ目' }))
    await tapAt(page, 0.95)
    await expectShowingPage(page, 2)
    const second = await canvasDataUrl(page.getByRole('img', { name: '楽譜の 2 ページ目' }))
    expect(second).not.toBe(first)
  })

  test('PDF を開いた直後は，楽譜画面の見るだけモードが選ばれている', async ({ page }) => {
    await openFourPages(page)
    await expect(page.getByRole('button', { name: '見るだけ', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })
})

test.describe('スワイプでのページ送り', () => {
  test('指を右から左へ動かすと，次のページへ移る', async ({ page }) => {
    await openFourPages(page)
    await swipeToNext(page)
    await expectShowingPage(page, 2)
  })

  test('指を左から右へ動かすと，前のページへ戻る', async ({ page }) => {
    await openFourPages(page)
    await swipeToNext(page)
    await expectShowingPage(page, 2)
    await swipeToPrevious(page)
    await expectShowingPage(page, 1)
  })

  test('最初のページで前へスワイプしても，最初のページのまま', async ({ page }) => {
    await openFourPages(page)
    await swipeToPrevious(page)
    await page.waitForTimeout(TAP_INTERVAL_MS)
    await expectShowingPage(page, 1)
  })

  test('最後のページで次へスワイプしても，最後のページのまま', async ({ page }) => {
    await openFourPages(page)
    for (const pageNumber of [2, 3, 4]) {
      await swipeToNext(page)
      await expectShowingPage(page, pageNumber)
    }
    await swipeToNext(page)
    await page.waitForTimeout(TAP_INTERVAL_MS)
    await expectShowingPage(page, 4)
  })

  test('縦に指を動かしても，ページは送られない', async ({ page }) => {
    await openFourPages(page)
    const session = await openTouchSession(page)
    const box = await boxOf(viewer(page).surface)
    const x = box.x + box.width / 2
    await swipe(session, { x, y: box.y + box.height * 0.7 }, { x, y: box.y + box.height * 0.3 })
    await page.waitForTimeout(TAP_INTERVAL_MS)
    await expectShowingPage(page, 1)
  })
})

test.describe('端のタップでのページ送り', () => {
  test('右端をタップすると，次のページへ移る', async ({ page }) => {
    await openFourPages(page)
    await tapAt(page, 0.95)
    await expectShowingPage(page, 2)
  })

  test('左端をタップすると，前のページへ戻る', async ({ page }) => {
    await openFourPages(page)
    await tapAt(page, 0.95)
    await expectShowingPage(page, 2)
    await page.waitForTimeout(TAP_INTERVAL_MS)
    await tapAt(page, 0.05)
    await expectShowingPage(page, 1)
  })

  test('右端の範囲の内側寄り（画面幅の 2 割の少し内側）をタップしても，次のページへ移る', async ({
    page,
  }) => {
    await openFourPages(page)
    await tapAt(page, 0.85)
    await expectShowingPage(page, 2)
  })

  test('中央をタップしても，ページは送られない', async ({ page }) => {
    await openFourPages(page)
    await tapAt(page, 0.5)
    await page.waitForTimeout(TAP_INTERVAL_MS)
    await expectShowingPage(page, 1)
  })

  test('端のタップを間をあけて続けると，1 回ごとに 1 ページずつ進む', async ({ page }) => {
    await openFourPages(page)
    for (const pageNumber of [2, 3, 4]) {
      await tapAt(page, 0.95)
      await expectShowingPage(page, pageNumber)
      await page.waitForTimeout(TAP_INTERVAL_MS)
    }
  })

  test('最初のページで左端をタップしても，最初のページのまま', async ({ page }) => {
    await openFourPages(page)
    await tapAt(page, 0.05)
    await page.waitForTimeout(TAP_INTERVAL_MS)
    await expectShowingPage(page, 1)
  })

  test('最後のページで右端をタップしても，最後のページのまま', async ({ page }) => {
    await openFourPages(page)
    for (const pageNumber of [2, 3, 4]) {
      await tapAt(page, 0.95)
      await expectShowingPage(page, pageNumber)
      await page.waitForTimeout(TAP_INTERVAL_MS)
    }
    await tapAt(page, 0.95)
    await page.waitForTimeout(TAP_INTERVAL_MS)
    await expectShowingPage(page, 4)
  })
})

test.describe('ピンチでの拡大', () => {
  test('開いた直後は拡大していない（拡大率 1）', async ({ page }) => {
    await openFourPages(page)
    await expect(viewer(page).pageContainer).toHaveAttribute('data-zoom', '1.00')
  })

  test('指を広げると，ページが拡大される', async ({ page }) => {
    await openFourPages(page)
    await zoomIn(page)
    await expect.poll(() => currentZoom(page)).toBeGreaterThan(1.5)
  })

  test('拡大すると，描かれたページが表示領域より大きく見える', async ({ page }) => {
    await openFourPages(page)
    const surfaceBox = await boxOf(viewer(page).surface)
    await zoomIn(page)
    await expect.poll(() => currentZoom(page)).toBeGreaterThan(1.5)
    const canvas = page.getByRole('img', { name: '楽譜の 1 ページ目' })
    await expect
      .poll(async () => (await boxOf(canvas)).width)
      .toBeGreaterThan(surfaceBox.width * 1.5)
  })

  test('拡大中にスワイプしても，ページは送られない', async ({ page }) => {
    await openFourPages(page)
    await zoomIn(page)
    await expect.poll(() => currentZoom(page)).toBeGreaterThan(1.5)
    await swipeToNext(page)
    await page.waitForTimeout(TAP_INTERVAL_MS)
    await expectShowingPage(page, 1)
  })

  test('拡大中に指 1 本で動かすと，拡大したまま表示位置が動く', async ({ page }) => {
    await openFourPages(page)
    await zoomIn(page)
    await expect.poll(() => currentZoom(page)).toBeGreaterThan(1.5)
    const canvas = page.getByRole('img', { name: '楽譜の 1 ページ目' })
    const before = await boxOf(canvas)
    await swipeToNext(page)
    await expect.poll(async () => (await boxOf(canvas)).x).toBeLessThan(before.x - 50)
    expect(await currentZoom(page)).toBeGreaterThan(1.5)
  })

  test('拡大中でも，右端のタップでは次のページへ移る', async ({ page }) => {
    await openFourPages(page)
    await zoomIn(page)
    await expect.poll(() => currentZoom(page)).toBeGreaterThan(1.5)
    await page.waitForTimeout(TAP_INTERVAL_MS)
    await tapAt(page, 0.95)
    await expectShowingPage(page, 2)
  })

  test('拡大率は 4 倍を超えない', async ({ page }) => {
    await openFourPages(page)
    const session = await openTouchSession(page)
    await pinch(session, await pointInSurface(page, 0.5), 50, 700)
    await expect.poll(() => currentZoom(page)).toBeGreaterThan(3.5)
    expect(await currentZoom(page)).toBeLessThanOrEqual(4)
  })

  test('拡大していない状態で指を縮めても，ページ全体より小さくならない', async ({ page }) => {
    await openFourPages(page)
    const session = await openTouchSession(page)
    await pinch(session, await pointInSurface(page, 0.5), 400, 100)
    await page.waitForTimeout(TAP_INTERVAL_MS)
    await expect(viewer(page).pageContainer).toHaveAttribute('data-zoom', '1.00')
  })
})

test.describe('ダブルタップ', () => {
  test('拡大中にダブルタップすると，拡大が解除される', async ({ page }) => {
    await openFourPages(page)
    await zoomIn(page)
    await expect.poll(() => currentZoom(page)).toBeGreaterThan(1.5)
    await page.waitForTimeout(TAP_INTERVAL_MS)
    await tapAt(page, 0.5)
    await tapAt(page, 0.5)
    await expect(viewer(page).pageContainer).toHaveAttribute('data-zoom', '1.00')
  })

  test('拡大を解除すると，ページ全体が表示領域に収まる', async ({ page }) => {
    await openFourPages(page)
    await zoomIn(page)
    await expect.poll(() => currentZoom(page)).toBeGreaterThan(1.5)
    await page.waitForTimeout(TAP_INTERVAL_MS)
    await tapAt(page, 0.5)
    await tapAt(page, 0.5)
    await expect(viewer(page).pageContainer).toHaveAttribute('data-zoom', '1.00')
    const surfaceBox = await boxOf(viewer(page).surface)
    const canvas = page.getByRole('img', { name: '楽譜の 1 ページ目' })
    await expect
      .poll(async () => (await boxOf(canvas)).width)
      .toBeLessThanOrEqual(surfaceBox.width + 1)
  })

  test('右端でダブルタップしても，2 ページ進まない（1 回目で 1 ページだけ進む）', async ({
    page,
  }) => {
    await openFourPages(page)
    await tapAt(page, 0.95)
    await tapAt(page, 0.95)
    await page.waitForTimeout(TAP_INTERVAL_MS)
    await expectShowingPage(page, 2)
  })
})

test.describe('読み込めない PDF', () => {
  test('壊れた PDF を開くと，ファイル名を含むメッセージが出る', async ({ page }) => {
    await openPdf(page, BROKEN_PDF)
    await expect(page.getByRole('alert')).toContainText('broken.pdf')
  })

  test('壊れた PDF を開いても，楽譜画面にとどまり戻るボタンでホーム画面へ戻れる', async ({
    page,
  }) => {
    await openPdf(page, BROKEN_PDF)
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByRole('button', { name: '戻る' })).toBeVisible()
    await page.getByRole('button', { name: '戻る' }).click()
    await expectHomeScreen(page)
  })

  test('壊れた PDF のメッセージには，英語の例外の文面をそのまま出さない', async ({ page }) => {
    await openPdf(page, BROKEN_PDF)
    const alert = page.getByRole('alert')
    await expect(alert).toBeVisible()
    await expect(alert).not.toContainText(/Error|Invalid PDF|exception/i)
  })
})

test.describe('横向きの画面', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  /** 横向き（見開き）で 4 ページの PDF を開き，1・2 ページ目が描かれるまで待つ */
  async function openFourPagesSpread(page: Page): Promise<void> {
    await openPdf(page, FOUR_PAGES_PDF)
    await expectShowingSpread(page, 1)
  }

  /** 見開きで firstPage・firstPage + 1 ページ目が描かれ，ページ番号が「1-2 / 4」の形になっていることを確かめる */
  async function expectShowingSpread(page: Page, firstPage: number): Promise<void> {
    const { pageContainer, indicator } = viewer(page)
    const secondPage = firstPage + 1
    await expect(indicator).toHaveText(`${firstPage}-${secondPage} / 4`)
    await expect(pageContainer).toHaveAttribute('data-rendered-pages', `${firstPage},${secondPage}`)
    for (const pageNumber of [firstPage, secondPage]) {
      await expect(page.getByRole('img', { name: `楽譜の ${pageNumber} ページ目` })).toBeVisible()
    }
  }

  test('横向きでも，見開きの 2 ページ全体が表示領域に収まって表示される', async ({ page }) => {
    await openFourPagesSpread(page)
    const surfaceBox = await boxOf(viewer(page).surface)
    for (const pageNumber of [1, 2]) {
      const canvasBox = await boxOf(
        page.getByRole('img', { name: `楽譜の ${pageNumber} ページ目` }),
      )
      expect(canvasBox.x).toBeGreaterThanOrEqual(surfaceBox.x - 1)
      expect(canvasBox.y).toBeGreaterThanOrEqual(surfaceBox.y - 1)
      expect(canvasBox.x + canvasBox.width).toBeLessThanOrEqual(surfaceBox.x + surfaceBox.width + 1)
      expect(canvasBox.y + canvasBox.height).toBeLessThanOrEqual(
        surfaceBox.y + surfaceBox.height + 1,
      )
    }
  })

  test('横向きでは，見開きのページの高さが表示領域の高さいっぱいになる（小さすぎない）', async ({
    page,
  }) => {
    await openFourPagesSpread(page)
    const surfaceBox = await boxOf(viewer(page).surface)
    for (const pageNumber of [1, 2]) {
      const canvasBox = await boxOf(
        page.getByRole('img', { name: `楽譜の ${pageNumber} ページ目` }),
      )
      expect(canvasBox.height).toBeGreaterThan(surfaceBox.height - 2)
    }
  })

  test('横向きでは，端のタップで 2 ページずつ送れる', async ({ page }) => {
    await openFourPagesSpread(page)
    await tapAt(page, 0.95)
    await expectShowingSpread(page, 3)
  })
})

test.describe('縦向きの画面', () => {
  test('縦向きでは，ページ全体が表示領域に収まり，幅が表示領域の幅いっぱいになる', async ({
    page,
  }) => {
    await openFourPages(page)
    const surfaceBox = await boxOf(viewer(page).surface)
    const canvasBox = await boxOf(page.getByRole('img', { name: '楽譜の 1 ページ目' }))
    expect(canvasBox.width).toBeGreaterThan(surfaceBox.width - 2)
    expect(canvasBox.y + canvasBox.height).toBeLessThanOrEqual(surfaceBox.y + surfaceBox.height + 1)
  })
})

test.describe('画面の向きを変える', () => {
  test('縦向きから横向きに変えても，ページ全体が収まるよう描き直される', async ({ page }) => {
    await openFourPages(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    const surface = viewer(page).surface
    const canvas = page.getByRole('img', { name: '楽譜の 1 ページ目' })
    await expect
      .poll(async () => {
        const surfaceBox = await boxOf(surface)
        const canvasBox = await boxOf(canvas)
        return canvasBox.y + canvasBox.height <= surfaceBox.y + surfaceBox.height + 1
      })
      .toBe(true)
    await expect(viewer(page).indicator).toHaveText('1-2 / 4')
  })
})
