// e2e で練習モードの再生の設定（再生を始める位置・手の切り替え・テンポ・設定画面）を確かめるための補助関数．
// 小節の表示位置は，開発サーバーでだけ置かれる window.__scorePracticeNotation を読むだけにする（アプリの動きは変えない）．
import { expect } from '@playwright/test'
import type { CDPSession, Locator, Page } from '@playwright/test'
import type { MeasureBox } from '../../src/domain/measure-hit.ts'
import type { PlaybackScore } from '../../src/domain/playback-score.ts'
import { OPEN_TIMEOUT_MS } from './notation.ts'
import { secondsBetween, stepIndexOf } from './playback.ts'
import type { PlaybackRecord, PracticeParts } from './playback.ts'
import type { TouchPoint } from './touch.ts'

// NotationViewer.tsx は import.meta.env（Vite の型）を使うため e2e の型チェックに読み込めず，ここで同じ形を宣言する
declare global {
  interface Window {
    __scorePracticeNotation?: { measureBoxes: () => MeasureBox[] }
  }
}

/** 音源の読み込みとカウント（1 小節分）を経て，再生が始まるまで待つ時間（ミリ秒） */
export const PLAYING_TIMEOUT_MS = 40_000

/** 再生を押した後，カウントを経て再生中になるまで待つ（押すのは呼ぶ側） */
export async function waitUntilPlaying(parts: PracticeParts): Promise<void> {
  await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing', {
    timeout: PLAYING_TIMEOUT_MS,
  })
}

/** 再生を押し，再生中になるまで待つ（カウントの間 counting を経由してもよい） */
export async function play(parts: PracticeParts): Promise<void> {
  await parts.playButton.click()
  await waitUntilPlaying(parts)
}

/** 曲の最後まで再生して止まる（stopped に戻る）まで待つ */
export async function waitUntilStopped(parts: PracticeParts, timeoutMs: number): Promise<void> {
  await expect(parts.mode).toHaveAttribute('data-playback-state', 'stopped', {
    timeout: timeoutMs,
  })
}

/** 再生位置が minStep 以上に進むまで待つ */
export async function waitForStep(parts: PracticeParts, minStep: number): Promise<void> {
  await expect.poll(() => stepIndexOf(parts), { timeout: 30_000 }).toBeGreaterThanOrEqual(minStep)
}

/** 楽譜上の小節の中心の，画面（ビューポート）での座標．楽譜のスクロールで動くため，タップの直前に読む */
export async function measureCenterOf(page: Page, sourceIndex: number): Promise<TouchPoint> {
  const point = await page.evaluate((sourceIndex) => {
    const sheet = document.querySelector('[data-testid="notation-sheet"]')
    const handle = window.__scorePracticeNotation
    if (sheet === null || handle === undefined) return null
    const rect = sheet.getBoundingClientRect()
    const box = handle.measureBoxes().find((b) => b.sourceIndex === sourceIndex)
    if (box === undefined) return null
    return {
      x: rect.left + box.leftPx + box.widthPx / 2,
      y: rect.top + box.topPx + box.heightPx / 2,
    }
  }, sourceIndex)
  if (point === null) throw new Error(`小節 ${sourceIndex} の表示位置が取れません`)
  return point
}

/** 楽譜の表示部品の中に見えている小節（中心が表示範囲に入っているもの）の番号 */
export async function visibleMeasuresOf(page: Page, viewer: Locator): Promise<number[]> {
  const viewerBox = await viewer.boundingBox()
  if (viewerBox === null) throw new Error('楽譜が表示されていません')
  return page.evaluate((viewerBox) => {
    const sheet = document.querySelector('[data-testid="notation-sheet"]')
    const handle = window.__scorePracticeNotation
    if (sheet === null || handle === undefined) return []
    const rect = sheet.getBoundingClientRect()
    return handle
      .measureBoxes()
      .filter((box) => {
        const x = rect.left + box.leftPx + box.widthPx / 2
        const y = rect.top + box.topPx + box.heightPx / 2
        return (
          x > viewerBox.x &&
          x < viewerBox.x + viewerBox.width &&
          y > viewerBox.y &&
          y < viewerBox.y + viewerBox.height
        )
      })
      .map((box) => box.sourceIndex)
  }, viewerBox)
}

/** 点が要素の表示範囲の中にあることを確かめる（パネル等に隠れた所をタップしないため） */
export async function expectPointInside(locator: Locator, point: TouchPoint): Promise<void> {
  const box = await locator.boundingBox()
  if (box === null) throw new Error('要素が表示されていません')
  expect(point.x).toBeGreaterThan(box.x)
  expect(point.x).toBeLessThan(box.x + box.width)
  expect(point.y).toBeGreaterThan(box.y)
  expect(point.y).toBeLessThan(box.y + box.height)
}

/**
 * 指 1 本で点に触れて，動かさずに離す（タップ）．
 * 置いた・離したを続けて送る．置いたことの処理が済むのを待ってから離すと，画面の処理が重いときに
 * 指を置いていた時間が延び，アプリがタップとみなす上限（500 ms）を超えることがある
 */
export async function tapPoint(session: CDPSession, point: TouchPoint): Promise<void> {
  await Promise.all([
    session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: point.x, y: point.y, id: 1 }],
    }),
    session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }),
  ])
}

/** 楽譜上の小節の中心をタップする */
export async function tapMeasure(
  page: Page,
  session: CDPSession,
  viewer: Locator,
  sourceIndex: number,
): Promise<void> {
  const point = await measureCenterOf(page, sourceIndex)
  await expectPointInside(viewer, point)
  await tapPoint(session, point)
}

/** 楽譜のスクロールが止まるまで待つ（なめらかなスクロール・惰性が終わるまで） */
export async function waitForScrollToSettle(page: Page, viewer: Locator): Promise<void> {
  await expect
    .poll(
      async () => {
        const before = await viewer.evaluate((element) => element.scrollTop)
        await page.waitForTimeout(300)
        return (await viewer.evaluate((element) => element.scrollTop)) - before
      },
      { timeout: 10_000 },
    )
    .toBe(0)
}

/** 手の切り替え・テンポ・設定の部品 */
export interface SettingsParts {
  handSelector: Locator
  /** 手の切り替えのボタン（両手・右手・左手・なし） */
  handButton: (name: '両手' | '右手' | '左手' | 'なし') => Locator
  slowerButton: Locator
  fasterButton: Locator
  tempoDisplay: Locator
  openSettingsButton: Locator
  dialog: Locator
  baseBpmSetting: Locator
  baseBpmValue: Locator
  /** 基準テンポを変えるボタン（−10・−1・＋1・＋10） */
  baseBpmButton: (step: -10 | -1 | 1 | 10) => Locator
  resetBaseBpmButton: Locator
  closeButton: Locator
}

/** 手の切り替え・テンポ・設定の部品を取り出す */
export function settingsParts(page: Page): SettingsParts {
  const panel = page.getByTestId('playback-panel')
  const handSelector = panel.getByRole('group', { name: '鳴らす手' })
  const dialog = page.getByRole('dialog')
  return {
    handSelector,
    handButton: (name) => handSelector.getByRole('button', { name, exact: true }),
    slowerButton: panel.getByRole('button', { name: 'テンポを遅く', exact: true }),
    fasterButton: panel.getByRole('button', { name: 'テンポを速く', exact: true }),
    tempoDisplay: panel.getByTestId('tempo-display'),
    openSettingsButton: panel.getByRole('button', { name: 'その他の設定', exact: true }),
    dialog,
    baseBpmSetting: dialog.getByTestId('base-bpm-setting'),
    // output 要素の役割は status
    baseBpmValue: dialog.getByRole('status', { name: '基準テンポの値', exact: true }),
    baseBpmButton: (step) =>
      dialog.getByRole('button', {
        name: `基準テンポを ${Math.abs(step)} ${step < 0 ? '下げる' : '上げる'}`,
        exact: true,
      }),
    resetBaseBpmButton: dialog.getByRole('button', { name: '楽譜のとおりに戻す', exact: true }),
    closeButton: dialog.getByRole('button', { name: '閉じる', exact: true }),
  }
}

/** 練習モードの表示の種類（楽譜・落ちる音符・半々） */
export type ViewName = 'score' | 'roll' | 'split'

/** 表示の種類と，設定画面のボタンの名前 */
export const VIEW_LABELS: Readonly<Record<ViewName, string>> = {
  score: '楽譜',
  roll: '落ちる音符',
  split: '半々',
}

/** 設定画面の「表示」のボタン */
export function viewButton(page: Page, view: ViewName): Locator {
  return page
    .getByRole('dialog')
    .getByRole('button', { name: `表示 ${VIEW_LABELS[view]}`, exact: true })
}

/** 設定画面を開いて表示を選び，閉じる */
export async function selectView(page: Page, parts: PracticeParts, view: ViewName): Promise<void> {
  const s = settingsParts(page)
  await s.openSettingsButton.click()
  await expect(s.dialog).toBeVisible()
  await viewButton(page, view).click()
  await expect(viewButton(page, view)).toHaveAttribute('aria-pressed', 'true')
  await expect(s.dialog.getByTestId('practice-view-setting')).toHaveAttribute('data-view', view)
  await s.closeButton.click()
  await expect(s.dialog).toBeHidden()
  await expect(parts.mode).toHaveAttribute('data-view', view)
}

/** テンポの表示の文字（例: `80%（♩= 96）`） */
export function tempoText(percent: number, bpm: number): string {
  return `${percent}%（♩= ${bpm}）`
}

/** 記録から予約している楽譜を取り出す．無ければテストを失敗させる */
export function scoreOf(record: PlaybackRecord): PlaybackScore {
  if (record.score === null) throw new Error('予約している楽譜がありません')
  return record.score
}

/** starts[startIndex] の記録．無ければテストを失敗させる */
export function startOf(
  record: PlaybackRecord,
  startIndex: number,
): PlaybackRecord['starts'][number] {
  const start = record.starts[startIndex]
  if (start === undefined) throw new Error(`再生を始めた記録（${startIndex}）がありません`)
  return start
}

/**
 * starts[startIndex] から始めた再生で鳴らした音について，
 * 「始めた時刻からの経過（実際）」と「楽譜のテンポを factor 倍したときの経過（計算）」の差（秒）を返す．
 */
export function noteTimeErrorsAt(record: PlaybackRecord, factor: number, startIndex = 0): number[] {
  const score = scoreOf(record)
  const start = startOf(record, startIndex)
  const next = record.starts[startIndex + 1]
  return record.notes
    .filter(
      (n) => n.audioTime >= start.audioTime && (next === undefined || n.audioTime < next.audioTime),
    )
    .map((n) => {
      const note = score.notes[n.noteIndex]
      if (note === undefined) throw new Error(`記録の音の添字が範囲外です: ${n.noteIndex}`)
      const expected = secondsBetween(score.tempos, start.startBeat, note.time) / factor
      return n.audioTime - start.audioTime - expected
    })
}

/** 小節の表示位置の一覧（楽譜の左上からの px） */
export async function measureBoxesOf(page: Page): Promise<MeasureBox[]> {
  return page.evaluate(() => window.__scorePracticeNotation?.measureBoxes() ?? [])
}

/** 楽譜を描いた回数（data-render-count） */
export async function renderCountOf(viewer: Locator): Promise<number> {
  return Number(await viewer.getAttribute('data-render-count'))
}

/**
 * 楽譜が描き直される（描いた回数が before より増える）まで待つ．
 * 長い楽譜の描き直しは，開くときと同じくらい重いため，同じ上限まで待つ
 */
export async function waitForRedraw(viewer: Locator, before: number): Promise<void> {
  await expect
    .poll(() => renderCountOf(viewer), { timeout: OPEN_TIMEOUT_MS })
    .toBeGreaterThan(before)
}
