import { test } from '@playwright/test'
import type { CDPSession, Page } from '@playwright/test'
import {
  clickPatternOf,
  configure,
  countInClicksOf,
  openWithoutCountIn,
  playbackHistory,
  recordPlaybackStates,
  requireLoopRecord,
  setLoop,
} from './helpers/loop.ts'
import { extractPlaybackScore } from './helpers/notation.ts'
import {
  expectWhilePlaying as expect,
  openPractice,
  requireRecord,
  stepIndexOf,
} from './helpers/playback.ts'
import type { PracticeParts } from './helpers/playback.ts'
import {
  measureCenterOf,
  play,
  PLAYING_TIMEOUT_MS,
  renderCountOf,
  scoreOf,
  tapMeasure,
  visibleMeasuresOf,
  waitForRedraw,
  waitForScrollToSettle,
  waitForStep,
  waitUntilPlaying,
} from './helpers/practice.ts'
import { openTouchSession, swipe } from './helpers/touch.ts'

// 再生を始める位置（SPEC_01「練習モード > 再生を始める位置」，SPEC_02「再生エンジンと画面の関係」「楽譜表示（練習モード）」）を確かめる．
// - 小節をタップすると，再生位置がその小節の頭に移る（止まっている間も，再生中も）
// - 再生中のタップでは再生を止めずにその小節の頭から続けて鳴らし，止めていた自動スクロールを再開する．
//   カウント中のタップでは，その小節のカウントから始め直す．ループ中は範囲の外の小節のタップを無視する
// - スクロールの操作では移らない（止まっている間も，再生中も）
// - 繰り返しで 2 度通る小節は，最初に通る位置に移る
// - 小節をタップする座標は，開発サーバーでだけ置かれる window.__scorePracticeNotation の小節の表示位置から求める
// - 再生が始まるまでにカウント（1 小節分）が入ることがあるため，時刻は記録された starts[] を起点に見る
// - カウントを確かめないテストは，待つ時間を縮めるためカウントを切る（openWithoutCountIn）．
//   再生中のタップは自然に次の小節へ進む前に移ったことを見るため，基準テンポは楽譜のとおりにする

/** 拍数の比較で無視する誤差 */
const BEAT_EPSILON = 1e-6

/** タップが「位置を変えない」ことを見るために待つ時間（ミリ秒） */
const NO_SEEK_WAIT_MS = 500

/** 再生中のタップで位置が移るまで待つ時間（ミリ秒．自然に次の小節へ進むより十分短い） */
const SEEK_TIMEOUT_MS = 1_500

/** basic-two-hands.musicxml のテンポ（♩） */
const BASIC_BPM = 100

/** 4/4 拍子の 1 小節分のカウントのクリック音の数 */
const COUNT_IN_CLICKS = 4

/** クリック音の時刻の許容の幅（秒．metronome.spec.ts と同じく tick への丸めに余裕を見る） */
const TIME_TOLERANCE_SEC = 0.005

/** スクロールの惰性が残っている間のタップは無視されるため，スクロールが止まってから待つ時間（ミリ秒） */
const SCROLL_INERTIA_WAIT_MS = 2_500

/** 再生中にホイールで楽譜を動かして自動スクロールを止め，次のタップが受け付けられるまで待つ */
async function stopFollowingByWheel(
  page: Page,
  parts: PracticeParts,
  deltaY: number,
): Promise<void> {
  await expect(parts.mode).toHaveAttribute('data-following', 'true')
  const viewerBox = await parts.viewer.boundingBox()
  if (viewerBox === null) throw new Error('楽譜が表示されていません')
  await page.mouse.move(viewerBox.x + viewerBox.width / 2, viewerBox.y + viewerBox.height / 2)
  await page.mouse.wheel(0, deltaY)
  await expect(parts.mode).toHaveAttribute('data-following', 'false')
  await expect(parts.followButton).toBeVisible()
  await waitForScrollToSettle(page, parts.viewer)
  await page.waitForTimeout(SCROLL_INERTIA_WAIT_MS)
}

/**
 * 小節をタップし，その小節に移って，タップで始まった自動スクロールが終わるまで待つ．
 * タップの直後は，すぐ止まってしまう不具合があっても一瞬だけ再開した表示になるため，終わってから確かめられるようにする
 */
async function tapMeasureAndWaitForAutoScroll(
  page: Page,
  session: CDPSession,
  parts: PracticeParts,
  sourceIndex: number,
): Promise<void> {
  const scrollTopOf = () => parts.viewer.evaluate((element) => element.scrollTop)
  const before = await scrollTopOf()
  await tapMeasure(page, session, parts.viewer, sourceIndex)
  await expect(parts.mode).toHaveAttribute('data-source-measure', String(sourceIndex))
  // 動き出す前に「止まっている」と判定しないよう，動いたことを先に確かめる
  await expect.poll(scrollTopOf).not.toBe(before)
  await waitForScrollToSettle(page, parts.viewer)
}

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

  for (const fileName of [
    'consecutive-rests.musicxml',
    'consecutive-rests-multiple-rest.musicxml',
  ]) {
    test(`${fileName}: 全部の段が休みの小節が続く所でも，2 つ目以降の小節をタップするとその小節に移る`, async ({
      page,
    }) => {
      const parts = await openPractice(page, fileName)
      const session = await openTouchSession(page)
      // 休みの小節は 1〜3
      for (const sourceIndex of [2, 3]) {
        await tapMeasure(page, session, parts.viewer, sourceIndex)
        await expect(parts.mode).toHaveAttribute('data-source-measure', String(sourceIndex))
        await expect(parts.mode).toHaveAttribute('data-playback-state', 'paused')
      }
    })
  }

  test('停止中にタップした小節から再生すると，その小節の頭から鳴る', async ({ page }) => {
    const parts = await openWithoutCountIn(page, 'basic-two-hands.musicxml')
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
    const parts = await openWithoutCountIn(page, 'basic-two-hands.musicxml')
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
  test('再生中に小節をタップすると，再生を止めずにその小節の頭から続けて鳴らす', async ({
    page,
  }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    const score = await extractPlaybackScore(page, 'basic-two-hands.musicxml')
    await play(parts)
    await recordPlaybackStates(page)
    // 小節 3 は曲の 12 拍目から（♩= 100 で 7.2 秒後）．すぐに 3 に移れば，自然に進んだのではなくタップで移った
    await tapMeasure(page, session, parts.viewer, 3)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '3', {
      timeout: SEEK_TIMEOUT_MS,
    })
    const stepIndex = await stepIndexOf(parts)
    expect(score.steps[stepIndex]?.measureIndex).toBe(3)
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing')
    // 移った先の音が鳴ってから止める（開始の記録は，音が鳴るより少し前に入る）
    await expect
      .poll(async () => {
        const { starts, notes } = await requireRecord(page)
        const restartTime = starts[1]?.audioTime ?? Number.POSITIVE_INFINITY
        return notes.filter((n) => n.audioTime >= restartTime - 1e-4).length
      })
      .toBeGreaterThan(0)
    expect((await requireRecord(page)).starts).toHaveLength(2)
    await parts.stopButton.click()

    // 2 回目の開始は小節 3 の頭から
    const record = await requireLoopRecord(page)
    const restart = record.starts[1]
    const measureStart = score.measures[3]?.startTime ?? Number.NaN
    expect(restart?.startBeat).toBeCloseTo(measureStart)
    // 止まった・一時停止の状態を経ず，カウントも入れ直さない
    const history = await playbackHistory(page)
    expect(history.states.slice(0, -1)).toEqual(['playing'])
    expect(countInClicksOf(record)).toHaveLength(COUNT_IN_CLICKS)
    // 移った後に鳴らした音は，その小節の頭以降の音
    const after = record.notes.filter((n) => n.audioTime >= (restart?.audioTime ?? 0) - 1e-4)
    expect(after.length).toBeGreaterThan(0)
    for (const n of after) {
      expect(score.notes[n.noteIndex]?.time ?? -1).toBeGreaterThanOrEqual(
        measureStart - BEAT_EPSILON,
      )
    }
  })

  test('再生中に，今の位置より前の小節をタップすると，その小節の頭に戻って続けて鳴らす', async ({
    page,
  }) => {
    const parts = await openWithoutCountIn(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    await play(parts)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '1', {
      timeout: PLAYING_TIMEOUT_MS,
    })
    await tapMeasure(page, session, parts.viewer, 0)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '0')
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing')
    const record = await requireRecord(page)
    expect(record.starts).toHaveLength(2)
    expect(record.starts[1]?.startBeat).toBeCloseTo(0)
    await parts.stopButton.click()
  })

  test('カウント中に小節をタップすると，その小節のカウントから始め直し，その小節の頭から鳴らす', async ({
    page,
  }) => {
    // 楽譜のテンポ（♩= 100．カウント 2.4 秒）のまま
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    const score = await extractPlaybackScore(page, 'basic-two-hands.musicxml')
    await parts.playButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'counting', {
      timeout: PLAYING_TIMEOUT_MS,
    })
    await recordPlaybackStates(page)
    await tapMeasure(page, session, parts.viewer, 2)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '2')
    const stepIndex = await stepIndexOf(parts)
    expect(score.steps[stepIndex]?.measureIndex).toBe(2)
    await expect(parts.viewer).toHaveAttribute('data-cursor-step', String(stepIndex))
    await waitUntilPlaying(parts)
    await expect.poll(async () => (await requireRecord(page)).notes.length).toBeGreaterThan(0)
    await parts.stopButton.click()

    const record = await requireLoopRecord(page)
    // 始め直した（開始が 2 回予約され，後のほうが小節 2 の頭から）
    expect(record.starts).toHaveLength(2)
    const first = record.starts[0]
    const restart = record.starts[1]
    if (first === undefined || restart === undefined) throw new Error('開始の記録がありません')
    const measureStart = score.measures[2]?.startTime ?? Number.NaN
    expect(restart.startBeat).toBeCloseTo(measureStart)
    expect(restart.audioTime).toBeGreaterThan(first.audioTime)
    // 始め直した開始の 4・3・2・1 拍前に，1 小節分のカウント（1 拍目が強い）が新しく鳴る
    // （最初のカウントのクリック音も記録に残るため，始め直した開始から逆算した時刻で探す）
    const secPerBeat = 60 / BASIC_BPM
    const clicks = countInClicksOf(record)
    const recount = Array.from({ length: COUNT_IN_CLICKS }, (_, i) => {
      const time = restart.audioTime - (COUNT_IN_CLICKS - i) * secPerBeat
      const click = clicks.find((c) => Math.abs(c.audioTime - time) <= TIME_TOLERANCE_SEC)
      if (click === undefined) throw new Error(`${COUNT_IN_CLICKS - i} 拍前のカウントがありません`)
      return click
    })
    expect(clickPatternOf(recount)).toBe('Xxxx')
    // 鳴らした音は，すべてその小節の頭以降の音（最初のカウントの後の位置からは鳴らさない）
    for (const n of record.notes) {
      expect(n.audioTime).toBeGreaterThanOrEqual(restart.audioTime - TIME_TOLERANCE_SEC)
      expect(score.notes[n.noteIndex]?.time ?? -1).toBeGreaterThanOrEqual(
        measureStart - BEAT_EPSILON,
      )
    }
    // 画面は，カウント中のまま小節 2 に移り，そのあと再生中になる（止まった状態を経ない）
    const history = await playbackHistory(page)
    expect(history.states.slice(0, 2)).toEqual(['counting', 'playing'])
  })

  test('再生中に楽譜を指でスクロールしても，再生位置は変わらず再生が続く', async ({ page }) => {
    const parts = await openWithoutCountIn(page, 'long-score.musicxml')
    const session = await openTouchSession(page)
    await play(parts)
    const from = await measureCenterOf(page, 9)
    const to = { x: from.x, y: from.y - 400 }

    await swipe(session, from, to)
    await expect
      .poll(() => parts.viewer.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0)
    await waitForScrollToSettle(page, parts.viewer)
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing')
    // スワイプを始めた小節（9）へは移っていない（♩= 120 で小節 9 は 18 秒後）
    expect(Number(await parts.mode.getAttribute('data-source-measure'))).toBeLessThan(9)
    expect((await requireRecord(page)).starts).toHaveLength(1)
    await parts.stopButton.click()
  })

  test('手でスクロールして自動スクロールが止まった後に再生中の小節をタップすると，その小節に移って自動スクロールが再開する', async ({
    page,
  }) => {
    const parts = await openWithoutCountIn(page, 'long-score.musicxml')
    const session = await openTouchSession(page)
    await play(parts)
    await stopFollowingByWheel(page, parts, 3000)

    const visible = await visibleMeasuresOf(page, parts.viewer)
    const target = visible[Math.floor(visible.length / 2)]
    if (target === undefined) throw new Error('表示範囲に小節がありません')
    expect(target).toBeGreaterThan(10)
    await tapMeasureAndWaitForAutoScroll(page, session, parts, target)
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing')
    await expect(parts.mode).toHaveAttribute('data-following', 'true')
    await expect(parts.followButton).toBeHidden()
    await parts.stopButton.click()
  })

  test('自動スクロールが止まった後に表示範囲の一番上の小節をタップすると，上に戻る自動スクロールが終わった後も再開したままになる', async ({
    page,
  }) => {
    const parts = await openWithoutCountIn(page, 'long-score.musicxml')
    const session = await openTouchSession(page)
    await play(parts)
    await stopFollowingByWheel(page, parts, 2000)

    const target = (await visibleMeasuresOf(page, parts.viewer))[0]
    if (target === undefined) throw new Error('表示範囲に小節がありません')
    expect(target).toBeGreaterThan(10)
    await tapMeasureAndWaitForAutoScroll(page, session, parts, target)
    await expect(parts.mode).toHaveAttribute('data-following', 'true')
    await expect(parts.followButton).toBeHidden()
    await parts.stopButton.click()
  })
})

test.describe('ループ中の再生中のタップ', () => {
  test('ループ中の再生中は，範囲の外の小節のタップを無視する', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    await configure(page, { isCountInEnabled: false })
    await setLoop(page, parts, 1, 2, session)
    await play(parts)

    await tapMeasure(page, session, parts.viewer, 3)
    await tapMeasure(page, session, parts.viewer, 0)
    await page.waitForTimeout(NO_SEEK_WAIT_MS)
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing')
    expect(['1', '2']).toContain(await parts.mode.getAttribute('data-source-measure'))
    expect((await requireRecord(page)).starts).toHaveLength(1)
    await parts.stopButton.click()
  })

  test('ループ中の再生中に範囲内の小節をタップすると，その小節の頭から続けて鳴らす', async ({
    page,
  }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    await configure(page, { isCountInEnabled: false })
    await setLoop(page, parts, 1, 2, session)
    await play(parts)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '1')

    // 小節 1 の途中で小節 2 をタップする（自然に進んでも 2 になるため，開始の記録で確かめる）
    await tapMeasure(page, session, parts.viewer, 2)
    await expect.poll(async () => (await requireRecord(page)).starts.length).toBe(2)
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing')
    const record = await requireLoopRecord(page)
    const loopScore = scoreOf(record)
    // ループ用の再生用データでは，楽譜上の 2 は範囲の頭（1）の 1 小節後
    expect(record.starts[1]?.startBeat).toBeCloseTo(loopScore.measures[1]?.startTime ?? NaN)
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
    const renderCount = await renderCountOf(parts.viewer)
    const before = await measureCenterOf(page, target)

    await page.setViewportSize({ width: 1280, height: 800 })
    await waitForRedraw(parts.viewer, renderCount)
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
