import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { PlaybackScore } from '../src/domain/playback-score.ts'
import { FAST_BASE_BPM, openFast, openWithoutCountIn } from './helpers/loop.ts'
import { extractPlaybackScore } from './helpers/notation.ts'
import {
  openPractice,
  outputLevelOf,
  readRecord,
  requireRecord,
  secondsBetween,
  startPlayback,
  stepIndexOf,
  viewerScrollOf,
} from './helpers/playback.ts'
import type { PlaybackRecord, PracticeParts } from './helpers/playback.ts'
import { noteTimeErrorsAt, waitForScrollToSettle } from './helpers/practice.ts'
import { boxOf, openTouchSession, swipe } from './helpers/touch.ts'

// 練習モードの再生とカーソル（SPEC_01「練習モード > 再生位置の表示と自動スクロール」「再生パネル」の優先度 A，
// SPEC_02「再生の仕組み」「再生エンジンと画面の関係」「ピアノ音源」「エラーの扱い」）を確かめる．
//
// - 再生パネルは，再生／一時停止・停止のボタンと data-* の値だけで確かめる（手・テンポ等の他の部品の有無や配置に依存しない）
// - 楽譜の上はタップしない（止まっている間のタップで再生位置が移るため）
// - 鳴らした音と時刻は，開発サーバーでだけ置かれる window.__scorePracticePlayback を読むだけにする
// - 音が実際に聞こえるか・カーソルと音が合って見えるかは，タブレット実機で人が確かめる
// - 再生は実時間で進むため，短い楽譜（no-tempo: 2 小節・約 4 秒）を主に使い，テストの数を絞る．
//   カウントそのものを確かめないテストはカウントを切り（openWithoutCountIn），
//   楽譜のテンポの値そのものを確かめないテストは基準テンポも上げる（openFast．時刻はその倍率で割って比べる）

/**
 * 鳴る時刻の許容の幅（秒）．
 * 記録の audioTime は Tone.js が音を予約した AudioContext の時刻で，テンポから計算した時刻との差は実測で 0（浮動小数の誤差のみ）
 * だった．tick（1 拍 = 480）への丸めで生じうる差は ♩= 60 でも 1 tick ≈ 2 ms のため，余裕を見て 5 ms とする．
 */
const NOTE_TIME_TOLERANCE_SEC = 0.005

/**
 * カーソルを動かした時刻（drawnAt）と，その位置の音が鳴る時刻（audioTime）の差の許容の幅（秒）．
 * カーソルは Tone.js の Draw で画面の描画（およそ 60 fps）に合わせて動くため，実測は数 ms．描画の 3 コマ分（約 50 ms）とする．
 */
const CURSOR_DRAW_TOLERANCE_SEC = 0.05

/** 音源の読み込みと再生の開始を待つ時間（ミリ秒．30 個の音源を読み込むため長めにする） */
const PLAYBACK_START_TIMEOUT_MS = 30_000

/** 「止まった後に新しい音が鳴らない」ことを見るために待つ時間（ミリ秒．♩= 100 の 1 拍 = 0.6 秒の 2 倍以上） */
const SILENCE_WAIT_MS = 1500

/** 出力が「鳴っていない」とみなす大きさ（0〜1．離した音が消えきった後の値） */
const SILENT_LEVEL = 0.001

/** 「表示範囲の上から 3 分の 1 あたり」とみなす幅（表示範囲の高さに対する割合．±5%） */
const ANCHOR_TOLERANCE_RATIO = 0.05

/** 拍数の比較で無視する誤差 */
const BEAT_EPSILON = 1e-6

/** 鳴らした音を [高さ, 手] にして並べる */
function pitchesOf(notes: PlaybackRecord['notes']): [number, string][] {
  return notes.map((note) => [note.midi, note.hand])
}

/** 楽譜の音を，鳴る位置の順（同じ位置は添字の順）に [高さ, 手] で並べる */
function scorePitchesInOrder(score: PlaybackScore): [number, string][] {
  return score.notes
    .map((note, index) => ({ note, index }))
    .sort((a, b) => a.note.time - b.note.time || a.index - b.index)
    .map(({ note }) => [note.midi, note.hand])
}

/** 鳴らした音を時刻の順に並べる（同じ時刻の音の順は仕様で決まっていないため，楽譜の音の添字の順にする） */
function sortedByTime(notes: PlaybackRecord['notes']): PlaybackRecord['notes'] {
  return [...notes].sort((a, b) => a.audioTime - b.audioTime || a.noteIndex - b.noteIndex)
}

/** 記録から予約している楽譜を取り出す．無ければテストを失敗させる */
function scoreOf(record: PlaybackRecord): PlaybackScore {
  if (record.score === null) throw new Error('予約している楽譜がありません')
  return record.score
}

/**
 * starts[startIndex] から始めた再生で鳴らした音について，鳴った時刻とテンポから計算した時刻の差（秒）を返す．
 * 計算した時刻 = 始めた時刻 + 始めた位置からその音の位置までを tempos で秒に直したもの．
 */
function noteTimeErrors(record: PlaybackRecord, startIndex = 0): number[] {
  const score = scoreOf(record)
  const start = record.starts[startIndex]
  if (start === undefined) throw new Error('再生を始めた記録がありません')
  const next = record.starts[startIndex + 1]
  return record.notes
    .filter(
      (n) => n.audioTime >= start.audioTime && (next === undefined || n.audioTime < next.audioTime),
    )
    .map((n) => {
      const note = score.notes[n.noteIndex]
      if (note === undefined) throw new Error(`記録の音の添字が範囲外です: ${n.noteIndex}`)
      return (
        n.audioTime - (start.audioTime + secondsBetween(score.tempos, start.startBeat, note.time))
      )
    })
}

/** openFast で開いた楽譜の，テンポの倍率（基準テンポ ÷ 楽譜の最初のテンポ） */
function fastFactorOf(record: PlaybackRecord): number {
  return FAST_BASE_BPM / (scoreOf(record).tempos[0]?.bpm ?? Number.NaN)
}

/** 時刻の差がすべて許容の幅に収まっていることを確かめる */
function expectWithinTolerance(errors: number[]): void {
  for (const error of errors) expect(Math.abs(error)).toBeLessThanOrEqual(NOTE_TIME_TOLERANCE_SEC)
}

/** 曲の最後まで再生して止まるまで待つ */
async function waitUntilEnd(parts: PracticeParts, timeoutMs: number): Promise<void> {
  await expect(parts.mode).toHaveAttribute('data-playback-state', 'stopped', {
    timeout: timeoutMs,
  })
}

/** 再生位置が minStep 以上に進むまで待つ */
async function waitForStep(parts: PracticeParts, minStep: number): Promise<void> {
  await expect.poll(() => stepIndexOf(parts), { timeout: 20_000 }).toBeGreaterThanOrEqual(minStep)
}

/** 鳴らした音の数 */
async function playedCountOf(page: Page): Promise<number> {
  return (await readRecord(page))?.notes.length ?? 0
}

/** 楽譜の上にマウスを置いて（タップはせずに）ホイールで下へスクロールする */
async function wheelDown(page: Page, parts: PracticeParts, deltaPx: number): Promise<void> {
  const box = await parts.viewer.boundingBox()
  if (box === null) throw new Error('楽譜が表示されていません')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, deltaPx)
}

test.describe('ピアノ音源', () => {
  test('同梱する 30 個のピアノ音源（A0〜C8 を短 3 度おき）が配信されている', async ({ page }) => {
    await page.goto('./')
    // 音名は ♯ を s と書く（SPEC_02「ピアノ音源」: ラ・ド・レ♯・ファ♯）
    const names: string[] = []
    for (const octave of [1, 2, 3, 4, 5, 6, 7]) {
      for (const pitchClass of ['C', 'Ds', 'Fs', 'A']) names.push(`${pitchClass}${octave}.mp3`)
    }
    names.push('A0.mp3', 'C8.mp3')
    expect(names).toHaveLength(30)
    for (const name of names) {
      const response = await page.request.get(`./audio/piano/${name}`)
      expect(response.ok(), name).toBe(true)
      expect((await response.body()).byteLength, name).toBeGreaterThan(0)
    }
  })
})

test.describe('再生と一時停止・停止', () => {
  test('最初に再生を押すと，音源を読み込む間は「読み込み中」になって押せず，読み込み後に再生が始まる', async ({
    page,
  }) => {
    // 読み込みを遅らせて，読み込み中の表示を確かめる
    await page.route('**/audio/piano/**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await route.continue()
    })
    const parts = await openPractice(page, 'no-tempo.musicxml')
    await parts.playButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'loading')
    await expect(parts.loadingButton).toBeDisabled()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing', {
      timeout: PLAYBACK_START_TIMEOUT_MS,
    })
    await expect(parts.pauseButton).toBeEnabled()
  })

  test('再生すると再生中になり，カーソルが進み，ピアノの音が出る', async ({ page }) => {
    const parts = await openWithoutCountIn(page, 'no-tempo.musicxml')
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'stopped')
    await startPlayback(parts)
    await expect(parts.panel).toHaveAttribute('data-playback-state', 'playing')
    await expect(parts.viewer).toHaveAttribute('data-cursor-step', /^\d+$/)
    await waitForStep(parts, 1)
    await expect.poll(() => outputLevelOf(page)).toBeGreaterThan(0)
  })

  test('最後まで再生すると，楽譜のすべての音を楽譜の順に鳴らし，止まって先頭に戻る', async ({
    page,
  }) => {
    const parts = await openFast(page, 'no-tempo.musicxml')
    await startPlayback(parts)
    await waitUntilEnd(parts, 15_000)
    await expect(parts.mode).toHaveAttribute('data-step-index', '0')
    await expect(parts.viewer).toHaveAttribute('data-cursor-step', '0')
    await expect(parts.playButton).toBeEnabled()

    const record = await requireRecord(page)
    // 予約していた楽譜は，楽譜表示から取り出した再生用データと同じもの
    const expectedScore = await extractPlaybackScore(page, 'no-tempo.musicxml')
    expect(record.score).toEqual(expectedScore)
    // すべての音を 1 度ずつ，楽譜の順（高さ・手）で鳴らした
    expect(record.notes.map((n) => n.noteIndex).sort((a, b) => a - b)).toEqual(
      expectedScore.notes.map((_, index) => index),
    )
    expect(pitchesOf(sortedByTime(record.notes))).toEqual(scorePitchesInOrder(expectedScore))
  })

  test('再生中に一時停止を押すと止まり，位置が進まず，新しい音も鳴らない', async ({ page }) => {
    const parts = await openWithoutCountIn(page, 'basic-two-hands.musicxml')
    await startPlayback(parts)
    await waitForStep(parts, 2)
    await parts.pauseButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'paused')
    await expect(parts.playButton).toBeEnabled()
    const pausedStep = await stepIndexOf(parts)
    const playedCount = await playedCountOf(page)

    await page.waitForTimeout(SILENCE_WAIT_MS)
    expect(await stepIndexOf(parts)).toBe(pausedStep)
    await expect(parts.viewer).toHaveAttribute('data-cursor-step', String(pausedStep))
    expect(await playedCountOf(page)).toBe(playedCount)
    expect(await outputLevelOf(page)).toBeLessThan(SILENT_LEVEL)
  })

  test('一時停止の後にもう一度再生を押すと，カーソルの位置から続きを再生する', async ({ page }) => {
    const parts = await openFast(page, 'basic-two-hands.musicxml')
    await startPlayback(parts)
    await waitForStep(parts, 3)
    await parts.pauseButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'paused')
    const pausedStep = await stepIndexOf(parts)

    await parts.playButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing')
    await waitUntilEnd(parts, 20_000)

    const record = await requireRecord(page)
    const score = scoreOf(record)
    expect(record.starts).toHaveLength(2)
    const resumed = record.starts[1]
    if (resumed === undefined) throw new Error('再開の記録がありません')
    expect(resumed.stepIndex).toBe(pausedStep)
    expect(resumed.startBeat).toBeCloseTo(score.steps[pausedStep]?.time ?? Number.NaN)
    // 再開後は，再開した位置以降の音だけを鳴らす
    const afterResume = record.notes.filter((n) => n.audioTime >= resumed.audioTime)
    const expectedIndexes = score.notes
      .map((note, index) => ({ note, index }))
      .filter(({ note }) => note.time >= resumed.startBeat - BEAT_EPSILON)
      .map(({ index }) => index)
    expect(afterResume.map((n) => n.noteIndex).sort((a, b) => a - b)).toEqual(expectedIndexes)
    // 再開後の音も，テンポ（基準テンポの倍率を掛けたもの）から計算した時刻に鳴る
    expectWithinTolerance(noteTimeErrorsAt(record, fastFactorOf(record), 1))
  })

  test('再生中に停止を押すと止まって先頭に戻り，新しい音が鳴らない', async ({ page }) => {
    const parts = await openWithoutCountIn(page, 'basic-two-hands.musicxml')
    await startPlayback(parts)
    await waitForStep(parts, 2)
    await parts.stopButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'stopped')
    await expect(parts.mode).toHaveAttribute('data-step-index', '0')
    await expect(parts.viewer).toHaveAttribute('data-cursor-step', '0')
    const playedCount = await playedCountOf(page)

    await page.waitForTimeout(SILENCE_WAIT_MS)
    expect(await playedCountOf(page)).toBe(playedCount)
    expect(await stepIndexOf(parts)).toBe(0)
    expect(await outputLevelOf(page)).toBeLessThan(SILENT_LEVEL)
  })

  test('一時停止中に停止を押すと先頭に戻り，次の再生は曲の頭から始まる', async ({ page }) => {
    const parts = await openWithoutCountIn(page, 'basic-two-hands.musicxml')
    await startPlayback(parts)
    await waitForStep(parts, 2)
    await parts.pauseButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'paused')
    await parts.stopButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'stopped')
    await expect(parts.mode).toHaveAttribute('data-step-index', '0')

    await parts.playButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing')
    const latest = (await requireRecord(page)).starts.at(-1)
    expect(latest?.startBeat).toBeCloseTo(0)
    expect(latest?.stepIndex).toBe(0)
  })
})

test.describe('鳴る時刻', () => {
  test('各音とカーソルは，曲のテンポ（書かれていなければ ♩= 120）から計算した時刻に鳴る・動く', async ({
    page,
  }) => {
    const parts = await openWithoutCountIn(page, 'no-tempo.musicxml')
    await startPlayback(parts)
    await waitUntilEnd(parts, 15_000)
    const record = await requireRecord(page)
    const score = scoreOf(record)
    expect(score.tempos).toEqual([{ time: 0, bpm: 120 }])
    const errors = noteTimeErrors(record)
    expect(errors).toHaveLength(score.notes.length)
    expectWithinTolerance(errors)

    // カーソルは steps の順に 1 つずつ，その位置の音が鳴る時刻に動く
    const start = record.starts[0]
    if (start === undefined) throw new Error('再生を始めた記録がありません')
    expect(record.steps.map((s) => s.stepIndex)).toEqual(score.steps.map((_, index) => index))
    for (const step of record.steps) {
      const stepTime = score.steps[step.stepIndex]?.time ?? Number.NaN
      const expected = start.audioTime + secondsBetween(score.tempos, 0, stepTime)
      expect(Math.abs(step.audioTime - expected)).toBeLessThanOrEqual(NOTE_TIME_TOLERANCE_SEC)
      expect(Math.abs(step.drawnAt - step.audioTime)).toBeLessThanOrEqual(CURSOR_DRAW_TOLERANCE_SEC)
    }
  })

  test('曲の途中でテンポが変わる楽譜でも，各部分のテンポから計算した時刻に鳴る', async ({
    page,
  }) => {
    const parts = await openWithoutCountIn(page, 'time-and-tempo-change.musicxml')
    await startPlayback(parts)
    await waitUntilEnd(parts, 30_000)
    const record = await requireRecord(page)
    const score = scoreOf(record)
    // テストの前提: 120 → 100 → 80 → 60 の 4 つのテンポを持つ楽譜
    expect(score.tempos.map((t) => t.bpm)).toEqual([120, 100, 80, 60])
    const errors = noteTimeErrors(record)
    expect(errors).toHaveLength(score.notes.length)
    expectWithinTolerance(errors)
  })

  test('繰り返し記号のある楽譜は，展開した順に小節を再生し，各音が計算した時刻に鳴る', async ({
    page,
  }) => {
    const parts = await openFast(page, 'repeat-with-volta.musicxml')
    await startPlayback(parts)
    await waitUntilEnd(parts, 40_000)
    const record = await requireRecord(page)
    const score = scoreOf(record)
    // カーソルが通った小節（楽譜上の番号）が，繰り返しと 1 番・2 番かっこを展開した順になる
    const visited: number[] = []
    for (const step of record.steps) {
      const measureIndex = score.steps[step.stepIndex]?.measureIndex ?? -1
      const sourceIndex = score.measures[measureIndex]?.sourceIndex ?? -1
      if (visited.at(-1) !== sourceIndex) visited.push(sourceIndex)
    }
    expect(visited).toEqual([0, 1, 2, 3, 1, 2, 4, 5])
    const errors = noteTimeErrorsAt(record, fastFactorOf(record))
    expect(errors).toHaveLength(score.notes.length)
    expectWithinTolerance(errors)
  })
})

test.describe('自動スクロール', () => {
  test('カーソルが下の段に移ると，その段が表示範囲の上から 3 分の 1 あたりに来るようスクロールする', async ({
    page,
  }) => {
    const parts = await openWithoutCountIn(page, 'long-score.musicxml')
    expect((await viewerScrollOf(parts.viewer)).scrollTop).toBe(0)
    await startPlayback(parts)
    await expect(parts.mode).toHaveAttribute('data-following', 'true')
    // 段の上端が表示範囲の 3 分の 1 より下にある段に移ると，最初の自動スクロールが起きる
    await expect
      .poll(async () => (await viewerScrollOf(parts.viewer)).scrollTop, { timeout: 30_000 })
      .toBeGreaterThan(0)
    // なめらかなスクロールが止まるまで待つ
    await expect
      .poll(
        async () => {
          const before = (await viewerScrollOf(parts.viewer)).scrollTop
          await page.waitForTimeout(200)
          return (await viewerScrollOf(parts.viewer)).scrollTop - before
        },
        { timeout: 5_000 },
      )
      .toBe(0)
    const scroll = await viewerScrollOf(parts.viewer)
    expect(scroll.cursorTop).not.toBeNull()
    expect(Math.abs((scroll.cursorTop ?? 0) / scroll.clientHeight - 1 / 3)).toBeLessThanOrEqual(
      ANCHOR_TOLERANCE_RATIO,
    )
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing')
  })

  test('再生中に手でスクロールすると自動スクロールが止まり，「再生位置へ」で再生位置に戻って再開する', async ({
    page,
  }) => {
    const parts = await openWithoutCountIn(page, 'long-score.musicxml')
    await expect(parts.followButton).toBeHidden()
    await startPlayback(parts)
    await expect(parts.mode).toHaveAttribute('data-following', 'true')

    await wheelDown(page, parts, 3000)
    await expect(parts.mode).toHaveAttribute('data-following', 'false')
    await expect(parts.followButton).toBeVisible()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing')
    // 手で動かした位置のまま（再生位置のある最初の段は表示範囲の上の外）
    await expect
      .poll(async () => (await viewerScrollOf(parts.viewer)).cursorTop ?? 0)
      .toBeLessThan(0)

    await parts.followButton.click()
    await expect(parts.mode).toHaveAttribute('data-following', 'true')
    await expect(parts.followButton).toBeHidden()
    // 再生位置（カーソル）が表示範囲に入るところまで戻る
    await expect
      .poll(async () => {
        const s = await viewerScrollOf(parts.viewer)
        if (s.cursorTop === null || s.cursorHeight === null) return false
        return s.cursorTop >= 0 && s.cursorTop + s.cursorHeight <= s.clientHeight
      })
      .toBe(true)
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing')
  })

  test('自動スクロールで動いている途中に指でスクロールすると，自動スクロールが止まり，指を離した後も止まったままになる', async ({
    page,
  }) => {
    const parts = await openWithoutCountIn(page, 'long-score.musicxml')
    const session = await openTouchSession(page)
    const viewerBox = await boxOf(parts.viewer)
    const from = { x: viewerBox.x + viewerBox.width / 2, y: viewerBox.y + viewerBox.height / 2 }
    await startPlayback(parts)
    await wheelDown(page, parts, 3000)
    await expect(parts.mode).toHaveAttribute('data-following', 'false')
    await waitForScrollToSettle(page, parts.viewer)
    const scrollTopOf = async () => (await viewerScrollOf(parts.viewer)).scrollTop
    const before = await scrollTopOf()

    // 「再生位置へ」で始まる長い自動スクロールが動き出したら，すぐ指で動かす
    await parts.followButton.click()
    await expect(parts.mode).toHaveAttribute('data-following', 'true')
    await expect.poll(scrollTopOf, { intervals: [20] }).toBeLessThan(before)
    await swipe(session, from, { x: from.x, y: from.y - 300 })
    await waitForScrollToSettle(page, parts.viewer)
    await expect(parts.mode).toHaveAttribute('data-following', 'false')
    await expect(parts.followButton).toBeVisible()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing')
  })

  test('止まっている間に手でスクロールしても，自動スクロールは止まらず「再生位置へ」も出ない', async ({
    page,
  }) => {
    const parts = await openPractice(page, 'long-score.musicxml')
    await wheelDown(page, parts, 2000)
    await expect.poll(async () => (await viewerScrollOf(parts.viewer)).scrollTop).toBeGreaterThan(0)
    await page.waitForTimeout(300)
    await expect(parts.followButton).toBeHidden()
    await expect(parts.mode).toHaveAttribute('data-following', 'true')
  })
})

test.describe('音源が読み込めないとき', () => {
  test('再生パネルにメッセージを出して楽譜の表示は続き，通信が戻れば再生ボタンで再生できる', async ({
    page,
  }) => {
    await page.route('**/audio/piano/**', (route) => route.abort())
    const parts = await openPractice(page, 'no-tempo.musicxml')
    await parts.playButton.click()
    const alert = parts.panel.getByRole('alert')
    await expect(alert).toBeVisible({ timeout: PLAYBACK_START_TIMEOUT_MS })
    await expect(alert).not.toHaveText('')
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'stopped')
    // 楽譜の表示は続く
    await expect(parts.mode).toHaveAttribute('data-status', 'loaded')
    await expect(parts.viewer.locator('svg').first()).toBeVisible()
    await expect(parts.playButton).toBeEnabled()

    await page.unroute('**/audio/piano/**')
    await parts.playButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing', {
      timeout: PLAYBACK_START_TIMEOUT_MS,
    })
    await expect(alert).toBeHidden()
  })
})

test.describe('楽譜画面を離れるとき', () => {
  test('再生中に「戻る」でホーム画面に戻ると，音が止まり，その後に新しい音が鳴らない', async ({
    page,
  }) => {
    const parts = await openWithoutCountIn(page, 'basic-two-hands.musicxml')
    await startPlayback(parts)
    await waitForStep(parts, 1)
    await page.getByRole('button', { name: '戻る' }).click()
    await expect(page.getByTestId('home-screen')).toBeVisible()
    await expect(page.getByRole('button', { name: '楽譜を追加', exact: true })).toBeVisible()
    await expect(parts.mode).toHaveCount(0)
    const playedCount = await playedCountOf(page)

    await page.waitForTimeout(SILENCE_WAIT_MS)
    expect(await playedCountOf(page)).toBe(playedCount)
    expect(await outputLevelOf(page)).toBeLessThan(SILENT_LEVEL)
  })
})

test.describe('画面の向き', () => {
  test('一時停止中に画面の向きを変えて楽譜を描き直しても，カーソルの位置が保たれる', async ({
    page,
  }) => {
    const parts = await openWithoutCountIn(page, 'basic-two-hands.musicxml')
    await startPlayback(parts)
    await waitForStep(parts, 3)
    await parts.pauseButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'paused')
    const pausedStep = await stepIndexOf(parts)
    const renderCount = Number(await parts.viewer.getAttribute('data-render-count'))

    // 横向き（タブレットを横に置いたとき）にする
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect
      .poll(async () => Number(await parts.viewer.getAttribute('data-render-count')))
      .toBeGreaterThan(renderCount)
    await expect(parts.viewer).toHaveAttribute('data-cursor-step', String(pausedStep))
    await expect(parts.mode).toHaveAttribute('data-step-index', String(pausedStep))
    await expect.poll(async () => (await viewerScrollOf(parts.viewer)).cursorTop).not.toBeNull()
  })
})
