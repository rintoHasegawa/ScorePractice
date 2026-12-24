import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  MARKER,
  addFolder,
  answerReview,
  createScoreFolder,
  overwriteCheckbox,
  reviewCounts,
  reviewDialog,
  reviewItems,
} from './helpers/import.ts'
import type { FolderLayout, ScoreFolder } from './helpers/import.ts'
import {
  backToHome,
  expectHomeScreen,
  homeErrorItems,
  listedTitles,
  notice,
  openFromList,
  scoreItem,
  scoreItems,
} from './helpers/library.ts'
import { loadedMeasureOrder, practiceParts } from './helpers/playback.ts'
import { settingsParts } from './helpers/practice.ts'

// 「フォルダから追加」と取り込みの確認の一覧（SPEC_01「ホーム画面 > ライブラリ」，
// SPEC_02「e2e のテストのための口（ライブラリ）」）を確かめる．
// - 選んだフォルダの直下に ScorePractice.txt があるときだけ，下のすべての階層の楽譜を取り込む
// - 「.」で始まる名前・楽譜以外は無視し，同じ曲名・同じ種類が複数の場所にあれば重複としてどれも取り込まない
// - 取り込む前に必ず確認の一覧を出す（追加も変更も無ければ「すべて最新です」）
// フォルダは，src/test-fixtures/ の自作の楽譜を一時フォルダに並べて，テストの中で作る．

/** 1 ページの PDF */
const ONE_PAGE_PDF = 'one-page.pdf'

/** 両手の小さな MusicXML（繰り返し記号なし） */
const BASIC_XML = 'basic-two-hands.musicxml'

/** 繰り返し記号のある MusicXML（小節の再生順が BASIC_XML と異なる） */
const REPEAT_XML = 'repeat-with-volta.musicxml'

/** テストの中で作ったフォルダ（テストの後に消す） */
const createdFolders: ScoreFolder[] = []

/** 楽譜のフォルダ（名前は「楽譜」）を作る */
async function scoreFolder(layout: FolderLayout, name?: string): Promise<ScoreFolder> {
  const folder = await createScoreFolder(layout, name)
  createdFolders.push(folder)
  return folder
}

test.beforeEach(async ({ page }) => {
  await page.goto('./')
  await expectHomeScreen(page)
})

test.afterEach(async () => {
  for (const folder of createdFolders.splice(0)) await folder.dispose()
})

test.describe('目印のファイル', () => {
  test('直下に ScorePractice.txt が無いフォルダを選ぶと，何も取り込まず，置くよう知らされる', async ({
    page,
  }) => {
    const folder = await scoreFolder({ '月光/月光.musicxml': { fixture: BASIC_XML } })
    await addFolder(page, folder.dir)
    await expect(reviewDialog(page)).toHaveCount(0)
    await expect(homeErrorItems(page)).toHaveCount(1)
    await expect(homeErrorItems(page).first()).toContainText('ScorePractice.txt')
    await expect(scoreItems(page)).toHaveCount(0)
  })

  test('ScorePractice.txt がサブフォルダにだけあるときも，何も取り込まない', async ({ page }) => {
    const folder = await scoreFolder({
      '月光/ScorePractice.txt': MARKER,
      '月光/月光.musicxml': { fixture: BASIC_XML },
    })
    await addFolder(page, folder.dir)
    await expect(reviewDialog(page)).toHaveCount(0)
    await expect(homeErrorItems(page).first()).toContainText('ScorePractice.txt')
    await expect(scoreItems(page)).toHaveCount(0)
  })

  test('目印の名前は大文字・小文字を区別しない（scorepractice.txt でも取り込む）', async ({
    page,
  }) => {
    const folder = await scoreFolder({
      'scorepractice.txt': MARKER,
      '月光/月光.musicxml': { fixture: BASIC_XML },
    })
    await addFolder(page, folder.dir)
    expect(await reviewItems(page)).toEqual(['new:月光:musicxml'])
  })
})

test.describe('取り込む対象', () => {
  test('下のすべての階層の楽譜を確認の一覧に出し，「取り込む」で一覧に加える', async ({ page }) => {
    const folder = await scoreFolder({
      'ScorePractice.txt': MARKER,
      '直下.pdf': { fixture: ONE_PAGE_PDF },
      'ベートーヴェン/ピアノソナタ/月光/月光.musicxml': { fixture: BASIC_XML },
      'ベートーヴェン/ピアノソナタ/月光/月光.pdf': { fixture: ONE_PAGE_PDF },
    })
    await addFolder(page, folder.dir)
    expect(await reviewCounts(page)).toEqual({ new: 3, changed: 0, unchanged: 0, duplicate: 0 })
    await answerReview(page, 'confirm')
    await expect(notice(page)).toHaveText('2 曲を追加しました．')
    expect((await listedTitles(page)).sort()).toEqual(['月光', '直下'].sort())
    await expect(scoreItem(page, '月光')).toHaveAttribute('data-has-pdf', 'true')
    await expect(scoreItem(page, '月光')).toHaveAttribute('data-has-musicxml', 'true')
  })

  test('曲名はファイル名から決め，フォルダの名前は使わない', async ({ page }) => {
    const folder = await scoreFolder({
      'ScorePractice.txt': MARKER,
      'フォルダの名前/ファイルの名前.musicxml': { fixture: BASIC_XML },
    })
    await addFolder(page, folder.dir)
    await answerReview(page, 'confirm')
    expect(await listedTitles(page)).toEqual(['ファイルの名前'])
  })

  test('「.」で始まるファイル・フォルダの中・楽譜以外のファイルは，黙って無視する', async ({
    page,
  }) => {
    const folder = await scoreFolder({
      'ScorePractice.txt': MARKER,
      '月光/月光.musicxml': { fixture: BASIC_XML },
      '月光/修正の記録.txt': { text: '2 小節目を直した' },
      '月光/.隠し.pdf': { fixture: ONE_PAGE_PDF },
      '.old/古い曲.musicxml': { fixture: BASIC_XML },
    })
    await addFolder(page, folder.dir)
    expect(await reviewItems(page)).toEqual(['new:月光:musicxml'])
    await answerReview(page, 'confirm')
    await expect(homeErrorItems(page)).toHaveCount(0)
    expect(await listedTitles(page)).toEqual(['月光'])
  })

  test('選んだフォルダ自体の名前が「.」で始まっても，中の楽譜を取り込む', async ({ page }) => {
    const folder = await scoreFolder(
      { 'ScorePractice.txt': MARKER, '月光.musicxml': { fixture: BASIC_XML } },
      '.scores',
    )
    await addFolder(page, folder.dir)
    expect(await reviewItems(page)).toEqual(['new:月光:musicxml'])
  })

  test('楽譜のファイルが 1 つも無いフォルダは，確認を出さずに，取り込めるものが無いと知らされる', async ({
    page,
  }) => {
    const folder = await scoreFolder({ 'ScorePractice.txt': MARKER, 'メモ.txt': { text: 'x' } })
    await addFolder(page, folder.dir)
    await expect(reviewDialog(page)).toHaveCount(0)
    await expect(notice(page)).toContainText('取り込める楽譜のファイルがありませんでした')
  })
})

test.describe('重複', () => {
  test('同じ曲名・同じ種類が複数の場所にあれば，確認の一覧に「重複」として出て，どれも取り込まない', async ({
    page,
  }) => {
    const folder = await scoreFolder({
      'ScorePractice.txt': MARKER,
      'a/月光.musicxml': { fixture: BASIC_XML },
      'b/月光.musicxml': { fixture: REPEAT_XML },
      '悲愴.musicxml': { fixture: BASIC_XML },
    })
    await addFolder(page, folder.dir)
    expect(await reviewCounts(page)).toEqual({ new: 1, changed: 0, unchanged: 0, duplicate: 1 })
    expect(await reviewItems(page)).toEqual(['duplicate:月光:musicxml', 'new:悲愴:musicxml'].sort())
    await answerReview(page, 'confirm')
    expect(await listedTitles(page)).toEqual(['悲愴'])
  })

  test('重複のほかに取り込むものが無ければ，確認を出さずに，重複の場所が知らされる', async ({
    page,
  }) => {
    const folder = await scoreFolder({
      'ScorePractice.txt': MARKER,
      'a/月光.pdf': { fixture: ONE_PAGE_PDF },
      'b/月光.pdf': { fixture: ONE_PAGE_PDF },
      'c/月光.pdf': { fixture: ONE_PAGE_PDF },
    })
    await addFolder(page, folder.dir)
    await expect(reviewDialog(page)).toHaveCount(0)
    await expect(homeErrorItems(page)).toHaveCount(1)
    const message = homeErrorItems(page).first()
    await expect(message).toContainText('楽譜/a/月光.pdf')
    await expect(message).toContainText('楽譜/b/月光.pdf')
    await expect(message).toContainText('楽譜/c/月光.pdf')
    await expect(scoreItems(page)).toHaveCount(0)
  })
})

test.describe('取り込み済みのフォルダをもう一度選ぶ', () => {
  /** 月光（PDF と MusicXML）と悲愴（MusicXML）を入れた楽譜のフォルダを作り，取り込んでおく */
  async function importedFolder(page: Page): Promise<ScoreFolder> {
    const folder = await scoreFolder({
      'ScorePractice.txt': MARKER,
      '月光/月光.musicxml': { fixture: BASIC_XML },
      '月光/月光.pdf': { fixture: ONE_PAGE_PDF },
      '悲愴/悲愴.musicxml': { fixture: BASIC_XML },
    })
    await addFolder(page, folder.dir)
    await answerReview(page, 'confirm')
    return folder
  }

  test('何も変えずにもう一度選ぶと，確認を出さずに「すべて最新です」と知らされる', async ({
    page,
  }) => {
    const folder = await importedFolder(page)
    await addFolder(page, folder.dir)
    await expect(reviewDialog(page)).toHaveCount(0)
    await expect(notice(page)).toContainText('すべて最新です')
    await expect(scoreItems(page)).toHaveCount(2)
  })

  test('中身を読めず比べられなかったファイルがあれば，残りが同じでも「すべて最新です」とは知らせない', async ({
    page,
  }) => {
    const folder = await importedFolder(page)
    await page.evaluate(() => {
      const originalArrayBuffer = Blob.prototype.arrayBuffer
      Blob.prototype.arrayBuffer = function () {
        if (this instanceof File && this.name.endsWith('.pdf')) {
          return Promise.reject(new DOMException('unreadable', 'NotReadableError'))
        }
        return originalArrayBuffer.call(this)
      }
    })
    await addFolder(page, folder.dir)
    await expect(homeErrorItems(page)).toHaveText([/月光\.pdf.*比べられなかった/])
    await expect(notice(page)).toHaveCount(0)
  })

  test('中身を変えたファイルは「変更あり」に，変えていないものは「同じ」に分かれ，チェックは最初から付いている', async ({
    page,
  }) => {
    const folder = await importedFolder(page)
    await folder.put({ '月光/月光.musicxml': { fixture: REPEAT_XML } })
    await addFolder(page, folder.dir)
    expect(await reviewItems(page)).toEqual(
      ['changed:月光:musicxml', 'unchanged:月光:pdf', 'unchanged:悲愴:musicxml'].sort(),
    )
    await expect(overwriteCheckbox(page, '月光', 'musicxml')).toBeChecked()
  })

  test('チェックを外したファイルは上書きせず，チェックしたものだけを上書きする', async ({
    page,
  }) => {
    const folder = await importedFolder(page)
    await folder.put({
      '月光/月光.musicxml': { fixture: REPEAT_XML },
      '悲愴/悲愴.musicxml': { fixture: REPEAT_XML },
    })
    await addFolder(page, folder.dir)
    expect((await reviewCounts(page)).changed).toBe(2)
    await overwriteCheckbox(page, '悲愴', 'musicxml').uncheck()
    await answerReview(page, 'confirm')
    await expect(notice(page)).toContainText('1 つのファイルを上書きしました')
    // もう一度選ぶと，上書きした月光は「同じ」，上書きしなかった悲愴はまだ「変更あり」
    await addFolder(page, folder.dir)
    expect(await reviewItems(page)).toEqual(
      ['changed:悲愴:musicxml', 'unchanged:月光:musicxml', 'unchanged:月光:pdf'].sort(),
    )
  })

  test('「キャンセル」を押すと，何も上書きせず，新しいものも追加しない', async ({ page }) => {
    const folder = await importedFolder(page)
    await folder.put({
      '月光/月光.musicxml': { fixture: REPEAT_XML },
      '別れの曲.pdf': { fixture: ONE_PAGE_PDF },
    })
    await addFolder(page, folder.dir)
    await answerReview(page, 'cancel')
    await expect(scoreItems(page)).toHaveCount(2)
    await addFolder(page, folder.dir)
    expect(await reviewItems(page)).toContain('changed:月光:musicxml')
    expect(await reviewItems(page)).toContain('new:別れの曲:pdf')
  })

  test('上書きしても，その曲の設定（テンポの割合）は残り，楽譜は新しいものになる', async ({
    page,
  }) => {
    const folder = await importedFolder(page)
    await openFromList(page, '悲愴')
    const before = await loadedMeasureOrder(page)
    const parts = practiceParts(page)
    await settingsParts(page).slowerButton.click()
    await settingsParts(page).slowerButton.click()
    await expect(parts.mode).toHaveAttribute('data-tempo-rate', '0.9')
    await backToHome(page)

    await folder.put({ '悲愴/悲愴.musicxml': { fixture: REPEAT_XML } })
    await addFolder(page, folder.dir)
    await answerReview(page, 'confirm')
    await expect(scoreItems(page)).toHaveCount(2)
    await openFromList(page, '悲愴')
    expect(await loadedMeasureOrder(page)).not.toBe(before)
    await expect(practiceParts(page).mode).toHaveAttribute('data-tempo-rate', '0.9')
  })
})
