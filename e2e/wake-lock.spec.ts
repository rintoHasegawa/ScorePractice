import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { addAndOpen, backToHome, expectHomeScreen, fixtureAs } from './helpers/library.ts'
import { fixturePath } from './helpers/notation.ts'
import { practiceParts } from './helpers/playback.ts'
import { boxOf } from './helpers/touch.ts'

// 楽譜画面を開いている間の画面の点灯（SPEC_01「楽譜画面の共通部分」，SPEC_02「画面の点灯」）を確かめる．
// ヘッドレスの Chromium では本物の Screen Wake Lock API が断られるため，navigator.wakeLock を
// 偽物に差し替えて，「消灯を止めているか（解除されていない sentinel があるか）」を確かめる．
// 状態は楽譜画面の data-wake-lock（active・released・failed・unsupported）に出る．

/** 偽物の Screen Wake Lock API の記録（window.__wakeLockFake） */
interface WakeLockFakeState {
  /** request('screen') が呼ばれた回数 */
  requestCount: number
  /** request に渡された種類 */
  requestedTypes: string[]
  /** 解除されていない sentinel の数（消灯を止めているか） */
  activeCount: number
}

declare global {
  interface Window {
    __wakeLockFake?: {
      requestCount: number
      requestedTypes: string[]
      sentinels: (EventTarget & { released: boolean })[]
      /** ブラウザが自動で解除したこと（画面が隠れたとき）を真似る */
      releaseByBrowser: () => void
    }
  }
}

/** ダブルタップと見なされないよう，続けてタップするときにあける時間（ミリ秒） */
const TAP_INTERVAL_MS = 450

/** navigator.wakeLock を，取得を許す偽物に差し替える（ページを読み込む前に呼ぶ） */
async function installGrantingWakeLock(page: Page): Promise<void> {
  await page.addInitScript(() => {
    class FakeSentinel extends EventTarget {
      released = false
      readonly type = 'screen'
      onrelease: ((event: Event) => void) | null = null

      /** 解除して release イベントを出す（本物と同じく 2 回目以降は何もしない） */
      markReleased(): void {
        if (this.released) return
        this.released = true
        const event = new Event('release')
        this.dispatchEvent(event)
        this.onrelease?.(event)
      }

      async release(): Promise<void> {
        this.markReleased()
      }
    }
    const state = {
      requestCount: 0,
      requestedTypes: [] as string[],
      sentinels: [] as FakeSentinel[],
      releaseByBrowser: () => {
        for (const sentinel of state.sentinels) sentinel.markReleased()
      },
    }
    window.__wakeLockFake = state
    const fakeWakeLock = {
      request: async (type: string) => {
        state.requestCount++
        state.requestedTypes.push(type)
        const sentinel = new FakeSentinel()
        state.sentinels.push(sentinel)
        return sentinel
      },
    }
    Object.defineProperty(Navigator.prototype, 'wakeLock', {
      configurable: true,
      get: () => fakeWakeLock,
    })
  })
}

/** navigator.wakeLock を，取得を断る（NotAllowedError）偽物に差し替える */
async function installDenyingWakeLock(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const fakeWakeLock = {
      request: async () => {
        throw new DOMException('Wake Lock permission request denied', 'NotAllowedError')
      },
    }
    Object.defineProperty(Navigator.prototype, 'wakeLock', {
      configurable: true,
      get: () => fakeWakeLock,
    })
  })
}

/** Screen Wake Lock API の無いブラウザにする */
async function removeWakeLock(page: Page): Promise<void> {
  await page.addInitScript(() => {
    // @ts-expect-error -- API の無いブラウザを真似るため，型では必須のプロパティを消す
    delete Navigator.prototype.wakeLock
  })
}

/** 偽物の記録を読む */
async function fakeStateOf(page: Page): Promise<WakeLockFakeState> {
  return page.evaluate(() => {
    const fake = window.__wakeLockFake
    if (fake === undefined) throw new Error('偽物の wakeLock が入っていません')
    return {
      requestCount: fake.requestCount,
      requestedTypes: [...fake.requestedTypes],
      activeCount: fake.sentinels.filter((sentinel) => !sentinel.released).length,
    }
  })
}

/** 解除されていない sentinel の数 */
async function activeCountOf(page: Page): Promise<number> {
  return (await fakeStateOf(page)).activeCount
}

/** 画面が隠れた・見えるようになったことを真似る（visibilityState を差し替えて visibilitychange を出す） */
async function setVisibility(page: Page, state: 'hidden' | 'visible'): Promise<void> {
  await page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { value, configurable: true })
    Object.defineProperty(document, 'hidden', { value: value === 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, state)
}

/** 楽譜画面の外枠 */
function scoreScreen(page: Page): Locator {
  return page.getByTestId('score-screen')
}

/** 見るだけモードの各部品 */
function viewer(page: Page): { surface: Locator; indicator: Locator } {
  const region = page.getByRole('region', { name: '見るだけモード' })
  return {
    surface: region.getByTestId('pdf-viewer-surface'),
    indicator: region.getByTestId('pdf-page-indicator'),
  }
}

/** 4 ページの PDF を（縦向きで）開き，1 ページ目が出るまで待つ */
async function openFourPages(page: Page): Promise<void> {
  await addAndOpen(page, fixturePath('four-pages.pdf'))
  await expect(viewer(page).indicator).toHaveText('1 / 4')
}

/** 見るだけモードの右端をタップする */
async function tapRightEdge(page: Page): Promise<void> {
  const box = await boxOf(viewer(page).surface)
  await page.touchscreen.tap(box.x + box.width * 0.95, box.y + box.height / 2)
  await page.waitForTimeout(TAP_INTERVAL_MS)
}

/** モードの切り替えボタン */
function modeButton(page: Page, name: '見るだけ' | '練習'): Locator {
  return page.getByRole('button', { name, exact: true })
}

/** ホーム画面を読み込む */
async function gotoHome(page: Page): Promise<void> {
  await page.goto('./')
  await expectHomeScreen(page)
}

test.describe('画面の点灯（取得できる環境）', () => {
  test.beforeEach(async ({ page }) => {
    await installGrantingWakeLock(page)
    await gotoHome(page)
  })

  test('ホーム画面では，消灯を止めていない', async ({ page }) => {
    expect(await activeCountOf(page)).toBe(0)
  })

  test('楽譜画面を開くと，消灯を止める（data-wake-lock が active）', async ({ page }) => {
    await openFourPages(page)
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'active')
    await expect.poll(() => activeCountOf(page)).toBeGreaterThan(0)
  })

  test('消灯を止めるときは，画面（screen）の種類で求める', async ({ page }) => {
    await openFourPages(page)
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'active')
    const { requestedTypes } = await fakeStateOf(page)
    expect(requestedTypes.length).toBeGreaterThan(0)
    expect(requestedTypes.every((type) => type === 'screen')).toBe(true)
  })

  test('ホーム画面に戻ると，消灯の止めを解除する', async ({ page }) => {
    await openFourPages(page)
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'active')
    await backToHome(page)
    await expect.poll(() => activeCountOf(page)).toBe(0)
  })

  test('ホーム画面に戻ってから開き直すと，また消灯を止める', async ({ page }) => {
    await openFourPages(page)
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'active')
    await backToHome(page)
    await expect.poll(() => activeCountOf(page)).toBe(0)
    await page.getByTestId('score-list-open').first().click()
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'active')
    await expect.poll(() => activeCountOf(page)).toBeGreaterThan(0)
  })

  test('画面が隠れてブラウザが解除すると，released になる', async ({ page }) => {
    await openFourPages(page)
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'active')
    await setVisibility(page, 'hidden')
    await page.evaluate(() => window.__wakeLockFake?.releaseByBrowser())
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'released')
  })

  test('画面が隠れている間は，取り直さない', async ({ page }) => {
    await openFourPages(page)
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'active')
    await setVisibility(page, 'hidden')
    await page.evaluate(() => window.__wakeLockFake?.releaseByBrowser())
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'released')
    await page.waitForTimeout(TAP_INTERVAL_MS)
    expect(await activeCountOf(page)).toBe(0)
  })

  test('隠れた画面が見えるようになる（別のアプリから戻る）と，取り直して active になる', async ({
    page,
  }) => {
    await openFourPages(page)
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'active')
    await setVisibility(page, 'hidden')
    await page.evaluate(() => window.__wakeLockFake?.releaseByBrowser())
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'released')
    await setVisibility(page, 'visible')
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'active')
    await expect.poll(() => activeCountOf(page)).toBeGreaterThan(0)
  })

  test('取り直した後にホーム画面に戻ると，取り直した分も解除する', async ({ page }) => {
    await openFourPages(page)
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'active')
    await setVisibility(page, 'hidden')
    await page.evaluate(() => window.__wakeLockFake?.releaseByBrowser())
    await setVisibility(page, 'visible')
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'active')
    await backToHome(page)
    await expect.poll(() => activeCountOf(page)).toBe(0)
  })

  test('ページを送っても，消灯を止めたまま', async ({ page }) => {
    await openFourPages(page)
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'active')
    await tapRightEdge(page)
    await expect(viewer(page).indicator).toHaveText('2 / 4')
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'active')
    expect(await activeCountOf(page)).toBeGreaterThan(0)
  })

  test('練習モード（MusicXML だけの曲）で開いても，消灯を止める', async ({ page }) => {
    await addAndOpen(page, fixturePath('basic-two-hands.musicxml'))
    await expect(practiceParts(page).mode).toBeVisible()
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'active')
    await expect.poll(() => activeCountOf(page)).toBeGreaterThan(0)
  })

  test('見るだけモードから練習モードに切り替えても，消灯を止めたまま', async ({ page }) => {
    await addAndOpen(page, await fixtureAs('four-pages.pdf', 'pair.pdf'))
    // 同じ曲名の MusicXML を足して，PDF と MusicXML の両方を持つ曲にする
    await backToHome(page)
    await addAndOpen(page, await fixtureAs('basic-two-hands.musicxml', 'pair.musicxml'))
    await modeButton(page, '見るだけ').click()
    await expect(viewer(page).indicator).toHaveText('1 / 4')
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'active')
    await modeButton(page, '練習').click()
    await expect(practiceParts(page).mode).toBeVisible()
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'active')
    await expect.poll(() => activeCountOf(page)).toBeGreaterThan(0)
  })

  test('練習モードからホーム画面に戻ると，消灯の止めを解除する', async ({ page }) => {
    await addAndOpen(page, fixturePath('basic-two-hands.musicxml'))
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'active')
    await backToHome(page)
    await expect.poll(() => activeCountOf(page)).toBe(0)
  })
})

test.describe('画面の点灯（API が無い環境）', () => {
  test.beforeEach(async ({ page }) => {
    await removeWakeLock(page)
    await gotoHome(page)
  })

  test('楽譜画面を開くと，data-wake-lock が unsupported になる', async ({ page }) => {
    await openFourPages(page)
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'unsupported')
  })

  test('楽譜は表示され，エラーのメッセージは出ない', async ({ page }) => {
    await openFourPages(page)
    await expect(page.getByRole('img', { name: '楽譜の 1 ページ目' })).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
  })

  test('ページ送りの操作がそのままできる', async ({ page }) => {
    await openFourPages(page)
    await tapRightEdge(page)
    await expect(viewer(page).indicator).toHaveText('2 / 4')
  })

  test('ホーム画面に戻れる', async ({ page }) => {
    await openFourPages(page)
    await backToHome(page)
  })
})

test.describe('画面の点灯（取得が断られる環境）', () => {
  test.beforeEach(async ({ page }) => {
    await installDenyingWakeLock(page)
    await gotoHome(page)
  })

  test('楽譜画面を開くと，data-wake-lock が failed になる', async ({ page }) => {
    await openFourPages(page)
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'failed')
  })

  test('楽譜は表示され，エラーのメッセージは出ない', async ({ page }) => {
    await openFourPages(page)
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'failed')
    await expect(page.getByRole('img', { name: '楽譜の 1 ページ目' })).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
  })

  test('ページ送りの操作がそのままできる', async ({ page }) => {
    await openFourPages(page)
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'failed')
    await tapRightEdge(page)
    await expect(viewer(page).indicator).toHaveText('2 / 4')
  })

  test('練習モードでも，楽譜を読み込めてエラーのメッセージは出ない', async ({ page }) => {
    await addAndOpen(page, fixturePath('basic-two-hands.musicxml'))
    await expect(practiceParts(page).mode).toHaveAttribute('data-status', 'loaded')
    await expect(scoreScreen(page)).toHaveAttribute('data-wake-lock', 'failed')
    await expect(page.getByRole('alert')).toHaveCount(0)
  })
})
