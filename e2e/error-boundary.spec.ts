import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { addFiles, expectHomeScreen, openFromList, textFile } from './helpers/library.ts'

// 画面全体のエラー表示（SPEC_02「エラーの扱い」）から「ホーム画面に戻る」で戻る流れを確かめる．
// 楽譜画面で想定外の例外を起こすため，楽譜画面が開くときに登録する visibilitychange の
// 受け取り手の登録（document.addEventListener）を，合図があるときだけ失敗させる．

declare global {
  interface Window {
    /** true の間，visibilitychange の登録で例外を投げる */
    __failVisibilityListener?: boolean
    /** 例外を投げた回数（楽譜画面が作られた回数の目安） */
    __visibilityListenerFailures?: number
  }
}

/** 中身のある，最小の MusicXML（形だけのもの．楽譜の中身はこのテストでは確かめない） */
const MINIMAL_MUSICXML =
  '<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0"><part-list/></score-partwise>\n'

/** 合図があるときだけ visibilitychange の登録で例外を投げるようにする（ページを読み込む前に呼ぶ） */
async function installFailingVisibilityListener(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__visibilityListenerFailures = 0
    const original = Document.prototype.addEventListener
    Document.prototype.addEventListener = function (
      this: Document,
      ...args: Parameters<Document['addEventListener']>
    ) {
      if (args[0] === 'visibilitychange' && window.__failVisibilityListener === true) {
        window.__visibilityListenerFailures = (window.__visibilityListenerFailures ?? 0) + 1
        throw new Error('e2e: 楽譜画面で想定外の例外')
      }
      original.apply(this, args)
    } as Document['addEventListener']
  })
}

/** 例外を投げた回数 */
async function failureCountOf(page: Page): Promise<number> {
  return page.evaluate(() => window.__visibilityListenerFailures ?? 0)
}

/** エラー表示 */
function errorScreen(page: Page) {
  return page.getByRole('alert').filter({ hasText: '問題が起きました' })
}

test.beforeEach(async ({ page }) => {
  await installFailingVisibilityListener(page)
  await page.goto('./')
  await expectHomeScreen(page)
})

test('楽譜画面で想定外の例外が起きた後，「ホーム画面に戻る」を 1 回押すと，楽譜画面を作り直さずにホーム画面に戻る', async ({
  page,
}) => {
  await addFiles(page, [textFile('song.musicxml', MINIMAL_MUSICXML)])
  await page.evaluate(() => {
    window.__failVisibilityListener = true
  })
  await openFromList(page, 'song').catch(() => undefined)
  await expect(errorScreen(page)).toBeVisible()
  const failuresBefore = await failureCountOf(page)
  expect(failuresBefore).toBeGreaterThan(0)

  await page.getByRole('button', { name: 'ホーム画面に戻る' }).click()

  await expectHomeScreen(page)
  await expect(errorScreen(page)).toHaveCount(0)
  // 楽譜画面が作り直されていない（作り直されると，登録でまた例外を投げる）
  expect(await failureCountOf(page)).toBe(failuresBefore)
})
