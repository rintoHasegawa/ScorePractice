// e2e で「フォルダから追加」と取り込みの確認の一覧（SPEC_01「ホーム画面 > ライブラリ」）を操作するための補助関数．
// テスト用の楽譜のフォルダ（src/test-fixtures/ の自作のファイルを並べたもの）を一時フォルダに作り，
// 隠れている <input webkitdirectory> にフォルダのパスを渡して選ぶ．
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { homeScreen, importCountOf, waitUntilIdle } from './library.ts'
import { fixturePath } from './notation.ts'

/** 楽譜のフォルダの直下に置く目印のファイルの名前 */
export const MARKER_FILE_NAME = 'ScorePractice.txt'

/** フォルダに置くファイル 1 つ．fixture は src/test-fixtures/ のファイル名，text はその場で作る中身 */
export type FolderFileSource = { fixture: string } | { text: string }

/** 楽譜のフォルダの中身（キーは楽譜のフォルダからの相対パス．区切りは「/」） */
export type FolderLayout = Readonly<Record<string, FolderFileSource>>

/** テスト中に作る楽譜のフォルダ */
export interface ScoreFolder {
  /** 選ぶフォルダ（楽譜のフォルダ）のフルパス */
  dir: string
  /** 楽譜のフォルダの中にファイルを置く（既にあれば上書きする） */
  put: (layout: FolderLayout) => Promise<void>
  /** 楽譜のフォルダの中のファイル・フォルダを消す */
  remove: (relativePath: string) => Promise<void>
  /** 一時フォルダごと消す */
  dispose: () => Promise<void>
}

/** 目印のファイル（中身は空） */
export const MARKER: FolderFileSource = { text: '' }

/**
 * 一時フォルダの中に，名前が name の楽譜のフォルダを作り，layout のファイルを置く．
 * 使い終わったら dispose で消す
 */
export async function createScoreFolder(layout: FolderLayout, name = '楽譜'): Promise<ScoreFolder> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'score-practice-e2e-'))
  const dir = path.join(root, name)
  await mkdir(dir, { recursive: true })
  const put = async (files: FolderLayout) => {
    for (const [relativePath, source] of Object.entries(files)) {
      const target = path.join(dir, ...relativePath.split('/'))
      await mkdir(path.dirname(target), { recursive: true })
      if ('fixture' in source) await copyFile(fixturePath(source.fixture), target)
      else await writeFile(target, source.text)
    }
  }
  await put(layout)
  return {
    dir,
    put,
    remove: (relativePath) =>
      rm(path.join(dir, ...relativePath.split('/')), { recursive: true, force: true }),
    dispose: () => rm(root, { recursive: true, force: true }),
  }
}

/**
 * 「フォルダから追加」でフォルダを選び，処理が終わる（data-import-count が増える）まで待つ．
 * 確認の一覧が出たときは，答えずにそのまま返す
 */
export async function addFolder(page: Page, dir: string): Promise<void> {
  await expect(homeScreen(page)).toHaveAttribute('data-list-status', 'loaded')
  await waitUntilIdle(page)
  const countBefore = await importCountOf(page)
  await page.getByTestId('add-folder-input').setInputFiles(dir)
  await expect.poll(() => importCountOf(page)).toBeGreaterThan(countBefore)
  await waitUntilIdle(page)
}

/** 取り込みの確認の一覧の区分 */
export type ReviewStatus = 'new' | 'changed' | 'unchanged' | 'duplicate'

/** 取り込みの確認の一覧 */
export function reviewDialog(page: Page): Locator {
  return page.getByTestId('import-review-dialog')
}

/** 取り込みの確認の一覧の，区分ごとの件数 */
export async function reviewCounts(page: Page): Promise<Record<ReviewStatus, number>> {
  const dialog = reviewDialog(page)
  await expect(dialog).toBeVisible()
  const countOf = async (status: ReviewStatus) =>
    Number(await dialog.getByTestId(`import-review-count-${status}`).getAttribute('data-count'))
  return {
    new: await countOf('new'),
    changed: await countOf('changed'),
    unchanged: await countOf('unchanged'),
    duplicate: await countOf('duplicate'),
  }
}

/** 取り込みの確認の一覧の行を「区分:曲名:種類」の形で読む（並べ替えて返す） */
export async function reviewItems(page: Page): Promise<string[]> {
  const items = await reviewDialog(page)
    .getByTestId('import-review-item')
    .evaluateAll((elements) =>
      elements.map(
        (element) =>
          `${element.getAttribute('data-status') ?? ''}:${element.getAttribute('data-title') ?? ''}:${element.getAttribute('data-kind') ?? ''}`,
      ),
    )
  return items.sort()
}

/** 「変更あり」の行の上書きのチェック（曲名と種類で選ぶ） */
export function overwriteCheckbox(page: Page, title: string, kind: 'pdf' | 'musicxml'): Locator {
  return reviewDialog(page)
    .locator(
      `[data-testid="import-review-item"][data-status="changed"][data-title="${title}"][data-kind="${kind}"]`,
    )
    .getByTestId('import-review-overwrite')
}

/** 取り込みの確認の一覧で「取り込む」か「キャンセル」を押し，処理が終わるまで待つ */
export async function answerReview(page: Page, answer: 'confirm' | 'cancel'): Promise<void> {
  const dialog = reviewDialog(page)
  await expect(dialog).toBeVisible()
  const countBefore = await importCountOf(page)
  await dialog.getByTestId(`import-review-${answer}`).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => importCountOf(page)).toBeGreaterThan(countBefore)
  await waitUntilIdle(page)
}
