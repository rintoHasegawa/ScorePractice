import { expect, test } from '@playwright/test'
import type { CDPSession, Locator, Page } from '@playwright/test'
import { keyboardRangeOf } from '../src/domain/piano-keyboard.ts'
import {
  FALL_SPEED_PX_PER_SECOND,
  ROLL_FALL_SPEED_PX_PER_SECOND,
  isNoteSoundingAt,
} from '../src/domain/piano-roll.ts'
import type { PianoRollFrame, RollFallSpeed } from '../src/domain/piano-roll.ts'
import type { PlaybackScore } from '../src/domain/playback-score.ts'
import {
  addFiles,
  backToHome,
  expectHomeScreen,
  fixtureAs,
  openFromList,
} from './helpers/library.ts'
import { configure, loopParts, requireLoopRecord, setLoop } from './helpers/loop.ts'
import { extractPlaybackScore, waitForNotation } from './helpers/notation.ts'
import { openPractice, practiceParts, requireRecord, viewerScrollOf } from './helpers/playback.ts'
import type { PracticeParts } from './helpers/playback.ts'
import {
  PLAYING_TIMEOUT_MS,
  play,
  scoreOf,
  settingsParts,
  tapMeasure,
  waitForScrollToSettle,
  waitForStep,
  waitUntilPlaying,
} from './helpers/practice.ts'
import { boxOf, openTouchSession } from './helpers/touch.ts'
import type { TouchPoint } from './helpers/touch.ts'

// 練習モードの表示の切り替えと落ちる音符の表示（SPEC_01「練習モードの表示の切り替え」「落ちる音符の表示」「指・ホイールでの位置の移動」，
// SPEC_02「落ちる音符の表示（練習モード）」）を確かめる．
// - 表示は設定画面の「表示」で 楽譜（既定）／落ちる音符／半々 から選ぶ．曲ごとに保存し，開き直し・再読み込みで戻る
// - 表示を切り替えても，再生・再生位置・ループは変わらない
// - 再生中は帯が再生の時計に合わせて動き，鳴っている音の鍵に色が付く．テンポの割合で落ちる速さが変わる
// - 指の上下のドラッグで再生位置が動き，離すと小節の頭に吸い付く．再生中・カウント中は，6 px 動いたら一時停止してから動く
// - ホイールでも同じように動く（上へ回すと先へ）．少しだけ回しても，回した向きの隣の小節の頭までは進む
// - 描いた内容は，開発サーバーでだけ置かれる window.__scorePracticePianoRoll.snapshot() で読む（色や形は確かめない）
// - 鳴らした音は window.__scorePracticePlayback の記録で確かめる
// - 落ちる速さは設定画面で 速い／標準（既定）／ゆっくり／とてもゆっくり から選び，縦の縮尺が変わる．アプリ全体の設定として端末ごとに保存する

// PianoRoll.tsx は import.meta.env（Vite の型）を使うため e2e の型チェックに読み込めず，ここで同じ形を宣言する
declare global {
  interface Window {
    __scorePracticePianoRoll?: { snapshot: () => PianoRollFrame | null }
  }
}

/** 両手の小さな楽譜（4/4・4 小節・♩= 100） */
const BASIC_XML = 'basic-two-hands.musicxml'

/** 途中でテンポが変わる楽譜（♩= 120 → 100 → 80 → … → 60） */
const TEMPO_CHANGE_XML = 'time-and-tempo-change.musicxml'

/** ♩= 120 の曲の縦の縮尺（300 × 60 ÷ 120 = 150 px/拍．long-score・time-and-tempo-change の最初のテンポ） */
const PX_PER_BEAT_AT_120 = 150

/** 長い楽譜（4/4・120 小節・♩= 120．再生を続けたまま操作するときに使う） */
const LONG_XML = 'long-score.musicxml'

/** long-score のテンポ（♩/分） */
const LONG_BPM = 120

/** 落ちる速さ（拍/秒）の許容の割合 */
const RATE_TOLERANCE = 0.12

/** 拍数の許容の幅（再生中の位置を，画面の書き換えの間隔をはさんで読むときの幅） */
const LIVE_BEAT_TOLERANCE = 0.2

/** 位置の比べる細かさ（data-position-beats は小数第 3 位まで） */
const POSITION_DIGITS = 3

/** 「変わらない」ことを見るために待つ時間（ミリ秒） */
const NO_CHANGE_WAIT_MS = 500

/** 設定を変えてから，書き込みが済んだとみなすまで待つ時間（ミリ秒．settings-persistence.spec.ts と同じ） */
const SAVE_SETTLE_MS = 1000

/** 時間を短くするための基準テンポ（上限） */
const FAST_BASE_BPM = 300

/** 指の移動を何段階に分けて送るか */
const DRAG_MOVE_STEPS = 8

/** 指を離す前に待つ時間（ミリ秒．最後の移動が届いてから離す） */
const DRAG_RELEASE_WAIT_MS = 50

/** 位置が動き始める量（6 px）を少し超える，指の動き（px） */
const DRAG_BEGIN_PX = 10

/** ホイールの 1 目盛りの量（px） */
const WHEEL_NOTCH_PX = 100

/** 縦向き・横向きの画面の大きさ */
const PORTRAIT = { width: 800, height: 1280 }
const LANDSCAPE = { width: 1280, height: 800 }

type ViewName = 'score' | 'roll' | 'split'

/** 表示の種類と，設定画面のボタンの名前 */
const VIEW_LABELS: Readonly<Record<ViewName, string>> = {
  score: '楽譜',
  roll: '落ちる音符',
  split: '半々',
}

/** 落ちる音符の部品 */
interface RollParts {
  roll: Locator
  canvas: Locator
}

/** 落ちる音符の部品を取り出す */
function rollParts(page: Page): RollParts {
  return {
    roll: page.getByTestId('piano-roll'),
    canvas: page.getByTestId('piano-roll-canvas'),
  }
}

/** 設定画面の「表示」のボタン */
function viewButton(page: Page, view: ViewName): Locator {
  return page
    .getByRole('dialog')
    .getByRole('button', { name: `表示 ${VIEW_LABELS[view]}`, exact: true })
}

/** 設定画面を開いて表示を選び，閉じる */
async function selectView(page: Page, parts: PracticeParts, view: ViewName): Promise<void> {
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

/** 最後に描いた内容．まだ描いていなければテストを失敗させる */
async function snapshotOf(page: Page): Promise<PianoRollFrame> {
  const frame = await page.evaluate(() => window.__scorePracticePianoRoll?.snapshot() ?? null)
  if (frame === null) throw new Error('落ちる音符の表示がまだ描かれていません')
  return frame
}

/** 最後に描いた内容が条件を満たすまで待つ */
async function waitForFrame(page: Page, predicate: (frame: PianoRollFrame) => boolean) {
  await expect
    .poll(async () => {
      const frame = await page.evaluate(() => window.__scorePracticePianoRoll?.snapshot() ?? null)
      return frame !== null && predicate(frame)
    })
    .toBe(true)
}

/** data-position-beats の値 */
async function positionOf(roll: Locator): Promise<number> {
  return Number(await roll.getAttribute('data-position-beats'))
}

/** 拍数を data-position-beats の書き方にする */
function positionText(beats: number): string {
  return beats.toFixed(POSITION_DIGITS)
}

/** 再生中の位置を，ページの中で一定の間隔で読む（描いた時刻と位置） */
async function samplePositions(
  page: Page,
  durationMs: number,
): Promise<{ timeMs: number; beats: number }[]> {
  return page.evaluate(async (durationMs) => {
    const samples: { timeMs: number; beats: number }[] = []
    const end = performance.now() + durationMs
    while (performance.now() < end) {
      const frame = window.__scorePracticePianoRoll?.snapshot()
      if (frame !== null && frame !== undefined) {
        samples.push({ timeMs: performance.now(), beats: frame.positionBeats })
      }
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    return samples
  }, durationMs)
}

/** 読んだ位置から，進む速さ（拍/秒）を求める（最初と最後の差） */
function rateOf(samples: readonly { timeMs: number; beats: number }[]): number {
  const first = samples[0]
  const last = samples.at(-1)
  if (first === undefined || last === undefined || last.timeMs <= first.timeMs) {
    throw new Error('位置を読めていません')
  }
  return (last.beats - first.beats) / ((last.timeMs - first.timeMs) / 1000)
}

/** 速さが期待の値に近いことを確かめる */
function expectRateNear(actual: number, expected: number): void {
  expect(actual).toBeGreaterThan(expected * (1 - RATE_TOLERANCE))
  expect(actual).toBeLessThan(expected * (1 + RATE_TOLERANCE))
}

/** 落ちる音符の領域の中の点（左右の中央．上端からの割合 ratio の高さ） */
async function rollPoint(roll: Locator, ratio: number): Promise<TouchPoint> {
  const box = await boxOf(roll)
  return { x: box.x + box.width / 2, y: box.y + box.height * ratio }
}

/** 指を置く */
async function touchStart(session: CDPSession, point: TouchPoint): Promise<void> {
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: point.x, y: point.y, id: 1 }],
  })
}

/** 置いた指を動かす（1 段階） */
async function touchMove(session: CDPSession, point: TouchPoint): Promise<void> {
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: point.x, y: point.y, id: 1 }],
  })
}

/** 指を from に置いて to まで動かす（まだ離さない） */
async function touchAndMove(session: CDPSession, from: TouchPoint, to: TouchPoint): Promise<void> {
  await touchStart(session, from)
  for (let step = 1; step <= DRAG_MOVE_STEPS; step++) {
    const t = step / DRAG_MOVE_STEPS
    await touchMove(session, { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t })
  }
}

/** 指を離す */
async function release(page: Page, session: CDPSession): Promise<void> {
  await page.waitForTimeout(DRAG_RELEASE_WAIT_MS)
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

/** 指を from から to まで動かして離す */
async function drag(
  page: Page,
  session: CDPSession,
  from: TouchPoint,
  to: TouchPoint,
): Promise<void> {
  await touchAndMove(session, from, to)
  await release(page, session)
}

/** マウスを落ちる音符の領域に置き，ホイールを deltaY（px．上へ回すと負）だけ回す */
async function wheelOver(page: Page, roll: Locator, deltaY: number): Promise<void> {
  const point = await rollPoint(roll, 0.4)
  await page.mouse.move(point.x, point.y)
  await page.mouse.wheel(0, deltaY)
}

/** 長い楽譜を落ちる音符の表示で開き，カウントなしで再生して，少し進むまで待つ */
async function playLong(page: Page): Promise<PracticeParts> {
  const parts = await openPractice(page, LONG_XML)
  await configure(page, { isCountInEnabled: false })
  await selectView(page, parts, 'roll')
  await play(parts)
  await waitForStep(parts, 4)
  return parts
}

/** 楽譜の，その小節（再生順の添字）で最初にカーソルが止まる位置（steps の添字） */
function firstStepOfMeasure(score: PlaybackScore, measureIndex: number): number {
  const index = score.steps.findIndex((step) => step.measureIndex === measureIndex)
  if (index < 0) throw new Error(`小節 ${measureIndex} に止まる位置がありません`)
  return index
}

/** その位置で鳴っている音の高さ（小さい順．重複なし） */
function soundingMidisAt(score: PlaybackScore, beats: number): number[] {
  const midis = new Set(
    score.notes.filter((note) => isNoteSoundingAt(note, beats)).map((note) => note.midi),
  )
  return [...midis].sort((a, b) => a - b)
}

/** 練習モードの再生状態が state であることを確かめる */
async function expectState(parts: PracticeParts, state: string): Promise<void> {
  await expect(parts.mode).toHaveAttribute('data-playback-state', state)
}

/** 落ちる音符の領域の data-active-midis（色が付いた鍵）の移り変わりを記録し始める */
async function recordActiveMidis(page: Page): Promise<void> {
  await page.evaluate(() => {
    const roll = document.querySelector('[data-testid="piano-roll"]')
    if (roll === null) throw new Error('落ちる音符の領域がありません')
    const seen = new Set<string>()
    const collect = () => {
      for (const midi of (roll.getAttribute('data-active-midis') ?? '').split(',')) {
        if (midi !== '') seen.add(midi)
      }
    }
    new MutationObserver(collect).observe(roll, { attributes: true })
    ;(window as unknown as { __activeMidis: Set<string> }).__activeMidis = seen
  })
}

/** recordActiveMidis で記録した，色が付いた鍵の高さ（重なりなし・低い順） */
async function activeMidisSeen(page: Page): Promise<number[]> {
  return page.evaluate(() =>
    [...(window as unknown as { __activeMidis: Set<string> }).__activeMidis]
      .map(Number)
      .sort((a, b) => a - b),
  )
}

/** 再生中にカーソル（音と同じ時刻に動く）が動いたときの，落ちる音符の位置を記録し始める */
async function recordStepPairs(page: Page): Promise<void> {
  await page.evaluate(() => {
    const mode = document.querySelector('[data-testid="practice-mode"]')
    if (mode === null) throw new Error('練習モードがありません')
    const pairs: { stepIndex: number; beats: number }[] = []
    new MutationObserver(() => {
      if (mode.getAttribute('data-playback-state') !== 'playing') return
      const frame = window.__scorePracticePianoRoll?.snapshot()
      if (frame === null || frame === undefined) return
      pairs.push({
        stepIndex: Number(mode.getAttribute('data-step-index')),
        beats: frame.positionBeats,
      })
    }).observe(mode, { attributes: true, attributeFilter: ['data-step-index'] })
    ;(window as unknown as { __stepPairs: typeof pairs }).__stepPairs = pairs
  })
}

/** recordStepPairs で記録した，カーソルの位置と落ちる音符の位置（拍）の組 */
async function stepPairsOf(page: Page): Promise<{ stepIndex: number; beats: number }[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __stepPairs: { stepIndex: number; beats: number }[] }).__stepPairs,
  )
}

test.describe('表示の切り替え', () => {
  test('開いたときは楽譜の表示で，落ちる音符の領域は無い', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await expect(parts.mode).toHaveAttribute('data-view', 'score')
    await expect(parts.viewer).toBeVisible()
    await expect(rollParts(page).roll).toHaveCount(0)
  })

  test('設定画面の「表示」は，開いたときは「楽譜」が選ばれている', async ({ page }) => {
    await openPractice(page, BASIC_XML)
    const s = settingsParts(page)
    await s.openSettingsButton.click()
    await expect(s.dialog.getByTestId('practice-view-setting')).toHaveAttribute(
      'data-view',
      'score',
    )
    await expect(viewButton(page, 'score')).toHaveAttribute('aria-pressed', 'true')
    await expect(viewButton(page, 'roll')).toHaveAttribute('aria-pressed', 'false')
    await expect(viewButton(page, 'split')).toHaveAttribute('aria-pressed', 'false')
  })

  test('「落ちる音符」を選ぶと，落ちる音符だけが見え，楽譜は見えない', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    const { roll, canvas } = rollParts(page)
    await expect(roll).toBeVisible()
    await expect(canvas).toBeVisible()
    await expect(parts.viewer).toBeHidden()
  })

  test('「半々」を選ぶと，上に楽譜・下に落ちる音符が同じ高さで並ぶ', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'split')
    const { roll } = rollParts(page)
    await expect(roll).toBeVisible()
    await expect(parts.viewer).toBeVisible()
    const viewerBox = await boxOf(parts.viewer)
    const rollBox = await boxOf(roll)
    expect(viewerBox.y + viewerBox.height).toBeLessThanOrEqual(rollBox.y + 1)
    // 境目の線（2 px）の分を許す
    expect(Math.abs(viewerBox.height - rollBox.height)).toBeLessThanOrEqual(4)
  })

  test('「楽譜」に戻すと，落ちる音符の領域が無くなり，楽譜が見える', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    await selectView(page, parts, 'score')
    await expect(rollParts(page).roll).toHaveCount(0)
    await expect(parts.viewer).toBeVisible()
  })

  test('鍵盤の範囲は，曲で使う音域から決めた範囲になる', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    const score = await extractPlaybackScore(page, BASIC_XML)
    const expected = keyboardRangeOf(score.notes.map((note) => note.midi))
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    await expect(roll).toHaveAttribute('data-lowest-midi', String(expected.lowestMidi))
    await expect(roll).toHaveAttribute('data-highest-midi', String(expected.highestMidi))
  })

  test('止まっている間も，曲の頭で鳴り始める音の鍵に色が付く', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    const score = await extractPlaybackScore(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    await expect(rollParts(page).roll).toHaveAttribute(
      'data-active-midis',
      soundingMidisAt(score, 0).join(','),
    )
    await expect(rollParts(page).roll).toHaveAttribute('data-position-beats', positionText(0))
  })

  test('再生中に表示を切り替えても再生は止まらず，位置が進み続ける', async ({ page }) => {
    const parts = await openPractice(page, LONG_XML)
    await configure(page, { isCountInEnabled: false })
    await play(parts)
    for (const view of ['roll', 'split', 'score', 'split'] as const) {
      await selectView(page, parts, view)
      await expectState(parts, 'playing')
    }
    const { roll } = rollParts(page)
    const before = await positionOf(roll)
    await page.waitForTimeout(NO_CHANGE_WAIT_MS)
    await expectState(parts, 'playing')
    expect(await positionOf(roll)).toBeGreaterThan(before)
    // 再生を始め直していない（途中で止まって頭から鳴り直していない）
    expect((await requireRecord(page)).starts).toHaveLength(1)
  })

  test('表示を切り替えても，止まっている再生位置は変わらない', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    const session = await openTouchSession(page)
    await tapMeasure(page, session, parts.viewer, 2)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '2')
    const stepIndex = await parts.mode.getAttribute('data-step-index')
    await selectView(page, parts, 'roll')
    await expect(parts.mode).toHaveAttribute('data-step-index', stepIndex ?? '')
    await expect(rollParts(page).roll).toHaveAttribute('data-position-beats', positionText(8))
    await selectView(page, parts, 'split')
    await expect(parts.mode).toHaveAttribute('data-step-index', stepIndex ?? '')
  })
})

test.describe('再生中の落ちる音符', () => {
  test('再生すると位置が楽譜のテンポの速さで進む', async ({ page }) => {
    const parts = await openPractice(page, LONG_XML)
    await configure(page, { isCountInEnabled: false })
    await selectView(page, parts, 'roll')
    await play(parts)
    const samples = await samplePositions(page, 2000)
    expectRateNear(rateOf(samples), LONG_BPM / 60)
  })

  test('再生中は data-position-beats も進む', async ({ page }) => {
    const parts = await openPractice(page, LONG_XML)
    await configure(page, { isCountInEnabled: false })
    await selectView(page, parts, 'roll')
    await play(parts)
    const { roll } = rollParts(page)
    await expect.poll(() => positionOf(roll)).toBeGreaterThan(1)
  })

  test('テンポを 50% にすると，進む速さが半分になる', async ({ page }) => {
    const parts = await openPractice(page, LONG_XML)
    await configure(page, { isCountInEnabled: false })
    await selectView(page, parts, 'roll')
    const s = settingsParts(page)
    for (let i = 0; i < 10; i++) await s.slowerButton.click()
    await expect(parts.mode).toHaveAttribute('data-tempo-rate', '0.5')
    await play(parts)
    const samples = await samplePositions(page, 2000)
    expectRateNear(rateOf(samples), (LONG_BPM / 60) * 0.5)
  })

  test('縦の縮尺はテンポの割合を変えても変わらない', async ({ page }) => {
    const parts = await openPractice(page, LONG_XML)
    await selectView(page, parts, 'roll')
    const before = (await snapshotOf(page)).pxPerBeat
    const s = settingsParts(page)
    for (let i = 0; i < 10; i++) await s.slowerButton.click()
    await expect(parts.mode).toHaveAttribute('data-tempo-rate', '0.5')
    expect((await snapshotOf(page)).pxPerBeat).toBeCloseTo(before)
  })

  test('縦の縮尺は，基準テンポで 1 秒あたり 300 px 落ちる値になる（♩= 120 なら 150 px/拍）', async ({
    page,
  }) => {
    const parts = await openPractice(page, LONG_XML)
    await selectView(page, parts, 'roll')
    expect((await snapshotOf(page)).pxPerBeat).toBeCloseTo(PX_PER_BEAT_AT_120)
  })

  test('基準テンポを設定で変えると，縦の縮尺も変わる', async ({ page }) => {
    const parts = await openPractice(page, LONG_XML)
    await configure(page, { baseBpm: FAST_BASE_BPM })
    await selectView(page, parts, 'roll')
    await waitForFrame(
      page,
      (frame) => Math.abs(frame.pxPerBeat - (FALL_SPEED_PX_PER_SECOND * 60) / FAST_BASE_BPM) < 1e-6,
    )
  })

  test('「半々」でも，縦の縮尺は「落ちる音符」だけの表示と同じ', async ({ page }) => {
    const parts = await openPractice(page, LONG_XML)
    await selectView(page, parts, 'roll')
    const roll = await snapshotOf(page)
    await selectView(page, parts, 'split')
    await waitForFrame(page, (frame) => frame.heightPx < roll.heightPx)
    expect((await snapshotOf(page)).pxPerBeat).toBeCloseTo(roll.pxPerBeat)
  })

  test('途中でテンポが変わる曲は，曲の最初のテンポで縮尺を決める', async ({ page }) => {
    const parts = await openPractice(page, TEMPO_CHANGE_XML)
    await selectView(page, parts, 'roll')
    expect((await snapshotOf(page)).pxPerBeat).toBeCloseTo(PX_PER_BEAT_AT_120)
  })

  test('鳴っている鍵は，予約された楽譜でその位置に鳴っている音と同じ', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await configure(page, { isCountInEnabled: false })
    await selectView(page, parts, 'roll')
    await play(parts)
    const score = scoreOf(await requireRecord(page))
    for (let i = 0; i < 8; i++) {
      const frame = await snapshotOf(page)
      expect(frame.activeMidis).toEqual(soundingMidisAt(score, frame.positionBeats))
      await page.waitForTimeout(300)
    }
  })

  test('最後まで再生する間に色が付いた鍵は，鳴らした音の高さと同じ', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    // 鳴った音の組だけを比べる（時刻は見ない）ため，基準テンポを上げて最後まで早く進める
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    await selectView(page, parts, 'roll')
    await recordActiveMidis(page)
    await play(parts)
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'stopped', {
      timeout: 30_000,
    })
    const record = await requireRecord(page)
    const played = [...new Set(record.notes.map((n) => n.midi))].sort((a, b) => a - b)
    const seen = await activeMidisSeen(page)
    expect(played.length).toBeGreaterThan(0)
    expect(seen).toEqual(played)
  })

  test('カーソルが次の位置に移ったときの帯の位置は，その位置の拍数に合う', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await configure(page, { isCountInEnabled: false })
    await selectView(page, parts, 'split')
    await recordStepPairs(page)
    await play(parts)
    await waitForStep(parts, 6)
    const score = scoreOf(await requireRecord(page))
    const pairs = await stepPairsOf(page)
    const moved = pairs.filter((pair) => pair.stepIndex > 0)
    expect(moved.length).toBeGreaterThan(2)
    for (const pair of moved) {
      const time = score.steps[pair.stepIndex]?.time ?? Number.NaN
      expect(Math.abs(pair.beats - time)).toBeLessThanOrEqual(LIVE_BEAT_TOLERANCE)
    }
  })

  test('帯の横の位置は，同じ高さの鍵の中に収まる', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    const frame = await snapshotOf(page)
    expect(frame.bars.length).toBeGreaterThan(0)
    for (const bar of frame.bars) {
      const key = frame.keys.find((k) => k.midi === bar.midi)
      expect(key).toBeDefined()
      if (key === undefined) continue
      expect(bar.leftPx).toBeGreaterThanOrEqual(key.leftPx - 0.01)
      expect(bar.leftPx + bar.widthPx).toBeLessThanOrEqual(key.leftPx + key.widthPx + 0.01)
      expect(bar.leftPx + bar.widthPx / 2).toBeCloseTo(key.leftPx + key.widthPx / 2, 1)
    }
  })

  test('止まっている間は，曲の頭の音の帯の下端が鍵盤の上端に届いている', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    const frame = await snapshotOf(page)
    const first = frame.bars.filter((bar) => Math.abs(bar.time) < 1e-6)
    expect(first.length).toBeGreaterThan(0)
    for (const bar of first) expect(bar.topPx + bar.heightPx).toBeCloseTo(frame.keyboardTopPx, 1)
  })

  test('カウント中は位置が動かず，カウントが終わると進み始める', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    await expect(parts.mode).toHaveAttribute('data-count-in', 'true')
    await parts.playButton.click()
    await expectState(parts, 'counting')
    const samples = await samplePositions(page, 800)
    await expectState(parts, 'counting')
    expect(samples.length).toBeGreaterThan(0)
    for (const sample of samples) expect(sample.beats).toBe(0)
    await expect(rollParts(page).roll).toHaveAttribute('data-position-beats', positionText(0))
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing', {
      timeout: PLAYING_TIMEOUT_MS,
    })
    await expect.poll(() => positionOf(rollParts(page).roll)).toBeGreaterThan(0)
  })

  test('一時停止すると，その位置で止まったまま動かない', async ({ page }) => {
    const parts = await openPractice(page, LONG_XML)
    await configure(page, { isCountInEnabled: false })
    await selectView(page, parts, 'roll')
    await play(parts)
    await waitForStep(parts, 3)
    await parts.pauseButton.click()
    await expectState(parts, 'paused')
    const { roll } = rollParts(page)
    const paused = await positionOf(roll)
    expect(paused).toBeGreaterThan(0)
    await page.waitForTimeout(NO_CHANGE_WAIT_MS)
    expect(await positionOf(roll)).toBeCloseTo(paused)
    expect((await snapshotOf(page)).positionBeats).toBeCloseTo(paused)
  })

  test('一時停止した位置は，カーソルの位置の拍数', async ({ page }) => {
    const parts = await openPractice(page, LONG_XML)
    await configure(page, { isCountInEnabled: false })
    await selectView(page, parts, 'roll')
    await play(parts)
    await waitForStep(parts, 3)
    await parts.pauseButton.click()
    await expectState(parts, 'paused')
    const score = scoreOf(await requireRecord(page))
    const stepIndex = Number(await parts.mode.getAttribute('data-step-index'))
    const time = score.steps[stepIndex]?.time ?? Number.NaN
    await expect(rollParts(page).roll).toHaveAttribute('data-position-beats', positionText(time))
  })

  test('停止すると，先頭に戻る', async ({ page }) => {
    const parts = await openPractice(page, LONG_XML)
    await configure(page, { isCountInEnabled: false })
    await selectView(page, parts, 'roll')
    await play(parts)
    await waitForStep(parts, 3)
    await parts.stopButton.click()
    await expectState(parts, 'stopped')
    await expect(rollParts(page).roll).toHaveAttribute('data-position-beats', positionText(0))
  })
})

test.describe('片手再生の帯', () => {
  test('両手のときは，すべての帯が鳴らす側', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    const frame = await snapshotOf(page)
    expect(new Set(frame.bars.map((bar) => bar.hand))).toEqual(new Set(['right', 'left']))
    expect(frame.bars.every((bar) => bar.isAudible)).toBe(true)
  })

  test('「右手」にすると，左手の帯は消えずに弾く側になる', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    await settingsParts(page).handButton('右手').click()
    await expect(parts.mode).toHaveAttribute('data-hands', 'right')
    await waitForFrame(page, (frame) =>
      frame.bars.every((bar) => bar.isAudible === (bar.hand === 'right')),
    )
    const frame = await snapshotOf(page)
    expect(frame.bars.some((bar) => bar.hand === 'left')).toBe(true)
  })

  test('「左手」にすると，右手の帯が弾く側になる', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    await settingsParts(page).handButton('左手').click()
    await expect(parts.mode).toHaveAttribute('data-hands', 'left')
    await waitForFrame(page, (frame) =>
      frame.bars.every((bar) => bar.isAudible === (bar.hand === 'left')),
    )
  })

  test('「なし」にすると，すべての帯が弾く側になる', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    await settingsParts(page).handButton('なし').click()
    await expect(parts.mode).toHaveAttribute('data-hands', 'none')
    await waitForFrame(
      page,
      (frame) => frame.bars.length > 0 && frame.bars.every((b) => !b.isAudible),
    )
  })

  test('「右手」で再生中も，左手の帯は弾く側のまま描かれる', async ({ page }) => {
    const parts = await openPractice(page, LONG_XML)
    await configure(page, { isCountInEnabled: false })
    await selectView(page, parts, 'roll')
    await settingsParts(page).handButton('右手').click()
    await play(parts)
    await waitForStep(parts, 2)
    const frame = await snapshotOf(page)
    const left = frame.bars.filter((bar) => bar.hand === 'left')
    expect(left.length).toBeGreaterThan(0)
    expect(left.every((bar) => !bar.isAudible)).toBe(true)
    expect(frame.bars.filter((bar) => bar.hand === 'right').every((bar) => bar.isAudible)).toBe(
      true,
    )
  })
})

test.describe('ループ中の落ちる音符', () => {
  test('ループがあると，範囲の頭の線と範囲の位置が描かれる', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await setLoop(page, parts, 1, 2)
    await selectView(page, parts, 'roll')
    const frame = await snapshotOf(page)
    expect(frame.loopBounds).not.toBeNull()
    expect(frame.loopLines.some((line) => Math.abs(line.time) < 1e-6)).toBe(true)
    // 止まっている位置は範囲の頭（範囲の外の曲の頭からは始めない）
    expect(frame.positionBeats).toBe(0)
  })

  test('ループ中も，縮尺はループの範囲の頭のテンポではなく曲の最初のテンポで決める', async ({
    page,
  }) => {
    const parts = await openPractice(page, TEMPO_CHANGE_XML)
    // 楽譜上の小節 2（♩= 80 に変わる小節）から
    await setLoop(page, parts, 2, 3)
    await selectView(page, parts, 'roll')
    const frame = await snapshotOf(page)
    expect(frame.loopBounds).not.toBeNull()
    expect(frame.pxPerBeat).toBeCloseTo(PX_PER_BEAT_AT_120)
  })

  test('ループが無いときは，ループの線は描かれない', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    const frame = await snapshotOf(page)
    expect(frame.loopBounds).toBeNull()
    expect(frame.loopLines).toEqual([])
  })

  test('ループ中は，範囲の外の音の帯は描かれない', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    const score = await extractPlaybackScore(page, BASIC_XML)
    await setLoop(page, parts, 1, 2)
    await selectView(page, parts, 'roll')
    const frame = await snapshotOf(page)
    // 楽譜上の小節 1〜2 で鳴り始める音の高さ
    const start = score.measures[1]?.startTime ?? Number.NaN
    const end = (score.measures[2]?.startTime ?? Number.NaN) + (score.measures[2]?.duration ?? 0)
    const inRange = new Set(
      score.notes.filter((n) => n.time >= start - 1e-6 && n.time < end - 1e-6).map((n) => n.midi),
    )
    expect(frame.bars.length).toBeGreaterThan(0)
    for (const bar of frame.bars) expect(inRange.has(bar.midi)).toBe(true)
  })

  test('ループ中は，範囲の終わりまで行くと範囲の頭に戻って進む', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await setLoop(page, parts, 1, 2)
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    await selectView(page, parts, 'roll')
    await play(parts)
    const samples = await samplePositions(page, 4000)
    const record = await requireLoopRecord(page)
    expect(record.loopWraps.length).toBeGreaterThanOrEqual(1)
    // ループ用の並びの長さ（範囲の 2 小節 = 8 拍）を越えない
    const lastMeasure = scoreOf(record).measures.at(-1)
    const loopEnd = (lastMeasure?.startTime ?? 0) + (lastMeasure?.duration ?? 0)
    expect(loopEnd).toBeCloseTo(8)
    for (const sample of samples) {
      expect(sample.beats).toBeGreaterThanOrEqual(0)
      expect(sample.beats).toBeLessThan(loopEnd + 1e-6)
    }
    // 途中で頭に戻っている（位置が下がる所がある）
    const wrapped = samples.some((s, i) => i > 0 && s.beats < (samples[i - 1]?.beats ?? 0) - 1)
    expect(wrapped).toBe(true)
  })

  test('ループ中に色が付く鍵は，範囲の中の音だけ', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await setLoop(page, parts, 1, 2)
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    await selectView(page, parts, 'roll')
    await play(parts)
    const record = await requireLoopRecord(page)
    const loopMidis = new Set(scoreOf(record).notes.map((n) => n.midi))
    for (let i = 0; i < 10; i++) {
      const frame = await snapshotOf(page)
      for (const midi of frame.activeMidis) expect(loopMidis.has(midi)).toBe(true)
      await page.waitForTimeout(200)
    }
  })

  test('落ちる音符だけの表示で「ループ」を押すと，半々の表示に切り替わって範囲の指定に入る', async ({
    page,
  }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    await loopParts(page).loopButton.click()
    await expect(parts.mode).toHaveAttribute('data-view', 'split')
    await expect(parts.mode).toHaveAttribute('data-loop-phase', 'selecting-start')
    await expect(parts.viewer).toBeVisible()
    // そのまま小節をタップして範囲を決められる
    const session = await openTouchSession(page)
    await tapMeasure(page, session, parts.viewer, 1)
    await tapMeasure(page, session, parts.viewer, 2)
    await expect(parts.mode).toHaveAttribute('data-loop-start', '1')
    await expect(parts.mode).toHaveAttribute('data-loop-end', '2')
    // 切り替えた表示はそのまま残る
    await expect(parts.mode).toHaveAttribute('data-view', 'split')
  })

  test('範囲の指定の途中で落ちる音符だけの表示に切り替えると，指定を取りやめる', async ({
    page,
  }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'split')
    await loopParts(page).loopButton.click()
    await expect(parts.mode).toHaveAttribute('data-loop-phase', 'selecting-start')
    await selectView(page, parts, 'roll')
    await expect(parts.mode).toHaveAttribute('data-loop-phase', 'idle')
    await expect(parts.mode).not.toHaveAttribute('data-loop-start', /.*/)
  })

  test('落ちる音符だけの表示でも，既にあるループを解除できる', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await setLoop(page, parts, 1, 2)
    await selectView(page, parts, 'roll')
    await loopParts(page).loopButton.click()
    await expect(parts.mode).not.toHaveAttribute('data-loop-start', /.*/)
    await expect(parts.mode).toHaveAttribute('data-view', 'roll')
    await waitForFrame(page, (frame) => frame.loopBounds === null)
  })
})

test.describe('指での位置の移動', () => {
  test('止まっている間に下へドラッグすると，指を動かしている間に位置が先へ進む', async ({
    page,
  }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    const pxPerBeat = (await snapshotOf(page)).pxPerBeat
    const session = await openTouchSession(page)
    const from = await rollPoint(roll, 0.15)
    await touchAndMove(session, from, { x: from.x, y: from.y + 2.5 * pxPerBeat })
    await expect.poll(() => positionOf(roll)).toBeCloseTo(2.5, 1)
    await release(page, session)
  })

  test('指を離すと，一番近い小節の頭に吸い付き，再生位置もその小節に移る', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    const score = await extractPlaybackScore(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    const pxPerBeat = (await snapshotOf(page)).pxPerBeat
    const session = await openTouchSession(page)
    const from = await rollPoint(roll, 0.1)
    // 4.6 拍分 → 一番近い小節の頭は 4 拍（楽譜上の小節 1）
    await drag(page, session, from, { x: from.x, y: from.y + 4.6 * pxPerBeat })
    await expect(roll).toHaveAttribute('data-position-beats', positionText(4))
    await expect(parts.mode).toHaveAttribute('data-source-measure', '1')
    await expect(parts.mode).toHaveAttribute(
      'data-step-index',
      String(firstStepOfMeasure(score, 1)),
    )
    // 位置を移すだけで，再生は始めない（楽譜で小節をタップしたときと同じく，一時停止の扱いになる）
    await expect(parts.mode).toHaveAttribute('data-playback-state', /^(stopped|paused)$/)
  })

  test('ドラッグで移した位置から再生すると，その小節の頭から鳴る', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    const score = await extractPlaybackScore(page, BASIC_XML)
    await configure(page, { isCountInEnabled: false })
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    const pxPerBeat = (await snapshotOf(page)).pxPerBeat
    const session = await openTouchSession(page)
    const from = await rollPoint(roll, 0.1)
    await drag(page, session, from, { x: from.x, y: from.y + 7.7 * pxPerBeat })
    await expect(roll).toHaveAttribute('data-position-beats', positionText(8))
    await play(parts)
    const record = await requireRecord(page)
    expect(record.starts[0]?.stepIndex).toBe(firstStepOfMeasure(score, 2))
    expect(record.starts[0]?.startBeat).toBeCloseTo(8)
  })

  test('上へドラッグすると前へ戻る', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    const session = await openTouchSession(page)
    await tapMeasure(page, session, parts.viewer, 3)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '3')
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(12))
    const pxPerBeat = (await snapshotOf(page)).pxPerBeat
    const from = await rollPoint(roll, 0.8)
    await drag(page, session, from, { x: from.x, y: from.y - 4.3 * pxPerBeat })
    await expect(roll).toHaveAttribute('data-position-beats', positionText(8))
    await expect(parts.mode).toHaveAttribute('data-source-measure', '2')
  })

  test('少し（6 px 未満）しか動かさなければ，位置は変わらない', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    const session = await openTouchSession(page)
    const from = await rollPoint(roll, 0.3)
    await drag(page, session, from, { x: from.x, y: from.y + 4 })
    await page.waitForTimeout(NO_CHANGE_WAIT_MS)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(0))
    await expect(parts.mode).toHaveAttribute('data-step-index', '0')
  })

  test('ドラッグの途中で 2 本目の指が触れたら，取りやめて元の位置の表示に戻る', async ({
    page,
  }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    const pxPerBeat = (await snapshotOf(page)).pxPerBeat
    const session = await openTouchSession(page)
    const from = await rollPoint(roll, 0.15)
    const to = { x: from.x, y: from.y + 2.5 * pxPerBeat }
    await touchAndMove(session, from, to)
    await expect.poll(() => positionOf(roll)).toBeCloseTo(2.5, 1)
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: to.x, y: to.y, id: 1 },
        { x: to.x + 100, y: to.y, id: 2 },
      ],
    })
    await release(page, session)
    // 再生位置は動いていないので，表示も元の位置（曲の頭）に戻る
    await expect(roll).toHaveAttribute('data-position-beats', positionText(0))
    await expect(parts.mode).toHaveAttribute('data-step-index', '0')
  })

  test('一時停止中もドラッグで位置が動く', async ({ page }) => {
    const parts = await openPractice(page, LONG_XML)
    await configure(page, { isCountInEnabled: false })
    await selectView(page, parts, 'roll')
    await play(parts)
    await waitForStep(parts, 2)
    await parts.pauseButton.click()
    await expectState(parts, 'paused')
    const { roll } = rollParts(page)
    const before = await positionOf(roll)
    const pxPerBeat = (await snapshotOf(page)).pxPerBeat
    const session = await openTouchSession(page)
    const from = await rollPoint(roll, 0.1)
    await drag(page, session, from, { x: from.x, y: from.y + 6 * pxPerBeat })
    await expect.poll(() => positionOf(roll)).toBeGreaterThan(before + 2)
    // 小節の頭（4 の倍数）に吸い付く
    expect((await positionOf(roll)) % 4).toBeCloseTo(0)
    await expectState(parts, 'paused')
  })

  test('再生中にドラッグすると，その場で一時停止し，そこから指に付いて動く', async ({ page }) => {
    const parts = await playLong(page)
    const { roll } = rollParts(page)
    const pxPerBeat = (await snapshotOf(page)).pxPerBeat
    const session = await openTouchSession(page)
    const from = await rollPoint(roll, 0.2)
    await touchStart(session, from)
    const before = (await snapshotOf(page)).positionBeats
    const begin = { x: from.x, y: from.y + DRAG_BEGIN_PX }
    await touchMove(session, begin)
    await expectState(parts, 'paused')
    const paused = (await snapshotOf(page)).positionBeats
    // 帯が跳ばない（指を置いてから一時停止するまでに進んだ分だけ．♩= 120 なので 1 秒で 2 拍）
    expect(paused).toBeGreaterThanOrEqual(before)
    expect(paused).toBeLessThan(before + 2)
    await page.waitForTimeout(NO_CHANGE_WAIT_MS)
    expect((await snapshotOf(page)).positionBeats).toBeCloseTo(paused)
    // 一時停止した時点の位置と指の位置を起点に，動かした分だけ進む・戻る
    await touchMove(session, { x: from.x, y: begin.y + 1.5 * pxPerBeat })
    await expect.poll(() => positionOf(roll)).toBeCloseTo(paused + 1.5, 1)
    await touchMove(session, { x: from.x, y: begin.y + 0.5 * pxPerBeat })
    await expect.poll(() => positionOf(roll)).toBeCloseTo(paused + 0.5, 1)
    await release(page, session)
  })

  test('再生中のドラッグを終えると，小節の頭で一時停止のままで，「再生」でそこから始まる', async ({
    page,
  }) => {
    const parts = await playLong(page)
    const score = scoreOf(await requireRecord(page))
    const { roll } = rollParts(page)
    const pxPerBeat = (await snapshotOf(page)).pxPerBeat
    const session = await openTouchSession(page)
    const from = await rollPoint(roll, 0.1)
    await touchAndMove(session, from, { x: from.x, y: from.y + 5 * pxPerBeat })
    await expectState(parts, 'paused')
    await page.waitForTimeout(DRAG_RELEASE_WAIT_MS)
    const released = (await snapshotOf(page)).positionBeats
    await release(page, session)
    // long-score はすべて 4 拍の小節
    const measure = Math.round(released / 4)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(measure * 4))
    await page.waitForTimeout(NO_CHANGE_WAIT_MS)
    await expectState(parts, 'paused')
    await expect(roll).toHaveAttribute('data-position-beats', positionText(measure * 4))
    await play(parts)
    const { starts } = await requireRecord(page)
    expect(starts).toHaveLength(2)
    expect(starts[1]?.stepIndex).toBe(firstStepOfMeasure(score, measure))
  })

  test('再生中に触れただけ（6 px 未満）では，再生が続き位置も変わらない', async ({ page }) => {
    const parts = await playLong(page)
    const { roll } = rollParts(page)
    const session = await openTouchSession(page)
    const from = await rollPoint(roll, 0.3)
    const sampling = samplePositions(page, 1500)
    await drag(page, session, from, { x: from.x, y: from.y + 4 })
    const samples = await sampling
    await expectState(parts, 'playing')
    expectRateNear(rateOf(samples), LONG_BPM / 60)
    expect((await requireRecord(page)).starts).toHaveLength(1)
  })

  test('カウント中にドラッグすると，カウントをやめて位置が動き，一時停止のままになる', async ({
    page,
  }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    const pxPerBeat = (await snapshotOf(page)).pxPerBeat
    const session = await openTouchSession(page)
    const from = await rollPoint(roll, 0.1)
    await parts.playButton.click()
    await expectState(parts, 'counting')
    // 6 px を超えた所（1 段階目）が起点になるので，動くのは残りの 7 段階分（約 4 拍）
    await drag(page, session, from, { x: from.x, y: from.y + 4.6 * pxPerBeat })
    await expectState(parts, 'paused')
    await expect(roll).toHaveAttribute('data-position-beats', positionText(4))
    // カウント（♩= 100 の 4 拍 = 2.4 秒）が済む時間を過ぎても始まらない
    await page.waitForTimeout(3000)
    await expectState(parts, 'paused')
    expect((await requireRecord(page)).notes).toHaveLength(0)
  })

  test('カウント中に触れただけ（6 px 未満）では，カウントが続いて再生が始まる', async ({
    page,
  }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    const session = await openTouchSession(page)
    const from = await rollPoint(roll, 0.3)
    await parts.playButton.click()
    await expectState(parts, 'counting')
    await drag(page, session, from, { x: from.x, y: from.y + 4 })
    await waitUntilPlaying(parts)
    expect((await requireRecord(page)).starts[0]?.startBeat).toBeCloseTo(0)
  })

  test('ループ中は，範囲より先へドラッグしても範囲の最後の小節にとどまる', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    // 縮尺は基準テンポで決まり領域の高さに依らないため，基準テンポを上げて 8 拍より長く動かせる縮尺にする
    await configure(page, { baseBpm: FAST_BASE_BPM })
    await setLoop(page, parts, 1, 2)
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    const pxPerBeat = (await snapshotOf(page)).pxPerBeat
    const session = await openTouchSession(page)
    const box = await boxOf(roll)
    const from = { x: box.x + box.width / 2, y: box.y + 5 }
    // 範囲（8 拍）より長く動かす
    const to = { x: from.x, y: Math.min(box.y + box.height - 5, from.y + 9.5 * pxPerBeat) }
    expect((to.y - from.y) / pxPerBeat).toBeGreaterThan(8)
    await drag(page, session, from, to)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(4))
    await expect(parts.mode).toHaveAttribute('data-source-measure', '2')
  })

  test('ループ中は，範囲の頭より前へドラッグしても範囲の頭にとどまる', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    const session = await openTouchSession(page)
    await setLoop(page, parts, 1, 2)
    await tapMeasure(page, session, parts.viewer, 2)
    await expect(parts.mode).toHaveAttribute('data-source-measure', '2')
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(4))
    const pxPerBeat = (await snapshotOf(page)).pxPerBeat
    const from = await rollPoint(roll, 0.9)
    await drag(page, session, from, { x: from.x, y: from.y - 7 * pxPerBeat })
    await expect(roll).toHaveAttribute('data-position-beats', positionText(0))
    await expect(parts.mode).toHaveAttribute('data-source-measure', '1')
  })

  test('半々の表示でもドラッグで位置が動き，楽譜のカーソルも移る', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    // 半々の低い領域でも 4 拍より長く動かせるよう，基準テンポを上げて縮尺を小さくする
    await configure(page, { baseBpm: FAST_BASE_BPM })
    await selectView(page, parts, 'split')
    const { roll } = rollParts(page)
    const pxPerBeat = (await snapshotOf(page)).pxPerBeat
    const session = await openTouchSession(page)
    const box = await boxOf(roll)
    const from = { x: box.x + box.width / 2, y: box.y + 5 }
    const to = { x: from.x, y: from.y + 4.2 * pxPerBeat }
    expect(to.y).toBeLessThan(box.y + box.height)
    await drag(page, session, from, to)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(4))
    await expect(parts.mode).toHaveAttribute('data-source-measure', '1')
  })
})

test.describe('ホイールでの位置の移動', () => {
  test('少しだけ上へ回すと次の小節の頭へ，下へ回すと前の小節の頭へ移る', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    const score = await extractPlaybackScore(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    // 1 目盛りは 1 小節（180 px/拍 × 4 拍）の半分より小さい
    expect((await snapshotOf(page)).pxPerBeat * 2).toBeGreaterThan(WHEEL_NOTCH_PX)
    await wheelOver(page, roll, -WHEEL_NOTCH_PX)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(4))
    await expect(parts.mode).toHaveAttribute(
      'data-step-index',
      String(firstStepOfMeasure(score, 1)),
    )
    // 位置を移すだけで，再生は始めない
    await expectState(parts, 'paused')
    await wheelOver(page, roll, -WHEEL_NOTCH_PX)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(8))
    await expect(parts.mode).toHaveAttribute('data-source-measure', '2')
    await wheelOver(page, roll, WHEEL_NOTCH_PX)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(4))
    await expect(parts.mode).toHaveAttribute('data-source-measure', '1')
  })

  test('回している間は帯が回した分だけ動き，止めると小節の頭に吸い付く', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    const pxPerBeat = (await snapshotOf(page)).pxPerBeat
    // 続けて回す間の位置を，回すたびにページの中で読む（落ち着くまでの時間に左右されないように）
    const positions = await roll.evaluate((element, deltaY) => {
      const read = () => window.__scorePracticePianoRoll?.snapshot()?.positionBeats ?? Number.NaN
      return Array.from({ length: 3 }, () => {
        element.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }))
        return read()
      })
    }, -WHEEL_NOTCH_PX)
    for (const [index, beats] of positions.entries()) {
      expect(beats).toBeCloseTo(((index + 1) * WHEEL_NOTCH_PX) / pxPerBeat)
    }
    await expect(roll).toHaveAttribute('data-position-beats', positionText(4))
  })

  test('小節をまたいで大きく回すと，一番近い小節の頭に移る', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    const pxPerBeat = (await snapshotOf(page)).pxPerBeat
    await wheelOver(page, roll, -8.6 * pxPerBeat)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(8))
    await expect(parts.mode).toHaveAttribute('data-source-measure', '2')
  })

  test('曲の頭・最後の小節では，そこで止まる', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    await wheelOver(page, roll, WHEEL_NOTCH_PX)
    await page.waitForTimeout(NO_CHANGE_WAIT_MS)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(0))
    const pxPerBeat = (await snapshotOf(page)).pxPerBeat
    // 4 小節（16 拍）より長く回す
    await wheelOver(page, roll, -20 * pxPerBeat)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(12))
    await wheelOver(page, roll, -WHEEL_NOTCH_PX)
    await page.waitForTimeout(NO_CHANGE_WAIT_MS)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(12))
    await expect(parts.mode).toHaveAttribute('data-source-measure', '3')
  })

  test('6 px 未満しか回さなければ，位置は変わらない', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    await wheelOver(page, roll, -4)
    await page.waitForTimeout(NO_CHANGE_WAIT_MS)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(0))
    await expectState(parts, 'stopped')
  })

  test('Ctrl を押しながらのホイール（画面の拡大）では，位置は変わらない', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    await page.keyboard.down('Control')
    await wheelOver(page, roll, -WHEEL_NOTCH_PX)
    await page.keyboard.up('Control')
    await page.waitForTimeout(NO_CHANGE_WAIT_MS)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(0))
    await expectState(parts, 'stopped')
  })

  test('再生中に回すと，一時停止して次の小節の頭に移り，「再生」でそこから始まる', async ({
    page,
  }) => {
    const parts = await playLong(page)
    const score = scoreOf(await requireRecord(page))
    const { roll } = rollParts(page)
    const before = (await snapshotOf(page)).positionBeats
    await wheelOver(page, roll, -WHEEL_NOTCH_PX)
    await expectState(parts, 'paused')
    await page.waitForTimeout(NO_CHANGE_WAIT_MS)
    await expectState(parts, 'paused')
    const after = await positionOf(roll)
    expect(after % 4).toBeCloseTo(0)
    // 隣の小節の頭（回すまでに進む分があるので，2 小節より先には行かない）
    expect(after).toBeGreaterThan(before)
    expect(after).toBeLessThanOrEqual(before + 8)
    await play(parts)
    const { starts } = await requireRecord(page)
    expect(starts).toHaveLength(2)
    expect(starts[1]?.stepIndex).toBe(firstStepOfMeasure(score, after / 4))
  })

  test('再生中に 6 px 未満しか回さなければ，再生が続く', async ({ page }) => {
    const parts = await playLong(page)
    const { roll } = rollParts(page)
    const before = await positionOf(roll)
    await wheelOver(page, roll, 4)
    await page.waitForTimeout(NO_CHANGE_WAIT_MS)
    await expectState(parts, 'playing')
    expect(await positionOf(roll)).toBeGreaterThan(before)
    expect((await requireRecord(page)).starts).toHaveLength(1)
  })

  test('カウント中に回すと，カウントをやめて次の小節の頭で一時停止する', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    await parts.playButton.click()
    await expectState(parts, 'counting')
    await wheelOver(page, roll, -WHEEL_NOTCH_PX)
    await expectState(parts, 'paused')
    await expect(roll).toHaveAttribute('data-position-beats', positionText(4))
    // カウント（♩= 100 の 4 拍 = 2.4 秒）が済む時間を過ぎても始まらない
    await page.waitForTimeout(3000)
    await expectState(parts, 'paused')
    expect((await requireRecord(page)).notes).toHaveLength(0)
  })

  test('落ち着く前に「再生」を押しても，移り先の小節の頭から始まる', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    const score = await extractPlaybackScore(page, BASIC_XML)
    await configure(page, { isCountInEnabled: false })
    await selectView(page, parts, 'roll')
    const button = await parts.playButton.elementHandle()
    // 回した直後（同じ処理の中）に押す
    await rollParts(page).roll.evaluate(
      (element, { deltaY, button }) => {
        element.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }))
        ;(button as HTMLElement).click()
      },
      { deltaY: -WHEEL_NOTCH_PX, button },
    )
    await waitUntilPlaying(parts)
    const { starts } = await requireRecord(page)
    expect(starts).toHaveLength(1)
    expect(starts[0]?.stepIndex).toBe(firstStepOfMeasure(score, 1))
    expect(starts[0]?.startBeat).toBeCloseTo(4)
  })

  test('ループ中は，範囲の中だけで動く', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await setLoop(page, parts, 1, 2)
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    await wheelOver(page, roll, -WHEEL_NOTCH_PX)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(4))
    await expect(parts.mode).toHaveAttribute('data-source-measure', '2')
    const pxPerBeat = (await snapshotOf(page)).pxPerBeat
    await wheelOver(page, roll, -10 * pxPerBeat)
    await page.waitForTimeout(NO_CHANGE_WAIT_MS)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(4))
    await expect(parts.mode).toHaveAttribute('data-source-measure', '2')
    await wheelOver(page, roll, 10 * pxPerBeat)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(0))
    await expect(parts.mode).toHaveAttribute('data-source-measure', '1')
  })

  test('半々の表示でも動き，楽譜はカーソルの段が見える所までスクロールする', async ({ page }) => {
    const parts = await openPractice(page, LONG_XML)
    await selectView(page, parts, 'split')
    const { roll } = rollParts(page)
    expect((await viewerScrollOf(parts.viewer)).scrollTop).toBe(0)
    // 60 小節先まで回す
    await wheelOver(page, roll, -240 * PX_PER_BEAT_AT_120)
    await expect(roll).toHaveAttribute('data-position-beats', positionText(240))
    await expect(parts.mode).toHaveAttribute('data-source-measure', '60')
    await waitForScrollToSettle(page, parts.viewer)
    const scroll = await viewerScrollOf(parts.viewer)
    expect(scroll.scrollTop).toBeGreaterThan(0)
    expect(scroll.cursorTop).not.toBeNull()
    expect(scroll.cursorTop ?? Number.NaN).toBeGreaterThanOrEqual(0)
    expect(scroll.cursorTop ?? Number.NaN).toBeLessThan(scroll.clientHeight)
  })
})

test.describe('音の読み込み中', () => {
  test('ドラッグもホイールも受け付けず，読み込みが済むと元の位置から始まる', async ({ page }) => {
    // 音源の読み込みを止めておき，読み込み中のままにする
    const { promise: released, resolve: releaseSamples } = Promise.withResolvers<void>()
    await page.route('**/audio/piano/**', async (route) => {
      await released
      await route.continue()
    })
    const parts = await openPractice(page, BASIC_XML)
    await configure(page, { isCountInEnabled: false })
    await selectView(page, parts, 'roll')
    const { roll } = rollParts(page)
    const pxPerBeat = (await snapshotOf(page)).pxPerBeat
    await parts.playButton.click()
    await expectState(parts, 'loading')
    const session = await openTouchSession(page)
    const from = await rollPoint(roll, 0.1)
    await drag(page, session, from, { x: from.x, y: from.y + 4 * pxPerBeat })
    await wheelOver(page, roll, -WHEEL_NOTCH_PX)
    await page.waitForTimeout(NO_CHANGE_WAIT_MS)
    await expectState(parts, 'loading')
    await expect(roll).toHaveAttribute('data-position-beats', positionText(0))
    releaseSamples()
    await waitUntilPlaying(parts)
    expect((await requireRecord(page)).starts[0]?.startBeat).toBeCloseTo(0)
  })
})

test.describe('表示の保存', () => {
  /** 曲名 title の練習モードを一覧から開き，読み終えるまで待つ */
  async function openTitle(page: Page, title: string): Promise<PracticeParts> {
    await openFromList(page, title)
    const parts = practiceParts(page)
    await waitForNotation(parts.mode)
    return parts
  }

  test('選んだ表示は曲ごとに保存され，開き直すと戻る', async ({ page }) => {
    await page.goto('./')
    await addFiles(page, [
      await fixtureAs(BASIC_XML, 'Roll Song.musicxml'),
      await fixtureAs(BASIC_XML, 'Other Song.musicxml'),
    ])
    let parts = await openTitle(page, 'Roll Song')
    await selectView(page, parts, 'roll')
    await page.waitForTimeout(SAVE_SETTLE_MS)
    await backToHome(page)
    parts = await openTitle(page, 'Other Song')
    await expect(parts.mode).toHaveAttribute('data-view', 'score')
    await backToHome(page)
    parts = await openTitle(page, 'Roll Song')
    await expect(parts.mode).toHaveAttribute('data-view', 'roll')
    await expect(rollParts(page).roll).toBeVisible()
  })

  test('選んだ表示は，再読み込みしても戻る', async ({ page }) => {
    await page.goto('./')
    await addFiles(page, [await fixtureAs(BASIC_XML, 'Split Song.musicxml')])
    let parts = await openTitle(page, 'Split Song')
    await selectView(page, parts, 'split')
    await page.waitForTimeout(SAVE_SETTLE_MS)
    await page.reload()
    await expectHomeScreen(page)
    parts = await openTitle(page, 'Split Song')
    await expect(parts.mode).toHaveAttribute('data-view', 'split')
    await expect(rollParts(page).roll).toBeVisible()
    await expect(parts.viewer).toBeVisible()
  })

  test('「ループ」で半々に切り替わった表示も保存される', async ({ page }) => {
    await page.goto('./')
    await addFiles(page, [await fixtureAs(BASIC_XML, 'Loop Song.musicxml')])
    let parts = await openTitle(page, 'Loop Song')
    await selectView(page, parts, 'roll')
    await loopParts(page).loopButton.click()
    await expect(parts.mode).toHaveAttribute('data-view', 'split')
    await page.waitForTimeout(SAVE_SETTLE_MS)
    await backToHome(page)
    parts = await openTitle(page, 'Loop Song')
    await expect(parts.mode).toHaveAttribute('data-view', 'split')
  })
})

test.describe('画面の向き', () => {
  /** canvas が落ちる音符の領域いっぱいに，画素密度に合った画素数で描かれていることを確かめる */
  async function expectCanvasFillsRoll(page: Page): Promise<void> {
    const { roll, canvas } = rollParts(page)
    await expect
      .poll(async () => {
        const size = await roll.evaluate((element) => ({
          width: element.clientWidth,
          height: element.clientHeight,
        }))
        const frame = await page.evaluate(() => window.__scorePracticePianoRoll?.snapshot() ?? null)
        return (
          frame !== null &&
          Math.abs(frame.widthPx - size.width) < 1 &&
          Math.abs(frame.heightPx - size.height) < 1
        )
      })
      .toBe(true)
    const rollBox = await boxOf(roll)
    const canvasBox = await boxOf(canvas)
    expect(Math.abs(canvasBox.x - rollBox.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(canvasBox.y - rollBox.y)).toBeLessThanOrEqual(1)
    expect(Math.abs(canvasBox.width - rollBox.width)).toBeLessThanOrEqual(1)
    expect(Math.abs(canvasBox.height - rollBox.height)).toBeLessThanOrEqual(1)
    const pixels = await canvas.evaluate((element) => {
      const c = element as HTMLCanvasElement
      return {
        width: c.width,
        height: c.height,
        expectedWidth: Math.round(c.clientWidth * (window.devicePixelRatio || 1)),
        expectedHeight: Math.round(c.clientHeight * (window.devicePixelRatio || 1)),
      }
    })
    expect(pixels.width).toBe(pixels.expectedWidth)
    expect(pixels.height).toBe(pixels.expectedHeight)
    expect(pixels.width).toBeGreaterThan(0)
    expect(pixels.height).toBeGreaterThan(0)
    // 鍵盤は描く領域の下端まで
    const frame = await snapshotOf(page)
    const whiteKey = frame.keys.find((key) => !key.isBlack)
    expect((whiteKey?.topPx ?? 0) + (whiteKey?.heightPx ?? 0)).toBeCloseTo(frame.heightPx, 0)
  }

  for (const view of ['roll', 'split'] as const) {
    test(`縦向きの「${VIEW_LABELS[view]}」で，canvas が領域いっぱいに描かれる`, async ({
      page,
    }) => {
      await page.setViewportSize(PORTRAIT)
      const parts = await openPractice(page, BASIC_XML)
      await selectView(page, parts, view)
      await expectCanvasFillsRoll(page)
    })

    test(`横向きの「${VIEW_LABELS[view]}」で，canvas が領域いっぱいに描かれる`, async ({
      page,
    }) => {
      await page.setViewportSize(LANDSCAPE)
      const parts = await openPractice(page, BASIC_XML)
      await selectView(page, parts, view)
      await expectCanvasFillsRoll(page)
    })

    test(`「${VIEW_LABELS[view]}」で画面を回すと，新しい大きさで描き直す`, async ({ page }) => {
      await page.setViewportSize(PORTRAIT)
      const parts = await openPractice(page, BASIC_XML)
      await selectView(page, parts, view)
      await expectCanvasFillsRoll(page)
      const portraitWidth = (await snapshotOf(page)).widthPx
      await page.setViewportSize(LANDSCAPE)
      await expectCanvasFillsRoll(page)
      expect((await snapshotOf(page)).widthPx).toBeGreaterThan(portraitWidth)
    })
  }

  test('横向きの「半々」でも，楽譜が上・落ちる音符が下に同じ高さで並ぶ', async ({ page }) => {
    await page.setViewportSize(LANDSCAPE)
    const parts = await openPractice(page, BASIC_XML)
    await selectView(page, parts, 'split')
    const viewerBox = await boxOf(parts.viewer)
    const rollBox = await boxOf(rollParts(page).roll)
    expect(viewerBox.y + viewerBox.height).toBeLessThanOrEqual(rollBox.y + 1)
    expect(Math.abs(viewerBox.height - rollBox.height)).toBeLessThanOrEqual(4)
  })
})

/** 落ちる速さの，設定画面のボタンの名前 */
const FALL_SPEED_LABELS: Readonly<Record<RollFallSpeed, string>> = {
  fast: '速い',
  standard: '標準',
  slow: 'ゆっくり',
  'very-slow': 'とてもゆっくり',
}

/** 設定画面の「落ちる速さ」のボタン */
function fallSpeedButton(page: Page, speed: RollFallSpeed): Locator {
  return page
    .getByRole('dialog')
    .getByRole('button', { name: `落ちる速さ ${FALL_SPEED_LABELS[speed]}`, exact: true })
}

/** 設定画面を開いて落ちる速さを選び，閉じる */
async function selectFallSpeed(
  page: Page,
  parts: PracticeParts,
  speed: RollFallSpeed,
): Promise<void> {
  const s = settingsParts(page)
  await s.openSettingsButton.click()
  await expect(s.dialog).toBeVisible()
  await fallSpeedButton(page, speed).click()
  await expect(fallSpeedButton(page, speed)).toHaveAttribute('aria-pressed', 'true')
  await expect(s.dialog.getByTestId('roll-fall-speed-setting')).toHaveAttribute(
    'data-roll-fall-speed',
    speed,
  )
  await s.closeButton.click()
  await expect(s.dialog).toBeHidden()
  await expect(parts.mode).toHaveAttribute('data-roll-fall-speed', speed)
}

/** ♩= 120 の曲で，落ちる速さ speed のときの縦の縮尺（px/拍） */
function pxPerBeatAt120(speed: RollFallSpeed): number {
  return (ROLL_FALL_SPEED_PX_PER_SECOND[speed] * 60) / LONG_BPM
}

/** 縦の縮尺が期待の値になるまで待つ */
async function waitForPxPerBeat(page: Page, expected: number): Promise<void> {
  await waitForFrame(page, (frame) => Math.abs(frame.pxPerBeat - expected) < 1e-6)
}

test.describe('落ちる速さ', () => {
  test('開いたときの落ちる速さは標準で，設定画面でも「標準」が選ばれている', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await expect(parts.mode).toHaveAttribute('data-roll-fall-speed', 'standard')
    const s = settingsParts(page)
    await s.openSettingsButton.click()
    await expect(s.dialog.getByTestId('roll-fall-speed-setting')).toHaveAttribute(
      'data-roll-fall-speed',
      'standard',
    )
    await expect(fallSpeedButton(page, 'standard')).toHaveAttribute('aria-pressed', 'true')
    await expect(fallSpeedButton(page, 'fast')).toHaveAttribute('aria-pressed', 'false')
    await expect(fallSpeedButton(page, 'slow')).toHaveAttribute('aria-pressed', 'false')
    await expect(fallSpeedButton(page, 'very-slow')).toHaveAttribute('aria-pressed', 'false')
  })

  test('表示が「楽譜」のときも，設定画面に落ちる速さの項目がある', async ({ page }) => {
    const parts = await openPractice(page, BASIC_XML)
    await expect(parts.mode).toHaveAttribute('data-view', 'score')
    const s = settingsParts(page)
    await s.openSettingsButton.click()
    await expect(s.dialog.getByTestId('roll-fall-speed-setting')).toBeVisible()
  })

  test('落ちる速さの項目は，楽譜の大きさの項目の下にある', async ({ page }) => {
    await openPractice(page, BASIC_XML)
    const s = settingsParts(page)
    await s.openSettingsButton.click()
    const sizeBox = await s.dialog.getByTestId('notation-size-setting').boundingBox()
    const speedBox = await s.dialog.getByTestId('roll-fall-speed-setting').boundingBox()
    if (sizeBox === null || speedBox === null) throw new Error('設定の項目が表示されていません')
    expect(speedBox.y).toBeGreaterThanOrEqual(sizeBox.y + sizeBox.height)
  })

  test('縦向きの設定画面で，落ちる速さの 4 つのボタンが速い順に 1 列に並び，画面からはみ出さない', async ({
    page,
  }) => {
    await page.setViewportSize(PORTRAIT)
    await openPractice(page, BASIC_XML)
    const s = settingsParts(page)
    await s.openSettingsButton.click()
    await expect(s.dialog.getByTestId('roll-fall-speed-setting').getByRole('button')).toHaveCount(4)
    const dialogBox = await boxOf(s.dialog)
    let previousRight = Math.max(0, dialogBox.x)
    const firstTop = (await boxOf(fallSpeedButton(page, 'fast'))).y
    for (const speed of ['fast', 'standard', 'slow', 'very-slow'] as const) {
      const box = await boxOf(fallSpeedButton(page, speed))
      expect(Math.abs(box.y - firstTop)).toBeLessThanOrEqual(1)
      expect(box.x).toBeGreaterThanOrEqual(previousRight)
      previousRight = box.x + box.width
    }
    expect(previousRight).toBeLessThanOrEqual(
      Math.min(PORTRAIT.width, dialogBox.x + dialogBox.width),
    )
  })

  test('「速い」を選ぶと，縦の縮尺が 1 秒あたり 450 px 落ちる値になる（♩= 120 なら 225 px/拍）', async ({
    page,
  }) => {
    const parts = await openPractice(page, LONG_XML)
    await selectView(page, parts, 'roll')
    expect((await snapshotOf(page)).pxPerBeat).toBeCloseTo(PX_PER_BEAT_AT_120)
    await selectFallSpeed(page, parts, 'fast')
    await waitForPxPerBeat(page, 225)
  })

  test('「ゆっくり」を選ぶと，縦の縮尺が 1 秒あたり 200 px 落ちる値になる（♩= 120 なら 100 px/拍）', async ({
    page,
  }) => {
    const parts = await openPractice(page, LONG_XML)
    await selectView(page, parts, 'roll')
    expect((await snapshotOf(page)).pxPerBeat).toBeCloseTo(pxPerBeatAt120('standard'))
    await selectFallSpeed(page, parts, 'slow')
    await waitForPxPerBeat(page, pxPerBeatAt120('slow'))
  })

  test('「とてもゆっくり」を選ぶと，縦の縮尺が 1 秒あたり 120 px 落ちる値になる（♩= 120 なら 60 px/拍）', async ({
    page,
  }) => {
    const parts = await openPractice(page, LONG_XML)
    await selectView(page, parts, 'roll')
    await selectFallSpeed(page, parts, 'very-slow')
    await waitForPxPerBeat(page, pxPerBeatAt120('very-slow'))
  })

  test('「標準」に戻すと，縦の縮尺も標準に戻る', async ({ page }) => {
    const parts = await openPractice(page, LONG_XML)
    await selectView(page, parts, 'roll')
    await selectFallSpeed(page, parts, 'very-slow')
    await waitForPxPerBeat(page, pxPerBeatAt120('very-slow'))
    await selectFallSpeed(page, parts, 'standard')
    await waitForPxPerBeat(page, PX_PER_BEAT_AT_120)
  })

  test('「楽譜」の表示で選んでおくと，落ちる音符に切り替えたときにその速さで描かれる', async ({
    page,
  }) => {
    const parts = await openPractice(page, LONG_XML)
    await selectFallSpeed(page, parts, 'slow')
    await selectView(page, parts, 'roll')
    await waitForPxPerBeat(page, pxPerBeatAt120('slow'))
  })

  test('「半々」でも，選んだ落ちる速さの縮尺は「落ちる音符」だけの表示と同じ', async ({ page }) => {
    const parts = await openPractice(page, LONG_XML)
    await selectView(page, parts, 'roll')
    await selectFallSpeed(page, parts, 'very-slow')
    await waitForPxPerBeat(page, pxPerBeatAt120('very-slow'))
    const roll = await snapshotOf(page)
    await selectView(page, parts, 'split')
    await waitForFrame(page, (frame) => frame.heightPx < roll.heightPx)
    expect((await snapshotOf(page)).pxPerBeat).toBeCloseTo(roll.pxPerBeat)
  })

  test('落ちる速さを選ぶと，同じ領域に先の拍まで見える', async ({ page }) => {
    const parts = await openPractice(page, LONG_XML)
    await selectView(page, parts, 'roll')
    const standard = await snapshotOf(page)
    await selectFallSpeed(page, parts, 'very-slow')
    await waitForPxPerBeat(page, pxPerBeatAt120('very-slow'))
    const verySlow = await snapshotOf(page)
    const lastBarStart = (frame: PianoRollFrame) => Math.max(...frame.bars.map((bar) => bar.time))
    expect(lastBarStart(verySlow)).toBeGreaterThan(lastBarStart(standard))
  })

  test('基準テンポを変えると，選んだ落ちる速さのまま縮尺が変わる', async ({ page }) => {
    const parts = await openPractice(page, LONG_XML)
    await configure(page, { baseBpm: FAST_BASE_BPM })
    await selectView(page, parts, 'roll')
    await selectFallSpeed(page, parts, 'slow')
    await waitForPxPerBeat(page, (ROLL_FALL_SPEED_PX_PER_SECOND.slow * 60) / FAST_BASE_BPM)
  })
})

test.describe('落ちる速さの保存', () => {
  /** 曲名 title の練習モードを一覧から開き，読み終えるまで待つ */
  async function openTitle(page: Page, title: string): Promise<PracticeParts> {
    await openFromList(page, title)
    const parts = practiceParts(page)
    await waitForNotation(parts.mode)
    return parts
  }

  test('選んだ落ちる速さは，別の曲を開いても同じ（全曲で共通）', async ({ page }) => {
    await page.goto('./')
    await addFiles(page, [
      await fixtureAs(BASIC_XML, 'Speed Song.musicxml'),
      await fixtureAs(BASIC_XML, 'Other Song.musicxml'),
    ])
    let parts = await openTitle(page, 'Speed Song')
    await selectFallSpeed(page, parts, 'slow')
    await page.waitForTimeout(SAVE_SETTLE_MS)
    await backToHome(page)
    parts = await openTitle(page, 'Other Song')
    await expect(parts.mode).toHaveAttribute('data-roll-fall-speed', 'slow')
  })

  test('選んだ落ちる速さは，再読み込みしても戻る', async ({ page }) => {
    await page.goto('./')
    await addFiles(page, [await fixtureAs(BASIC_XML, 'Speed Song.musicxml')])
    let parts = await openTitle(page, 'Speed Song')
    await selectFallSpeed(page, parts, 'very-slow')
    await page.waitForTimeout(SAVE_SETTLE_MS)
    await page.reload()
    await expectHomeScreen(page)
    parts = await openTitle(page, 'Speed Song')
    await expect(parts.mode).toHaveAttribute('data-roll-fall-speed', 'very-slow')
    const s = settingsParts(page)
    await s.openSettingsButton.click()
    await expect(fallSpeedButton(page, 'very-slow')).toHaveAttribute('aria-pressed', 'true')
  })

  test('再読み込みの後も，保存された落ちる速さの縮尺で描かれる', async ({ page }) => {
    await page.goto('./')
    await addFiles(page, [await fixtureAs(LONG_XML, 'Long Song.musicxml')])
    let parts = await openTitle(page, 'Long Song')
    await selectView(page, parts, 'roll')
    await selectFallSpeed(page, parts, 'slow')
    await page.waitForTimeout(SAVE_SETTLE_MS)
    await page.reload()
    await expectHomeScreen(page)
    parts = await openTitle(page, 'Long Song')
    await expect(parts.mode).toHaveAttribute('data-view', 'roll')
    await waitForPxPerBeat(page, pxPerBeatAt120('slow'))
  })

  test('「速い」を選んで再読み込みしても，「速い」のまま，その縮尺で描かれる', async ({ page }) => {
    await page.goto('./')
    await addFiles(page, [await fixtureAs(LONG_XML, 'Long Song.musicxml')])
    let parts = await openTitle(page, 'Long Song')
    await selectView(page, parts, 'roll')
    await selectFallSpeed(page, parts, 'fast')
    await page.waitForTimeout(SAVE_SETTLE_MS)
    await page.reload()
    await expectHomeScreen(page)
    parts = await openTitle(page, 'Long Song')
    await expect(parts.mode).toHaveAttribute('data-roll-fall-speed', 'fast')
    await waitForPxPerBeat(page, 225)
    await settingsParts(page).openSettingsButton.click()
    await expect(fallSpeedButton(page, 'fast')).toHaveAttribute('aria-pressed', 'true')
  })
})
