import { expect, test } from '@playwright/test'
import { extractPlaybackScore } from './helpers/notation.ts'
import { openPractice, requireRecord, stepIndexOf } from './helpers/playback.ts'
import {
  measureCenterOf,
  play,
  scoreOf,
  tapMeasure,
  visibleMeasuresOf,
  waitForScrollToSettle,
  waitForStep,
} from './helpers/practice.ts'
import { openTouchSession, swipe } from './helpers/touch.ts'

// 再生を始める位置（SPEC_01「練習モード > 再生を始める位置」，SPEC_02「再生エンジンと画面の関係」「楽譜表示（練習モード）」）を確かめる．
// - 止まっている間（停止中・一時停止中）に小節をタップすると，再生位置がその小節の頭に移る
// - 再生中のタップ・スクロールの操作では移らない
// - 繰り返しで 2 度通る小節は，最初に通る位置に移る
// - 小節をタップする座標は，開発サーバーでだけ置かれる window.__scorePracticeNotation の小節の表示位置から求める
// - 再生が始まるまでにカウント（1 小節分）が入ることがあるため，時刻は記録された starts[] を起点に見る

/** 拍数の比較で無視する誤差 */
const BEAT_EPSILON = 1e-6

/** 再生中のタップが「位置を変えない」ことを見るために待つ時間（ミリ秒） */
const NO_SEEK_WAIT_MS = 500

test.describe('止まっている間に小節をタップする', () => {
  test('停止中に小節をタップすると，再生位置とカーソルがその小節の頭に移り，一時停止の状態になる', async ({
    page,
  }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'stopped')
    await expect(parts.mode).toHaveAttribute('data-source-measure', '0')

    await tapMeasure(page, session, parts.viewer, 2)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '2')
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'paused')
    const stepIndex = await stepIndexOf(parts)
    await expect(parts.viewer).toHaveAttribute('data-cursor-step', String(stepIndex))
    // 移った位置は，その小節の最初の止まる位置（小節の頭）
    const score = await extractPlaybackScore(page, 'basic-two-hands.musicxml')
    const step = score.steps[stepIndex]
    expect(step?.measureIndex).toBe(2)
    expect(score.steps[stepIndex - 1]?.measureIndex).toBe(1)
    expect(step?.time).toBeCloseTo(score.measures[2]?.startTime ?? Number.NaN)
  })

  test('停止中にタップした小節から再生すると，その小節の頭から鳴る', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    await tapMeasure(page, session, parts.viewer, 2)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '2')

    await play(parts)
    await expect.poll(async () => (await requireRecord(page)).notes.length).toBeGreaterThan(0)
    await parts.stopButton.click()
    const record = await requireRecord(page)
    const score = scoreOf(record)
    const start = record.starts[0]
    const measureStart = score.measures[2]?.startTime ?? Number.NaN
    expect(start?.startBeat).toBeCloseTo(measureStart)
    // 鳴らした音は，すべてその小節の頭以降の音
    for (const n of record.notes) {
      expect(score.notes[n.noteIndex]?.time ?? -1).toBeGreaterThanOrEqual(
        measureStart - BEAT_EPSILON,
      )
    }
    // 最初に鳴る音は，その小節の頭の音
    const first = [...record.notes].sort((a, b) => a.audioTime - b.audioTime)[0]
    expect(score.notes[first?.noteIndex ?? -1]?.time).toBeCloseTo(measureStart)
  })

  test('一時停止中に小節をタップすると，再生位置がその小節の頭に移る', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    await play(parts)
    await waitForStep(parts, 1)
    await parts.pauseButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'paused')
    await expect(parts.mode).not.toHaveAttribute('data-source-measure', '3')

    await tapMeasure(page, session, parts.viewer, 3)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '3')
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'paused')
    await expect(parts.viewer).toHaveAttribute('data-cursor-step', String(await stepIndexOf(parts)))
  })

  test('停止を押すと，タップで移した位置から先頭に戻る', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    await tapMeasure(page, session, parts.viewer, 3)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '3')

    await parts.stopButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'stopped')
    await expect(parts.mode).toHaveAttribute('data-step-index', '0')
    await expect(parts.mode).toHaveAttribute('data-source-measure', '0')
    await expect(parts.viewer).toHaveAttribute('data-cursor-step', '0')
  })
})

test.describe('再生中のタップ', () => {
  test('再生中に小節をタップしても，再生位置は変わらず再生が続く', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    await play(parts)
    // 小節 3 は曲の 12 拍目から（♩= 100 で 7.2 秒後）．タップの直後にそこへ飛んでいなければ，位置は変わっていない
    await tapMeasure(page, session, parts.viewer, 3)
    await page.waitForTimeout(NO_SEEK_WAIT_MS)
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing')
    expect(Number(await parts.mode.getAttribute('data-source-measure'))).toBeLessThan(2)
    // 位置を移して始め直していない
    expect((await requireRecord(page)).starts).toHaveLength(1)
    await parts.stopButton.click()
  })
})

test.describe('繰り返しのある楽譜', () => {
  test('繰り返しで 2 度通る小節をタップすると，最初に通る位置に移る', async ({ page }) => {
    // 再生順は 0,1,2,3,1,2,4,5（楽譜上の小節 2 は再生順の 2 番目と 5 番目）
    const parts = await openPractice(page, 'repeat-with-volta.musicxml')
    await expect(parts.mode).toHaveAttribute('data-measure-order', '0,1,2,3,1,2,4,5')
    const session = await openTouchSession(page)

    await tapMeasure(page, session, parts.viewer, 2)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '2')
    await expect(parts.mode).toHaveAttribute('data-measure-index', '2')
  })

  test('繰り返しの後にしか通らない小節（2 番かっこ）をタップすると，その位置に移る', async ({
    page,
  }) => {
    const parts = await openPractice(page, 'repeat-with-volta.musicxml')
    const session = await openTouchSession(page)

    await tapMeasure(page, session, parts.viewer, 4)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '4')
    await expect(parts.mode).toHaveAttribute('data-measure-index', '6')
  })
})

test.describe('表示が変わった後のタップ', () => {
  test('長い楽譜をスクロールした後でも，タップした小節に移る', async ({ page }) => {
    const parts = await openPractice(page, 'long-score.musicxml')
    const session = await openTouchSession(page)
    const viewerBox = await parts.viewer.boundingBox()
    if (viewerBox === null) throw new Error('楽譜が表示されていません')
    await page.mouse.move(viewerBox.x + viewerBox.width / 2, viewerBox.y + viewerBox.height / 2)
    await page.mouse.wheel(0, 4000)
    await expect
      .poll(() => parts.viewer.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0)
    await waitForScrollToSettle(page, parts.viewer)
    // スクロールの惰性が残っている間のタップは無視されるため，止まってから少し待つ
    await page.waitForTimeout(2500)

    const visible = await visibleMeasuresOf(page, parts.viewer)
    // 表示範囲の中ほどにある小節を狙う（スクロールしていなければ見えない小節）
    const target = visible[Math.floor(visible.length / 2)]
    if (target === undefined) throw new Error('表示範囲に小節がありません')
    expect(target).toBeGreaterThan(10)
    await tapMeasure(page, session, parts.viewer, target)
    await expect(parts.mode).toHaveAttribute('data-source-measure', String(target))
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'paused')
  })

  test('横向きに変えて楽譜を描き直した後でも，タップした小節に移る', async ({ page }) => {
    // 段が詰まった楽譜を使う（短い楽譜の最後の段は横に引き伸ばされず，向きを変えても小節の位置が変わらないため）
    const parts = await openPractice(page, 'long-score.musicxml')
    const session = await openTouchSession(page)
    const target = 6
    const renderCount = Number(await parts.viewer.getAttribute('data-render-count'))
    const before = await measureCenterOf(page, target)

    await page.setViewportSize({ width: 1280, height: 800 })
    await expect
      .poll(async () => Number(await parts.viewer.getAttribute('data-render-count')))
      .toBeGreaterThan(renderCount)
    // 描き直しで小節の位置が変わっている（前の位置を使っていたら狙いが外れる）
    await expect
      .poll(async () => {
        const after = await measureCenterOf(page, target)
        return Math.hypot(after.x - before.x, after.y - before.y)
      })
      .toBeGreaterThan(1)

    await tapMeasure(page, session, parts.viewer, target)
    await expect(parts.mode).toHaveAttribute('data-source-measure', String(target))
  })
})

test.describe('スクロールの操作', () => {
  test('小節の上から指でスクロールしただけでは，再生位置は変わらない', async ({ page }) => {
    const parts = await openPractice(page, 'long-score.musicxml')
    const session = await openTouchSession(page)
    const from = await measureCenterOf(page, 9)
    const to = { x: from.x, y: from.y - 400 }

    await swipe(session, from, to)
    await expect
      .poll(() => parts.viewer.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0)
    await waitForScrollToSettle(page, parts.viewer)
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'stopped')
    await expect(parts.mode).toHaveAttribute('data-step-index', '0')
    await expect(parts.mode).toHaveAttribute('data-source-measure', '0')
  })
})
