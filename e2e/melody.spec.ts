import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import type { PianoRollFrame } from '../src/domain/piano-roll.ts'
import type { Hand } from '../src/domain/playback-score.ts'
import { addFiles, expectHomeScreen, fixtureAs, openFromList } from './helpers/library.ts'
import { FAST_BASE_BPM, configure, openFast, requireLoopRecord, setLoop } from './helpers/loop.ts'
import { waitForNotation } from './helpers/notation.ts'
import { openPractice, practiceParts, requireRecord, secondsBetween } from './helpers/playback.ts'
import type { PlaybackRecord, PracticeParts } from './helpers/playback.ts'
import { play, scoreOf, settingsParts, waitUntilStopped } from './helpers/practice.ts'

// メロディ（ピアノ以外のパートの音）の再生（SPEC_01「メロディ」「再生パネル」「落ちる音符の表示」「曲ごとに覚えておく設定」，
// SPEC_02「パートの役割の決め方」「再生の仕組み」「e2e のテストのための口（再生）」）を確かめる．
// - 「メロディ」のボタンでオン・オフする（初期値はオン．メロディの無い楽譜では押せない）．曲ごとに保存する
// - 手の切り替えはピアノの音（右手・左手）だけに効き，メロディには効かない
// - 再生中・ループ中もオン・オフがすぐ効く（オンにしたら，その位置で鳴っているメロディの音をすぐ鳴らす）
// - 落ちる音符では，オンのときだけメロディの帯と鍵を出す．鍵盤の範囲はオン・オフで変わらない
// - 鳴らした音は，開発サーバーでだけ置かれる window.__scorePracticePlayback の notes（hand が melody）で確かめる
//
// melody-and-piano.musicxml（♩= 100・4/4・4 小節．歌（1 段）＋ピアノ（2 段））:
// - メロディ（7 音）: C5・D5・E5・F5（1 小節目の 4 分音符）．2 小節目は全休符．G5・A5（3 小節目の 2 分音符），C5（4 小節目の全音符）
// - 右手（8 音）: 1 小節目の 3 拍目から E4，2 小節目に G4・A4・B4・G4，3 小節目に E4・G4，4 小節目に C4
// - 左手（4 音）: 1 小節目の 3 拍目から C3，G2，C3，C2
// piano-and-melody.musicxml は同じ中身で，パートの並びがピアノ → 歌

// PianoRoll.tsx は import.meta.env（Vite の型）を使うため e2e の型チェックに読み込めず，ここで同じ形を宣言する
declare global {
  interface Window {
    __scorePracticePianoRoll?: { snapshot: () => PianoRollFrame | null }
  }
}

/** 歌＋ピアノの楽譜 */
const MELODY_XML = 'melody-and-piano.musicxml'

/** ピアノ＋歌の楽譜（パートの並びが逆） */
const PIANO_FIRST_XML = 'piano-and-melody.musicxml'

/** メロディの無い楽譜 */
const NO_MELODY_XML = 'basic-two-hands.musicxml'

/** 受け持ちごとの音の数（melody-and-piano.musicxml） */
const NOTE_COUNTS = { melody: 7, right: 8, left: 4 } as const

/** 1 小節目のメロディの音（C5・D5・E5・F5） */
const FIRST_MEASURE_MELODY_MIDIS = [72, 74, 76, 77]

/** 3・4 小節目のメロディの音（G5・A5・C5） */
const LATER_MELODY_MIDIS = [79, 81, 72]

/** 曲の頭で鳴っている音（メロディの C5 だけ．ピアノは休符） */
const FIRST_MELODY_MIDI = 72

/** 最後のメロディの音（4 小節目の全音符 C5．12 拍目から 4 拍） */
const LAST_MELODY_NOTE = { midi: 72, time: 12 } as const

/** 最後まで再生して止まるのを待つ時間（ミリ秒．音源の読み込みを含む） */
const END_TIMEOUT_MS = 50_000

/** 設定の変更が再生エンジンに届いて効くまで待つ時間（ミリ秒） */
const SETTINGS_APPLY_WAIT_MS = 300

/** 設定を変えてから，書き込み（変わってから 0.4 秒後）が済んだとみなすまで待つ時間（ミリ秒） */
const SAVE_SETTLE_MS = 1000

/**
 * 再生中の切り替えを確かめるときの基準テンポ．楽譜（♩= 100）の半分にし，1 小節を 4.8 秒に延ばす
 * （機械が重くて切り替えが数秒遅れても，狙った小節の中に収まるようにするため）
 */
const SLOW_BASE_BPM = 50

/** SLOW_BASE_BPM のときに，楽譜のテンポから計算した時間が何倍に延びるか */
const SLOW_TIME_RATIO = 100 / SLOW_BASE_BPM

/** 4 小節目の全音符（4.8 秒）の途中で切り替えるため，その音に入ってからあける時間（ミリ秒．♩= 50 で半拍） */
const MID_NOTE_DELAY_MS = 600

/** 仕掛けておいたメロディの切り替えを待つ時間（ミリ秒．曲（♩= 50 で 19.2 秒）の途中の位置まで再生が進むのを含む） */
const MELODY_TOGGLE_TIMEOUT_MS = 30_000

/** ループで範囲の頭に戻るのを待つ時間（ミリ秒） */
const LOOP_WRAP_TIMEOUT_MS = 40_000

/** 途中から鳴らした音とみなす，もとの鳴り始めからの遅れ（秒） */
const LATE_START_MIN_SEC = 0.1

/** 「メロディ」のボタン */
function melodyButton(page: Page): Locator {
  return page.getByTestId('melody-button')
}

/** 「メロディ」のボタンを押して，オン・オフが変わるのを待つ */
async function toggleMelody(page: Page, parts: PracticeParts, isEnabled: boolean): Promise<void> {
  await melodyButton(page).click()
  await expect(parts.mode).toHaveAttribute('data-melody', String(isEnabled))
}

/** 手の切り替えを選び，反映されるのを待つ */
async function selectHands(
  page: Page,
  parts: PracticeParts,
  name: '両手' | '右手' | '左手' | 'なし',
): Promise<void> {
  const values = { 両手: 'both', 右手: 'right', 左手: 'left', なし: 'none' } as const
  await settingsParts(page).handButton(name).click()
  await expect(parts.mode).toHaveAttribute('data-hands', values[name])
}

/** 鳴らした音の受け持ちごとの数 */
function countsByHand(record: PlaybackRecord): Partial<Record<Hand, number>> {
  const counts: Partial<Record<Hand, number>> = {}
  for (const note of record.notes) counts[note.hand] = (counts[note.hand] ?? 0) + 1
  return counts
}

/** 鳴らしたメロディの音（鳴らした順） */
function melodyRecords(record: PlaybackRecord): PlaybackRecord['notes'] {
  return record.notes
    .filter((note) => note.hand === 'melody')
    .sort((a, b) => a.audioTime - b.audioTime)
}

/**
 * 再生位置（steps の添字）が minStep 以上に進んだら（delayMs があれば，その時間をあけて）「メロディ」のボタンを押すよう，
 * ページの中に仕掛ける．再生を始める前に呼ぶ．
 * 再生位置をテストの側から見張ってから押すと，機械が重いときは往復の間に再生が進み，狙った小節を過ぎてから
 * 押してしまう（CPU を 40 倍遅くした実測で，画面が 2 小節目に進んでから押すまでに約 5〜7 秒かかった）
 */
async function toggleMelodyAtStep(page: Page, minStep: number, delayMs = 0): Promise<void> {
  await page.evaluate(
    ({ minStep, delayMs }) => {
      const mode = document.querySelector('[data-testid="practice-mode"]')
      const button = document.querySelector<HTMLElement>('[data-testid="melody-button"]')
      if (mode === null || button === null) throw new Error('練習モードがありません')
      const observer = new MutationObserver(() => {
        if (Number(mode.getAttribute('data-step-index')) < minStep) return
        observer.disconnect()
        if (delayMs === 0) button.click()
        else setTimeout(() => button.click(), delayMs)
      })
      observer.observe(mode, { attributes: true, attributeFilter: ['data-step-index'] })
    },
    { minStep, delayMs },
  )
}

/** 仕掛けておいた切り替え（toggleMelodyAtStep）で，メロディのオン・オフが変わるのを待つ */
async function waitForMelodyToggled(parts: PracticeParts, isEnabled: boolean): Promise<void> {
  await expect(parts.mode).toHaveAttribute('data-melody', String(isEnabled), {
    timeout: MELODY_TOGGLE_TIMEOUT_MS,
  })
}

/** 範囲の頭に戻った回数が count 以上になるまで待つ */
async function waitForLoopWraps(page: Page, count: number): Promise<void> {
  await expect
    .poll(async () => (await requireLoopRecord(page)).loopWraps.length, {
      timeout: LOOP_WRAP_TIMEOUT_MS,
    })
    .toBeGreaterThanOrEqual(count)
}

/** 設定画面を開いて表示（落ちる音符）を選び，閉じる */
async function selectRollView(page: Page, parts: PracticeParts): Promise<void> {
  const s = settingsParts(page)
  await s.openSettingsButton.click()
  await expect(s.dialog).toBeVisible()
  const button = s.dialog.getByRole('button', { name: '表示 落ちる音符', exact: true })
  await button.click()
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  await s.closeButton.click()
  await expect(s.dialog).toBeHidden()
  await expect(parts.mode).toHaveAttribute('data-view', 'roll')
}

/** 最後に描いた内容．まだ描いていなければ null */
async function snapshotOf(page: Page): Promise<PianoRollFrame | null> {
  return page.evaluate(() => window.__scorePracticePianoRoll?.snapshot() ?? null)
}

test.describe('「メロディ」のボタン', () => {
  test('メロディのある楽譜では押せて，初期値はオン', async ({ page }) => {
    const parts = await openPractice(page, MELODY_XML)
    await expect(melodyButton(page)).toBeEnabled()
    await expect(melodyButton(page)).toHaveAttribute('aria-pressed', 'true')
    await expect(parts.mode).toHaveAttribute('data-melody', 'true')
    await expect(parts.mode).toHaveAttribute('data-has-melody', 'true')
  })

  test('メロディの音の数と，全部の音の数が出る', async ({ page }) => {
    const parts = await openPractice(page, MELODY_XML)
    await expect(parts.mode).toHaveAttribute('data-melody-note-count', String(NOTE_COUNTS.melody))
    await expect(parts.mode).toHaveAttribute(
      'data-note-count',
      String(NOTE_COUNTS.melody + NOTE_COUNTS.right + NOTE_COUNTS.left),
    )
  })

  test('ピアノのパートが先の楽譜でも，歌の段がメロディになり押せる', async ({ page }) => {
    const parts = await openPractice(page, PIANO_FIRST_XML)
    await expect(parts.mode).toHaveAttribute('data-has-melody', 'true')
    await expect(parts.mode).toHaveAttribute('data-melody-note-count', String(NOTE_COUNTS.melody))
    await expect(melodyButton(page)).toBeEnabled()
  })

  test('押すとオフになり，もう一度押すとオンに戻る', async ({ page }) => {
    const parts = await openPractice(page, MELODY_XML)
    await toggleMelody(page, parts, false)
    await expect(melodyButton(page)).toHaveAttribute('aria-pressed', 'false')
    await toggleMelody(page, parts, true)
    await expect(melodyButton(page)).toHaveAttribute('aria-pressed', 'true')
  })

  test('メロディの無い楽譜では押せない', async ({ page }) => {
    const parts = await openPractice(page, NO_MELODY_XML)
    await expect(parts.mode).toHaveAttribute('data-has-melody', 'false')
    await expect(parts.mode).toHaveAttribute('data-melody-note-count', '0')
    await expect(melodyButton(page)).toBeDisabled()
  })
})

test.describe('手の切り替えとメロディ', () => {
  test('両手＋オン（初期値）では，右手・左手・メロディの音がすべて鳴る', async ({ page }) => {
    const parts = await openFast(page, MELODY_XML)
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    expect(countsByHand(await requireRecord(page))).toEqual(NOTE_COUNTS)
  })

  test('「なし」＋オンでは，メロディだけが鳴る', async ({ page }) => {
    const parts = await openFast(page, MELODY_XML)
    await selectHands(page, parts, 'なし')
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    expect(countsByHand(await requireRecord(page))).toEqual({ melody: NOTE_COUNTS.melody })
  })

  test('両手＋オフでは，ピアノの音（右手・左手）だけが鳴る', async ({ page }) => {
    const parts = await openFast(page, MELODY_XML)
    await toggleMelody(page, parts, false)
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    expect(countsByHand(await requireRecord(page))).toEqual({
      right: NOTE_COUNTS.right,
      left: NOTE_COUNTS.left,
    })
  })

  test('「左手」＋オンでは，左手とメロディが鳴る（右手は鳴らない）', async ({ page }) => {
    const parts = await openFast(page, MELODY_XML)
    await selectHands(page, parts, '左手')
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    expect(countsByHand(await requireRecord(page))).toEqual({
      left: NOTE_COUNTS.left,
      melody: NOTE_COUNTS.melody,
    })
  })

  test('「なし」＋オフでは，何も鳴らない', async ({ page }) => {
    const parts = await openFast(page, MELODY_XML)
    await selectHands(page, parts, 'なし')
    await toggleMelody(page, parts, false)
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    expect((await requireRecord(page)).notes).toHaveLength(0)
  })

  test('ピアノのパートが先の楽譜でも，「なし」＋オンでは歌の段の音だけが鳴る', async ({ page }) => {
    const parts = await openFast(page, PIANO_FIRST_XML)
    await selectHands(page, parts, 'なし')
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const record = await requireRecord(page)
    expect(countsByHand(record)).toEqual({ melody: NOTE_COUNTS.melody })
    expect(melodyRecords(record).map((n) => n.midi)).toEqual([
      ...FIRST_MEASURE_MELODY_MIDIS,
      ...LATER_MELODY_MIDIS,
    ])
  })

  test('鳴らしたメロディの音は，楽譜のテンポから求めた時刻に鳴る', async ({ page }) => {
    const parts = await openFast(page, MELODY_XML)
    await selectHands(page, parts, 'なし')
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const record = await requireRecord(page)
    const score = scoreOf(record)
    const start = record.starts[0]
    if (start === undefined) throw new Error('再生を始めた記録がありません')
    const factor = FAST_BASE_BPM / (score.tempos[0]?.bpm ?? 1)
    for (const played of melodyRecords(record)) {
      const note = score.notes[played.noteIndex]
      if (note === undefined) throw new Error(`記録の音の添字が範囲外です: ${played.noteIndex}`)
      const expected = secondsBetween(score.tempos, start.startBeat, note.time) / factor
      expect(Math.abs(played.audioTime - start.audioTime - expected)).toBeLessThan(0.01)
    }
  })
})

test.describe('メロディのオン・オフの保存', () => {
  test('オフにした設定は曲ごとに保存され，再読み込みして開き直すと戻る（他の曲はオンのまま）', async ({
    page,
  }) => {
    await page.goto('./')
    await expectHomeScreen(page)
    await addFiles(page, [
      await fixtureAs(MELODY_XML, 'メロディあり.musicxml'),
      await fixtureAs(PIANO_FIRST_XML, 'メロディあり 2.musicxml'),
    ])
    await openFromList(page, 'メロディあり')
    const parts = practiceParts(page)
    await waitForNotation(parts.mode)
    await toggleMelody(page, parts, false)
    await page.waitForTimeout(SAVE_SETTLE_MS)
    await page.reload()
    await expectHomeScreen(page)

    await openFromList(page, 'メロディあり')
    await waitForNotation(parts.mode)
    await expect(parts.mode).toHaveAttribute('data-melody', 'false')
    await expect(melodyButton(page)).toHaveAttribute('aria-pressed', 'false')

    await page.reload()
    await expectHomeScreen(page)
    await openFromList(page, 'メロディあり 2')
    await waitForNotation(parts.mode)
    await expect(parts.mode).toHaveAttribute('data-melody', 'true')
  })

  test('保存したオフの設定で再生すると，メロディは鳴らない', async ({ page }) => {
    await page.goto('./')
    await expectHomeScreen(page)
    await addFiles(page, [await fixtureAs(MELODY_XML, 'メロディ保存.musicxml')])
    await openFromList(page, 'メロディ保存')
    const parts = practiceParts(page)
    await waitForNotation(parts.mode)
    await toggleMelody(page, parts, false)
    await page.waitForTimeout(SAVE_SETTLE_MS)
    await page.reload()
    await expectHomeScreen(page)
    await openFromList(page, 'メロディ保存')
    await expect(parts.mode).toHaveAttribute('data-melody', 'false')
    await expect(parts.playButton).toBeEnabled()
    await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    expect(countsByHand(await requireRecord(page)).melody).toBeUndefined()
  })
})

test.describe('区間ループとメロディ', () => {
  test('ループ中に「なし」＋オンなら，範囲の中のメロディの音だけが周回ごとに鳴る', async ({
    page,
  }) => {
    const parts = await openFast(page, MELODY_XML)
    await selectHands(page, parts, 'なし')
    // 1 小節目（楽譜上の 0）だけのループ
    await setLoop(page, parts, 0, 0)
    await play(parts)
    await waitForLoopWraps(page, 2)
    await parts.stopButton.click()

    const record = await requireLoopRecord(page)
    expect(record.notes.length).toBeGreaterThanOrEqual(FIRST_MEASURE_MELODY_MIDIS.length * 2)
    expect(record.notes.every((n) => n.hand === 'melody')).toBe(true)
    expect(new Set(record.notes.map((n) => n.midi))).toEqual(new Set(FIRST_MEASURE_MELODY_MIDIS))
  })

  test('ループ中にオフにすると，次の周回からメロディが鳴らない（ピアノは鳴り続ける）', async ({
    page,
  }) => {
    const parts = await openFast(page, MELODY_XML)
    await setLoop(page, parts, 0, 0)
    await play(parts)
    await waitForLoopWraps(page, 1)
    await toggleMelody(page, parts, false)
    const wrapsAtOff = (await requireLoopRecord(page)).loopWraps.length
    await waitForLoopWraps(page, wrapsAtOff + 2)
    await parts.stopButton.click()

    const record = await requireLoopRecord(page)
    // オフにした後に範囲の頭へ戻ってから，次に戻るまでの 1 周回分に鳴らした音
    const from = record.loopWraps[wrapsAtOff]
    const until = record.loopWraps[wrapsAtOff + 1]
    if (from === undefined || until === undefined) {
      throw new Error('範囲の頭に戻った記録が足りません')
    }
    const notesInCycle = record.notes.filter(
      (n) => n.audioTime >= from.audioTime && n.audioTime < until.audioTime,
    )
    expect(notesInCycle.map((n) => n.hand).sort()).toEqual(['left', 'right'])
  })

  test('ループ中にオンにすると，次の周回からメロディが鳴る', async ({ page }) => {
    const parts = await openFast(page, MELODY_XML)
    await toggleMelody(page, parts, false)
    await setLoop(page, parts, 0, 0)
    await play(parts)
    await waitForLoopWraps(page, 1)
    await toggleMelody(page, parts, true)
    const wrapsAtOn = (await requireLoopRecord(page)).loopWraps.length
    await waitForLoopWraps(page, wrapsAtOn + 2)
    await parts.stopButton.click()

    const record = await requireLoopRecord(page)
    // オンにした後に範囲の頭へ戻ってから，次に戻るまでの 1 周回分に鳴らした音
    const from = record.loopWraps[wrapsAtOn]
    const until = record.loopWraps[wrapsAtOn + 1]
    if (from === undefined || until === undefined) {
      throw new Error('範囲の頭に戻った記録が足りません')
    }
    const melodyInCycle = record.notes.filter(
      (n) => n.hand === 'melody' && n.audioTime >= from.audioTime && n.audioTime < until.audioTime,
    )
    expect(melodyInCycle.map((n) => n.midi).sort()).toEqual([...FIRST_MEASURE_MELODY_MIDIS].sort())
  })
})

test.describe('再生中のメロディの切り替え', () => {
  /** 楽譜を開き，カウントを切り，テンポを半分（♩= 50．1 小節 4.8 秒）にして「なし」にする */
  async function openMelodyOnly(page: Page): Promise<PracticeParts> {
    const parts = await openPractice(page, MELODY_XML)
    await configure(page, { baseBpm: SLOW_BASE_BPM, isCountInEnabled: false })
    await selectHands(page, parts, 'なし')
    return parts
  }

  test('再生中にオフにすると，その後はメロディを鳴らさない', async ({ page }) => {
    const parts = await openMelodyOnly(page)
    // 2 小節目（メロディは全休符．steps の 4〜7）に入ったらオフにする
    await toggleMelodyAtStep(page, 4)
    await play(parts)
    await waitForMelodyToggled(parts, false)
    await page.waitForTimeout(SETTINGS_APPLY_WAIT_MS)
    const countAtOff = melodyRecords(await requireRecord(page)).length
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const played = melodyRecords(await requireRecord(page))
    expect(countAtOff).toBe(FIRST_MEASURE_MELODY_MIDIS.length)
    expect(played.map((n) => n.midi)).toEqual(FIRST_MEASURE_MELODY_MIDIS)
  })

  test('再生中にオンにすると，その後のメロディを鳴らす', async ({ page }) => {
    const parts = await openMelodyOnly(page)
    await toggleMelody(page, parts, false)
    // 2 小節目（メロディは全休符）に入ったらオンにする
    await toggleMelodyAtStep(page, 4)
    await play(parts)
    await waitForMelodyToggled(parts, true)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const played = melodyRecords(await requireRecord(page))
    expect(played.map((n) => n.midi)).toEqual(LATER_MELODY_MIDIS)
  })

  test('メロディの音の途中でオンにすると，鳴っているその音をオンにした時刻から鳴らす', async ({
    page,
  }) => {
    const parts = await openMelodyOnly(page)
    await toggleMelody(page, parts, false)
    // 4 小節目の全音符（12〜16 拍．steps の最後の 10）が鳴っている間にオンにする
    await toggleMelodyAtStep(page, 10, MID_NOTE_DELAY_MS)
    await play(parts)
    await waitForMelodyToggled(parts, true)
    await expect.poll(async () => melodyRecords(await requireRecord(page)).length).toBe(1)

    const record = await requireRecord(page)
    const score = scoreOf(record)
    const start = record.starts[0]
    const [played] = melodyRecords(record)
    await parts.stopButton.click()
    if (start === undefined || played === undefined) throw new Error('記録が足りません')
    const note = score.notes[played.noteIndex]
    expect([note?.midi, note?.time, note?.hand]).toEqual([
      LAST_MELODY_NOTE.midi,
      LAST_MELODY_NOTE.time,
      'melody',
    ])
    // もとの鳴り始め（12 拍）の時刻より後（オンにした時刻）に鳴らしている
    const scheduled =
      start.audioTime +
      secondsBetween(score.tempos, start.startBeat, LAST_MELODY_NOTE.time) * SLOW_TIME_RATIO
    expect(played.audioTime - scheduled).toBeGreaterThan(LATE_START_MIN_SEC)
  })
})

test.describe('落ちる音符の表示とメロディ', () => {
  /** 楽譜を開いて落ちる音符の表示にし，曲の頭の表示が描かれるのを待つ */
  async function openRoll(page: Page): Promise<{ parts: PracticeParts; roll: Locator }> {
    const parts = await openPractice(page, MELODY_XML)
    await selectRollView(page, parts)
    const roll = page.getByTestId('piano-roll')
    await expect(roll).toBeVisible()
    await expect.poll(async () => (await snapshotOf(page)) !== null).toBe(true)
    return { parts, roll }
  }

  test('オンのとき，曲の頭で鳴るメロディの音の鍵がメロディの色で光る', async ({ page }) => {
    const { roll } = await openRoll(page)
    await expect(roll).toHaveAttribute('data-active-melody-midis', String(FIRST_MELODY_MIDI))
    await expect(roll).toHaveAttribute('data-active-midis', String(FIRST_MELODY_MIDI))
  })

  test('オンのとき，メロディの帯と，メロディの色の鍵が描かれる', async ({ page }) => {
    await openRoll(page)
    await expect
      .poll(async () => {
        const frame = await snapshotOf(page)
        return {
          hasMelodyBar: frame?.bars.some((bar) => bar.hand === 'melody') ?? false,
          keyHand: frame?.keys.find((key) => key.midi === FIRST_MELODY_MIDI)?.activeHand ?? null,
        }
      })
      .toEqual({ hasMelodyBar: true, keyHand: 'melody' })
  })

  test('オフにすると，メロディの鍵は光らず，メロディの帯も描かれない', async ({ page }) => {
    const { parts, roll } = await openRoll(page)
    await toggleMelody(page, parts, false)
    await expect(roll).toHaveAttribute('data-active-melody-midis', '')
    // 曲の頭ではピアノは休符のため，光る鍵は無い
    await expect(roll).toHaveAttribute('data-active-midis', '')
    await expect
      .poll(async () => {
        const frame = await snapshotOf(page)
        return {
          hasMelodyBar: frame?.bars.some((bar) => bar.hand === 'melody') ?? true,
          keyHand: frame?.keys.find((key) => key.midi === FIRST_MELODY_MIDI)?.activeHand,
        }
      })
      .toEqual({ hasMelodyBar: false, keyHand: null })
  })

  test('オフからオンに戻すと，メロディの鍵がまた光る', async ({ page }) => {
    const { parts, roll } = await openRoll(page)
    await toggleMelody(page, parts, false)
    await expect(roll).toHaveAttribute('data-active-melody-midis', '')
    await toggleMelody(page, parts, true)
    await expect(roll).toHaveAttribute('data-active-melody-midis', String(FIRST_MELODY_MIDI))
  })

  test('鍵盤の範囲はメロディの音を含み，オン・オフで変わらない', async ({ page }) => {
    const { parts, roll } = await openRoll(page)
    const lowest = Number(await roll.getAttribute('data-lowest-midi'))
    const highest = Number(await roll.getAttribute('data-highest-midi'))
    // 一番高い音はメロディの A5（81），一番低い音は左手の C2（36）
    expect(highest).toBeGreaterThanOrEqual(81)
    expect(lowest).toBeLessThanOrEqual(36)

    await toggleMelody(page, parts, false)
    await expect(roll).toHaveAttribute('data-active-melody-midis', '')
    await expect(roll).toHaveAttribute('data-lowest-midi', String(lowest))
    await expect(roll).toHaveAttribute('data-highest-midi', String(highest))
  })

  test('「なし」＋オンでは，メロディの帯は鳴らす側，ピアノの帯は弾く側として描かれる', async ({
    page,
  }) => {
    const { parts } = await openRoll(page)
    await selectHands(page, parts, 'なし')
    await expect
      .poll(async () => {
        const frame = await snapshotOf(page)
        const bars = frame?.bars ?? []
        return {
          melody: [...new Set(bars.filter((b) => b.hand === 'melody').map((b) => b.isAudible))],
          piano: [...new Set(bars.filter((b) => b.hand !== 'melody').map((b) => b.isAudible))],
        }
      })
      .toEqual({ melody: [true], piano: [false] })
  })
})
