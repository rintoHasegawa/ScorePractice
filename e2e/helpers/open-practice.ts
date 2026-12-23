// e2e で，一覧（ホーム画面）から曲を練習モードで開くための補助関数．
// library.ts と playback.ts の両方を使うため，どちらにも置かない
// （片方がもう片方を import すると，scripts/test-scope/select.ts が選ぶ e2e が必要以上に増える）．
import type { Page } from '@playwright/test'
import { openFromList } from './library.ts'
import { waitForNotation } from './notation.ts'
import { practiceParts } from './playback.ts'
import type { PracticeParts } from './playback.ts'

/** 一覧から曲を開き，練習モードで楽譜を読み終えるまで待つ */
export async function openPracticeFromList(page: Page, title: string): Promise<PracticeParts> {
  await openFromList(page, title)
  const parts = practiceParts(page)
  await waitForNotation(parts.mode)
  return parts
}
