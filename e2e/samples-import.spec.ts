import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  expectHomeScreen,
  homeErrorItems,
  homeScreen,
  importCountOf,
  listedTitles,
  notice,
  waitUntilIdle,
} from './helpers/library.ts'
import { fixturePath } from './helpers/notation.ts'

// 開発サーバーだけの「samples から追加」（SPEC_01「ホーム画面 > ライブラリ」，ENV_04「samples の楽譜をアプリに取り込む」）を確かめる．
// - samples/ 直下の PDF と samples/claude/ の MusicXML を開発サーバーから読み，「楽譜を追加」と同じ流れで取り込む
// - 同じ名前の PDF と MusicXML は 1 曲にまとまる
// 開発サーバーの samples/ の口（/__samples/）は page.route で差し替え，src/test-fixtures/ の自作の楽譜を返す．

/** samples/ からの相対パス → 返す src/test-fixtures/ のファイル */
type SampleFiles = Readonly<Record<string, string>>

/** 開発サーバーの /__samples/ を差し替える（一覧は files のキーから作る．index が null なら一覧を 404 にする） */
async function routeSamples(page: Page, files: SampleFiles | null): Promise<void> {
  await page.route('**/__samples/**', async (route) => {
    const urlPath = decodeURIComponent(new URL(route.request().url()).pathname)
    if (urlPath.endsWith('/__samples/index.json')) {
      if (files === null) {
        await route.fulfill({ status: 404 })
        return
      }
      const paths = Object.keys(files)
      await route.fulfill({
        json: {
          pdfs: paths.filter((name) => !name.includes('/')),
          scores: paths.filter((name) => name.startsWith('claude/')),
          works: [],
        },
      })
      return
    }
    const relativePath = urlPath.slice(
      urlPath.indexOf('/__samples/file/') + '/__samples/file/'.length,
    )
    const fixture = files?.[relativePath]
    if (fixture === undefined) {
      await route.fulfill({ status: 404 })
      return
    }
    await route.fulfill({ body: await readFile(fixturePath(fixture)) })
  })
}

/** 「samples から追加」を押し，処理が終わる（data-import-count が増える）まで待つ */
async function addSamples(page: Page): Promise<void> {
  await expect(homeScreen(page)).toHaveAttribute('data-list-status', 'loaded')
  await waitUntilIdle(page)
  const countBefore = await importCountOf(page)
  await page.getByTestId('add-samples-button').click()
  await expect.poll(() => importCountOf(page)).toBeGreaterThan(countBefore)
  await waitUntilIdle(page)
}

/** PDF と MusicXML が 1 曲ずつそろった samples/ */
const PAIRED_SAMPLES: SampleFiles = {
  '練習曲.pdf': 'one-page.pdf',
  'claude/練習曲.mxl': 'basic-two-hands.mxl',
}

test.describe('samples から追加（開発サーバーだけ）', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('./')
    await expectHomeScreen(page)
  })

  test('同じ名前の PDF と MusicXML は 1 曲として取り込まれる', async ({ page }) => {
    await routeSamples(page, PAIRED_SAMPLES)
    await addSamples(page)
    expect(await listedTitles(page)).toEqual(['練習曲'])
    await expect(notice(page)).toHaveText('1 曲を追加しました．')
  })

  test('もう一度押すと，保存済みのものと同じため「すべて最新です」になる', async ({ page }) => {
    await routeSamples(page, PAIRED_SAMPLES)
    await addSamples(page)
    await addSamples(page)
    expect(await listedTitles(page)).toEqual(['練習曲'])
    await expect(notice(page)).toContainText('すべて最新です')
  })

  test('samples/ に楽譜が無ければ，その旨を知らせて何も取り込まない', async ({ page }) => {
    await routeSamples(page, {})
    await addSamples(page)
    expect(await listedTitles(page)).toEqual([])
    await expect(notice(page)).toContainText('samples/ に楽譜がありませんでした')
  })

  test('samples/ の一覧を読めなければ，エラーを出して何も取り込まない', async ({ page }) => {
    await routeSamples(page, null)
    await addSamples(page)
    expect(await listedTitles(page)).toEqual([])
    await expect(homeErrorItems(page)).toContainText(['samples/ の一覧'])
  })
})
