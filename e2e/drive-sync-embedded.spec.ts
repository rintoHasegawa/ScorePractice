import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  FAKE_EMBEDDED_CLIENT_ID,
  FAKE_ROOT_ID,
  FakeDrive,
  driveSettingsButton,
  driveSettingsDialog,
  driveSyncButton,
  embedFakeClientId,
  fakeGisClientId,
  removeEmbeddedClientId,
  saveFakeDriveSettings,
  syncDrive,
  waitForDriveButtons,
  waitForDriveSettingsStored,
} from './helpers/drive.ts'
import { reviewItems } from './helpers/import.ts'
import { expectHomeScreen, importCountOf, waitUntilIdle } from './helpers/library.ts'

// OAuth クライアント ID がアプリに組み込まれているときの「ドライブと同期」（SPEC_01「ホーム画面 > ライブラリ」，
// SPEC_02「Google ドライブとの同期」）を確かめる．組み込みなしのときと，同期の中身は drive-sync.spec.ts で確かめる．
// - 設定のダイアログはクライアント ID の欄を出さず，「楽譜のフォルダ」だけを入れさせる
// - 端末に別の ID が保存されていても組み込みの ID を使い，保存済みのフォルダは入れ直さなくてよい

/** テストごとの偽物のドライブ（beforeEach で作り直す） */
let drive: FakeDrive

/** クライアント ID を組み込んだアプリを開き直す */
async function openEmbeddedApp(page: Page): Promise<void> {
  await embedFakeClientId(page)
  await page.goto('./')
  await expectHomeScreen(page)
  await waitForDriveButtons(page)
}

test.beforeEach(async ({ page }) => {
  drive = new FakeDrive()
  drive.marker()
  await drive.fixtureFile('月光.mxl', 'basic-two-hands.mxl')
  await drive.install(page)
})

test('設定のダイアログに，クライアント ID の欄は出ず，フォルダの欄だけが出る', async ({ page }) => {
  await openEmbeddedApp(page)
  await driveSettingsButton(page).click()
  const dialog = driveSettingsDialog(page)
  await expect(dialog.getByTestId('drive-settings-folder')).toBeVisible()
  await expect(dialog.getByRole('textbox')).toHaveCount(1)
  await expect(dialog.getByTestId('drive-settings-client-id')).toHaveCount(0)
})

test('フォルダが空のまま保存しようとすると，フォルダに理由が出て保存されない', async ({ page }) => {
  await openEmbeddedApp(page)
  await driveSettingsButton(page).click()
  const dialog = driveSettingsDialog(page)
  await dialog.getByTestId('drive-settings-save').click()
  await expect(dialog.getByTestId('drive-settings-folder-error')).toBeVisible()
  await expect(dialog.getByTestId('drive-settings-client-id-error')).toHaveCount(0)
})

test('フォルダだけを入れて「保存して同期」を押すと，組み込みの ID でログインして同期する', async ({
  page,
}) => {
  await openEmbeddedApp(page)
  await driveSyncButton(page).click()
  const dialog = driveSettingsDialog(page)
  await dialog.getByTestId('drive-settings-folder').fill(FAKE_ROOT_ID)
  const countBefore = await importCountOf(page)
  await dialog.getByTestId('drive-settings-save').click()
  await expect.poll(() => importCountOf(page)).toBeGreaterThan(countBefore)
  await waitUntilIdle(page)
  expect(await fakeGisClientId(page)).toBe(FAKE_EMBEDDED_CLIENT_ID)
  expect(await reviewItems(page)).toEqual(['new:月光:musicxml'])
})

test('別の ID が保存済みでも，フォルダを入れ直さずに，組み込みの ID でログインして同期する', async ({
  page,
}) => {
  // 組み込みなしのアプリで，別の ID とフォルダを保存しておく
  await page.goto('./')
  await expectHomeScreen(page)
  await saveFakeDriveSettings(page)

  await openEmbeddedApp(page)
  await syncDrive(page)
  await expect(driveSettingsDialog(page)).toHaveCount(0)
  expect(await fakeGisClientId(page)).toBe(FAKE_EMBEDDED_CLIENT_ID)
  expect(await reviewItems(page)).toEqual(['new:月光:musicxml'])
})

test('保存した設定には，組み込みの ID が入る（組み込みなしで開き直すと，ID の欄に出る）', async ({
  page,
}) => {
  await openEmbeddedApp(page)
  await driveSettingsButton(page).click()
  const dialog = driveSettingsDialog(page)
  await dialog.getByTestId('drive-settings-folder').fill(FAKE_ROOT_ID)
  await dialog.getByTestId('drive-settings-save').click()
  await expect(dialog).toBeHidden()
  await waitForDriveSettingsStored(page)

  await removeEmbeddedClientId(page)
  await page.reload()
  await expectHomeScreen(page)
  await waitForDriveButtons(page)
  await driveSettingsButton(page).click()
  await expect(dialog.getByTestId('drive-settings-client-id')).toHaveValue(FAKE_EMBEDDED_CLIENT_ID)
})
