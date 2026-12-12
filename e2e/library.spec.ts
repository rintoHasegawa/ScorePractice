import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import {
  addFiles,
  answerReplace,
  backToHome,
  chooseScoreFile,
  expectHomeScreen,
  fixtureAs,
  homeScreen,
  listedTitles,
  openFromList,
  openScoreActions,
  scoreItem,
  scoreItems,
  textFile,
  waitUntilIdle,
} from './helpers/library.ts'
import {
  answerReview,
  overwriteCheckbox,
  reviewCounts,
  reviewDialog,
  reviewItems,
} from './helpers/import.ts'
import { fixturePath } from './helpers/notation.ts'
import { outputLevelOf, practiceParts, readRecord } from './helpers/playback.ts'
import { play, waitForStep } from './helpers/practice.ts'

// ライブラリ（SPEC_01「画面の構成」「ホーム画面 > ライブラリ」「読み込めるファイル」，SPEC_02「保存」）を確かめる．
// - 「楽譜を追加」で選んだファイルは端末（IndexedDB）に保存され，一覧に加わる（楽譜画面には移らない）
// - 同じ名前の PDF と MusicXML は 1 曲にまとまる．同じ曲名の曲が既にあれば，その曲に入れる
//   （同じ種類は保存済みのものと比べ，中身が違えば取り込みの確認の一覧を出す．同じなら「すべて最新です」）
// - 一覧は最後に開いた順．曲名の変更・ファイルの追加と差し替え・削除は行の右端のメニューから
// 同じ名前の PDF と MusicXML の組は，src/test-fixtures/ のファイルの中身に別の名前を付けて作る．

/** 4 ページの PDF（各ページに「Page 1」〜「Page 4」） */
const FOUR_PAGES_PDF = 'four-pages.pdf'

/** 両手の小さな MusicXML（繰り返し記号なし） */
const BASIC_XML = 'basic-two-hands.musicxml'

/** 繰り返し記号のある MusicXML（小節の再生順が BASIC_XML と異なる） */
const REPEAT_XML = 'repeat-with-volta.musicxml'

/** 「鳴っていない」ことを見るために待つ時間（ミリ秒．playback.spec.ts と同じ） */
const SILENCE_WAIT_MS = 1500

/** 出力が「鳴っていない」とみなす大きさ（playback.spec.ts と同じ） */
const SILENT_LEVEL = 0.001

/** 曲名を 100 文字を超えるものにするための長さ */
const TOO_LONG_TITLE_LENGTH = 101

/** 「知らせ」の表示 */
function notice(page: Page): Locator {
  return page.getByTestId('home-notice')
}

/** ホーム画面のエラーのメッセージ（1 件ずつ） */
function homeErrorItems(page: Page): Locator {
  return page.getByTestId('home-error')
}

/** 楽譜画面の本体（data-mode に今のモード） */
function scoreBody(page: Page): Locator {
  return page.getByTestId('score-body')
}

/** モードの切り替えボタン */
function modeButton(page: Page, name: '見るだけ' | '練習'): Locator {
  return page.getByRole('button', { name, exact: true })
}

/** 見るだけモードのページ番号の表示 */
function pageIndicator(page: Page): Locator {
  return page.getByTestId('pdf-page-indicator')
}

/** 練習モードで楽譜を読み終えるまで待ち，小節の再生順（data-measure-order）を返す */
async function loadedMeasureOrder(page: Page): Promise<string> {
  const mode = practiceParts(page).mode
  await expect(mode).toHaveAttribute('data-status', 'loaded')
  return (await mode.getAttribute('data-measure-order')) ?? ''
}

/** 同じ曲名（name）の PDF と MusicXML の組 */
async function pairOf(name: string, xmlFixture = BASIC_XML) {
  return [
    await fixtureAs(FOUR_PAGES_PDF, `${name}.pdf`),
    await fixtureAs(xmlFixture, `${name}.musicxml`),
  ]
}

/** 曲名の変更のダイアログを開く */
async function openRenameDialog(page: Page, title: string): Promise<Locator> {
  const actions = await openScoreActions(page, title)
  await actions.getByTestId('score-action-rename').click()
  const dialog = page.getByTestId('rename-dialog')
  await expect(dialog).toBeVisible()
  return dialog
}

/** 削除の確認のダイアログを開く */
async function openDeleteDialog(page: Page, title: string): Promise<Locator> {
  const actions = await openScoreActions(page, title)
  await actions.getByTestId('score-action-delete').click()
  const dialog = page.getByTestId('delete-confirm-dialog')
  await expect(dialog).toBeVisible()
  return dialog
}

test.beforeEach(async ({ page }) => {
  await page.goto('./')
  await expectHomeScreen(page)
})

test.describe('一覧が空のとき', () => {
  test('楽譜が 1 つも無いときは，「楽譜を追加」から選ぶよう促す案内が出る', async ({ page }) => {
    const empty = page.getByTestId('library-empty')
    await expect(empty).toBeVisible()
    await expect(empty).toContainText('楽譜を追加')
    await expect(scoreItems(page)).toHaveCount(0)
  })

  test('楽譜を追加すると，空のときの案内は消える', async ({ page }) => {
    await addFiles(page, [fixturePath(FOUR_PAGES_PDF)])
    await expect(page.getByTestId('library-empty')).toHaveCount(0)
  })
})

test.describe('楽譜を追加', () => {
  test('PDF を追加すると，拡張子を除いたファイル名の曲が一覧に出る', async ({ page }) => {
    await addFiles(page, [fixturePath(FOUR_PAGES_PDF)])
    await expect(scoreItems(page)).toHaveCount(1)
    await expect(scoreItem(page, 'four-pages').getByTestId('score-list-title')).toHaveText(
      'four-pages',
    )
  })

  test('追加しただけでは楽譜画面に移らず，ホーム画面にとどまる', async ({ page }) => {
    await addFiles(page, [fixturePath(FOUR_PAGES_PDF)])
    await expectHomeScreen(page)
    await expect(scoreBody(page)).toHaveCount(0)
  })

  test('追加し終わると，追加した曲の数が知らされる', async ({ page }) => {
    await addFiles(page, [
      await fixtureAs(FOUR_PAGES_PDF, 'A.pdf'),
      await fixtureAs(BASIC_XML, 'B.musicxml'),
    ])
    await expect(notice(page)).toContainText('2 曲を追加しました')
  })

  test('PDF だけの曲は，PDF の印があり，MusicXML の印は薄く「MusicXML なし」と出る', async ({
    page,
  }) => {
    await addFiles(page, [fixturePath(FOUR_PAGES_PDF)])
    const item = scoreItem(page, 'four-pages')
    await expect(item.getByTestId('score-kind-pdf')).toHaveAttribute('data-present', 'true')
    const musicXmlMark = item.getByTestId('score-kind-musicxml')
    await expect(musicXmlMark).toHaveAttribute('data-present', 'false')
    await expect(musicXmlMark).toContainText('MusicXML なし')
  })

  test('MusicXML だけの曲は，PDF の印が薄く「PDF なし」と出る', async ({ page }) => {
    await addFiles(page, [fixturePath(BASIC_XML)])
    const item = scoreItem(page, 'basic-two-hands')
    await expect(item.getByTestId('score-kind-musicxml')).toHaveAttribute('data-present', 'true')
    const pdfMark = item.getByTestId('score-kind-pdf')
    await expect(pdfMark).toHaveAttribute('data-present', 'false')
    await expect(pdfMark).toContainText('PDF なし')
  })

  test('同じ名前の PDF と MusicXML をまとめて選ぶと，両方の印の付いた 1 曲になる', async ({
    page,
  }) => {
    await addFiles(page, await pairOf('月光'))
    await expect(scoreItems(page)).toHaveCount(1)
    const item = scoreItem(page, '月光')
    await expect(item).toHaveAttribute('data-has-pdf', 'true')
    await expect(item).toHaveAttribute('data-has-musicxml', 'true')
    await expect(item.getByTestId('score-kind-pdf')).toHaveAttribute('data-present', 'true')
    await expect(item.getByTestId('score-kind-musicxml')).toHaveAttribute('data-present', 'true')
  })

  test('名前の違うファイルをまとめて選ぶと，別々の曲になる', async ({ page }) => {
    await addFiles(page, [...(await pairOf('月光')), await fixtureAs(BASIC_XML, '悲愴.xml')])
    await expect(scoreItems(page)).toHaveCount(2)
    await expect(scoreItem(page, '月光')).toHaveAttribute('data-has-pdf', 'true')
    await expect(scoreItem(page, '悲愴')).toHaveAttribute('data-has-pdf', 'false')
    await expect(scoreItem(page, '悲愴')).toHaveAttribute('data-has-musicxml', 'true')
  })

  test('後から追加した曲は，一覧の上に来る', async ({ page }) => {
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, '先.pdf')])
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, '後.pdf')])
    expect(await listedTitles(page)).toEqual(['後', '先'])
  })

  test('対応していない・中身が空のファイルが混ざると，ファイル名と理由が出て，残りは追加される', async ({
    page,
  }) => {
    await addFiles(page, [
      textFile('memo.txt', 'hello'),
      await fixtureAs(FOUR_PAGES_PDF, '残る曲.pdf'),
      textFile('empty.pdf', ''),
    ])
    const errors = homeErrorItems(page)
    await expect(errors).toHaveCount(2)
    await expect(errors.filter({ hasText: 'memo.txt' })).toHaveCount(1)
    await expect(errors.filter({ hasText: 'empty.pdf' })).toHaveCount(1)
    expect(await listedTitles(page)).toEqual(['残る曲'])
  })

  test('同じ名前・同じ種類のファイル（a.xml と a.musicxml）を一緒に選ぶと，先の方だけが使われ，残りは理由が出る', async ({
    page,
  }) => {
    await addFiles(page, [
      await fixtureAs(REPEAT_XML, 'a.xml'),
      await fixtureAs(BASIC_XML, 'a.musicxml'),
    ])
    await expect(scoreItems(page)).toHaveCount(1)
    await expect(homeErrorItems(page)).toHaveCount(1)
    await expect(homeErrorItems(page).first()).toContainText('a.musicxml')
    await openFromList(page, 'a')
    const repeatOrder = await loadedMeasureOrder(page)
    // 先に選んだ a.xml（繰り返しのある楽譜）が使われているため，同じ小節を 2 度通る
    const indices = repeatOrder.split(',')
    expect(new Set(indices).size).toBeLessThan(indices.length)
  })
})

test.describe('既にある曲と同じ曲名のファイルを追加する', () => {
  test('その曲に無い種類のファイルは，確かめずにその曲に足される（新しい曲は作らない）', async ({
    page,
  }) => {
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, '月光.pdf')])
    await addFiles(page, [await fixtureAs(BASIC_XML, '月光.musicxml')])
    await expect(reviewDialog(page)).toHaveCount(0)
    await expect(scoreItems(page)).toHaveCount(1)
    await expect(scoreItem(page, '月光')).toHaveAttribute('data-has-pdf', 'true')
    await expect(scoreItem(page, '月光')).toHaveAttribute('data-has-musicxml', 'true')
  })

  test('その曲に既にある種類で中身が違うファイルは，取り込みの確認の一覧に「変更あり」として出る', async ({
    page,
  }) => {
    await addFiles(page, [await fixtureAs(BASIC_XML, '月光.musicxml')])
    await addFiles(page, [await fixtureAs(REPEAT_XML, '月光.musicxml')])
    const dialog = reviewDialog(page)
    await expect(dialog).toBeVisible()
    expect(await reviewItems(page)).toEqual(['changed:月光:musicxml'])
    await expect(overwriteCheckbox(page, '月光', 'musicxml')).toBeChecked()
    await expect(dialog.getByTestId('import-review-confirm')).toHaveText('取り込む')
    await expect(dialog.getByTestId('import-review-cancel')).toHaveText('キャンセル')
  })

  test('確認の一覧で「キャンセル」を押すと，曲は増えず，元のファイルのまま', async ({ page }) => {
    await addFiles(page, [await fixtureAs(BASIC_XML, '月光.musicxml')])
    await openFromList(page, '月光')
    const before = await loadedMeasureOrder(page)
    await backToHome(page)

    await addFiles(page, [await fixtureAs(REPEAT_XML, '月光.musicxml')])
    await answerReplace(page, false)
    await expect(scoreItems(page)).toHaveCount(1)
    await openFromList(page, '月光')
    expect(await loadedMeasureOrder(page)).toBe(before)
  })

  test('確認の一覧で「取り込む」を押すと，曲は増えず，選んだファイルに入れ替わる', async ({
    page,
  }) => {
    await addFiles(page, [await fixtureAs(BASIC_XML, '月光.musicxml')])
    await openFromList(page, '月光')
    const before = await loadedMeasureOrder(page)
    await backToHome(page)

    await addFiles(page, [await fixtureAs(REPEAT_XML, '月光.musicxml')])
    await answerReplace(page, true)
    await expect(scoreItems(page)).toHaveCount(1)
    await openFromList(page, '月光')
    expect(await loadedMeasureOrder(page)).not.toBe(before)
  })

  test('PDF を確認の一覧から上書きすると，見るだけモードで新しい PDF が表示される', async ({
    page,
  }) => {
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, '月光.pdf')])
    await addFiles(page, [await fixtureAs('broken.pdf', '月光.pdf')])
    await answerReplace(page, true)
    await openFromList(page, '月光')
    // 差し替えた PDF（壊れたもの）を読んだため，見るだけモードにファイル名を含むメッセージが出る
    await expect(
      page.getByRole('region', { name: '見るだけモード' }).getByRole('alert'),
    ).toContainText('月光.pdf')
  })

  test('保存済みのものと同じファイルを選ぶと，確認は出ずに「すべて最新です」と知らされる', async ({
    page,
  }) => {
    await addFiles(page, await pairOf('月光'))
    await addFiles(page, await pairOf('月光'))
    await expect(reviewDialog(page)).toHaveCount(0)
    await expect(notice(page)).toContainText('すべて最新です')
    await expect(scoreItems(page)).toHaveCount(1)
  })

  test('新しく追加するファイルだけなら，確認は出ずに追加される', async ({ page }) => {
    await addFiles(page, [await fixtureAs(BASIC_XML, '月光.musicxml')])
    await addFiles(page, [
      await fixtureAs(FOUR_PAGES_PDF, '月光.pdf'),
      await fixtureAs(FOUR_PAGES_PDF, '悲愴.pdf'),
    ])
    await expect(reviewDialog(page)).toHaveCount(0)
    expect((await listedTitles(page)).sort()).toEqual(['悲愴', '月光'].sort())
    await expect(scoreItem(page, '月光')).toHaveAttribute('data-has-pdf', 'true')
  })

  test('変更あり・同じ・新しいものを一緒に選ぶと，確認の一覧に区分ごとの件数が出る', async ({
    page,
  }) => {
    await addFiles(page, [
      await fixtureAs(BASIC_XML, '月光.musicxml'),
      await fixtureAs(BASIC_XML, '悲愴.musicxml'),
    ])
    await addFiles(page, [
      await fixtureAs(REPEAT_XML, '月光.musicxml'),
      await fixtureAs(BASIC_XML, '悲愴.musicxml'),
      await fixtureAs(FOUR_PAGES_PDF, '別れの曲.pdf'),
    ])
    expect(await reviewCounts(page)).toEqual({ new: 1, changed: 1, unchanged: 1, duplicate: 0 })
    expect(await reviewItems(page)).toEqual(
      ['changed:月光:musicxml', 'new:別れの曲:pdf', 'unchanged:悲愴:musicxml'].sort(),
    )
  })

  test('確認の一覧でチェックを外したファイルは上書きされず，新しいものは追加される', async ({
    page,
  }) => {
    await addFiles(page, [await fixtureAs(BASIC_XML, '月光.musicxml')])
    await addFiles(page, [
      await fixtureAs(REPEAT_XML, '月光.musicxml'),
      await fixtureAs(FOUR_PAGES_PDF, '別れの曲.pdf'),
    ])
    await overwriteCheckbox(page, '月光', 'musicxml').uncheck()
    await answerReview(page, 'confirm')
    await expect(notice(page)).toHaveText('1 曲を追加しました．')
    expect((await listedTitles(page)).sort()).toEqual(['別れの曲', '月光'].sort())
    // 上書きしなかったため，同じファイルを選び直すと，また「変更あり」になる
    await addFiles(page, [await fixtureAs(REPEAT_XML, '月光.musicxml')])
    expect(await reviewItems(page)).toEqual(['changed:月光:musicxml'])
  })
})

test.describe('一覧の並び順', () => {
  test('一覧は最後に開いた順に並び，開いた曲が一番上に来る', async ({ page }) => {
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, 'A.pdf')])
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, 'B.pdf')])
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, 'C.pdf')])
    expect(await listedTitles(page)).toEqual(['C', 'B', 'A'])
    await openFromList(page, 'A')
    await backToHome(page)
    expect(await listedTitles(page)).toEqual(['A', 'C', 'B'])
  })

  test('再読み込みしても，最後に開いた順のまま', async ({ page }) => {
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, 'A.pdf')])
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, 'B.pdf')])
    await openFromList(page, 'A')
    await backToHome(page)
    await page.reload()
    await expectHomeScreen(page)
    expect(await listedTitles(page)).toEqual(['A', 'B'])
  })
})

test.describe('曲名の変更', () => {
  test('新しい曲名を入れて「変更する」を押すと，一覧の曲名が変わる', async ({ page }) => {
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, '仮の名前.pdf')])
    const dialog = await openRenameDialog(page, '仮の名前')
    await dialog.getByLabel('新しい曲名').fill('月光ソナタ')
    await dialog.getByRole('button', { name: '変更する', exact: true }).click()
    await expect(dialog).toBeHidden()
    await waitUntilIdle(page)
    expect(await listedTitles(page)).toEqual(['月光ソナタ'])
  })

  test('変更した曲名は，楽譜画面の曲名にも出る', async ({ page }) => {
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, '仮の名前.pdf')])
    const dialog = await openRenameDialog(page, '仮の名前')
    await dialog.getByLabel('新しい曲名').fill('月光ソナタ')
    await dialog.getByRole('button', { name: '変更する', exact: true }).click()
    await waitUntilIdle(page)
    await openFromList(page, '月光ソナタ')
  })

  test('前後の空白は除かれた曲名になる', async ({ page }) => {
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, '仮の名前.pdf')])
    const dialog = await openRenameDialog(page, '仮の名前')
    await dialog.getByLabel('新しい曲名').fill('  月光  ')
    await dialog.getByRole('button', { name: '変更する', exact: true }).click()
    await expect(dialog).toBeHidden()
    await waitUntilIdle(page)
    expect(await listedTitles(page)).toEqual(['月光'])
  })

  test('空の曲名にしようとすると，ダイアログの中にエラーが出て，曲名は変わらない', async ({
    page,
  }) => {
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, '元の名前.pdf')])
    const dialog = await openRenameDialog(page, '元の名前')
    await dialog.getByLabel('新しい曲名').fill('   ')
    await dialog.getByRole('button', { name: '変更する', exact: true }).click()
    await expect(dialog.getByRole('alert')).toBeVisible()
    await dialog.getByRole('button', { name: 'やめる', exact: true }).click()
    await expect(dialog).toBeHidden()
    expect(await listedTitles(page)).toEqual(['元の名前'])
  })

  test('100 文字を超える曲名にしようとすると，ダイアログの中にエラーが出る', async ({ page }) => {
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, '元の名前.pdf')])
    const dialog = await openRenameDialog(page, '元の名前')
    await dialog.getByLabel('新しい曲名').fill('あ'.repeat(TOO_LONG_TITLE_LENGTH))
    await dialog.getByRole('button', { name: '変更する', exact: true }).click()
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(dialog).toBeVisible()
  })

  test('変更した曲名は，再読み込みしても残る', async ({ page }) => {
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, '仮の名前.pdf')])
    const dialog = await openRenameDialog(page, '仮の名前')
    await dialog.getByLabel('新しい曲名').fill('月光')
    await dialog.getByRole('button', { name: '変更する', exact: true }).click()
    await waitUntilIdle(page)
    await page.reload()
    await expectHomeScreen(page)
    expect(await listedTitles(page)).toEqual(['月光'])
  })
})

test.describe('メニューからのファイルの追加・差し替え', () => {
  test('MusicXML だけの曲のメニューには「PDF を追加」と「MusicXML を差し替え」が出る', async ({
    page,
  }) => {
    await addFiles(page, [await fixtureAs(BASIC_XML, '月光.musicxml')])
    const actions = await openScoreActions(page, '月光')
    await expect(actions.getByTestId('score-action-pdf')).toHaveText(/PDF を追加/)
    await expect(actions.getByTestId('score-action-musicxml')).toHaveText(/MusicXML を差し替え/)
  })

  test('メニューの「PDF を追加」で PDF を選ぶと，その曲に PDF が加わり，見るだけモードで開ける', async ({
    page,
  }) => {
    await addFiles(page, [await fixtureAs(BASIC_XML, '月光.musicxml')])
    await chooseScoreFile(page, '月光', 'pdf', fixturePath(FOUR_PAGES_PDF))
    await expect(scoreItems(page)).toHaveCount(1)
    await expect(scoreItem(page, '月光')).toHaveAttribute('data-has-pdf', 'true')
    await openFromList(page, '月光')
    await modeButton(page, '見るだけ').click()
    await expect(pageIndicator(page)).toHaveText('1 / 4')
  })

  test('メニューの「MusicXML を差し替え」では，確認を挟まずに入れ替わる', async ({ page }) => {
    await addFiles(page, [await fixtureAs(BASIC_XML, '月光.musicxml')])
    await openFromList(page, '月光')
    const before = await loadedMeasureOrder(page)
    await backToHome(page)

    await chooseScoreFile(page, '月光', 'musicxml', fixturePath(REPEAT_XML))
    await expect(reviewDialog(page)).toHaveCount(0)
    await openFromList(page, '月光')
    expect(await loadedMeasureOrder(page)).not.toBe(before)
  })

  test('メニューから差し替えたファイルの名前が違っても，曲名は変わらない', async ({ page }) => {
    await addFiles(page, [await fixtureAs(BASIC_XML, '月光.musicxml')])
    await chooseScoreFile(page, '月光', 'musicxml', fixturePath(REPEAT_XML))
    expect(await listedTitles(page)).toEqual(['月光'])
  })
})

test.describe('曲の削除', () => {
  test('「この曲を削除」を押すと，削除の確認が出る', async ({ page }) => {
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, '月光.pdf')])
    const dialog = await openDeleteDialog(page, '月光')
    await expect(dialog.getByRole('button', { name: '削除する', exact: true })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'やめる', exact: true })).toBeVisible()
  })

  test('確認で「やめる」を押すと，曲は残る', async ({ page }) => {
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, '月光.pdf')])
    const dialog = await openDeleteDialog(page, '月光')
    await dialog.getByRole('button', { name: 'やめる', exact: true }).click()
    await expect(dialog).toBeHidden()
    expect(await listedTitles(page)).toEqual(['月光'])
  })

  test('確認を Esc キーで閉じても，曲は残る', async ({ page }) => {
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, '月光.pdf')])
    const dialog = await openDeleteDialog(page, '月光')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    expect(await listedTitles(page)).toEqual(['月光'])
  })

  test('確認で「削除する」を押すと，曲が一覧から消える（他の曲は残る）', async ({ page }) => {
    await addFiles(page, [
      await fixtureAs(FOUR_PAGES_PDF, '月光.pdf'),
      await fixtureAs(FOUR_PAGES_PDF, '悲愴.pdf'),
    ])
    const dialog = await openDeleteDialog(page, '月光')
    await dialog.getByRole('button', { name: '削除する', exact: true }).click()
    await expect(dialog).toBeHidden()
    await waitUntilIdle(page)
    expect(await listedTitles(page)).toEqual(['悲愴'])
  })

  test('最後の曲を削除すると，空のときの案内が出て，再読み込みしても戻らない', async ({ page }) => {
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, '月光.pdf')])
    const dialog = await openDeleteDialog(page, '月光')
    await dialog.getByRole('button', { name: '削除する', exact: true }).click()
    await expect(page.getByTestId('library-empty')).toBeVisible()
    await page.reload()
    await expectHomeScreen(page)
    await expect(page.getByTestId('library-empty')).toBeVisible()
  })

  test('削除した曲と同じ名前のファイルを追加し直すと，取り込みの確認は出ず，新しい曲になる', async ({
    page,
  }) => {
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, '月光.pdf')])
    const dialog = await openDeleteDialog(page, '月光')
    await dialog.getByRole('button', { name: '削除する', exact: true }).click()
    await waitUntilIdle(page)
    await addFiles(page, [await fixtureAs(FOUR_PAGES_PDF, '月光.pdf')])
    await expect(reviewDialog(page)).toHaveCount(0)
    expect(await listedTitles(page)).toEqual(['月光'])
  })
})

test.describe('アプリを開き直しても残る', () => {
  test('再読み込みしても一覧が残り，PDF の曲を開ける', async ({ page }) => {
    await addFiles(page, [fixturePath(FOUR_PAGES_PDF)])
    await page.reload()
    await expectHomeScreen(page)
    expect(await listedTitles(page)).toEqual(['four-pages'])
    await openFromList(page, 'four-pages')
    await expect(pageIndicator(page)).toHaveText('1 / 4')
  })

  test('再読み込みしても一覧が残り，MusicXML の曲を練習モードで開ける', async ({ page }) => {
    await addFiles(page, [fixturePath(BASIC_XML)])
    await page.reload()
    await expectHomeScreen(page)
    await openFromList(page, 'basic-two-hands')
    await expect(practiceParts(page).mode).toHaveAttribute('data-status', 'loaded')
  })

  test('新しいページで開いても，追加した曲が一覧にある', async ({ page, context }) => {
    await addFiles(page, await pairOf('月光'))
    const another = await context.newPage()
    await another.goto('./')
    await expectHomeScreen(another)
    await expect(scoreItem(another, '月光')).toHaveAttribute('data-has-pdf', 'true')
    await expect(scoreItem(another, '月光')).toHaveAttribute('data-has-musicxml', 'true')
    await another.close()
  })
})

test.describe('両方ある曲のモード', () => {
  test('初めて開くときは，練習モードで開く', async ({ page }) => {
    await addFiles(page, await pairOf('月光'))
    await openFromList(page, '月光')
    await expect(scoreBody(page)).toHaveAttribute('data-mode', 'practice')
    await expect(modeButton(page, '練習')).toHaveAttribute('aria-pressed', 'true')
  })

  test('両方のモードのボタンが押せて，見るだけモードに切り替えられる', async ({ page }) => {
    await addFiles(page, await pairOf('月光'))
    await openFromList(page, '月光')
    await expect(modeButton(page, '見るだけ')).toBeEnabled()
    await modeButton(page, '見るだけ').click()
    await expect(scoreBody(page)).toHaveAttribute('data-mode', 'view')
    await expect(pageIndicator(page)).toHaveText('1 / 4')
  })

  test('見るだけモードで閉じた曲は，次に開いたとき見るだけモードで開く', async ({ page }) => {
    await addFiles(page, await pairOf('月光'))
    await openFromList(page, '月光')
    await modeButton(page, '見るだけ').click()
    await expect(scoreBody(page)).toHaveAttribute('data-mode', 'view')
    await backToHome(page)
    await openFromList(page, '月光')
    await expect(scoreBody(page)).toHaveAttribute('data-mode', 'view')
    await expect(modeButton(page, '見るだけ')).toHaveAttribute('aria-pressed', 'true')
  })

  test('見るだけモードから練習モードに戻して閉じた曲は，次に練習モードで開く', async ({ page }) => {
    await addFiles(page, await pairOf('月光'))
    await openFromList(page, '月光')
    await modeButton(page, '見るだけ').click()
    await modeButton(page, '練習').click()
    await expect(scoreBody(page)).toHaveAttribute('data-mode', 'practice')
    await backToHome(page)
    await openFromList(page, '月光')
    await expect(scoreBody(page)).toHaveAttribute('data-mode', 'practice')
  })

  test('前回のモードは，再読み込みしても覚えている', async ({ page }) => {
    await addFiles(page, await pairOf('月光'))
    await openFromList(page, '月光')
    await modeButton(page, '見るだけ').click()
    await backToHome(page)
    await page.reload()
    await expectHomeScreen(page)
    await openFromList(page, '月光')
    await expect(scoreBody(page)).toHaveAttribute('data-mode', 'view')
  })

  test('PDF しか無い曲は，見るだけモードで開き，練習モードは押せない', async ({ page }) => {
    await addFiles(page, [fixturePath(FOUR_PAGES_PDF)])
    await openFromList(page, 'four-pages')
    await expect(scoreBody(page)).toHaveAttribute('data-mode', 'view')
    await expect(modeButton(page, '練習')).toBeDisabled()
  })

  test('練習モードで再生中に見るだけモードへ切り替えると，音が止まり，その後に新しい音が鳴らない', async ({
    page,
  }) => {
    await addFiles(page, await pairOf('月光'))
    await openFromList(page, '月光')
    const parts = practiceParts(page)
    await expect(parts.mode).toHaveAttribute('data-status', 'loaded')
    await play(parts)
    await waitForStep(parts, 1)
    await modeButton(page, '見るだけ').click()
    await expect(scoreBody(page)).toHaveAttribute('data-mode', 'view')
    const playedCount = (await readRecord(page))?.notes.length ?? 0
    await page.waitForTimeout(SILENCE_WAIT_MS)
    expect((await readRecord(page))?.notes.length ?? 0).toBe(playedCount)
    expect(await outputLevelOf(page)).toBeLessThan(SILENT_LEVEL)
  })

  test('再生中に見るだけモードへ切り替えて練習モードに戻ると，止まった状態から始まる', async ({
    page,
  }) => {
    await addFiles(page, await pairOf('月光'))
    await openFromList(page, '月光')
    const parts = practiceParts(page)
    await expect(parts.mode).toHaveAttribute('data-status', 'loaded')
    await play(parts)
    await waitForStep(parts, 1)
    await modeButton(page, '見るだけ').click()
    await modeButton(page, '練習').click()
    await expect(parts.mode).toHaveAttribute('data-status', 'loaded')
    await expect(parts.mode).not.toHaveAttribute('data-playback-state', 'playing')
    await expect(parts.playButton).toBeVisible()
  })
})

test.describe('一覧の状態', () => {
  test('一覧を読み終えると，ホーム画面は読み込み済みの状態になる', async ({ page }) => {
    await expect(homeScreen(page)).toHaveAttribute('data-list-status', 'loaded')
    await expect(page.getByTestId('library-error')).toHaveCount(0)
  })
})
