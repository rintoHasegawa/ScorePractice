import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import {
  addFiles,
  backToHome,
  chooseScoreFile,
  expectHomeScreen,
  fixtureAs,
  openFromList,
  openScoreActions,
  scoreItem,
  scoreItems,
  waitUntilIdle,
} from './helpers/library.ts'
import { configure, covers, highlightRectsOf, loopParts, setLoop } from './helpers/loop.ts'
import { OPEN_TIMEOUT_MS, fixturePath, waitForNotation } from './helpers/notation.ts'
import { practiceParts } from './helpers/playback.ts'
import type { PracticeParts } from './helpers/playback.ts'
import { measureBoxesOf, renderCountOf, settingsParts, waitForRedraw } from './helpers/practice.ts'

// 曲ごとに覚えておく設定とアプリ全体の設定（SPEC_01「曲ごとに覚えておく設定」「練習モード > 楽譜の表示」，
// SPEC_02「保存」「エラーの扱い」）を確かめる．
// - 曲ごと: モード・PDF のページ・テンポの割合・基準テンポ・手・メトロノーム・ループ
// - アプリ全体: カウントのオン・オフ・楽譜の大きさ（小・中・大）
// - 開き直し（ホーム画面に戻って一覧から開く）と，再読み込みの両方で復元されることを見る

/** 両手の小さな MusicXML（4/4・数小節） */
const BASIC_XML = 'basic-two-hands.musicxml'

/** 繰り返し記号のある MusicXML（MusicXML の差し替えに使う） */
const REPEAT_XML = 'repeat-with-volta.musicxml'

/** 4 ページの PDF */
const FOUR_PAGES_PDF = 'four-pages.pdf'

/** 基準テンポの変更に使う値（楽譜のテンポ ♩= 120 から 10 刻みで上げる） */
const CHANGED_BASE_BPM = 150

/** 楽譜の大きさ「大」の倍率（「中」に対して） */
const LARGE_SCALE = 1.25

/** 楽譜の大きさ「小」の倍率（「中」に対して） */
const SMALL_SCALE = 0.8

/** 倍率の比べる幅（符頭の大きさは描画の都合で多少ずれる） */
const SCALE_TOLERANCE = 0.08

/** 設定を変えてから，書き込み（変わってから 0.4 秒後）が済んだとみなすまで待つ時間（ミリ秒） */
const SAVE_SETTLE_MS = 1000

/** 「楽譜を追加」で MusicXML（中身は fixture）を曲名 title で加える */
async function addMusicXml(page: Page, title: string, fixture = BASIC_XML): Promise<void> {
  await addFiles(page, [await fixtureAs(fixture, `${title}.musicxml`)])
}

/** 一覧から曲を開き，練習モードで楽譜を読み終えるまで待つ */
async function openPracticeFromList(page: Page, title: string): Promise<PracticeParts> {
  await openFromList(page, title)
  const parts = practiceParts(page)
  await waitForNotation(parts.mode)
  return parts
}

/**
 * 設定の書き込みが済むまで（0.4 秒より長く）待ってから再読み込みし，曲を練習モードで開き直す．
 * 待たずに再読み込みしたときの動きは，専用のテストで別に確かめる
 */
async function reloadAndOpen(page: Page, title: string): Promise<PracticeParts> {
  await page.waitForTimeout(SAVE_SETTLE_MS)
  await page.reload()
  await expectHomeScreen(page)
  return openPracticeFromList(page, title)
}

/** ホーム画面に戻って，曲を練習モードで開き直す */
async function backAndReopen(page: Page, title: string): Promise<PracticeParts> {
  await backToHome(page)
  return openPracticeFromList(page, title)
}

/** 練習モードの設定画面を開いて，楽譜の大きさを選び，閉じる */
async function chooseNotationSize(page: Page, label: '小' | '中' | '大'): Promise<void> {
  const s = settingsParts(page)
  await s.openSettingsButton.click()
  await expect(s.dialog).toBeVisible()
  const button = s.dialog.getByRole('button', { name: `楽譜の大きさ ${label}`, exact: true })
  await button.click()
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  await s.closeButton.click()
  await expect(s.dialog).toBeHidden()
}

/** 最初の符頭の高さ（CSS ピクセル） */
async function noteheadHeightOf(viewer: Locator): Promise<number> {
  const box = await viewer.locator('.vf-notehead').first().boundingBox()
  if (box === null) throw new Error('符頭が表示されていません')
  return box.height
}

/** ループの色が，範囲内の小節を覆い，範囲の外の小節の中心には掛からないことを確かめる */
async function expectHighlightMatches(page: Page, start: number, end: number): Promise<void> {
  const rects = await highlightRectsOf(page)
  const boxes = await measureBoxesOf(page)
  expect(rects.length).toBeGreaterThan(0)
  for (const box of boxes) {
    const isInRange = box.sourceIndex >= start && box.sourceIndex <= end
    const centerX = box.leftPx + box.widthPx / 2
    const centerY = box.topPx + box.heightPx / 2
    const isCenterCovered = rects.some(
      (r) =>
        centerX > r.leftPx &&
        centerX < r.leftPx + r.widthPx &&
        centerY > r.topPx &&
        centerY < r.topPx + r.heightPx,
    )
    expect(isCenterCovered, `小節 ${box.sourceIndex} の中心に色が掛かるか`).toBe(isInRange)
    if (isInRange) {
      expect(
        rects.some((r) => covers(r, box)),
        `小節 ${box.sourceIndex} が覆われているか`,
      ).toBe(true)
    }
  }
}

/** 見るだけモードの右端をタップして次のページへ送り，そのページになるまで待つ */
async function tapNextPage(page: Page, expectedPage: number): Promise<void> {
  const region = page.getByRole('region', { name: '見るだけモード' })
  const box = await region.getByTestId('pdf-viewer-surface').boundingBox()
  if (box === null) throw new Error('見るだけモードの表示領域がありません')
  await page.touchscreen.tap(box.x + box.width * 0.95, box.y + box.height / 2)
  await expect(region.getByTestId('pdf-page-indicator')).toHaveText(`${expectedPage} / 4`)
  // ダブルタップと見なされないよう間をあける（判定は 300 ms 以内）
  await page.waitForTimeout(450)
}

/** 見るだけモードのページ番号の表示 */
function pageIndicator(page: Page): Locator {
  return page.getByRole('region', { name: '見るだけモード' }).getByTestId('pdf-page-indicator')
}

/** 一覧から PDF の曲を開き，表示されたページ番号が pageNumber になるまで待つ */
async function openPdfFromList(page: Page, title: string, pageNumber: number): Promise<void> {
  await openFromList(page, title)
  await expect(pageIndicator(page)).toHaveText(`${pageNumber} / 4`, { timeout: OPEN_TIMEOUT_MS })
}

test.beforeEach(async ({ page }) => {
  await page.goto('./')
  await expectHomeScreen(page)
})

test.describe('曲ごとの設定の復元', () => {
  test('見るだけモードで最後に見ていたページは，開き直すとそのページから表示される', async ({
    page,
  }) => {
    await addFiles(page, [fixturePath(FOUR_PAGES_PDF)])
    await openPdfFromList(page, 'four-pages', 1)
    await tapNextPage(page, 2)
    await tapNextPage(page, 3)
    await backToHome(page)
    await openPdfFromList(page, 'four-pages', 3)
  })

  test('見るだけモードで最後に見ていたページは，再読み込みしても復元される', async ({ page }) => {
    await addFiles(page, [fixturePath(FOUR_PAGES_PDF)])
    await openPdfFromList(page, 'four-pages', 1)
    await tapNextPage(page, 2)
    await page.reload()
    await expectHomeScreen(page)
    await openPdfFromList(page, 'four-pages', 2)
  })

  test('テンポの割合は，開き直しても復元される', async ({ page }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    const s = settingsParts(page)
    await s.slowerButton.click()
    await s.slowerButton.click()
    await expect(parts.mode).toHaveAttribute('data-tempo-rate', '0.9')
    const reopened = await backAndReopen(page, '曲')
    await expect(reopened.mode).toHaveAttribute('data-tempo-rate', '0.9')
  })

  test('テンポの割合の下限（50%）も，再読み込みしても復元される', async ({ page }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    const s = settingsParts(page)
    for (let i = 0; i < 10; i++) await s.slowerButton.click()
    await expect(parts.mode).toHaveAttribute('data-tempo-rate', '0.5')
    const reopened = await reloadAndOpen(page, '曲')
    await expect(reopened.mode).toHaveAttribute('data-tempo-rate', '0.5')
  })

  test('基準テンポは，開き直しても復元される', async ({ page }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    await configure(page, { baseBpm: CHANGED_BASE_BPM })
    await expect(parts.mode).toHaveAttribute('data-base-bpm-override', String(CHANGED_BASE_BPM))
    const reopened = await backAndReopen(page, '曲')
    await expect(reopened.mode).toHaveAttribute('data-base-bpm-override', String(CHANGED_BASE_BPM))
  })

  test('基準テンポを楽譜のとおりに戻すと，開き直しても楽譜のとおりのまま', async ({ page }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    await configure(page, { baseBpm: CHANGED_BASE_BPM })
    const s = settingsParts(page)
    await s.openSettingsButton.click()
    await s.resetBaseBpmButton.click()
    await s.closeButton.click()
    await expect(parts.mode).not.toHaveAttribute('data-base-bpm-override', /.*/)
    const reopened = await backAndReopen(page, '曲')
    await expect(reopened.mode).not.toHaveAttribute('data-base-bpm-override', /.*/)
  })

  test('手の切り替えは，開き直しても復元される', async ({ page }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    await settingsParts(page).handButton('左手').click()
    await expect(parts.mode).toHaveAttribute('data-hands', 'left')
    const reopened = await backAndReopen(page, '曲')
    await expect(reopened.mode).toHaveAttribute('data-hands', 'left')
    await expect(settingsParts(page).handButton('左手')).toHaveAttribute('aria-pressed', 'true')
  })

  test('メトロノームのオンは，再読み込みしても復元される', async ({ page }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    await loopParts(page).metronomeButton.click()
    await expect(parts.mode).toHaveAttribute('data-metronome', 'true')
    const reopened = await reloadAndOpen(page, '曲')
    await expect(reopened.mode).toHaveAttribute('data-metronome', 'true')
  })

  test('ループの範囲は，開き直しても復元され，範囲の小節に色が付く', async ({ page }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    await setLoop(page, parts, 1, 2)
    await expect(parts.mode).toHaveAttribute('data-loop-start', '1')
    await expect(parts.mode).toHaveAttribute('data-loop-end', '2')
    const reopened = await backAndReopen(page, '曲')
    await expect(reopened.mode).toHaveAttribute('data-loop-start', '1')
    await expect(reopened.mode).toHaveAttribute('data-loop-end', '2')
    await expect(loopParts(page).highlights.first()).toBeVisible()
    await expectHighlightMatches(page, 1, 2)
  })

  test('1 小節だけのループも，再読み込みしても復元される', async ({ page }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    await setLoop(page, parts, 0, 0)
    await expect(parts.mode).toHaveAttribute('data-loop-start', '0')
    const reopened = await reloadAndOpen(page, '曲')
    await expect(reopened.mode).toHaveAttribute('data-loop-start', '0')
    await expect(reopened.mode).toHaveAttribute('data-loop-end', '0')
  })

  test('ループを解除すると，開き直してもループなしのまま', async ({ page }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    await setLoop(page, parts, 1, 2)
    await loopParts(page).loopButton.click()
    await expect(parts.mode).not.toHaveAttribute('data-loop-start', /.*/)
    const reopened = await backAndReopen(page, '曲')
    await expect(reopened.mode).not.toHaveAttribute('data-loop-start', /.*/)
    await expect(loopParts(page).highlights).toHaveCount(0)
  })

  test('設定を変えてすぐ（待たずに）ホーム画面に戻っても，設定は保存されている', async ({
    page,
  }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    await settingsParts(page).handButton('右手').click()
    await expect(parts.mode).toHaveAttribute('data-hands', 'right')
    await page.getByRole('button', { name: '戻る' }).click()
    await expectHomeScreen(page)
    await page.reload()
    await expectHomeScreen(page)
    const reopened = await openPracticeFromList(page, '曲')
    await expect(reopened.mode).toHaveAttribute('data-hands', 'right')
  })

  test('設定を変えてすぐ（待たずに）再読み込みしても，設定は保存されている', async ({ page }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    await settingsParts(page).handButton('なし').click()
    await expect(parts.mode).toHaveAttribute('data-hands', 'none')
    await page.reload()
    await expectHomeScreen(page)
    const reopened = await openPracticeFromList(page, '曲')
    await expect(reopened.mode).toHaveAttribute('data-hands', 'none')
  })

  test('いくつかの設定を続けて変えると，最後の値が保存される', async ({ page }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    const s = settingsParts(page)
    await s.handButton('右手').click()
    await s.handButton('左手').click()
    await s.slowerButton.click()
    await expect(parts.mode).toHaveAttribute('data-tempo-rate', '0.95')
    const reopened = await backAndReopen(page, '曲')
    await expect(reopened.mode).toHaveAttribute('data-hands', 'left')
    await expect(reopened.mode).toHaveAttribute('data-tempo-rate', '0.95')
  })
})

test.describe('設定は曲ごとに別', () => {
  test('ある曲で設定を変えても，別の曲は既定の設定のまま', async ({ page }) => {
    await addMusicXml(page, 'A')
    await addMusicXml(page, 'B')
    const a = await openPracticeFromList(page, 'A')
    const s = settingsParts(page)
    await s.handButton('左手').click()
    await s.slowerButton.click()
    await loopParts(page).metronomeButton.click()
    await setLoop(page, a, 1, 2)
    await expect(a.mode).toHaveAttribute('data-metronome', 'true')
    await backToHome(page)

    const b = await openPracticeFromList(page, 'B')
    await expect(b.mode).toHaveAttribute('data-hands', 'both')
    await expect(b.mode).toHaveAttribute('data-tempo-rate', '1')
    await expect(b.mode).toHaveAttribute('data-metronome', 'false')
    await expect(b.mode).not.toHaveAttribute('data-loop-start', /.*/)
    await expect(b.mode).not.toHaveAttribute('data-base-bpm-override', /.*/)
  })

  test('別の曲を開いて戻っても，元の曲の設定は残っている', async ({ page }) => {
    await addMusicXml(page, 'A')
    await addMusicXml(page, 'B')
    await openPracticeFromList(page, 'A')
    await settingsParts(page).handButton('左手').click()
    await backToHome(page)
    await openPracticeFromList(page, 'B')
    await settingsParts(page).handButton('右手').click()
    await backToHome(page)
    const a = await openPracticeFromList(page, 'A')
    await expect(a.mode).toHaveAttribute('data-hands', 'left')
  })
})

test.describe('アプリ全体の設定', () => {
  test('カウントをオフにすると，別の曲を開いてもオフのまま', async ({ page }) => {
    await addMusicXml(page, 'A')
    await addMusicXml(page, 'B')
    const a = await openPracticeFromList(page, 'A')
    await expect(a.mode).toHaveAttribute('data-count-in', 'true')
    await configure(page, { isCountInEnabled: false })
    await expect(a.mode).toHaveAttribute('data-count-in', 'false')
    await backToHome(page)
    const b = await openPracticeFromList(page, 'B')
    await expect(b.mode).toHaveAttribute('data-count-in', 'false')
  })

  test('カウントのオフは，再読み込みしても復元される', async ({ page }) => {
    await addMusicXml(page, 'A')
    await openPracticeFromList(page, 'A')
    await configure(page, { isCountInEnabled: false })
    const reopened = await reloadAndOpen(page, 'A')
    await expect(reopened.mode).toHaveAttribute('data-count-in', 'false')
  })

  test('楽譜の大きさの既定は「中」', async ({ page }) => {
    await addMusicXml(page, 'A')
    const parts = await openPracticeFromList(page, 'A')
    await expect(parts.mode).toHaveAttribute('data-notation-size', 'medium')
    const s = settingsParts(page)
    await s.openSettingsButton.click()
    await expect(s.dialog.getByTestId('notation-size-setting')).toHaveAttribute(
      'data-notation-size',
      'medium',
    )
    await expect(
      s.dialog.getByRole('button', { name: '楽譜の大きさ 中', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true')
  })

  test('楽譜の大きさを変えると，別の曲を開いても同じ大きさになる', async ({ page }) => {
    await addMusicXml(page, 'A')
    await addMusicXml(page, 'B')
    const a = await openPracticeFromList(page, 'A')
    await chooseNotationSize(page, '大')
    await expect(a.mode).toHaveAttribute('data-notation-size', 'large')
    await backToHome(page)
    const b = await openPracticeFromList(page, 'B')
    await expect(b.mode).toHaveAttribute('data-notation-size', 'large')
  })

  test('楽譜の大きさは，再読み込みしても復元される', async ({ page }) => {
    await addMusicXml(page, 'A')
    await openPracticeFromList(page, 'A')
    await chooseNotationSize(page, '小')
    const reopened = await reloadAndOpen(page, 'A')
    await expect(reopened.mode).toHaveAttribute('data-notation-size', 'small')
  })
})

test.describe('楽譜の大きさを変える', () => {
  test('大きさを変えると，すぐに描き直される', async ({ page }) => {
    await addMusicXml(page, 'A')
    const parts = await openPracticeFromList(page, 'A')
    const before = await renderCountOf(parts.viewer)
    await chooseNotationSize(page, '大')
    await waitForRedraw(parts.viewer, before)
  })

  test('「大」にすると，符頭が「中」の約 1.25 倍の大きさで描かれる', async ({ page }) => {
    await addMusicXml(page, 'A')
    const parts = await openPracticeFromList(page, 'A')
    const medium = await noteheadHeightOf(parts.viewer)
    const before = await renderCountOf(parts.viewer)
    await chooseNotationSize(page, '大')
    await waitForRedraw(parts.viewer, before)
    const large = await noteheadHeightOf(parts.viewer)
    expect(large / medium).toBeGreaterThan(LARGE_SCALE - SCALE_TOLERANCE)
    expect(large / medium).toBeLessThan(LARGE_SCALE + SCALE_TOLERANCE)
  })

  test('「小」にすると，符頭が「中」の約 0.8 倍の大きさで描かれる', async ({ page }) => {
    await addMusicXml(page, 'A')
    const parts = await openPracticeFromList(page, 'A')
    const medium = await noteheadHeightOf(parts.viewer)
    const before = await renderCountOf(parts.viewer)
    await chooseNotationSize(page, '小')
    await waitForRedraw(parts.viewer, before)
    const small = await noteheadHeightOf(parts.viewer)
    expect(small / medium).toBeGreaterThan(SMALL_SCALE - SCALE_TOLERANCE)
    expect(small / medium).toBeLessThan(SMALL_SCALE + SCALE_TOLERANCE)
  })

  test('大きさを変えた後も，小節のタップでループの範囲を決められ，色が範囲の小節に付く', async ({
    page,
  }) => {
    await addMusicXml(page, 'A')
    const parts = await openPracticeFromList(page, 'A')
    const before = await renderCountOf(parts.viewer)
    await chooseNotationSize(page, '大')
    await waitForRedraw(parts.viewer, before)
    await setLoop(page, parts, 1, 2)
    await expect(parts.mode).toHaveAttribute('data-loop-start', '1')
    await expect(parts.mode).toHaveAttribute('data-loop-end', '2')
    await expectHighlightMatches(page, 1, 2)
  })

  test('ループのある状態で大きさを変えると，ループの色が描き直した小節の位置に付く', async ({
    page,
  }) => {
    await addMusicXml(page, 'A')
    const parts = await openPracticeFromList(page, 'A')
    await setLoop(page, parts, 1, 2)
    const before = await renderCountOf(parts.viewer)
    await chooseNotationSize(page, '小')
    await waitForRedraw(parts.viewer, before)
    await expect(parts.mode).toHaveAttribute('data-loop-start', '1')
    await expect.poll(async () => (await highlightRectsOf(page)).length).toBeGreaterThan(0)
    await expectHighlightMatches(page, 1, 2)
  })
})

test.describe('MusicXML の差し替えとループ', () => {
  test('メニューから MusicXML を差し替えると，その曲のループの範囲は消える', async ({ page }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    await setLoop(page, parts, 1, 2)
    await expect(parts.mode).toHaveAttribute('data-loop-start', '1')
    await backToHome(page)
    await chooseScoreFile(page, '曲', 'musicxml', fixturePath(REPEAT_XML))
    const reopened = await openPracticeFromList(page, '曲')
    await expect(reopened.mode).not.toHaveAttribute('data-loop-start', /.*/)
    await expect(loopParts(page).highlights).toHaveCount(0)
  })

  test('MusicXML を差し替えても，ループ以外の設定は残る', async ({ page }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    await settingsParts(page).handButton('左手').click()
    await setLoop(page, parts, 1, 2)
    await backToHome(page)
    await chooseScoreFile(page, '曲', 'musicxml', fixturePath(REPEAT_XML))
    const reopened = await openPracticeFromList(page, '曲')
    await expect(reopened.mode).toHaveAttribute('data-hands', 'left')
  })

  test('PDF を追加しても，ループの範囲は残る', async ({ page }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    await setLoop(page, parts, 1, 2)
    await backToHome(page)
    await chooseScoreFile(page, '曲', 'pdf', fixturePath(FOUR_PAGES_PDF))
    const reopened = await openPracticeFromList(page, '曲')
    await expect(reopened.mode).toHaveAttribute('data-loop-start', '1')
    await expect(reopened.mode).toHaveAttribute('data-loop-end', '2')
  })
})

test.describe('保存に失敗したとき', () => {
  /** 保存先への書き込みが容量不足で失敗するようにする（IndexedDB の put を失敗させる） */
  async function makeStorageFull(page: Page): Promise<void> {
    await page.evaluate(() => {
      IDBObjectStore.prototype.put = function () {
        throw new DOMException('quota', 'QuotaExceededError')
      }
    })
  }

  test('楽譜画面で設定の保存に失敗すると，上部にメッセージが出て，楽譜はそのまま使える', async ({
    page,
  }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    await makeStorageFull(page)
    await settingsParts(page).slowerButton.click()
    const error = page.getByTestId('storage-error')
    await expect(error).toBeVisible()
    await expect(error).toHaveAttribute('role', 'alert')
    await expect(parts.mode).toHaveAttribute('data-tempo-rate', '0.95')
    await settingsParts(page).handButton('右手').click()
    await expect(parts.mode).toHaveAttribute('data-hands', 'right')
  })

  test('保存の失敗のメッセージは，「メッセージを閉じる」で消せる', async ({ page }) => {
    await addMusicXml(page, '曲')
    await openPracticeFromList(page, '曲')
    await makeStorageFull(page)
    await settingsParts(page).slowerButton.click()
    const error = page.getByTestId('storage-error')
    await expect(error).toBeVisible()
    await error.getByRole('button', { name: 'メッセージを閉じる' }).click()
    await expect(error).toHaveCount(0)
  })

  test('ホーム画面で楽譜の保存に失敗すると，ファイル名を含むメッセージが出て，一覧に加わらない', async ({
    page,
  }) => {
    await makeStorageFull(page)
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, '保存できない曲.pdf')])
    await expect(page.getByTestId('home-errors')).toContainText('保存できない曲.pdf')
    await expect(page.getByTestId('score-list-item')).toHaveCount(0)
  })
})

test.describe('別のタブで曲を変えた・削除したとき', () => {
  /** 同じライブラリを，別のタブのホーム画面で開く */
  async function openAnotherTab(page: Page): Promise<Page> {
    const another = await page.context().newPage()
    await another.goto('./')
    await expectHomeScreen(another)
    return another
  }

  test('別のタブで削除した曲は，設定を変えても一覧に復活せず，削除されたことが知らされる', async ({
    page,
  }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    const another = await openAnotherTab(page)
    const actions = await openScoreActions(another, '曲')
    await actions.getByRole('button', { name: 'この曲を削除' }).click()
    await another.getByRole('button', { name: '削除する', exact: true }).click()
    await expect(another.getByTestId('library-empty')).toBeVisible()

    await settingsParts(page).slowerButton.click()
    await expect(parts.mode).toHaveAttribute('data-tempo-rate', '0.95')
    await page.waitForTimeout(SAVE_SETTLE_MS)
    await another.reload()
    await expectHomeScreen(another)
    await expect(scoreItems(another)).toHaveCount(0)
    await expect(page.getByTestId('storage-error')).toContainText('ライブラリから削除されています')
  })

  test('別のタブで変えた曲名は，設定を変えても元に戻らない', async ({ page }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    const another = await openAnotherTab(page)
    const actions = await openScoreActions(another, '曲')
    await actions.getByTestId('score-action-rename').click()
    await another.getByLabel('新しい曲名').fill('新しい名前')
    await another.getByLabel('新しい曲名').press('Enter')
    await expect(scoreItem(another, '新しい名前')).toBeVisible()

    // 1 度目で直した後の，2 度目の保存でも戻らないことまで見る
    await settingsParts(page).slowerButton.click()
    await page.waitForTimeout(SAVE_SETTLE_MS)
    await settingsParts(page).slowerButton.click()
    await expect(parts.mode).toHaveAttribute('data-tempo-rate', '0.9')
    // 画面を離れた直後の一覧にも，新しい曲名で出る
    await backToHome(page)
    await expect(scoreItem(page, '新しい名前')).toBeVisible()
    const reopened = await openPracticeFromList(page, '新しい名前')
    await expect(reopened.mode).toHaveAttribute('data-tempo-rate', '0.9')
  })

  test('別のタブで足した PDF は，設定を変えても曲から外れない', async ({ page }) => {
    await addMusicXml(page, '曲')
    const parts = await openPracticeFromList(page, '曲')
    const another = await openAnotherTab(page)
    await chooseScoreFile(another, '曲', 'pdf', fixturePath(FOUR_PAGES_PDF))
    await expect(scoreItem(another, '曲')).toHaveAttribute('data-has-pdf', 'true')

    await settingsParts(page).slowerButton.click()
    await expect(parts.mode).toHaveAttribute('data-tempo-rate', '0.95')
    await page.waitForTimeout(SAVE_SETTLE_MS)
    await another.reload()
    await expectHomeScreen(another)
    await waitUntilIdle(another)
    await expect(scoreItem(another, '曲')).toHaveAttribute('data-has-pdf', 'true')
    const reopened = await openPracticeFromList(another, '曲')
    await expect(reopened.mode).toHaveAttribute('data-tempo-rate', '0.95')
  })
})
