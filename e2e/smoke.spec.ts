import { expect, test } from '@playwright/test'

// アプリが起動して最初の画面が表示されることを確かめる．
test('アプリが起動する', async ({ page }) => {
  await page.goto('./')
  await expect(page.locator('#root')).not.toBeEmpty()
})
