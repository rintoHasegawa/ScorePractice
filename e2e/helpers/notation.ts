// e2e で MusicXML（src/test-fixtures/）を開く・再生用データを取り出すための補助関数．
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import type { PlaybackScore } from '../../src/domain/playback-score.ts'

/** テスト用の楽譜の置き場所 */
export const FIXTURE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../src/test-fixtures',
)

/** テスト用の楽譜のパス */
export function fixturePath(fileName: string): string {
  return path.join(FIXTURE_DIR, fileName)
}

/**
 * アプリや楽譜を開き終えるまで待つ時間の上限（ミリ秒）．
 * 楽譜を開くときは大きな部品（OSMD・PDF.js）の読み込みと描画があり，かかる時間が機械の速さに比例する．練習モードの
 * 楽譜の実測（2026-12-23）は，負荷なしで約 1〜1.6 秒，CPU を 10 倍遅くして約 2.7〜6.6 秒，20 倍遅くし，さらに
 * 別の作業で機械が混んでいるときに最長約 28 秒．短いと，負荷が高いときに開いている途中で打ち切ってしまう．
 * 再生するテスト（expect の上限が短い）からも使うため，playwright.config.ts の既定の上限と同じ値をここでも指定する
 */
export const OPEN_TIMEOUT_MS = 30_000

/** ホーム画面の一覧を読み終えるまで待つ */
export async function waitForListLoaded(page: Page): Promise<void> {
  await expect(page.getByTestId('home-screen')).toHaveAttribute('data-list-status', 'loaded', {
    timeout: OPEN_TIMEOUT_MS,
  })
}

/** 練習モードの楽譜を読み終えるまで待つ（読み込めない楽譜では status に failed を渡し，失敗になるまで待つ） */
export async function waitForNotation(
  mode: Locator,
  status: 'loaded' | 'failed' = 'loaded',
): Promise<void> {
  await expect(mode).toHaveAttribute('data-status', status, { timeout: OPEN_TIMEOUT_MS })
}

/** ファイル選択で選ぶ，その場で作るファイル */
export interface InlineFile {
  name: string
  content: string
}

/** ファイル名から拡張子を除いた曲名（アプリが「楽譜を追加」で付ける曲名と同じ） */
function titleOfFileName(fileName: string): string {
  const dotIndex = fileName.lastIndexOf('.')
  return dotIndex <= 0 ? fileName : fileName.slice(0, dotIndex)
}

/** ホーム画面の「楽譜を追加」の処理を終えた回数（data-import-count） */
async function importCountOf(page: Page): Promise<number> {
  return Number(await page.getByTestId('home-screen').getAttribute('data-import-count'))
}

/**
 * ホーム画面の「楽譜を追加」から，テスト用の楽譜（パス）か，その場で作るファイルを選んでライブラリに加え，
 * 一覧に出たその曲をタップして開く．同じ名前の曲が既にあり，中身が違うため取り込みの確認の一覧が出たときは，差し替える
 */
export async function chooseMusicXml(page: Page, file: string | InlineFile): Promise<void> {
  await waitForListLoaded(page)
  const countBefore = await importCountOf(page)
  const fileChooserPromise = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '楽譜を追加', exact: true }).click()
  const fileChooser = await fileChooserPromise
  const fileName = typeof file === 'string' ? path.basename(file) : file.name
  if (typeof file === 'string') {
    await fileChooser.setFiles(file)
  } else {
    await fileChooser.setFiles({
      name: file.name,
      mimeType: 'application/vnd.recordare.musicxml+xml',
      buffer: Buffer.from(file.content),
    })
  }
  await expect.poll(() => importCountOf(page)).toBeGreaterThan(countBefore)
  const reviewDialog = page.getByTestId('import-review-dialog')
  if (await reviewDialog.isVisible()) {
    await reviewDialog.getByTestId('import-review-confirm').click()
    await expect.poll(() => importCountOf(page)).toBeGreaterThan(countBefore + 1)
  }
  await page
    .getByTestId('score-list-item')
    .filter({
      has: page.getByTestId('score-list-title').getByText(titleOfFileName(fileName), {
        exact: true,
      }),
    })
    .first()
    .getByTestId('score-list-open')
    .click()
}

/**
 * テスト用の楽譜をブラウザの中で OSMD に読み込ませ，取り出した再生用データを返す．
 * アプリの画面を通さず，楽譜表示の部品（notation-document.ts）を開発サーバーから直接読み込んで使う．
 * 呼ぶ前に page.goto でアプリを開いておく．
 */
export async function extractPlaybackScore(page: Page, fileName: string): Promise<PlaybackScore> {
  const bytes = Array.from(await readFile(fixturePath(fileName)))
  return page.evaluate(
    async ({ bytes, fileName }) => {
      // 開発サーバーが配信するソースを直接読み込む（Vite が TypeScript を変換する）
      const modulePath = '/src/features/notation/notation-document.ts'
      const notation = (await import(
        /* @vite-ignore */ modulePath
      )) as typeof import('../../src/features/notation/notation-document.ts')
      const container = document.createElement('div')
      container.style.width = '800px'
      document.body.append(container)
      const file = new File([new Uint8Array(bytes)], fileName)
      const job = notation.openNotation(container, file, { scale: 1, onRender: () => {} })
      const opened = await job.promise
      const score = opened.playbackScore
      opened.destroy()
      container.remove()
      return score
    },
    { bytes, fileName },
  )
}
