import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { chooseMusicXml, fixturePath } from './helpers/notation.ts'
import type { InlineFile } from './helpers/notation.ts'

// 練習モードの楽譜の表示（SPEC_01「練習モード > 楽譜の表示」「繰り返し記号」，
// SPEC_02「楽譜表示（練習モード）」「エラーの扱い」）を確かめる．
// 再生パネルとカーソル（ステップ 5）や，画面の細かい配置には依存しない．
// 楽譜は src/test-fixtures/ の自作のもの（scripts/generate-test-musicxml.py で生成）を使う．

/** 練習モードの各部品 */
function practice(page: Page): { mode: Locator; viewer: Locator } {
  const mode = page.getByTestId('practice-mode')
  return { mode, viewer: page.getByTestId('notation-viewer') }
}

/** テスト用の楽譜を開き，読み込み終わるまで待つ */
async function openAndWaitLoaded(page: Page, fileName: string): Promise<void> {
  await chooseMusicXml(page, fixturePath(fileName))
  await expect(practice(page).mode).toHaveAttribute('data-status', 'loaded')
}

/** 楽譜画面（戻るボタンと曲名のある画面）にいることを確かめる */
async function expectScoreScreen(page: Page, title: string): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '戻る' })).toBeVisible()
}

/** 楽譜の表示部品の大きさとスクロールの量 */
async function scrollMetrics(viewer: Locator): Promise<{
  scrollHeight: number
  clientHeight: number
  scrollWidth: number
  clientWidth: number
}> {
  return viewer.evaluate((element) => ({
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }))
}

/** 描いた回数 */
async function renderCountOf(viewer: Locator): Promise<number> {
  return Number(await viewer.getAttribute('data-render-count'))
}

/** 楽譜の SVG の横幅（CSS ピクセル） */
async function svgWidthOf(viewer: Locator): Promise<number> {
  const box = await viewer.locator('svg').first().boundingBox()
  if (box === null) throw new Error('楽譜の SVG が表示されていません')
  return box.width
}

/** 壊れた MusicXML（閉じていないタグ） */
const BROKEN_XML: InlineFile = {
  name: 'broken-score.musicxml',
  content:
    '<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0"><part-list><score-part id="P1"',
}

/** 形は正しいが小節が 1 つも無い MusicXML */
const NO_MEASURES_XML: InlineFile = {
  name: 'no-measures.musicxml',
  content:
    '<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0">' +
    '<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>' +
    '<part id="P1"></part></score-partwise>\n',
}

test.beforeEach(async ({ page }) => {
  await page.goto('./')
})

test.describe('楽譜を開く', () => {
  test('MusicXML を開くと，練習モードに SVG の楽譜が描かれる', async ({ page }) => {
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    await expect(practice(page).viewer.locator('svg').first()).toBeVisible()
  })

  test('描かれた楽譜には，楽譜の音符の数（17）だけ符頭がある', async ({ page }) => {
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    await expect(practice(page).viewer.locator('.vf-notehead')).toHaveCount(17)
  })

  test('読み込み終わると，読み込み中の文言は消える', async ({ page }) => {
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    await expect(page.getByText('楽譜を読み込んでいます…')).toHaveCount(0)
  })

  test('読み込み終わると，再生順の小節・カーソルの位置・音の数が出る', async ({ page }) => {
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    const { mode } = practice(page)
    await expect(mode).toHaveAttribute('data-measure-order', '0,1,2,3')
    await expect(mode).toHaveAttribute('data-measure-count', '4')
    await expect(mode).toHaveAttribute('data-step-count', '11')
    await expect(mode).toHaveAttribute('data-note-count', '17')
  })

  test('圧縮形式（.mxl）も開け，同じ内容の .musicxml と同じ楽譜が描かれる', async ({ page }) => {
    await openAndWaitLoaded(page, 'basic-two-hands.mxl')
    const { mode, viewer } = practice(page)
    await expect(viewer.locator('.vf-notehead')).toHaveCount(17)
    await expect(mode).toHaveAttribute('data-measure-order', '0,1,2,3')
    await expect(mode).toHaveAttribute('data-note-count', '17')
  })

  test('開いた楽譜画面の曲名は，拡張子を除いたファイル名になる', async ({ page }) => {
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    await expectScoreScreen(page, 'basic-two-hands')
  })
})

test.describe('繰り返し記号', () => {
  test('リピートと 1 番・2 番かっこのある楽譜は，繰り返しを展開した順の小節になる', async ({
    page,
  }) => {
    await openAndWaitLoaded(page, 'repeat-with-volta.musicxml')
    const { mode } = practice(page)
    await expect(mode).toHaveAttribute('data-measure-order', '0,1,2,3,1,2,4,5')
    await expect(mode).toHaveAttribute('data-measure-count', '8')
    await expect(mode).toHaveAttribute('data-step-count', '10')
    await expect(mode).toHaveAttribute('data-note-count', '18')
  })

  test('繰り返しのある楽譜でも，楽譜は楽譜上の小節の数だけ描かれる（符頭は 2 度描かれない）', async ({
    page,
  }) => {
    await openAndWaitLoaded(page, 'repeat-with-volta.musicxml')
    // 右手 7 個（m1 だけ 2 個）＋ 左手 6 個
    await expect(practice(page).viewer.locator('.vf-notehead')).toHaveCount(13)
  })
})

test.describe('長い楽譜', () => {
  test('長い楽譜は縦に長く描かれ，縦にスクロールできる', async ({ page }) => {
    await openAndWaitLoaded(page, 'long-score.musicxml')
    const { viewer } = practice(page)
    const metrics = await scrollMetrics(viewer)
    expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight * 2)
    await viewer.evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    expect(await viewer.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  })

  test('長い楽譜でも，横にははみ出さない', async ({ page }) => {
    await openAndWaitLoaded(page, 'long-score.musicxml')
    const metrics = await scrollMetrics(practice(page).viewer)
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
  })

  test('長い楽譜でも，ページの区切りなく 1 枚の SVG に描かれる', async ({ page }) => {
    await openAndWaitLoaded(page, 'long-score.musicxml')
    await expect(practice(page).viewer.locator('svg')).toHaveCount(1)
  })

  test('長い楽譜の再生用データも取り出され，120 小節が楽譜の順に並ぶ', async ({ page }) => {
    await openAndWaitLoaded(page, 'long-score.musicxml')
    const order = Array.from({ length: 120 }, (_, index) => index).join(',')
    await expect(practice(page).mode).toHaveAttribute('data-measure-order', order)
  })
})

test.describe('画面の幅・向きの変化', () => {
  test('楽譜の横幅は，表示部品の幅に収まる', async ({ page }) => {
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    const { viewer } = practice(page)
    const metrics = await scrollMetrics(viewer)
    expect(await svgWidthOf(viewer)).toBeLessThanOrEqual(metrics.clientWidth + 1)
  })

  test('端末を横向きにすると，楽譜が描き直される', async ({ page }) => {
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    const { viewer } = practice(page)
    const before = await renderCountOf(viewer)
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect.poll(() => renderCountOf(viewer)).toBeGreaterThan(before)
  })

  test('端末を横向きにすると，楽譜の横幅が新しい幅に合わせて広がる', async ({ page }) => {
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    const { viewer } = practice(page)
    const before = await svgWidthOf(viewer)
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect.poll(() => svgWidthOf(viewer)).toBeGreaterThan(before + 200)
    const metrics = await scrollMetrics(viewer)
    expect(await svgWidthOf(viewer)).toBeLessThanOrEqual(metrics.clientWidth + 1)
  })

  test('横向きから縦向きに戻すと，楽譜が描き直されて横にはみ出さない', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    const { viewer } = practice(page)
    const before = await renderCountOf(viewer)
    await page.setViewportSize({ width: 800, height: 1280 })
    await expect.poll(() => renderCountOf(viewer)).toBeGreaterThan(before)
    await expect
      .poll(async () => {
        const metrics = await scrollMetrics(viewer)
        return metrics.scrollWidth <= metrics.clientWidth
      })
      .toBe(true)
  })

  test('描き直した後も，読み込んだ状態と再生用データの概要は変わらない', async ({ page }) => {
    await openAndWaitLoaded(page, 'repeat-with-volta.musicxml')
    const { mode, viewer } = practice(page)
    const before = await renderCountOf(viewer)
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect.poll(() => renderCountOf(viewer)).toBeGreaterThan(before)
    await expect(mode).toHaveAttribute('data-status', 'loaded')
    await expect(mode).toHaveAttribute('data-measure-order', '0,1,2,3,1,2,4,5')
  })
})

test.describe('読み込めない MusicXML', () => {
  test('壊れた XML を開くと，ファイル名を含むメッセージが出る', async ({ page }) => {
    await chooseMusicXml(page, BROKEN_XML)
    await expect(page.getByRole('alert')).toContainText('broken-score.musicxml')
  })

  test('壊れた XML を開くと，読み込みの状態が失敗になる', async ({ page }) => {
    await chooseMusicXml(page, BROKEN_XML)
    await expect(practice(page).mode).toHaveAttribute('data-status', 'failed')
  })

  test('壊れた XML を開いても，楽譜画面にとどまり戻るボタンでホーム画面へ戻れる', async ({
    page,
  }) => {
    await chooseMusicXml(page, BROKEN_XML)
    await expect(page.getByRole('alert')).toBeVisible()
    await expectScoreScreen(page, 'broken-score')
    await page.getByRole('button', { name: '戻る' }).click()
    await expect(page.getByTestId('home-screen')).toBeVisible()
    await expect(page.getByRole('button', { name: '楽譜を追加', exact: true })).toBeVisible()
  })

  test('壊れた XML のメッセージには，英語の例外の文面をそのまま出さない', async ({ page }) => {
    await chooseMusicXml(page, BROKEN_XML)
    const alert = page.getByRole('alert')
    await expect(alert).toBeVisible()
    await expect(alert).not.toContainText(/Error|exception|undefined|null/i)
  })

  test('小節の無い MusicXML を開くと，ファイル名を含むメッセージが出て楽譜画面にとどまる', async ({
    page,
  }) => {
    await chooseMusicXml(page, NO_MEASURES_XML)
    await expect(page.getByRole('alert')).toContainText('no-measures.musicxml')
    await expect(practice(page).mode).toHaveAttribute('data-status', 'failed')
    await expectScoreScreen(page, 'no-measures')
  })

  test('読み込めなかった後に戻って正しい楽譜を開くと，楽譜が描かれる', async ({ page }) => {
    await chooseMusicXml(page, BROKEN_XML)
    await expect(page.getByRole('alert')).toBeVisible()
    await page.getByRole('button', { name: '戻る' }).click()
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(practice(page).viewer.locator('.vf-notehead')).toHaveCount(17)
  })
})

test.describe('通信', () => {
  test('楽譜を開いて描き直している間に，localhost 以外への通信が起きない', async ({ page }) => {
    const externalRequests: string[] = []
    page.on('request', (request) => {
      const url = new URL(request.url())
      const isNetwork = ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)
      const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      if (isNetwork && !isLocal) externalRequests.push(request.url())
    })
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    const viewer = practice(page).viewer
    const before = await renderCountOf(viewer)
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect.poll(() => renderCountOf(viewer)).toBeGreaterThan(before)
    expect(externalRequests).toEqual([])
  })
})
