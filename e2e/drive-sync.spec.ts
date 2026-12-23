import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  DRIVE_READONLY_SCOPE,
  FAKE_CLIENT_ID,
  FAKE_ROOT_ID,
  FakeDrive,
  driveSettingsButton,
  driveSettingsDialog,
  driveSyncButton,
  fakeGisRequestCount,
  fakeGisScope,
  fillDriveSettings,
  saveFakeDriveSettings,
  setFakeGisMode,
  syncDrive,
  waitForDriveButtons,
  waitForDriveSettingsStored,
} from './helpers/drive.ts'
import { answerReview, reviewCounts, reviewDialog, reviewItems } from './helpers/import.ts'
import {
  expectHomeScreen,
  homeErrorItems,
  homeScreen,
  importCountOf,
  listedTitles,
  notice,
  scoreItem,
  scoreItems,
  waitUntilIdle,
} from './helpers/library.ts'

// 「ドライブと同期」（SPEC_01「ホーム画面 > ライブラリ」，SPEC_02「Google ドライブとの同期」
// 「e2e のテストのための口（ドライブとの同期）」）を確かめる．
// 実際の Google にはつながず，GIS の script と Drive API を page.route で偽物（helpers/drive.ts）に差し替える．
// - 設定（クライアント ID・楽譜のフォルダ）はこの端末に保存し，設定が無いときに押すと設定のダイアログが出る
// - 対象の決め方は「フォルダから追加」と同じ．保存済みのものとは大きさと SHA-256 で比べ，同じものはダウンロードしない
// - 失敗（ログイン・403・404・通信）は理由を出して何も取り込まない．1 件のダウンロードの失敗はそのファイルだけ飛ばす

/** 1 ページの PDF */
const ONE_PAGE_PDF = 'one-page.pdf'

/** 3 ページの PDF（ONE_PAGE_PDF と中身が違う） */
const THREE_PAGES_PDF = 'three-pages.pdf'

/** 両手の小さな MusicXML（圧縮した .mxl） */
const BASIC_MXL = 'basic-two-hands.mxl'

/** 両手の小さな MusicXML（BASIC_MXL と中身が違う） */
const BASIC_XML = 'basic-two-hands.musicxml'

/** テストごとの偽物のドライブ（beforeEach で作り直す） */
let drive: FakeDrive

/** 楽譜のフォルダに目印と「月光」（MusicXML と，ドライブが SHA-256 を返さない PDF）を置く．ファイルの ID を返す */
async function putMoonlight(target: FakeDrive): Promise<{ mxl: string; pdf: string }> {
  target.marker()
  const songFolder = target.folder('月光')
  return {
    mxl: await target.fixtureFile('月光.mxl', BASIC_MXL, songFolder),
    pdf: await target.fixtureFile('月光.pdf', ONE_PAGE_PDF, songFolder, {
      mimeType: 'application/pdf',
      withoutSha256: true,
    }),
  }
}

/** 設定を保存し，同期して確認の一覧で「取り込む」を押す（取り込み済みの状態を作る） */
async function syncAndConfirm(page: Page): Promise<void> {
  await syncDrive(page)
  await answerReview(page, 'confirm')
}

test.beforeEach(async ({ page }) => {
  drive = new FakeDrive()
  await drive.install(page)
  await page.goto('./')
  await expectHomeScreen(page)
})

test.describe('設定', () => {
  test('設定が無いときに「ドライブと同期」を押すと，「保存して同期」の設定のダイアログが出る', async ({
    page,
  }) => {
    await waitForDriveButtons(page)
    await driveSyncButton(page).click()
    const dialog = driveSettingsDialog(page)
    await expect(dialog).toBeVisible()
    await expect(dialog.getByTestId('drive-settings-save')).toHaveText('保存して同期')
    expect(await fakeGisRequestCount(page)).toBe(0)
  })

  test('「ドライブの設定」から開いたときは，保存のボタンが「保存」になる', async ({ page }) => {
    await waitForDriveButtons(page)
    await driveSettingsButton(page).click()
    await expect(driveSettingsDialog(page).getByTestId('drive-settings-save')).toHaveText('保存')
  })

  test('正しくない入力では保存されず，クライアント ID とフォルダのそれぞれに理由が出る', async ({
    page,
  }) => {
    await waitForDriveButtons(page)
    await driveSettingsButton(page).click()
    await fillDriveSettings(page, 'not-a-client-id', 'https://example.com/folders/x')
    const dialog = driveSettingsDialog(page)
    await expect(dialog).toBeVisible()
    await expect(dialog.getByTestId('drive-settings-client-id-error')).toBeVisible()
    await expect(dialog.getByTestId('drive-settings-folder-error')).toBeVisible()
  })

  test('空のまま保存しようとしても，両方に理由が出て保存されない', async ({ page }) => {
    await waitForDriveButtons(page)
    await driveSettingsButton(page).click()
    await fillDriveSettings(page, '', '')
    const dialog = driveSettingsDialog(page)
    await expect(dialog.getByTestId('drive-settings-client-id-error')).toBeVisible()
    await expect(dialog.getByTestId('drive-settings-folder-error')).toBeVisible()
  })

  test('フォルダの URL を入れて保存すると，再読み込みしても設定が残り，フォルダは ID で出る', async ({
    page,
  }) => {
    await waitForDriveButtons(page)
    await driveSettingsButton(page).click()
    await fillDriveSettings(
      page,
      FAKE_CLIENT_ID,
      `https://drive.google.com/drive/folders/${FAKE_ROOT_ID}?usp=sharing`,
    )
    await expect(driveSettingsDialog(page)).toBeHidden()
    await waitForDriveSettingsStored(page)
    await page.reload()
    await expectHomeScreen(page)
    await waitForDriveButtons(page)
    await driveSettingsButton(page).click()
    const dialog = driveSettingsDialog(page)
    await expect(dialog.getByTestId('drive-settings-client-id')).toHaveValue(FAKE_CLIENT_ID)
    await expect(dialog.getByTestId('drive-settings-folder')).toHaveValue(FAKE_ROOT_ID)
  })

  test('設定が済んでいれば，再読み込みの後に「ドライブと同期」を押すと，設定を出さずに同期が始まる', async ({
    page,
  }) => {
    await putMoonlight(drive)
    await saveFakeDriveSettings(page)
    await page.reload()
    await expectHomeScreen(page)
    await syncDrive(page)
    await expect(driveSettingsDialog(page)).toHaveCount(0)
    await expect(reviewDialog(page)).toBeVisible()
  })

  test('「保存して同期」を押すと，保存してそのまま同期が始まる', async ({ page }) => {
    await putMoonlight(drive)
    await waitForDriveButtons(page)
    await driveSyncButton(page).click()
    const countBefore = await importCountOf(page)
    await fillDriveSettings(page, FAKE_CLIENT_ID, FAKE_ROOT_ID)
    await expect.poll(() => importCountOf(page)).toBeGreaterThan(countBefore)
    await waitUntilIdle(page)
    expect(await reviewItems(page)).toEqual(['new:月光:musicxml', 'new:月光:pdf'])
  })
})

test.describe('同期の対象', () => {
  test('ログインでは，ドライブの読み取りだけの権限を求める', async ({ page }) => {
    await putMoonlight(drive)
    await saveFakeDriveSettings(page)
    await syncDrive(page)
    expect(await fakeGisScope(page)).toBe(DRIVE_READONLY_SCOPE)
  })

  test('一覧のページ送りをたどり，下のすべての階層の楽譜を見つける', async ({ page }) => {
    drive.marker()
    // 1 ページは 3 件．楽譜以外のファイルを先に並べ，楽譜を 2 ページ目以降に置く
    for (const index of [1, 2, 3, 4, 5]) {
      drive.file(`メモ${index}.txt`, Buffer.from('x'), undefined, { mimeType: 'text/plain' })
    }
    const composer = drive.folder('作曲家')
    const sonata = drive.folder('ソナタ', composer)
    const deep = drive.folder('第1楽章', sonata)
    await drive.fixtureFile('深い.mxl', BASIC_MXL, deep)
    await drive.fixtureFile('最後.pdf', ONE_PAGE_PDF, undefined, { mimeType: 'application/pdf' })
    await saveFakeDriveSettings(page)
    await syncDrive(page)
    expect(await reviewItems(page)).toEqual(['new:最後:pdf', 'new:深い:musicxml'].sort())
    expect(drive.pagedListRequestCount).toBeGreaterThan(0)
  })

  test('ショートカット・Google ドキュメント・「.」で始まる名前・楽譜以外は取り込まない', async ({
    page,
  }) => {
    await putMoonlight(drive)
    drive.googleAppsItem('近道.pdf', 'application/vnd.google-apps.shortcut')
    drive.googleAppsItem('メモ', 'application/vnd.google-apps.document')
    const hidden = drive.folder('.old')
    await drive.fixtureFile('古い曲.mxl', BASIC_MXL, hidden)
    await drive.fixtureFile('.隠し.pdf', ONE_PAGE_PDF)
    drive.file('修正の記録.txt', Buffer.from('x'), undefined, { mimeType: 'text/plain' })
    await saveFakeDriveSettings(page)
    await syncDrive(page)
    expect(await reviewItems(page)).toEqual(['new:月光:musicxml', 'new:月光:pdf'])
  })

  test('確認の一覧のファイル名は，楽譜のフォルダからの相対パスで出る', async ({ page }) => {
    await putMoonlight(drive)
    await saveFakeDriveSettings(page)
    await syncDrive(page)
    await expect(reviewDialog(page)).toContainText('楽譜/月光/月光.mxl')
  })

  test('直下に ScorePractice.txt が無ければ，何も取り込まず，その旨が出る', async ({ page }) => {
    const songFolder = drive.folder('月光')
    await drive.fixtureFile('月光.mxl', BASIC_MXL, songFolder)
    await saveFakeDriveSettings(page)
    await syncDrive(page)
    await expect(reviewDialog(page)).toHaveCount(0)
    await expect(homeErrorItems(page).first()).toContainText('ScorePractice.txt')
    expect(drive.downloads).toEqual([])
    await expect(scoreItems(page)).toHaveCount(0)
  })

  test('同じ曲名・同じ種類が複数の場所にあれば，重複として知らせ，どれも取り込まない', async ({
    page,
  }) => {
    drive.marker()
    await drive.fixtureFile('月光.mxl', BASIC_MXL, drive.folder('a'))
    await drive.fixtureFile('月光.mxl', BASIC_MXL, drive.folder('b'))
    await saveFakeDriveSettings(page)
    await syncDrive(page)
    await expect(reviewDialog(page)).toHaveCount(0)
    await expect(homeErrorItems(page).first()).toContainText('楽譜/a/月光.mxl')
    await expect(homeErrorItems(page).first()).toContainText('楽譜/b/月光.mxl')
    await expect(scoreItems(page)).toHaveCount(0)
  })
})

test.describe('確認と取り込み', () => {
  test('確認の一覧で「取り込む」を押すまでは，ダウンロードしない', async ({ page }) => {
    await putMoonlight(drive)
    await saveFakeDriveSettings(page)
    await syncDrive(page)
    await expect(reviewDialog(page)).toBeVisible()
    expect(drive.downloads).toEqual([])
  })

  test('「取り込む」を押すと，ダウンロードして一覧に加え，結果が知らされる', async ({ page }) => {
    const ids = await putMoonlight(drive)
    await saveFakeDriveSettings(page)
    await syncAndConfirm(page)
    await expect(notice(page)).toHaveText('1 曲を追加しました．')
    await expect(scoreItem(page, '月光')).toHaveAttribute('data-has-pdf', 'true')
    await expect(scoreItem(page, '月光')).toHaveAttribute('data-has-musicxml', 'true')
    expect([...drive.downloads].sort()).toEqual([ids.mxl, ids.pdf].sort())
  })

  test('「キャンセル」を押すと，ダウンロードも取り込みもしない', async ({ page }) => {
    await putMoonlight(drive)
    await saveFakeDriveSettings(page)
    await syncDrive(page)
    await answerReview(page, 'cancel')
    expect(drive.downloads).toEqual([])
    await expect(scoreItems(page)).toHaveCount(0)
  })

  test('取り込み済みのものと全部同じなら，確認を出さずに「すべて最新です」と知らされる', async ({
    page,
  }) => {
    await putMoonlight(drive)
    await saveFakeDriveSettings(page)
    await syncAndConfirm(page)
    await syncDrive(page)
    await expect(reviewDialog(page)).toHaveCount(0)
    await expect(notice(page)).toContainText('すべて最新です')
  })

  test('ドライブが SHA-256 を返す同じファイルはダウンロードせず，返さないものだけダウンロードして比べる', async ({
    page,
  }) => {
    const ids = await putMoonlight(drive)
    await saveFakeDriveSettings(page)
    await syncAndConfirm(page)
    drive.downloads.length = 0
    await syncDrive(page)
    expect(drive.downloads).toEqual([ids.pdf])
  })

  test('中身が変わったファイルは「変更あり」になり，「取り込む」で上書きされる', async ({
    page,
  }) => {
    const ids = await putMoonlight(drive)
    await saveFakeDriveSettings(page)
    await syncAndConfirm(page)
    await drive.replaceContent(ids.mxl, BASIC_XML)
    await syncDrive(page)
    expect(await reviewCounts(page)).toEqual({ new: 0, changed: 1, unchanged: 1, duplicate: 0 })
    await answerReview(page, 'confirm')
    await expect(notice(page)).toContainText('1 つのファイルを上書きしました')
    await syncDrive(page)
    await expect(notice(page)).toContainText('すべて最新です')
  })

  test('1 件のダウンロードに失敗しても，残りは取り込み，失敗したファイルが最後に知らされる', async ({
    page,
  }) => {
    drive.marker()
    await drive.fixtureFile('月光.pdf', ONE_PAGE_PDF, undefined, { mimeType: 'application/pdf' })
    const failing = await drive.fixtureFile('別れの曲.pdf', THREE_PAGES_PDF, undefined, {
      mimeType: 'application/pdf',
    })
    drive.failingDownloads.add(failing)
    await saveFakeDriveSettings(page)
    await syncAndConfirm(page)
    await expect(notice(page)).toHaveText('1 曲を追加しました．')
    await expect(homeErrorItems(page)).toHaveCount(1)
    await expect(homeErrorItems(page).first()).toContainText('楽譜/別れの曲.pdf')
    expect(await listedTitles(page)).toEqual(['月光'])
  })

  test('保存済みのものと比べるためのダウンロードに失敗したら，残りが同じでも「すべて最新です」とは知らせない', async ({
    page,
  }) => {
    const ids = await putMoonlight(drive)
    await saveFakeDriveSettings(page)
    await syncAndConfirm(page)
    drive.failingDownloads.add(ids.pdf)
    await syncDrive(page)
    await expect(homeErrorItems(page)).toHaveText([/楽譜\/月光\/月光\.pdf.*比べられなかった/])
    await expect(notice(page)).toHaveCount(0)
  })

  test('比べられなかったファイルしか無いとき，取り込める楽譜のファイルが無いとは知らせない', async ({
    page,
  }) => {
    const ids = await putMoonlight(drive)
    await saveFakeDriveSettings(page)
    await syncAndConfirm(page)
    drive.remove(ids.mxl)
    drive.failingDownloads.add(ids.pdf)
    await syncDrive(page)
    await expect(homeErrorItems(page)).toHaveText([/楽譜\/月光\/月光\.pdf.*比べられなかった/])
    await expect(notice(page)).toHaveCount(0)
  })
})

test.describe('進み具合', () => {
  test('一覧を取得している間は進み具合が出て，ホーム画面のボタンが押せない', async ({ page }) => {
    await putMoonlight(drive)
    await saveFakeDriveSettings(page)
    let releaseList = () => {}
    drive.listGate = new Promise<void>((resolve) => {
      releaseList = resolve
    })
    await driveSyncButton(page).click()
    const progress = page.getByTestId('drive-sync-progress')
    await expect(progress).toHaveAttribute('data-phase', 'listing')
    await expect(driveSyncButton(page)).toBeDisabled()
    await expect(page.getByTestId('add-score-button')).toBeDisabled()
    releaseList()
    drive.listGate = null
    await expect(reviewDialog(page)).toBeVisible()
    await expect(progress).toHaveCount(0)
  })
})

test.describe('「保存して同期」で設定の保存に失敗したとき', () => {
  /** ドライブとの同期の設定の書き込みだけが，容量不足で失敗するようにする */
  async function failDriveSettingsWrite(page: Page): Promise<void> {
    await page.evaluate(() => {
      const originalPut = IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
        if (this.name === 'appSettings' && key === 'driveSync') {
          throw new DOMException('quota', 'QuotaExceededError')
        }
        return key === undefined
          ? originalPut.call(this, value)
          : originalPut.call(this, value, key)
      }
    })
  }

  /** 設定の書き込みが失敗する状態で「保存して同期」を押し，同期の処理が終わるまで待つ */
  async function saveAndSyncWithFailingWrite(page: Page): Promise<void> {
    await waitForDriveButtons(page)
    await failDriveSettingsWrite(page)
    await driveSyncButton(page).click()
    const countBefore = await importCountOf(page)
    await fillDriveSettings(page, FAKE_CLIENT_ID, FAKE_ROOT_ID)
    await expect.poll(() => importCountOf(page)).toBeGreaterThan(countBefore)
    await waitUntilIdle(page)
  }

  test('同期が終わって確認の一覧を閉じても，保存の失敗のメッセージが残る', async ({ page }) => {
    await putMoonlight(drive)
    await saveAndSyncWithFailingWrite(page)
    await answerReview(page, 'cancel')
    await expect(homeErrorItems(page)).toHaveText([/空き容量が足りないため，保存できませんでした/])
  })

  test('同期も失敗したら，両方のメッセージが出る', async ({ page }) => {
    drive.folderStatus = 404
    await saveAndSyncWithFailingWrite(page)
    await expect(homeErrorItems(page)).toHaveCount(2)
    await expect(homeErrorItems(page).first()).toContainText('空き容量が足りない')
  })

  test('もう一度同期すると，前の失敗のメッセージは消える', async ({ page }) => {
    drive.marker()
    await saveAndSyncWithFailingWrite(page)
    await syncDrive(page)
    await expect(notice(page)).toBeVisible()
    await expect(homeErrorItems(page)).toHaveCount(0)
  })
})

test.describe('失敗したとき', () => {
  test('楽譜のフォルダが見つからない（404）と，フォルダの設定を確かめるよう知らされ，何も取り込まない', async ({
    page,
  }) => {
    await putMoonlight(drive)
    drive.folderStatus = 404
    await saveFakeDriveSettings(page)
    await syncDrive(page)
    await expect(homeErrorItems(page).first()).toContainText('楽譜のフォルダが見つからない')
    await expect(reviewDialog(page)).toHaveCount(0)
    await expect(scoreItems(page)).toHaveCount(0)
  })

  test('楽譜のフォルダを読む権限が無い（403）と，その旨が知らされ，何も取り込まない', async ({
    page,
  }) => {
    await putMoonlight(drive)
    drive.folderStatus = 403
    await saveFakeDriveSettings(page)
    await syncDrive(page)
    await expect(homeErrorItems(page).first()).toContainText('権限')
    await expect(scoreItems(page)).toHaveCount(0)
  })

  test('通信できない（オフライン）と，インターネットにつながっているか確かめるよう知らされる', async ({
    page,
  }) => {
    await putMoonlight(drive)
    drive.isOffline = true
    await saveFakeDriveSettings(page)
    await syncDrive(page)
    await expect(homeErrorItems(page).first()).toContainText('インターネット')
    await expect(scoreItems(page)).toHaveCount(0)
  })

  test('同期の途中でログインの期限が切れた（401）ときは，ログインし直して続ける', async ({
    page,
  }) => {
    await putMoonlight(drive)
    await saveFakeDriveSettings(page)
    await syncAndConfirm(page)
    const requestsBefore = await fakeGisRequestCount(page)
    // 手元のトークンを，ドライブが受け付けなくなった（期限切れ）ものにする
    for (const token of drive.usedTokens) drive.rejectedTokens.add(token)
    await syncDrive(page)
    await expect(notice(page)).toContainText('すべて最新です')
    await expect(homeErrorItems(page)).toHaveCount(0)
    expect(await fakeGisRequestCount(page)).toBe(requestsBefore + 1)
  })

  test('ログインし直しても 401 なら，もう一度押すよう知らされる', async ({ page }) => {
    await putMoonlight(drive)
    drive.rejectsAllTokens = true
    await saveFakeDriveSettings(page)
    await syncDrive(page)
    await expect(homeErrorItems(page).first()).toContainText('ログインが切れました')
    await expect(scoreItems(page)).toHaveCount(0)
  })

  test('ログインの画面を閉じると，何も取り込まず，もう一度押すよう知らされる', async ({ page }) => {
    await putMoonlight(drive)
    await saveFakeDriveSettings(page)
    await setFakeGisMode(page, 'popup_closed')
    await syncDrive(page)
    await expect(homeErrorItems(page).first()).toContainText('ログインの画面が閉じられました')
    expect(drive.usedTokens).toEqual([])
    await expect(scoreItems(page)).toHaveCount(0)
  })

  test('ログインの画面で許可しなかったときは，許可するよう知らされる', async ({ page }) => {
    await putMoonlight(drive)
    await saveFakeDriveSettings(page)
    await setFakeGisMode(page, 'denied')
    await syncDrive(page)
    await expect(homeErrorItems(page).first()).toContainText('許可')
    expect(drive.usedTokens).toEqual([])
  })

  test('ログインをやめた後にもう一度押してログインすると，同期できる', async ({ page }) => {
    await putMoonlight(drive)
    await saveFakeDriveSettings(page)
    await setFakeGisMode(page, 'popup_closed')
    await syncDrive(page)
    await setFakeGisMode(page, 'ok')
    await syncDrive(page)
    await expect(homeErrorItems(page)).toHaveCount(0)
    await expect(reviewDialog(page)).toBeVisible()
    await expect(homeScreen(page)).toHaveAttribute('data-busy', 'false')
  })
})
