import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  addAndOpen,
  addFiles,
  expectHomeScreen,
  openFromList,
  openScoreActions,
  scoreItems,
  textFile,
} from './helpers/library.ts'

// ホーム画面と楽譜画面の行き来（SPEC_01「画面の構成」「ホーム画面」「読み込めるファイル」）を確かめる．
// 楽譜画面に移る流れは，「楽譜を追加」で MusicXML を加え，一覧から開く側で確かめる．
// 楽譜の中身（MusicXML の描画・PDF の表示）には依存しない．

/** 中身のある，最小の MusicXML（形だけのもの．楽譜の中身はこのテストでは確かめない） */
const MINIMAL_MUSICXML =
  '<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0"><part-list/></score-partwise>\n'

/** 「楽譜を追加」で MusicXML を加え，一覧から開く */
async function openMusicXml(page: Page, name: string): Promise<void> {
  await addAndOpen(page, textFile(name, MINIMAL_MUSICXML))
}

/** 指定した曲名の楽譜画面が表示されていることを確かめる */
async function expectScoreScreen(page: Page, title: string): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '戻る' })).toBeVisible()
  await expect(page.getByTestId('home-screen')).toHaveCount(0)
}

/** ホーム画面のエラーのメッセージ */
function homeErrors(page: Page) {
  return page.getByTestId('home-errors')
}

test.beforeEach(async ({ page }) => {
  await page.goto('./')
  await expectHomeScreen(page)
})

test.describe('楽譜を開く', () => {
  test('MusicXML を追加して一覧から開くと，拡張子を除いたファイル名を曲名として楽譜画面に移る', async ({
    page,
  }) => {
    await openMusicXml(page, '月光ソナタ.musicxml')
    await expectScoreScreen(page, '月光ソナタ')
  })

  test('MusicXML しか無い楽譜は練習モードで開き，見るだけモードは押せない', async ({ page }) => {
    await openMusicXml(page, 'song.musicxml')
    await expectScoreScreen(page, 'song')
    const practiceButton = page.getByRole('button', { name: '練習', exact: true })
    const viewButton = page.getByRole('button', { name: '見るだけ', exact: true })
    await expect(practiceButton).toHaveAttribute('aria-pressed', 'true')
    await expect(practiceButton).toBeEnabled()
    await expect(viewButton).toHaveAttribute('aria-pressed', 'false')
    await expect(viewButton).toBeDisabled()
  })

  for (const [fileName, title] of [
    ['song.xml', 'song'],
    ['song.mxl', 'song'],
    ['SONG.MUSICXML', 'SONG'],
  ]) {
    test(`「楽譜を追加」で ${fileName} を選んでも，一覧から楽譜画面に移れる`, async ({ page }) => {
      await openMusicXml(page, fileName)
      await expectScoreScreen(page, title)
    })
  }
})

test.describe('ホーム画面に戻る', () => {
  test('楽譜画面の戻るボタンを押すと，ホーム画面に戻る', async ({ page }) => {
    await openMusicXml(page, 'song.musicxml')
    await expectScoreScreen(page, 'song')
    await page.getByRole('button', { name: '戻る' }).click()
    await expectHomeScreen(page)
  })

  test('ブラウザ（Android）の「戻る」操作で，楽譜画面からホーム画面に戻る', async ({ page }) => {
    await openMusicXml(page, 'song.musicxml')
    await expectScoreScreen(page, 'song')
    await page.goBack()
    await expectHomeScreen(page)
  })

  test('戻るボタンでホーム画面に戻ると，アドレスは楽譜を開く前と同じになる', async ({ page }) => {
    const homeUrl = page.url()
    await openMusicXml(page, 'song.musicxml')
    await page.getByRole('button', { name: '戻る' }).click()
    await expectHomeScreen(page)
    expect(page.url()).toBe(homeUrl)
  })

  test('ホーム画面に戻った後，一覧の同じ曲をもう一度タップすると再び楽譜画面に移る', async ({
    page,
  }) => {
    await openMusicXml(page, 'song.musicxml')
    await page.getByRole('button', { name: '戻る' }).click()
    await expectHomeScreen(page)
    await openFromList(page, 'song')
    await expectScoreScreen(page, 'song')
  })

  test('戻った後に別のファイルを追加して開くと，新しい曲名の楽譜画面に移る', async ({ page }) => {
    await openMusicXml(page, 'first.musicxml')
    await page.goBack()
    await expectHomeScreen(page)
    await openMusicXml(page, 'second.musicxml')
    await expectScoreScreen(page, 'second')
  })

  test('楽譜画面で再読み込みすると，ホーム画面（一覧）になり，一覧から開き直せる', async ({
    page,
  }) => {
    await openMusicXml(page, 'song.musicxml')
    await expectScoreScreen(page, 'song')
    await page.reload()
    await expectHomeScreen(page)
    await openFromList(page, 'song')
    await expectScoreScreen(page, 'song')
  })
})

test.describe('開けないファイル', () => {
  test('「楽譜を追加」で対応外の種類のファイルを選ぶと，ファイル名を含むメッセージが出てホーム画面にとどまる', async ({
    page,
  }) => {
    await addFiles(page, [textFile('memo.txt', 'hello')])
    await expect(homeErrors(page)).toContainText('memo.txt')
    await expectHomeScreen(page)
    await expect(scoreItems(page)).toHaveCount(0)
  })

  test('「楽譜を追加」で MIDI のファイルを選ぶと，メッセージが出てホーム画面にとどまる', async ({
    page,
  }) => {
    await addFiles(page, [textFile('song.mid', 'MThd')])
    await expect(homeErrors(page)).toContainText('song.mid')
    await expectHomeScreen(page)
    await expect(scoreItems(page)).toHaveCount(0)
  })

  test('曲の「MusicXML を追加」で PDF を選ぶと，求める種類を示すメッセージが出て，曲は変わらない', async ({
    page,
  }) => {
    await addFiles(page, [textFile('song.pdf', '%PDF-1.4')])
    const dialog = await openScoreActions(page, 'song')
    const fileChooserPromise = page.waitForEvent('filechooser')
    await dialog.getByTestId('score-action-musicxml').click()
    await (
      await fileChooserPromise
    ).setFiles({
      name: 'other.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4'),
    })
    const errors = homeErrors(page)
    await expect(errors).toContainText('other.pdf')
    await expect(errors).toContainText('MusicXML')
    await expectHomeScreen(page)
    await expect(scoreItems(page).first()).toHaveAttribute('data-has-musicxml', 'false')
  })

  test('曲の「PDF を追加」で MusicXML を選ぶと，求める種類を示すメッセージが出て，曲は変わらない', async ({
    page,
  }) => {
    await addFiles(page, [textFile('song.musicxml', MINIMAL_MUSICXML)])
    const dialog = await openScoreActions(page, 'song')
    const fileChooserPromise = page.waitForEvent('filechooser')
    await dialog.getByTestId('score-action-pdf').click()
    await (
      await fileChooserPromise
    ).setFiles({
      name: 'other.musicxml',
      mimeType: 'application/vnd.recordare.musicxml+xml',
      buffer: Buffer.from(MINIMAL_MUSICXML),
    })
    const errors = homeErrors(page)
    await expect(errors).toContainText('other.musicxml')
    await expect(errors).toContainText('PDF')
    await expectHomeScreen(page)
    await expect(scoreItems(page).first()).toHaveAttribute('data-has-pdf', 'false')
  })

  test('中身が空の MusicXML を選ぶと，ファイル名を含むメッセージが出てホーム画面にとどまる', async ({
    page,
  }) => {
    await addFiles(page, [textFile('empty.musicxml', '')])
    await expect(homeErrors(page)).toContainText('empty.musicxml')
    await expectHomeScreen(page)
    await expect(scoreItems(page)).toHaveCount(0)
  })

  test('メッセージが出た後に開けるファイルを追加すると，一覧から楽譜画面に移れる', async ({
    page,
  }) => {
    await addFiles(page, [textFile('memo.txt', 'hello')])
    await expect(homeErrors(page)).toBeVisible()
    await openMusicXml(page, 'song.musicxml')
    await expectScoreScreen(page, 'song')
  })

  test('メッセージが出た後に楽譜を開いて戻ると，前のメッセージは残っていない', async ({ page }) => {
    await addFiles(page, [textFile('memo.txt', 'hello')])
    await expect(homeErrors(page)).toBeVisible()
    await openMusicXml(page, 'song.musicxml')
    await expectScoreScreen(page, 'song')
    await page.getByRole('button', { name: '戻る' }).click()
    await expectHomeScreen(page)
    await expect(homeErrors(page)).toHaveCount(0)
  })
})
