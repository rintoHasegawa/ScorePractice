// e2e でホーム画面のライブラリ（SPEC_01「ホーム画面 > ライブラリ」）を操作するための補助関数．
// 楽譜の追加（「楽譜を追加」と，取り込みの確認の一覧への答え），一覧から開く，一覧の行・ダイアログの取り出しをまとめる．
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect } from '@playwright/test'
import type { FileChooser, Locator, Page } from '@playwright/test'
import { fixturePath } from './notation.ts'

/** ファイル選択で選ぶファイル（名前・種類・中身） */
export interface FilePayload {
  name: string
  mimeType: string
  buffer: Buffer
}

/** 拡張子ごとの MIME タイプ（ファイル選択で渡す値．アプリは拡張子で種類を判定する） */
function mimeTypeOf(fileName: string): string {
  const extension = path.extname(fileName).toLowerCase()
  if (extension === '.pdf') return 'application/pdf'
  if (extension === '.mxl') return 'application/vnd.recordare.musicxml'
  if (extension === '.musicxml' || extension === '.xml') {
    return 'application/vnd.recordare.musicxml+xml'
  }
  return 'application/octet-stream'
}

/** src/test-fixtures/ のファイルの中身に，別の名前を付けたファイル（同じ名前の PDF と MusicXML の組を作るため） */
export async function fixtureAs(fixtureName: string, name: string): Promise<FilePayload> {
  return {
    name,
    mimeType: mimeTypeOf(name),
    buffer: await readFile(fixturePath(fixtureName)),
  }
}

/** その場で作る，文字の中身のファイル */
export function textFile(name: string, content: string): FilePayload {
  return { name, mimeType: mimeTypeOf(name), buffer: Buffer.from(content) }
}

/** ホーム画面の外枠 */
export function homeScreen(page: Page): Locator {
  return page.getByTestId('home-screen')
}

/** 「楽譜を追加」ボタン */
export function addScoreButton(page: Page): Locator {
  return page.getByRole('button', { name: '楽譜を追加', exact: true })
}

/** ホーム画面（一覧を読み終えた状態）が表示されていることを確かめる */
export async function expectHomeScreen(page: Page): Promise<void> {
  await expect(homeScreen(page)).toBeVisible()
  await expect(homeScreen(page)).toHaveAttribute('data-list-status', 'loaded')
  await expect(addScoreButton(page)).toBeVisible()
  await expect(page.getByRole('button', { name: '戻る' })).toHaveCount(0)
}

/** 「楽譜を追加」の処理を終えた回数（data-import-count） */
export async function importCountOf(page: Page): Promise<number> {
  return Number(await homeScreen(page).getAttribute('data-import-count'))
}

/** ホーム画面の保存・読み出しが終わる（data-busy が false になる）まで待つ */
export async function waitUntilIdle(page: Page): Promise<void> {
  await expect(homeScreen(page)).toHaveAttribute('data-busy', 'false')
}

/** ボタンを押して開いたファイル選択で，ファイルを選ぶ（パスはテスト用の楽譜の名前ではなくフルパス） */
async function chooseFiles(
  page: Page,
  button: Locator,
  files: readonly (string | FilePayload)[],
): Promise<void> {
  const payloads = await Promise.all(
    files.map(async (file) =>
      typeof file === 'string'
        ? { name: path.basename(file), mimeType: mimeTypeOf(file), buffer: await readFile(file) }
        : file,
    ),
  )
  const fileChooserPromise = page.waitForEvent('filechooser')
  await button.click()
  const fileChooser: FileChooser = await fileChooserPromise
  await fileChooser.setFiles(payloads)
}

/**
 * 「楽譜を追加」でファイル（フルパスか，その場で作るファイル）を選び，処理が終わる
 * （data-import-count が増える）まで待つ．既にある曲の同じ種類のファイルと中身が違うもの（変更あり）があり，
 * 取り込みの確認の一覧が出たときは，答えずにそのまま返す
 */
export async function addFiles(
  page: Page,
  files: readonly (string | FilePayload)[],
): Promise<void> {
  await expect(homeScreen(page)).toHaveAttribute('data-list-status', 'loaded')
  await waitUntilIdle(page)
  const countBefore = await importCountOf(page)
  await chooseFiles(page, addScoreButton(page), files)
  await expect.poll(() => importCountOf(page)).toBeGreaterThan(countBefore)
  await waitUntilIdle(page)
}

/**
 * 取り込みの確認の一覧（「変更あり」のファイルがあるときに出る）に答え，処理が終わるまで待つ．
 * 差し替えるときは，上書きのチェックを付けたまま（最初は全部に付いている）「取り込む」を，差し替えないときは「キャンセル」を押す
 */
export async function answerReplace(page: Page, shouldReplace: boolean): Promise<void> {
  const dialog = page.getByTestId('import-review-dialog')
  await expect(dialog).toBeVisible()
  const countBefore = await importCountOf(page)
  await dialog.getByTestId(shouldReplace ? 'import-review-confirm' : 'import-review-cancel').click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => importCountOf(page)).toBeGreaterThan(countBefore)
  await waitUntilIdle(page)
}

/** 一覧の全部の行 */
export function scoreItems(page: Page): Locator {
  return page.getByTestId('score-list-item')
}

/** 一覧の，曲名が title の行（同じ曲名が複数あれば上のもの） */
export function scoreItem(page: Page, title: string): Locator {
  return page.locator(`[data-testid="score-list-item"][data-title="${title.replace(/"/g, '\\"')}"]`)
}

/** 一覧の曲名を，上から順に読む */
export async function listedTitles(page: Page): Promise<string[]> {
  return scoreItems(page).evaluateAll((items) =>
    items.map((item) => item.getAttribute('data-title') ?? ''),
  )
}

/** 一覧の曲をタップして開く */
export async function openFromList(page: Page, title: string): Promise<void> {
  await waitUntilIdle(page)
  await scoreItem(page, title).first().getByTestId('score-list-open').click()
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
}

/** 「楽譜を追加」でファイルを追加し，一覧から（拡張子を除いたファイル名の曲を）開く */
export async function addAndOpen(page: Page, file: string | FilePayload): Promise<void> {
  await addFiles(page, [file])
  const name = typeof file === 'string' ? path.basename(file) : file.name
  await openFromList(page, path.parse(name).name)
}

/** 楽譜画面の戻るボタンでホーム画面に戻り，一覧を読み終えるまで待つ */
export async function backToHome(page: Page): Promise<void> {
  await page.getByRole('button', { name: '戻る' }).click()
  await expectHomeScreen(page)
  await waitUntilIdle(page)
}

/** 楽譜画面のモードの切り替えボタン */
export function modeButton(page: Page, name: '見るだけ' | '練習'): Locator {
  return page.getByRole('button', { name, exact: true })
}

/** 一覧の曲のメニュー（「⋯」）を押し，曲の操作のダイアログを開く */
export async function openScoreActions(page: Page, title: string): Promise<Locator> {
  await waitUntilIdle(page)
  await scoreItem(page, title).first().getByTestId('score-menu-button').click()
  const dialog = page.getByTestId('score-actions-dialog')
  await expect(dialog).toBeVisible()
  return dialog
}

/**
 * 曲の操作のダイアログから，PDF または MusicXML の追加・差し替えのボタンを押してファイルを選び，
 * 保存が終わるまで待つ
 */
export async function chooseScoreFile(
  page: Page,
  title: string,
  kind: 'pdf' | 'musicxml',
  file: string | FilePayload,
): Promise<void> {
  const dialog = await openScoreActions(page, title)
  await chooseFiles(page, dialog.getByTestId(`score-action-${kind}`), [file])
  await expect(dialog).toBeHidden()
  await waitUntilIdle(page)
}

/** ホーム画面の「知らせ」の表示 */
export function notice(page: Page): Locator {
  return page.getByTestId('home-notice')
}

/** ホーム画面のエラーのメッセージ（1 件ずつ） */
export function homeErrorItems(page: Page): Locator {
  return page.getByTestId('home-error')
}
