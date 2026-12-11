import { expect, test } from '@playwright/test'
import type { CDPSession, Page } from '@playwright/test'
import { addFiles, expectHomeScreen, fixtureAs, openFromList } from './helpers/library.ts'
import { clearRecord, configure, loopParts, requireLoopRecord, secondsAt } from './helpers/loop.ts'
import { openPractice, practiceParts, requireRecord, stepIndexOf } from './helpers/playback.ts'
import type { ChordRecord, PracticeParts } from './helpers/playback.ts'
import {
  play,
  scoreOf,
  settingsParts,
  tapMeasure,
  waitForStep,
  waitUntilStopped,
} from './helpers/practice.ts'
import { openTouchSession } from './helpers/touch.ts'

// コード名の表示と，コード（和音）の再生（SPEC_01「コード」「再生パネル」，SPEC_02「コード名の取り出し」「コードの再生」）を確かめる．
// - コード名（<harmony>）は五線の上に表示する（OSMD の表示のまま）
// - 「コード」のボタンでオン・オフする（初期値はオフ．コード名が無い・N.C. だけの楽譜では押せない）．曲ごとに保存する
// - 手の切り替えとは別に効く（「なし」＋コードでコードだけが鳴る）
// - コードの変わり目と小節の頭で鳴らす．N.C. と最初のコードより前は鳴らさない．
//   押さえ方はベース音を C2〜B2 に 1 つ，構成音を C3〜B3 にまとめて置く
// - 再生中のオン・オフはすぐ効く．一時停止からの再開とループの頭では，その位置で効いているコードを鳴らす
// - 鳴らしたコードは，開発サーバーでだけ置かれる window.__scorePracticePlayback の chords の記録で確かめる
//
// chords.musicxml（♩= 100・4/4・6 小節）: 1 小節目はコードなし，2 小節目の頭に Em・3 拍目に C，3 小節目に D/F#，
// 4 小節目に Am7（5 小節目まで続く），6 小節目に B7・3 拍目（左手の位置）に N.C.
// chords-repeat.musicxml（♩= 120・4/4・4 小節．2〜3 小節目を繰り返す）: C，F・G（3 拍目），（G が続く），Am

/** コード名付きの楽譜 */
const CHORDS_XML = 'chords.musicxml'

/** コード名付きで，繰り返し記号を含む楽譜 */
const CHORDS_REPEAT_XML = 'chords-repeat.musicxml'

/** コード名が N.C. だけの楽譜 */
const NO_CHORD_ONLY_XML = 'chords-no-chord-only.musicxml'

/** コード名の無い楽譜 */
const NO_CHORDS_XML = 'basic-two-hands.musicxml'

/** 時間を短くするための基準テンポ（上限） */
const FAST_BASE_BPM = 300

/** chords.musicxml の楽譜のテンポ */
const CHORDS_BPM = 100

/** 最後まで再生して止まるのを待つ時間（ミリ秒．音源の読み込みを含む） */
const END_TIMEOUT_MS = 50_000

/** コードが鳴った時刻の許容の幅（秒．tick への丸めと予約の遅れに余裕を見る） */
const CHORD_TIME_TOLERANCE_SEC = 0.01

/** 設定の変更が再生エンジンに届いて効くまで待つ時間（ミリ秒） */
const SETTINGS_APPLY_WAIT_MS = 300

/** 設定を変えてから，書き込み（変わってから 0.4 秒後）が済んだとみなすまで待つ時間（ミリ秒） */
const SAVE_SETTLE_MS = 1000

/** 拍数を同じとみなす幅 */
const BEAT_EPSILON = 1e-6

/**
 * コードを鳴らす音（MIDI ノート番号．低い順）．ベース音（C2 = 36 〜 B2）と，構成音（C3 = 48 〜 B3）
 */
const VOICINGS = {
  // E2 と E3・G3・B3
  Em: [40, 52, 55, 59],
  // C2 と C3・E3・G3
  C: [36, 48, 52, 55],
  // F#2 と D3・F#3・A3
  'D/F#': [42, 50, 54, 57],
  // A2 と C3・E3・G3・A3
  Am7: [45, 48, 52, 55, 57],
  // B2 と D#3・F#3・A3・B3
  B7: [47, 51, 54, 57, 59],
  // F2 と C3・F3・A3
  F: [41, 48, 53, 57],
  // G2 と D3・G3・B3
  G: [43, 50, 55, 59],
  // A2 と C3・E3・A3
  Am: [45, 48, 52, 57],
} as const

/** 「コード」のボタン */
function chordsButton(page: Page) {
  return page.getByTestId('chords-button')
}

/** 「コード」のボタンを押して，オン・オフが変わるのを待つ */
async function toggleChords(page: Page, parts: PracticeParts, isEnabled: boolean): Promise<void> {
  await chordsButton(page).click()
  await expect(parts.mode).toHaveAttribute('data-chords', String(isEnabled))
}

/** 鳴らしたコードの記録（時刻の順） */
async function chordRecordsOf(page: Page): Promise<ChordRecord[]> {
  const record = await requireRecord(page)
  return [...record.chords].sort((a, b) => a.audioTime - b.audioTime)
}

/** 位置（拍数）で効いているコード（chords の添字）．最初のコードより前なら null */
function chordIndexAt(chords: readonly { time: number }[], beat: number): number | null {
  let found: number | null = null
  for (const [index, chord] of chords.entries()) {
    if (chord.time > beat + BEAT_EPSILON) break
    found = index
  }
  return found
}

/** 開始・終了の小節をタップしてループを設定する（「ループ」を押すところから） */
async function setLoop(
  page: Page,
  session: CDPSession,
  parts: PracticeParts,
  first: number,
  second: number,
): Promise<void> {
  await loopParts(page).loopButton.click()
  await expect(parts.mode).toHaveAttribute('data-loop-phase', 'selecting-start')
  await tapMeasure(page, session, parts.viewer, first)
  await expect(parts.mode).toHaveAttribute('data-loop-phase', 'selecting-end')
  await tapMeasure(page, session, parts.viewer, second)
  await expect(parts.mode).toHaveAttribute('data-loop-phase', 'idle')
}

test.describe('コード名の表示', () => {
  test('コード名のある楽譜では，コード名が楽譜に表示される', async ({ page }) => {
    const parts = await openPractice(page, CHORDS_XML)
    const labels = parts.viewer.locator('.osmd-chord-symbol')
    await expect(labels.first()).toBeVisible()
    const texts = (await labels.allTextContents()).map((text) => text.trim())
    for (const name of ['Em', 'C', 'D/F#', 'Am7', 'B7']) expect(texts).toContain(name)
  })

  test('コード名の無い楽譜では，コード名は表示されない', async ({ page }) => {
    const parts = await openPractice(page, NO_CHORDS_XML)
    await expect(parts.viewer.locator('.osmd-chord-symbol')).toHaveCount(0)
  })
})

test.describe('「コード」のボタン', () => {
  test('コード名のある楽譜では押せて，初期値はオフ', async ({ page }) => {
    const parts = await openPractice(page, CHORDS_XML)
    await expect(chordsButton(page)).toBeEnabled()
    await expect(chordsButton(page)).toHaveAttribute('aria-pressed', 'false')
    await expect(parts.mode).toHaveAttribute('data-chords', 'false')
    await expect(parts.mode).toHaveAttribute('data-has-chords', 'true')
  })

  test('押すとオンになり，もう一度押すとオフに戻る', async ({ page }) => {
    const parts = await openPractice(page, CHORDS_XML)
    await toggleChords(page, parts, true)
    await expect(chordsButton(page)).toHaveAttribute('aria-pressed', 'true')
    await toggleChords(page, parts, false)
    await expect(chordsButton(page)).toHaveAttribute('aria-pressed', 'false')
  })

  test('コード名の無い楽譜では押せない', async ({ page }) => {
    const parts = await openPractice(page, NO_CHORDS_XML)
    await expect(parts.mode).toHaveAttribute('data-has-chords', 'false')
    await expect(chordsButton(page)).toBeDisabled()
  })

  test('コード名が N.C. だけの楽譜では押せない', async ({ page }) => {
    const parts = await openPractice(page, NO_CHORD_ONLY_XML)
    await expect(parts.mode).toHaveAttribute('data-has-chords', 'false')
    await expect(chordsButton(page)).toBeDisabled()
  })
})

test.describe('コードを鳴らす', () => {
  /** 楽譜を開き，基準テンポを上げてカウントを切る（時間を短くする） */
  async function openFast(page: Page, fileName: string): Promise<PracticeParts> {
    const parts = await openPractice(page, fileName)
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    return parts
  }

  test('「なし」＋コードでは，両手の音を鳴らさず，コードだけが変わり目と小節の頭で鳴る', async ({
    page,
  }) => {
    const parts = await openFast(page, CHORDS_XML)
    await settingsParts(page).handButton('なし').click()
    await toggleChords(page, parts, true)
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const record = await requireRecord(page)
    const chords = await chordRecordsOf(page)
    expect(record.notes).toHaveLength(0)
    // Em（4 拍）・C（6 拍）・D/F#（8 拍）・Am7（12 拍）・Am7 の小節の頭での鳴らし直し（16 拍）・B7（20 拍）．
    // 最初の小節（コードの前）と N.C.（22 拍）の後は鳴らさない
    expect(chords.map((c) => [c.beat, c.chordIndex])).toEqual([
      [4, 0],
      [6, 1],
      [8, 2],
      [12, 3],
      [16, 3],
      [20, 4],
    ])
  })

  test('鳴らす音は，ベース音を C2〜B2 に，構成音を C3〜B3 に置いた押さえ方になる', async ({
    page,
  }) => {
    const parts = await openFast(page, CHORDS_XML)
    await settingsParts(page).handButton('なし').click()
    await toggleChords(page, parts, true)
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const chords = await chordRecordsOf(page)
    expect(chords.map((c) => c.midis)).toEqual([
      VOICINGS.Em,
      VOICINGS.C,
      VOICINGS['D/F#'],
      VOICINGS.Am7,
      VOICINGS.Am7,
      VOICINGS.B7,
    ])
  })

  test('コードは，楽譜のテンポとテンポの変更から求めた時刻に鳴る', async ({ page }) => {
    const parts = await openFast(page, CHORDS_XML)
    await toggleChords(page, parts, true)
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const record = await requireRecord(page)
    const score = scoreOf(record)
    const start = record.starts[0]
    if (start === undefined) throw new Error('再生を始めた記録がありません')
    const factor = FAST_BASE_BPM / CHORDS_BPM
    const chords = await chordRecordsOf(page)
    expect(chords.length).toBeGreaterThan(0)
    for (const chord of chords) {
      const expected = secondsAt(score.tempos, start.startBeat, chord.beat, factor)
      expect(Math.abs(chord.audioTime - start.audioTime - expected)).toBeLessThan(
        CHORD_TIME_TOLERANCE_SEC,
      )
    }
  })

  test('コードがオフなら，両手の音だけが鳴りコードは鳴らない', async ({ page }) => {
    const parts = await openFast(page, CHORDS_XML)
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const record = await requireRecord(page)
    expect(record.notes.length).toBe(scoreOf(record).notes.length)
    expect(record.chords).toHaveLength(0)
  })

  test('「右手」＋コードでは，右手の音とコードが鳴る（左手は鳴らない）', async ({ page }) => {
    const parts = await openFast(page, CHORDS_XML)
    await settingsParts(page).handButton('右手').click()
    await toggleChords(page, parts, true)
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const record = await requireRecord(page)
    expect([...new Set(record.notes.map((n) => n.hand))]).toEqual(['right'])
    expect(record.chords.length).toBeGreaterThan(0)
  })

  test('繰り返し記号で同じ小節を 2 度通ると，その小節のコードも 2 度鳴る', async ({ page }) => {
    const parts = await openFast(page, CHORDS_REPEAT_XML)
    await settingsParts(page).handButton('なし').click()
    await toggleChords(page, parts, true)
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const chords = await chordRecordsOf(page)
    // C（0）・F（4）・G（6）・G の小節の頭（8）・2 度目の F（12）・G（14）・G の小節の頭（16）・Am（20）
    expect(chords.map((c) => [c.beat, c.midis])).toEqual([
      [0, VOICINGS.C],
      [4, VOICINGS.F],
      [6, VOICINGS.G],
      [8, VOICINGS.G],
      [12, VOICINGS.F],
      [14, VOICINGS.G],
      [16, VOICINGS.G],
      [20, VOICINGS.Am],
    ])
  })
})

test.describe('再生中・途中からのコード', () => {
  /** 楽譜を開き，カウントを切って「なし」にする（楽譜のテンポのまま） */
  async function openChordsOnly(page: Page): Promise<PracticeParts> {
    const parts = await openPractice(page, CHORDS_XML)
    await configure(page, { isCountInEnabled: false })
    await settingsParts(page).handButton('なし').click()
    return parts
  }

  test('再生中にオンにすると，その位置で効いているコードをすぐ鳴らす', async ({ page }) => {
    const parts = await openChordsOnly(page)
    await play(parts)
    // 3 小節目の 2 拍目（D/F# が鳴っている途中）まで進めてからオンにする
    await waitForStep(parts, 7)
    await toggleChords(page, parts, true)
    await expect.poll(async () => (await chordRecordsOf(page)).length).toBeGreaterThan(0)

    const record = await requireRecord(page)
    const score = scoreOf(record)
    const [first] = await chordRecordsOf(page)
    if (first === undefined) throw new Error('鳴らしたコードの記録がありません')
    expect(first.beat).toBeGreaterThan(8)
    expect(first.chordIndex).toBe(chordIndexAt(score.chords ?? [], first.beat))
    await parts.stopButton.click()
  })

  test('再生中にオフにすると，その後はコードを鳴らさない', async ({ page }) => {
    const parts = await openChordsOnly(page)
    await toggleChords(page, parts, true)
    await play(parts)
    await waitForStep(parts, 7)
    await toggleChords(page, parts, false)
    await page.waitForTimeout(SETTINGS_APPLY_WAIT_MS)
    const countAtOff = (await chordRecordsOf(page)).length
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    expect(countAtOff).toBeGreaterThan(0)
    expect(await chordRecordsOf(page)).toHaveLength(countAtOff)
  })

  test('一時停止から再開すると，再開した位置で効いているコードをその位置から鳴らす', async ({
    page,
  }) => {
    const parts = await openChordsOnly(page)
    await toggleChords(page, parts, true)
    await play(parts)
    // 3 小節目の 2 拍目（D/F# の途中）を過ぎてから一時停止する
    await waitForStep(parts, 7)
    await parts.pauseButton.click()
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'paused')
    const pausedStep = await stepIndexOf(parts)
    await clearRecord(page)
    await play(parts)
    await expect.poll(async () => (await chordRecordsOf(page)).length).toBeGreaterThan(0)

    const record = await requireRecord(page)
    const score = scoreOf(record)
    const start = record.starts[0]
    if (start === undefined) throw new Error('再開した記録がありません')
    const [first] = await chordRecordsOf(page)
    await parts.stopButton.click()
    expect(start.stepIndex).toBe(pausedStep)
    expect(first?.beat).toBeCloseTo(start.startBeat)
    expect(first?.chordIndex).toBe(chordIndexAt(score.chords ?? [], start.startBeat))
  })

  test('止まっている間に小節をタップしてから再生すると，その小節で効いているコードから鳴る', async ({
    page,
  }) => {
    const parts = await openChordsOnly(page)
    const session = await openTouchSession(page)
    await toggleChords(page, parts, true)
    // 5 小節目（楽譜上の 4）は書かれたコードが無く，4 小節目の Am7 が続いている
    await tapMeasure(page, session, parts.viewer, 4)
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'paused')
    await play(parts)
    await expect.poll(async () => (await chordRecordsOf(page)).length).toBeGreaterThan(0)

    const [first] = await chordRecordsOf(page)
    await parts.stopButton.click()
    expect([first?.beat, first?.midis]).toEqual([16, VOICINGS.Am7])
  })

  test('ループで範囲の頭に戻るたびに，その位置で効いているコードを鳴らす', async ({ page }) => {
    const parts = await openPractice(page, CHORDS_REPEAT_XML)
    const session = await openTouchSession(page)
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    await settingsParts(page).handButton('なし').click()
    await toggleChords(page, parts, true)
    // 3 小節目（楽譜上の 2）だけのループ．書かれたコードは無く，前の小節の 3 拍目の G が続いている
    await setLoop(page, session, parts, 2, 2)
    await play(parts)
    await expect
      .poll(async () => (await requireLoopRecord(page)).loopWraps.length, { timeout: 40_000 })
      .toBeGreaterThanOrEqual(2)
    await parts.stopButton.click()

    const record = await requireLoopRecord(page)
    const chords = [...record.chords].sort((a, b) => a.audioTime - b.audioTime)
    expect(chords.every((c) => JSON.stringify(c.midis) === JSON.stringify(VOICINGS.G))).toBe(true)
    // 範囲の頭に戻った時刻のそれぞれで，コードが鳴っている
    for (const wrap of record.loopWraps.slice(0, 2)) {
      expect(
        chords.some((c) => Math.abs(c.audioTime - wrap.audioTime) < CHORD_TIME_TOLERANCE_SEC * 5),
      ).toBe(true)
    }
  })
})

test.describe('コードのオン・オフの保存', () => {
  test('オンにした設定は曲ごとに保存され，再読み込みして開き直すと戻る（他の曲はオフのまま）', async ({
    page,
  }) => {
    await page.goto('./')
    await expectHomeScreen(page)
    await addFiles(page, [
      await fixtureAs(CHORDS_XML, 'コードあり.musicxml'),
      await fixtureAs(CHORDS_REPEAT_XML, 'コードあり 2.musicxml'),
    ])
    await openFromList(page, 'コードあり')
    const parts = practiceParts(page)
    await expect(parts.mode).toHaveAttribute('data-status', 'loaded')
    await toggleChords(page, parts, true)
    await page.waitForTimeout(SAVE_SETTLE_MS)
    await page.reload()
    await expectHomeScreen(page)

    await openFromList(page, 'コードあり')
    await expect(parts.mode).toHaveAttribute('data-status', 'loaded')
    await expect(parts.mode).toHaveAttribute('data-chords', 'true')
    await expect(chordsButton(page)).toHaveAttribute('aria-pressed', 'true')

    await page.reload()
    await expectHomeScreen(page)
    await openFromList(page, 'コードあり 2')
    await expect(parts.mode).toHaveAttribute('data-status', 'loaded')
    await expect(parts.mode).toHaveAttribute('data-chords', 'false')
  })
})
