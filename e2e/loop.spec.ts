import { test } from '@playwright/test'
import type { MeasureBox } from '../src/domain/measure-hit.ts'
import type { PlaybackScore } from '../src/domain/playback-score.ts'
import {
  clearRecord,
  configure,
  covers,
  highlightRectsOf,
  loopParts,
  playbackHistory,
  recordPlaybackStates,
  requireLoopRecord,
  secondsAt,
  setLoop,
  waitForLoopWraps,
} from './helpers/loop.ts'
import type { LoopPlaybackRecord } from './helpers/loop.ts'
import { extractPlaybackScore } from './helpers/notation.ts'
import { expectWhilePlaying as expect, openPractice, stepIndexOf } from './helpers/playback.ts'
import { measureBoxesOf, play, scoreOf, tapMeasure, waitUntilStopped } from './helpers/practice.ts'
import { openTouchSession } from './helpers/touch.ts'

// 区間ループ（SPEC_01「練習モード > 区間ループ」「繰り返し記号」「再生パネル」，SPEC_02「区間ループの扱い」「再生の仕組み」）を確かめる．
// - 「ループ」→ 開始の小節 → 終了の小節で範囲が決まり，楽譜上に色が付く．逆順は入れ替え，同じ小節 2 回で 1 小節
// - 設定中にもう一度押すと取りやめ，ループ中に押すと解除．再生中に押すと一時停止してから設定（解除）する
// - ループ中は範囲の最後まで行くと頭に戻って繰り返す．範囲の外で再生を押すと範囲の頭から．停止はループの頭に戻す
// - 範囲に繰り返し記号があっても，範囲内は楽譜の順に 1 回ずつ再生する
// - 鳴った時刻は開発サーバーでだけ置かれる window.__scorePracticePlayback の記録で確かめる．
//   ループ中の記録の score・noteIndex・startBeat はループ用の再生用データ（範囲の頭が 0 拍）のもの
// - 再生は実時間で進むため，基準テンポを ♩= 300 に上げ，カウントを切って時間を短くする

/** 鳴る時刻の許容の幅（秒．playback.spec.ts と同じく tick への丸めに余裕を見る） */
const NOTE_TIME_TOLERANCE_SEC = 0.005

/** 時間を短くするための基準テンポ（上限） */
const FAST_BASE_BPM = 300

/** 「変わらない」ことを見るために待つ時間（ミリ秒） */
const NO_CHANGE_WAIT_MS = 500

/** 同梱するピアノ音源の数（SPEC_02「ピアノ音源」） */
const PIANO_SAMPLE_COUNT = 30

/** 楽譜の，再生順で最初にその小節を通るときの小節の添字 */
function firstMeasureIndexOf(score: PlaybackScore, sourceIndex: number): number {
  const index = score.measures.findIndex((m) => m.sourceIndex === sourceIndex)
  if (index < 0) throw new Error(`小節 ${sourceIndex} が再生順にありません`)
  return index
}

/**
 * 元の楽譜から求めた，ループ 1 周分で鳴るはずの音（楽譜の順に，範囲内の各小節を最初に通るときのもの．範囲内で鳴り始める音だけ）．
 * 位置は範囲の頭を 0 拍とした拍数．[位置, 高さ] を並べ替えたもの
 */
function expectedCycleNotes(score: PlaybackScore, start: number, end: number): [number, number][] {
  const result: [number, number][] = []
  let offset = 0
  for (let sourceIndex = start; sourceIndex <= end; sourceIndex++) {
    const measure = score.measures[firstMeasureIndexOf(score, sourceIndex)]
    if (measure === undefined) continue
    for (const n of score.notes) {
      if (n.time < measure.startTime - 1e-6) continue
      if (n.time >= measure.startTime + measure.duration - 1e-6) continue
      result.push([roundBeat(offset + n.time - measure.startTime), n.midi])
    }
    offset += measure.duration
  }
  return sortPairs(result)
}

/** 拍数の比べる細かさ（1 拍あたりの刻み．テスト用の楽譜の音はこの刻みの上にあり，鳴った時刻の揺れはこれより十分小さい） */
const BEAT_GRID = 48

/** 拍数を比べる細かさに丸める */
function roundBeat(beat: number): number {
  return Math.round(beat * BEAT_GRID) / BEAT_GRID
}

/** [位置, 高さ] を並べ替える */
function sortPairs(pairs: [number, number][]): [number, number][] {
  return [...pairs].sort((a, b) => a[0] - b[0] || a[1] - b[1])
}

/** 記録された音のうち，n 周目（0 始まり．最初の周は再生を始めた時刻から最初に戻るまで）に鳴ったもの */
function notesInCycle(record: LoopPlaybackRecord, cycle: number): LoopPlaybackRecord['notes'] {
  const start = record.starts[0]
  if (start === undefined) throw new Error('再生を始めた記録がありません')
  const from = cycle === 0 ? start.audioTime : record.loopWraps[cycle - 1]?.audioTime
  const to = record.loopWraps[cycle]?.audioTime
  if (from === undefined || to === undefined)
    throw new Error(`${cycle} 周目の記録がそろっていません`)
  return record.notes.filter((n) => n.audioTime >= from - 1e-4 && n.audioTime < to - 1e-4)
}

/** 鳴った時刻から求めた，n 周目の音の [周の頭からの位置（拍）, 高さ]（テンポが一定の楽譜用） */
function playedCycleNotes(
  record: LoopPlaybackRecord,
  cycle: number,
  secPerBeat: number,
): [number, number][] {
  const from =
    cycle === 0
      ? (record.starts[0]?.audioTime ?? NaN)
      : (record.loopWraps[cycle - 1]?.audioTime ?? NaN)
  return sortPairs(
    notesInCycle(record, cycle).map((n) => [roundBeat((n.audioTime - from) / secPerBeat), n.midi]),
  )
}

/** ループ用の再生用データの終わり（拍） */
function loopEndOf(score: PlaybackScore): number {
  const last = score.measures.at(-1)
  if (last === undefined) throw new Error('小節がありません')
  return last.startTime + last.duration
}

/** 点が四角形の中にあるか */
function containsPoint(rect: MeasureBox, x: number, y: number): boolean {
  return (
    x > rect.leftPx &&
    x < rect.leftPx + rect.widthPx &&
    y > rect.topPx &&
    y < rect.topPx + rect.heightPx
  )
}

test.describe('ループの設定', () => {
  test('「ループ」→ 開始 → 終了とタップすると，案内が変わり，範囲が決まって色が付く', async ({
    page,
  }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    const loop = loopParts(page)
    await expect(parts.mode).toHaveAttribute('data-loop-phase', 'idle')
    await expect(loop.loopButton).toHaveAttribute('data-loop-state', 'off')
    await expect(loop.loopButton).toHaveAttribute('aria-pressed', 'false')
    await expect(loop.guide).toHaveCount(0)
    await expect(loop.highlights).toHaveCount(0)

    await loop.loopButton.click()
    await expect(loop.guide).toHaveText('開始の小節をタップ')
    await expect(loop.loopButton).toHaveAttribute('data-loop-state', 'selecting')
    await expect(loop.loopButton).toHaveAttribute('aria-pressed', 'true')
    await expect(loop.loopButton).toContainText('やめる')

    await tapMeasure(page, session, parts.viewer, 1)
    await expect(loop.guide).toHaveText('終了の小節をタップ')
    await expect(parts.mode).toHaveAttribute('data-loop-selection-start', '1')
    // 設定の途中は，開始に選んだ小節に色を付けて示す
    await expect(loop.highlights).toHaveCount(1)

    await tapMeasure(page, session, parts.viewer, 2)
    await expect(loop.guide).toHaveCount(0)
    await expect(parts.mode).toHaveAttribute('data-loop-phase', 'idle')
    await expect(parts.mode).toHaveAttribute('data-loop-start', '1')
    await expect(parts.mode).toHaveAttribute('data-loop-end', '2')
    await expect(loop.highlights).toHaveCount(1)
    await expect(loop.loopButton).toHaveAttribute('data-loop-state', 'on')
    await expect(loop.loopButton).toHaveAttribute('aria-pressed', 'true')
    await expect(loop.loopButton).toContainText('解除')
  })

  test('終了に開始より前の小節をタップすると，開始と終了が入れ替わる', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    await setLoop(page, parts, 3, 1, session)
    await expect(parts.mode).toHaveAttribute('data-loop-start', '1')
    await expect(parts.mode).toHaveAttribute('data-loop-end', '3')
  })

  test('同じ小節を 2 回タップすると，1 小節だけのループになる', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    await setLoop(page, parts, 2, 2, session)
    await expect(parts.mode).toHaveAttribute('data-loop-start', '2')
    await expect(parts.mode).toHaveAttribute('data-loop-end', '2')
  })

  test('設定中の小節のタップは，再生位置を動かさない', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    await setLoop(page, parts, 2, 3, session)
    await expect(parts.mode).toHaveAttribute('data-step-index', '0')
    await expect(parts.mode).toHaveAttribute('data-source-measure', '0')
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'stopped')
  })

  test('開始のタップ待ちでもう一度「ループ」を押すと，設定を取りやめる', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const loop = loopParts(page)
    await loop.loopButton.click()
    await expect(loop.guide).toBeVisible()
    await loop.loopButton.click()
    await expect(parts.mode).toHaveAttribute('data-loop-phase', 'idle')
    await expect(loop.guide).toHaveCount(0)
    await expect(loop.loopButton).toHaveAttribute('data-loop-state', 'off')
    await expect(parts.mode).not.toHaveAttribute('data-loop-start', /.*/)
  })

  test('終了のタップ待ちでもう一度「ループ」を押すと，設定を取りやめ，開始の色も消える', async ({
    page,
  }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    const loop = loopParts(page)
    await loop.loopButton.click()
    await tapMeasure(page, session, parts.viewer, 1)
    await expect(loop.highlights).toHaveCount(1)
    await loop.loopButton.click()
    await expect(parts.mode).toHaveAttribute('data-loop-phase', 'idle')
    await expect(loop.highlights).toHaveCount(0)
    await expect(parts.mode).not.toHaveAttribute('data-loop-start', /.*/)
    await expect(parts.mode).not.toHaveAttribute('data-loop-selection-start', /.*/)
    // 取りやめた後のタップは，ふだんどおり再生位置の移動になる
    await tapMeasure(page, session, parts.viewer, 2)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '2')
  })

  test('ループがある状態で「ループ」を押すと解除され，色が消える', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    const loop = loopParts(page)
    await setLoop(page, parts, 1, 2, session)
    await expect(loop.highlights).toHaveCount(1)
    await loop.loopButton.click()
    await expect(parts.mode).not.toHaveAttribute('data-loop-start', /.*/)
    await expect(parts.mode).not.toHaveAttribute('data-loop-end', /.*/)
    await expect(parts.mode).toHaveAttribute('data-loop-phase', 'idle')
    await expect(loop.highlights).toHaveCount(0)
    await expect(loop.loopButton).toHaveAttribute('data-loop-state', 'off')
    await expect(loop.loopButton).toHaveAttribute('aria-pressed', 'false')
  })

  test('ループを設定・解除しても，再生位置は変わらない', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    const loop = loopParts(page)
    await tapMeasure(page, session, parts.viewer, 3)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '3')
    const before = await stepIndexOf(parts)
    await setLoop(page, parts, 1, 2, session)
    expect(await stepIndexOf(parts)).toBe(before)
    await loop.loopButton.click()
    await expect(parts.mode).not.toHaveAttribute('data-loop-start', /.*/)
    expect(await stepIndexOf(parts)).toBe(before)
  })
})

test.describe('再生中の「ループ」', () => {
  test('再生中に「ループ」を押すと，一時停止してから設定に入る', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const loop = loopParts(page)
    await configure(page, { isCountInEnabled: false })
    await play(parts)
    await loop.loopButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'paused')
    await expect(parts.mode).toHaveAttribute('data-loop-phase', 'selecting-start')
    await expect(loop.guide).toHaveText('開始の小節をタップ')
  })

  test('音源の読み込み中に「ループ」を押すと，再生を取りやめて設定に入り，読み込みの後も始まらない', async ({
    page,
  }) => {
    // 音源の読み込みを，「ループ」を押し終えるまで止めておく
    let releaseAudio = () => {}
    const audioGate = new Promise<void>((resolve) => {
      releaseAudio = resolve
    })
    let loadedAudioCount = 0
    page.on('requestfinished', (request) => {
      if (request.url().includes('/audio/piano/')) loadedAudioCount += 1
    })
    await page.route('**/audio/piano/**', async (route) => {
      await audioGate
      await route.continue()
    })
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const loop = loopParts(page)
    await configure(page, { isCountInEnabled: false })
    await recordPlaybackStates(page)
    await parts.playButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'loading')
    await loop.loopButton.click()
    await expect(parts.mode).toHaveAttribute('data-loop-phase', 'selecting-start')

    releaseAudio()
    await expect.poll(() => loadedAudioCount).toBe(PIANO_SAMPLE_COUNT)
    await page.waitForTimeout(NO_CHANGE_WAIT_MS)
    expect((await playbackHistory(page)).states).toEqual(['stopped', 'loading', 'paused'])
    await expect(parts.mode).toHaveAttribute('data-loop-phase', 'selecting-start')
    await expect(loop.guide).toHaveText('開始の小節をタップ')

    // もう一度再生を押せば，設定を取りやめて再生が始まる
    await play(parts)
    await expect(parts.mode).toHaveAttribute('data-loop-phase', 'idle')
  })

  test('再生中に「ループ」を押して解除すると，一時停止し，再生位置はそのまま残る', async ({
    page,
  }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    const loop = loopParts(page)
    await configure(page, { isCountInEnabled: false })
    await setLoop(page, parts, 0, 3, session)
    await play(parts)
    await expect.poll(() => stepIndexOf(parts)).toBeGreaterThan(0)
    await loop.loopButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'paused')
    await expect(parts.mode).not.toHaveAttribute('data-loop-start', /.*/)
    const paused = await stepIndexOf(parts)
    expect(paused).toBeGreaterThan(0)
    await page.waitForTimeout(NO_CHANGE_WAIT_MS)
    expect(await stepIndexOf(parts)).toBe(paused)
  })

  test('設定の途中で再生を押すと，設定を取りやめてから再生する', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    const loop = loopParts(page)
    await configure(page, { isCountInEnabled: false })
    await loop.loopButton.click()
    await tapMeasure(page, session, parts.viewer, 1)
    await play(parts)
    await expect(parts.mode).toHaveAttribute('data-loop-phase', 'idle')
    await expect(loop.guide).toHaveCount(0)
    await expect(loop.highlights).toHaveCount(0)
    await expect(parts.mode).not.toHaveAttribute('data-loop-start', /.*/)
  })
})

test.describe('ループの範囲の色', () => {
  test('色の四角形は範囲内の小節の箱を覆い，範囲の外の小節には掛からない', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    await setLoop(page, parts, 1, 2, session)
    const rects = await highlightRectsOf(page)
    const boxes = await measureBoxesOf(page)
    expect(rects).toHaveLength(
      new Set(
        boxes
          .filter((b) => b.sourceIndex >= 1 && b.sourceIndex <= 2)
          .map((b) => Math.round(b.topPx)),
      ).size,
    )
    for (const box of boxes) {
      const isCovered = rects.some((rect) => covers(rect, box))
      const isCenterInside = rects.some((rect) =>
        containsPoint(rect, box.leftPx + box.widthPx / 2, box.topPx + box.heightPx / 2),
      )
      const isInRange = box.sourceIndex >= 1 && box.sourceIndex <= 2
      expect(isCovered, `小節 ${box.sourceIndex} が覆われているか`).toBe(isInRange)
      expect(isCenterInside, `小節 ${box.sourceIndex} の中心に色が掛かるか`).toBe(isInRange)
    }
  })

  for (const fileName of [
    'consecutive-rests.musicxml',
    'consecutive-rests-multiple-rest.musicxml',
  ]) {
    test(`${fileName}: 続く休みの途中の小節を終了に選べ，色はその小節までを覆う`, async ({
      page,
    }) => {
      const parts = await openPractice(page, fileName)
      // 休みの小節は 1〜3．その 2 つ目までを範囲にする
      await setLoop(page, parts, 0, 2)
      await expect(parts.mode).toHaveAttribute('data-loop-start', '0')
      await expect(parts.mode).toHaveAttribute('data-loop-end', '2')
      const rects = await highlightRectsOf(page)
      const boxes = await measureBoxesOf(page)
      const covered = boxes.filter((box) => rects.some((rect) => covers(rect, box)))
      const touched = boxes.filter((box) =>
        rects.some((rect) =>
          containsPoint(rect, box.leftPx + box.widthPx / 2, box.topPx + box.heightPx / 2),
        ),
      )
      expect(covered.map((b) => b.sourceIndex)).toEqual([0, 1, 2])
      expect(touched.map((b) => b.sourceIndex)).toEqual([0, 1, 2])
    })
  }

  test('段をまたぐ範囲は，段ごとに 1 つずつ四角形が付き，それぞれその段の範囲内の小節を覆う', async ({
    page,
  }) => {
    const parts = await openPractice(page, 'long-score.musicxml')
    const session = await openTouchSession(page)
    const boxes = await measureBoxesOf(page)
    // 2 段目の途中から 3 段目の途中まで（1 段目に何小節あるかは描画に任せる）
    const systemTops = [...new Set(boxes.map((b) => Math.round(b.topPx)))].sort((a, b) => a - b)
    const secondSystem = boxes.filter((b) => Math.round(b.topPx) === systemTops[1])
    const thirdSystem = boxes.filter((b) => Math.round(b.topPx) === systemTops[2])
    const start = Math.min(...secondSystem.map((b) => b.sourceIndex)) + 1
    const end = Math.min(...thirdSystem.map((b) => b.sourceIndex)) + 1
    await setLoop(page, parts, start, end, session)
    await expect(parts.mode).toHaveAttribute('data-loop-start', String(start))
    await expect(parts.mode).toHaveAttribute('data-loop-end', String(end))

    const rects = await highlightRectsOf(page)
    expect(rects).toHaveLength(2)
    const inRange = boxes.filter((b) => b.sourceIndex >= start && b.sourceIndex <= end)
    for (const box of inRange) {
      expect(
        rects.some((rect) => covers(rect, box)),
        `小節 ${box.sourceIndex} が覆われているか`,
      ).toBe(true)
    }
    for (const box of boxes.filter((b) => b.sourceIndex < start || b.sourceIndex > end)) {
      const isCenterInside = rects.some((rect) =>
        containsPoint(rect, box.leftPx + box.widthPx / 2, box.topPx + box.heightPx / 2),
      )
      expect(isCenterInside, `範囲外の小節 ${box.sourceIndex} に色が掛かっていないか`).toBe(false)
    }
  })
})

test.describe('ループ再生', () => {
  test('範囲の終わりで頭に戻って 2 周以上繰り返し，各音が計算どおりの時刻に鳴る', async ({
    page,
  }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    await setLoop(page, parts, 1, 2, session)
    await play(parts)
    await waitForLoopWraps(page, 3)
    await parts.pauseButton.click()

    const record = await requireLoopRecord(page)
    const loopScore = scoreOf(record)
    const factor = FAST_BASE_BPM / 100
    expect(loopScore.measures.map((m) => m.sourceIndex)).toEqual([1, 2])
    const start = record.starts[0]
    if (start === undefined) throw new Error('再生を始めた記録がありません')
    const end = loopEndOf(loopScore)
    const toEnd = secondsAt(loopScore.tempos, start.startBeat, end, factor)
    const cycle = secondsAt(loopScore.tempos, 0, end, factor)
    // 頭に戻る時刻: 1 回目は始めた位置から範囲の終わりまで，その後は 1 周ごと
    record.loopWraps.forEach((wrap, i) => {
      expect(Math.abs(wrap.audioTime - (start.audioTime + toEnd + i * cycle))).toBeLessThanOrEqual(
        NOTE_TIME_TOLERANCE_SEC,
      )
    })
    // 各音: k 周目は start + sec(startBeat→終わり) + (k−1)·sec(0→終わり) + sec(0→time)
    for (const n of record.notes) {
      const note = loopScore.notes[n.noteIndex]
      if (note === undefined) throw new Error(`音の添字が範囲外です: ${n.noteIndex}`)
      const k = record.loopWraps.filter((w) => w.audioTime <= n.audioTime + 1e-4).length
      const expected =
        k === 0
          ? start.audioTime + secondsAt(loopScore.tempos, start.startBeat, note.time, factor)
          : start.audioTime +
            toEnd +
            (k - 1) * cycle +
            secondsAt(loopScore.tempos, 0, note.time, factor)
      expect(Math.abs(n.audioTime - expected)).toBeLessThanOrEqual(NOTE_TIME_TOLERANCE_SEC)
    }
  })

  test('各周で鳴る音は範囲内の小節の音だけで，楽譜どおりの位置に並ぶ', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    const original = await extractPlaybackScore(page, 'basic-two-hands.musicxml')
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    await setLoop(page, parts, 1, 2, session)
    await play(parts)
    await waitForLoopWraps(page, 2)
    await parts.pauseButton.click()

    const record = await requireLoopRecord(page)
    const secPerBeat = 60 / FAST_BASE_BPM
    const expected = expectedCycleNotes(original, 1, 2)
    expect(expected.length).toBeGreaterThan(0)
    // 最初の周（範囲の頭から始まる）と 2 周目
    expect(playedCycleNotes(record, 0, secPerBeat)).toEqual(expected)
    expect(playedCycleNotes(record, 1, secPerBeat)).toEqual(expected)
  })

  test('1 小節だけのループは，その小節を繰り返す', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    const original = await extractPlaybackScore(page, 'basic-two-hands.musicxml')
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    await setLoop(page, parts, 3, 3, session)
    await play(parts)
    await waitForLoopWraps(page, 2)
    await parts.pauseButton.click()
    const record = await requireLoopRecord(page)
    const expected = expectedCycleNotes(original, 3, 3)
    expect(playedCycleNotes(record, 0, 60 / FAST_BASE_BPM)).toEqual(expected)
    expect(playedCycleNotes(record, 1, 60 / FAST_BASE_BPM)).toEqual(expected)
  })

  test('繰り返し記号を含む範囲では，範囲内の小節を楽譜の順に 1 回ずつ進んで頭に戻る', async ({
    page,
  }) => {
    // 再生順は 0,1,2,3,1,2,4,5（3 が 1 番かっこ，4 が 2 番かっこ）．範囲 1〜4 は 1,2,3,4,1,2,3,4,… と進む
    const parts = await openPractice(page, 'repeat-with-volta.musicxml')
    const session = await openTouchSession(page)
    const original = await extractPlaybackScore(page, 'repeat-with-volta.musicxml')
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    await setLoop(page, parts, 1, 4, session)
    await recordPlaybackStates(page)
    await play(parts)
    await waitForLoopWraps(page, 2)
    await parts.pauseButton.click()

    const history = await playbackHistory(page)
    const visited = history.measures.slice(history.measures.indexOf('1'))
    expect(visited.slice(0, 9)).toEqual(['1', '2', '3', '4', '1', '2', '3', '4', '1'])

    const record = await requireLoopRecord(page)
    const secPerBeat = 60 / FAST_BASE_BPM
    const expected = expectedCycleNotes(original, 1, 4)
    expect(playedCycleNotes(record, 0, secPerBeat)).toEqual(expected)
    expect(playedCycleNotes(record, 1, secPerBeat)).toEqual(expected)
  })

  test('範囲の外からタイで続いてくる音は鳴らさず，範囲の外へ続く音は範囲の終わりで切る', async ({
    page,
  }) => {
    // ties.musicxml の小節 1: 左手 C3 は小節 0 からタイで続いてくる．右手 G4 は小節 2 へタイで続く
    const parts = await openPractice(page, 'ties.musicxml')
    const session = await openTouchSession(page)
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    await setLoop(page, parts, 1, 1, session)
    await play(parts)
    await waitForLoopWraps(page, 2)
    await parts.pauseButton.click()

    const record = await requireLoopRecord(page)
    const loopScore = scoreOf(record)
    const played = notesInCycle(record, 1).map((n) => n.midi)
    // C3（48）は鳴らない．E4（64）・G4（67）・G2（43）は鳴る
    expect([...played].sort((a, b) => a - b)).toEqual([43, 64, 67])
    const end = loopEndOf(loopScore)
    for (const note of loopScore.notes) {
      expect(note.time + note.duration).toBeLessThanOrEqual(end + 1e-6)
    }
  })

  test('範囲の外に再生位置があるときに再生を押すと，範囲の頭から始まる', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    const original = await extractPlaybackScore(page, 'basic-two-hands.musicxml')
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    await tapMeasure(page, session, parts.viewer, 3)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '3')
    await setLoop(page, parts, 1, 2, session)
    await recordPlaybackStates(page)
    await play(parts)
    await waitForLoopWraps(page, 1)
    await parts.pauseButton.click()

    const record = await requireLoopRecord(page)
    const start = record.starts[0]
    if (start === undefined) throw new Error('再生を始めた記録がありません')
    expect(start.startBeat).toBeCloseTo(0)
    const sourceStep = record.loopSourceStepIndices?.[start.stepIndex]
    if (sourceStep === undefined) throw new Error('ループ用の位置の対応がありません')
    const step = original.steps[sourceStep]
    expect(original.measures[step?.measureIndex ?? -1]?.sourceIndex).toBe(1)
    expect(step?.time).toBeCloseTo(
      original.measures[firstMeasureIndexOf(original, 1)]?.startTime ?? NaN,
    )
    // 画面の再生位置も，範囲の外（3）を経ずに範囲の頭（1）から進む
    const history = await playbackHistory(page)
    const afterStart = history.measures.slice(1)
    expect(afterStart[0]).toBe('1')
    expect(afterStart).not.toContain('3')
  })

  test('ループ中に停止を押すと，ループの頭に戻る', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    const original = await extractPlaybackScore(page, 'basic-two-hands.musicxml')
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    await setLoop(page, parts, 1, 2, session)
    await play(parts)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '2', { timeout: 10_000 })
    await parts.stopButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'stopped')
    await expect(parts.mode).toHaveAttribute('data-source-measure', '1')
    const step = original.steps[await stepIndexOf(parts)]
    expect(step?.time).toBeCloseTo(
      original.measures[firstMeasureIndexOf(original, 1)]?.startTime ?? NaN,
    )
    await expect(parts.viewer).toHaveAttribute('data-cursor-step', String(await stepIndexOf(parts)))
  })

  test('ループ中に止まっている間，範囲の外の小節のタップは無視し，範囲内の小節のタップではその頭に移る', async ({
    page,
  }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    const original = await extractPlaybackScore(page, 'basic-two-hands.musicxml')
    await setLoop(page, parts, 1, 2, session)

    await tapMeasure(page, session, parts.viewer, 2)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '2')
    const inRange = await stepIndexOf(parts)
    expect(original.steps[inRange]?.time).toBeCloseTo(
      original.measures[firstMeasureIndexOf(original, 2)]?.startTime ?? NaN,
    )

    await tapMeasure(page, session, parts.viewer, 3)
    await page.waitForTimeout(NO_CHANGE_WAIT_MS)
    expect(await stepIndexOf(parts)).toBe(inRange)
    await tapMeasure(page, session, parts.viewer, 0)
    await page.waitForTimeout(NO_CHANGE_WAIT_MS)
    expect(await stepIndexOf(parts)).toBe(inRange)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '2')
  })

  test('範囲内の途中の小節から再生すると，その小節から始まり，範囲の終わりで頭に戻る', async ({
    page,
  }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    await setLoop(page, parts, 1, 3, session)
    await tapMeasure(page, session, parts.viewer, 2)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '2')
    await recordPlaybackStates(page)
    await play(parts)
    await waitForLoopWraps(page, 1)
    await parts.pauseButton.click()
    const record = await requireLoopRecord(page)
    const loopScore = scoreOf(record)
    // ループ用の再生用データでは，楽譜上の 2 は範囲の頭（1）の 1 小節後
    expect(record.starts[0]?.startBeat).toBeCloseTo(loopScore.measures[1]?.startTime ?? NaN)
    const history = await playbackHistory(page)
    const firstOne = history.measures.indexOf('1')
    expect(history.measures.slice(0, firstOne)).toEqual(['2', '3'])
  })

  test('ループを解除して再生すると，範囲で戻らずに曲の最後まで再生される', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const session = await openTouchSession(page)
    const loop = loopParts(page)
    const original = await extractPlaybackScore(page, 'basic-two-hands.musicxml')
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    await setLoop(page, parts, 1, 2, session)
    await loop.loopButton.click()
    await expect(parts.mode).not.toHaveAttribute('data-loop-start', /.*/)
    await clearRecord(page)
    await play(parts)
    await waitUntilStopped(parts, 20_000)
    const record = await requireLoopRecord(page)
    expect(record.loopWraps).toHaveLength(0)
    expect(record.loopSourceStepIndices).toBeNull()
    expect(record.notes).toHaveLength(original.notes.length)
  })
})
