import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { MeasureInfo } from '../src/domain/playback-score.ts'
import {
  clearRecord,
  clickPatternOf,
  configure,
  countInClicksOf,
  countInSwitch,
  loopParts,
  metronomeClicksOf,
  playbackHistory,
  recordPlaybackStates,
  requireLoopRecord,
  secondsAt,
} from './helpers/loop.ts'
import type { LoopPlaybackRecord } from './helpers/loop.ts'
import { openPractice, stepIndexOf } from './helpers/playback.ts'
import type { PracticeParts } from './helpers/playback.ts'
import {
  PLAYING_TIMEOUT_MS,
  noteTimeErrorsAt,
  play,
  scoreOf,
  settingsParts,
  tapMeasure,
  waitForStep,
  waitUntilStopped,
} from './helpers/practice.ts'
import { openTouchSession } from './helpers/touch.ts'

// メトロノームとカウント（SPEC_01「練習モード > メトロノームとカウント」「再生パネル」，SPEC_02「再生の仕組み」）を確かめる．
// - メトロノームは拍子の拍ごとにクリック音を鳴らし，1 拍目は音を変える．再生中のオン・オフがすぐ効く．テンポの割合に従う
// - 6/8 は 8 分音符ごとに 6 回，3/4 は 3 回．弱起の小節は終わりから数える（3/4 で 1 拍の弱起は 3 拍目として 1 回）
// - カウントは再生の前に 1 小節分（初期値オン）．メトロノームがオフでも鳴る．ループで頭に戻るときは鳴らさない．
//   カウント中の一時停止・停止では再生を始めない．一時停止からの再開でも鳴る．カウント中のテンポ変更は再生が始まってからの速さに反映
// - クリック音は開発サーバーでだけ置かれる window.__scorePracticePlayback の clicks（isDownbeat・isCountIn）で確かめる
// - 再生は実時間で進むため，基準テンポを ♩= 300 に上げる等して時間を短くする

/** 鳴る時刻の許容の幅（秒．playback.spec.ts と同じく tick への丸めに余裕を見る） */
const TIME_TOLERANCE_SEC = 0.005

/** 時間を短くするための基準テンポ（上限） */
const FAST_BASE_BPM = 300

/** 最後まで再生して止まるのを待つ時間（ミリ秒．音源の読み込みを含む） */
const END_TIMEOUT_MS = 40_000

/** 設定の変更が再生エンジンに届くまで待つ時間（ミリ秒） */
const SETTINGS_APPLY_WAIT_MS = 300

/** 「始まらない」ことを見るために待つ時間（ミリ秒．カウント 1 小節分より長く） */
const NO_START_WAIT_MS = 3_000

/**
 * 仕様（SPEC_01「メトロノームとカウント」）から求めた，小節のクリック音の位置（拍）と 1 拍目か．
 * 弱起の小節（楽譜の最初の，拍子より短い小節）は終わりから数え，それ以外は頭から入る分だけ
 */
function expectedClicksOf(
  measures: readonly MeasureInfo[],
): { time: number; isDownbeat: boolean }[] {
  const result: { time: number; isDownbeat: boolean }[] = []
  for (const m of measures) {
    const beat = 4 / m.beatUnit
    const nominal = m.beatsPerMeasure * beat
    const end = m.startTime + m.duration
    if (m.sourceIndex === 0 && m.duration < nominal - 1e-6) {
      const count = Math.floor(m.duration / beat + 1e-6)
      for (let i = 0; i < count; i++) {
        result.push({
          time: end - (count - i) * beat,
          isDownbeat: m.beatsPerMeasure - count + i === 0,
        })
      }
      continue
    }
    for (let i = 0; i * beat < m.duration - 1e-6; i++) {
      result.push({ time: m.startTime + i * beat, isDownbeat: i === 0 })
    }
  }
  return result
}

/** 楽譜の最初のテンポに対する基準テンポの比（= テンポの倍率．割合 100% のとき） */
function factorOf(record: LoopPlaybackRecord, baseBpm: number): number {
  const first = scoreOf(record).tempos[0]
  if (first === undefined) throw new Error('テンポがありません')
  return baseBpm / first.bpm
}

/** 始めた記録（starts[index]）．無ければテストを失敗させる */
function startOf(record: LoopPlaybackRecord, index = 0): LoopPlaybackRecord['starts'][number] {
  const start = record.starts[index]
  if (start === undefined) throw new Error(`再生を始めた記録（${index}）がありません`)
  return start
}

/** メトロノームボタンを押してオンにする */
async function turnMetronomeOn(page: Page, parts: PracticeParts): Promise<void> {
  const { metronomeButton } = loopParts(page)
  await metronomeButton.click()
  await expect(metronomeButton).toHaveAttribute('aria-pressed', 'true')
  await expect(parts.mode).toHaveAttribute('data-metronome', 'true')
}

/** 楽譜を最後まで再生し，メトロノームのクリック音の並びと時刻が仕様どおりかを確かめる */
async function expectMetronomeOverWholeScore(
  page: Page,
  fileName: string,
  expectedPattern: string,
): Promise<void> {
  const parts = await openPractice(page, fileName)
  await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
  await turnMetronomeOn(page, parts)
  await play(parts)
  await waitUntilStopped(parts, END_TIMEOUT_MS)

  const record = await requireLoopRecord(page)
  const score = scoreOf(record)
  const clicks = metronomeClicksOf(record)
  expect(clickPatternOf(clicks)).toBe(expectedPattern)
  const expected = expectedClicksOf(score.measures)
  expect(clicks).toHaveLength(expected.length)
  const start = startOf(record)
  const factor = factorOf(record, FAST_BASE_BPM)
  clicks.forEach((click, i) => {
    const e = expected[i]
    if (e === undefined) throw new Error(`期待するクリック音（${i}）がありません`)
    expect(click.isDownbeat).toBe(e.isDownbeat)
    const expectedTime = start.audioTime + secondsAt(score.tempos, start.startBeat, e.time, factor)
    expect(Math.abs(click.audioTime - expectedTime)).toBeLessThanOrEqual(TIME_TOLERANCE_SEC)
  })
}

test.describe('メトロノームのボタン', () => {
  test('開いたときはメトロノームがオフで，押すとオン，もう一度押すとオフになる', async ({
    page,
  }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const { metronomeButton } = loopParts(page)
    await expect(metronomeButton).toHaveAttribute('aria-pressed', 'false')
    await expect(parts.mode).toHaveAttribute('data-metronome', 'false')
    await metronomeButton.click()
    await expect(metronomeButton).toHaveAttribute('aria-pressed', 'true')
    await expect(parts.mode).toHaveAttribute('data-metronome', 'true')
    await metronomeButton.click()
    await expect(metronomeButton).toHaveAttribute('aria-pressed', 'false')
    await expect(parts.mode).toHaveAttribute('data-metronome', 'false')
  })
})

test.describe('メトロノームのクリック音', () => {
  test('4/4 拍子の曲では，拍ごとに鳴り，各小節の 1 拍目だけ音が違う', async ({ page }) => {
    await expectMetronomeOverWholeScore(page, 'basic-two-hands.musicxml', 'Xxxx'.repeat(4))
  })

  test('拍子が途中で変わる曲（4/4→4/4→3/4→6/8→6/8）では，各小節の拍子に従って鳴る', async ({
    page,
  }) => {
    await expectMetronomeOverWholeScore(
      page,
      'time-and-tempo-change.musicxml',
      'XxxxXxxxXxxXxxxxxXxxxxx',
    )
  })

  test('3/4 拍子で 1 拍の弱起の曲では，弱起を 3 拍目として 1 回鳴らす（1 拍目の音にしない）', async ({
    page,
  }) => {
    await expectMetronomeOverWholeScore(page, 'pickup.musicxml', 'xXxxXxxXxx')
  })

  test('メトロノームがオフのときは，クリック音を鳴らさない', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)
    const record = await requireLoopRecord(page)
    expect(record.notes.length).toBeGreaterThan(0)
    expect(record.clicks).toHaveLength(0)
  })

  test('テンポの割合を 50% にすると，クリック音の間隔が倍になる', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const s = settingsParts(page)
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    for (let i = 0; i < 10; i++) await s.slowerButton.click()
    await expect(parts.mode).toHaveAttribute('data-tempo-rate', '0.5')
    await turnMetronomeOn(page, parts)
    await play(parts)
    await expect
      .poll(async () => metronomeClicksOf(await requireLoopRecord(page)).length, {
        timeout: 10_000,
      })
      .toBeGreaterThanOrEqual(6)
    await parts.pauseButton.click()
    const clicks = metronomeClicksOf(await requireLoopRecord(page))
    // ♩= 300 の 50% は ♩= 150 → 1 拍 0.4 秒
    for (let i = 1; i < clicks.length; i++) {
      const interval = (clicks[i]?.audioTime ?? NaN) - (clicks[i - 1]?.audioTime ?? NaN)
      expect(Math.abs(interval - 0.4)).toBeLessThanOrEqual(TIME_TOLERANCE_SEC)
    }
  })

  test('再生中にメトロノームをオフにするとクリック音が止まり，オンにすると再び鳴る', async ({
    page,
  }) => {
    // 楽譜のテンポ（♩= 100．1 拍 0.6 秒）のまま，16 拍 = 9.6 秒の曲を使う
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    await configure(page, { isCountInEnabled: false })
    await turnMetronomeOn(page, parts)
    const { metronomeButton } = loopParts(page)
    await play(parts)
    await expect
      .poll(async () => metronomeClicksOf(await requireLoopRecord(page)).length, {
        timeout: 10_000,
      })
      .toBeGreaterThanOrEqual(2)

    await metronomeButton.click()
    await expect(parts.mode).toHaveAttribute('data-metronome', 'false')
    // オフにした時点で先読みの予約が 1 つ鳴りうるため，少し待ってから数える
    await page.waitForTimeout(SETTINGS_APPLY_WAIT_MS)
    const atOff = metronomeClicksOf(await requireLoopRecord(page)).length
    await page.waitForTimeout(1_500)
    expect(metronomeClicksOf(await requireLoopRecord(page)).length).toBe(atOff)

    await metronomeButton.click()
    await expect(parts.mode).toHaveAttribute('data-metronome', 'true')
    await expect
      .poll(async () => metronomeClicksOf(await requireLoopRecord(page)).length, {
        timeout: 3_000,
      })
      .toBeGreaterThan(atOff)
    await parts.pauseButton.click()
  })

  test('手の切り替えを「なし」にしてメトロノームをオンにすると，音符は鳴らずクリック音とカーソルだけが進む', async ({
    page,
  }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    await settingsParts(page).handButton('なし').click()
    await expect(parts.mode).toHaveAttribute('data-hands', 'none')
    await turnMetronomeOn(page, parts)
    await play(parts)
    await waitForStep(parts, 1)
    await waitUntilStopped(parts, END_TIMEOUT_MS)
    const record = await requireLoopRecord(page)
    expect(record.notes).toHaveLength(0)
    expect(clickPatternOf(metronomeClicksOf(record))).toBe('Xxxx'.repeat(4))
    expect(record.steps.length).toBeGreaterThan(1)
  })

  test('ループ中も，範囲内の小節の拍子に従って毎周鳴る', async ({ page }) => {
    // 拍子が途中で変わる曲の小節 2〜3（3/4・6/8）をループする
    const parts = await openPractice(page, 'time-and-tempo-change.musicxml')
    const session = await openTouchSession(page)
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    await turnMetronomeOn(page, parts)
    const loop = loopParts(page)
    await loop.loopButton.click()
    await tapMeasure(page, session, parts.viewer, 2)
    await tapMeasure(page, session, parts.viewer, 3)
    await expect(parts.mode).toHaveAttribute('data-loop-end', '3')
    await play(parts)
    await expect
      .poll(async () => (await requireLoopRecord(page)).loopWraps.length, { timeout: 20_000 })
      .toBeGreaterThanOrEqual(2)
    await parts.pauseButton.click()
    const record = await requireLoopRecord(page)
    const secondWrap = record.loopWraps[1]?.audioTime ?? NaN
    const firstWrap = record.loopWraps[0]?.audioTime ?? NaN
    const secondCycle = metronomeClicksOf(record).filter(
      (c) => c.audioTime >= firstWrap - 1e-4 && c.audioTime < secondWrap - 1e-4,
    )
    expect(clickPatternOf(secondCycle)).toBe('XxxXxxxxx')
  })
})

test.describe('カウント', () => {
  test('カウントは初期値でオンで，設定画面のスイッチもオンになっている', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const s = settingsParts(page)
    await expect(parts.mode).toHaveAttribute('data-count-in', 'true')
    await s.openSettingsButton.click()
    await expect(countInSwitch(page)).toHaveAttribute('aria-checked', 'true')
    await expect(s.dialog.getByTestId('count-in-setting')).toHaveAttribute('data-count-in', 'true')
  })

  test('設定でカウントをオフにすると，表示もオフになる', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    await configure(page, { isCountInEnabled: false })
    await expect(parts.mode).toHaveAttribute('data-count-in', 'false')
  })

  test('再生を押すと，メトロノームがオフでも 1 小節分のカウントが鳴り，最後のクリック音の 1 拍後に最初の音が鳴る', async ({
    page,
  }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    await configure(page, { baseBpm: FAST_BASE_BPM })
    await expect(parts.mode).toHaveAttribute('data-metronome', 'false')
    await recordPlaybackStates(page)
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const history = await playbackHistory(page)
    const countingAt = history.states.indexOf('counting')
    expect(countingAt).toBeGreaterThanOrEqual(0)
    expect(history.states.indexOf('playing')).toBeGreaterThan(countingAt)

    const record = await requireLoopRecord(page)
    const count = countInClicksOf(record)
    expect(clickPatternOf(count)).toBe('Xxxx')
    expect(metronomeClicksOf(record)).toHaveLength(0)
    const secPerBeat = 60 / FAST_BASE_BPM
    for (let i = 1; i < count.length; i++) {
      const interval = (count[i]?.audioTime ?? NaN) - (count[i - 1]?.audioTime ?? NaN)
      expect(Math.abs(interval - secPerBeat)).toBeLessThanOrEqual(TIME_TOLERANCE_SEC)
    }
    const start = startOf(record)
    const lastClick = count.at(-1)?.audioTime ?? NaN
    expect(Math.abs(start.audioTime - lastClick - secPerBeat)).toBeLessThanOrEqual(
      TIME_TOLERANCE_SEC,
    )
    // 曲の頭（0 拍）の音は，カウントが終わった時刻に鳴る
    const firstNote = [...record.notes].sort((a, b) => a.audioTime - b.audioTime)[0]
    expect(scoreOf(record).notes[firstNote?.noteIndex ?? -1]?.time).toBeCloseTo(0)
    expect(Math.abs((firstNote?.audioTime ?? NaN) - start.audioTime)).toBeLessThanOrEqual(
      TIME_TOLERANCE_SEC,
    )
    // すべてのカウントのクリック音は，最初の音より前
    for (const click of count) expect(click.audioTime).toBeLessThan(start.audioTime)
  })

  test('カウント中は，カーソルを再生を始める位置に出したままにする', async ({ page }) => {
    // 楽譜のテンポ（♩= 100．カウント 2.4 秒）のまま
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    await tapMeasure(page, session, parts.viewer, 2)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '2')
    const startStep = await stepIndexOf(parts)
    await parts.playButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'counting', {
      timeout: PLAYING_TIMEOUT_MS,
    })
    expect(await stepIndexOf(parts)).toBe(startStep)
    await expect(parts.viewer).toHaveAttribute('data-cursor-step', String(startStep))
    // カウント中の再生ボタンは「一時停止」になっている
    await expect(parts.pauseButton).toBeVisible()
    await parts.stopButton.click()
  })

  test('3/4 拍子で弱起の曲では，拍子どおりの 1 小節分（3 回）のカウントを鳴らす', async ({
    page,
  }) => {
    const parts = await openPractice(page, 'pickup.musicxml')
    await configure(page, { baseBpm: FAST_BASE_BPM })
    await play(parts)
    await parts.pauseButton.click()
    const record = await requireLoopRecord(page)
    const count = countInClicksOf(record)
    expect(clickPatternOf(count)).toBe('Xxx')
    const secPerBeat = 60 / FAST_BASE_BPM
    expect(
      Math.abs(startOf(record).audioTime - (count[0]?.audioTime ?? NaN) - 3 * secPerBeat),
    ).toBeLessThanOrEqual(TIME_TOLERANCE_SEC)
  })

  test('6/8 拍子の小節から始めると，8 分音符ごとに 6 回のカウントを鳴らす', async ({ page }) => {
    const parts = await openPractice(page, 'time-and-tempo-change.musicxml')
    const session = await openTouchSession(page)
    await configure(page, { baseBpm: FAST_BASE_BPM })
    await tapMeasure(page, session, parts.viewer, 3)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '3')
    await play(parts)
    await parts.pauseButton.click()
    const record = await requireLoopRecord(page)
    const count = countInClicksOf(record)
    expect(clickPatternOf(count)).toBe('Xxxxxx')
    // カウントの速さは始める位置のテンポ × 倍率（8 分音符 = その半分の長さ）
    const score = scoreOf(record)
    const start = startOf(record)
    const factor = factorOf(record, FAST_BASE_BPM)
    const eighth = secondsAt(score.tempos, start.startBeat, start.startBeat + 0.5, factor)
    for (let i = 1; i < count.length; i++) {
      const interval = (count[i]?.audioTime ?? NaN) - (count[i - 1]?.audioTime ?? NaN)
      expect(Math.abs(interval - eighth)).toBeLessThanOrEqual(TIME_TOLERANCE_SEC)
    }
  })

  test('カウントのクリック音は，テンポの割合に従う', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const s = settingsParts(page)
    await configure(page, { baseBpm: FAST_BASE_BPM })
    for (let i = 0; i < 10; i++) await s.slowerButton.click()
    await expect(parts.mode).toHaveAttribute('data-tempo-rate', '0.5')
    await play(parts)
    await parts.pauseButton.click()
    const count = countInClicksOf(await requireLoopRecord(page))
    expect(count).toHaveLength(4)
    for (let i = 1; i < count.length; i++) {
      const interval = (count[i]?.audioTime ?? NaN) - (count[i - 1]?.audioTime ?? NaN)
      expect(Math.abs(interval - 0.4)).toBeLessThanOrEqual(TIME_TOLERANCE_SEC)
    }
  })

  test('カウント中に一時停止を押すと，再生を始めずに止まる', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    await parts.playButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'counting', {
      timeout: PLAYING_TIMEOUT_MS,
    })
    await parts.pauseButton.click()
    await expect(parts.playButton).toBeVisible()
    await page.waitForTimeout(NO_START_WAIT_MS)
    const state = await parts.mode.getAttribute('data-playback-state')
    expect(['paused', 'stopped']).toContain(state)
    expect(await stepIndexOf(parts)).toBe(0)
    const record = await requireLoopRecord(page)
    expect(record.notes).toHaveLength(0)
    expect(record.steps).toHaveLength(0)
  })

  test('カウント中に停止を押すと，再生を始めずに止まる', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    await parts.playButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'counting', {
      timeout: PLAYING_TIMEOUT_MS,
    })
    await parts.stopButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'stopped')
    await page.waitForTimeout(NO_START_WAIT_MS)
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'stopped')
    expect(await stepIndexOf(parts)).toBe(0)
    const record = await requireLoopRecord(page)
    expect(record.notes).toHaveLength(0)
    expect(record.steps).toHaveLength(0)
  })

  test('一時停止からの再開でも，1 小節分のカウントを鳴らしてから，止めた位置から再生する', async ({
    page,
  }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    await configure(page, { baseBpm: FAST_BASE_BPM })
    await play(parts)
    await waitForStep(parts, 3)
    await parts.pauseButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'paused')
    const pausedStep = await stepIndexOf(parts)
    await clearRecord(page)
    await recordPlaybackStates(page)

    await play(parts)
    await parts.pauseButton.click()
    const history = await playbackHistory(page)
    expect(history.states).toContain('counting')
    const record = await requireLoopRecord(page)
    expect(clickPatternOf(countInClicksOf(record))).toBe('Xxxx')
    const start = startOf(record)
    expect(start.stepIndex).toBe(pausedStep)
    const lastClick = countInClicksOf(record).at(-1)?.audioTime ?? NaN
    expect(Math.abs(start.audioTime - lastClick - 60 / FAST_BASE_BPM)).toBeLessThanOrEqual(
      TIME_TOLERANCE_SEC,
    )
  })

  test('カウントをオフにすると，カウントを鳴らさずにすぐ再生が始まる', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    await recordPlaybackStates(page)
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)
    const history = await playbackHistory(page)
    expect(history.states).not.toContain('counting')
    const record = await requireLoopRecord(page)
    expect(countInClicksOf(record)).toHaveLength(0)
    expect(record.notes.length).toBeGreaterThan(0)
  })

  test('ループで頭に戻るときはカウントを鳴らさない（最初の 1 回だけ）', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    await configure(page, { baseBpm: FAST_BASE_BPM })
    await turnMetronomeOn(page, parts)
    const loop = loopParts(page)
    await loop.loopButton.click()
    await tapMeasure(page, session, parts.viewer, 1)
    await tapMeasure(page, session, parts.viewer, 1)
    await expect(parts.mode).toHaveAttribute('data-loop-end', '1')
    await recordPlaybackStates(page)
    await play(parts)
    await expect
      .poll(async () => (await requireLoopRecord(page)).loopWraps.length, { timeout: 20_000 })
      .toBeGreaterThanOrEqual(2)
    await parts.pauseButton.click()
    const record = await requireLoopRecord(page)
    const count = countInClicksOf(record)
    expect(count).toHaveLength(4)
    const start = startOf(record)
    for (const click of count) expect(click.audioTime).toBeLessThan(start.audioTime)
    expect(record.starts).toHaveLength(1)
    // 頭に戻った後もメトロノームは毎周 1 小節分鳴る
    const afterFirstWrap = metronomeClicksOf(record).filter(
      (c) =>
        c.audioTime >= (record.loopWraps[0]?.audioTime ?? NaN) - 1e-4 &&
        c.audioTime < (record.loopWraps[1]?.audioTime ?? NaN) - 1e-4,
    )
    expect(clickPatternOf(afterFirstWrap)).toBe('Xxxx')
    // 頭に戻るときに counting を経由しない
    const history = await playbackHistory(page)
    expect(history.states.filter((s) => s === 'counting')).toHaveLength(1)
  })

  test('カウント中にテンポの割合を変えると，再生が始まってからの速さに反映する', async ({
    page,
  }) => {
    // 楽譜のテンポ（♩= 100．カウント 2.4 秒）のまま
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const s = settingsParts(page)
    await parts.playButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'counting', {
      timeout: PLAYING_TIMEOUT_MS,
    })
    await s.slowerButton.click()
    await expect(parts.mode).toHaveAttribute('data-tempo-rate', '0.95')
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing', {
      timeout: PLAYING_TIMEOUT_MS,
    })
    await waitForStep(parts, 4)
    await parts.pauseButton.click()
    const record = await requireLoopRecord(page)
    // 鳴らし始めたカウントの速さは変えない（♩= 100 → 0.6 秒間隔）
    const count = countInClicksOf(record)
    for (let i = 1; i < count.length; i++) {
      const interval = (count[i]?.audioTime ?? NaN) - (count[i - 1]?.audioTime ?? NaN)
      expect(Math.abs(interval - 0.6)).toBeLessThanOrEqual(TIME_TOLERANCE_SEC)
    }
    // 再生が始まってからは 95% の速さで鳴る
    const errors = noteTimeErrorsAt(record, 0.95)
    expect(errors.length).toBeGreaterThan(1)
    for (const error of errors) {
      expect(Math.abs(error)).toBeLessThanOrEqual(TIME_TOLERANCE_SEC / 0.95)
    }
  })
})
