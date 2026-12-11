import { expect, test } from '@playwright/test'
import type { CDPSession, Page } from '@playwright/test'
import { GRACE_NOTE_BEATS, GRACE_VELOCITY } from '../src/domain/grace-notes.ts'
import type { NoteEvent, PlaybackScore } from '../src/domain/playback-score.ts'
import { TREMOLO_OVERLAP_SEC, tremoloPartScale } from '../src/domain/tremolo.ts'
import { configure, loopParts, requireLoopRecord, secondsAt } from './helpers/loop.ts'
import { extractPlaybackScore } from './helpers/notation.ts'
import { openPractice, requireRecord } from './helpers/playback.ts'
import type { PracticeParts } from './helpers/playback.ts'
import { play, scoreOf, settingsParts, tapMeasure, waitUntilStopped } from './helpers/practice.ts'
import { openTouchSession } from './helpers/touch.ts'

// 奏法の再生（SPEC_01「奏法の再生」，SPEC_02「奏法の取り出しと展開」）を確かめる．
// MusicXML を直接読む部分（score-marks.ts．DOMParser を使う）と OSMD から読む部分（score-walk.ts）は
// ブラウザでしか動かないため，ここで自作の楽譜を読ませて，展開した再生用データと，アプリで再生したときの動きを見る．
// - 装飾音: 本来の音の直前に 1/8 拍ずつ（小節の頭では本来の音を遅らせる）．本来の音の後に付くものは鳴らさない
// - スウィング: 拍の裏で始まる音とカーソルの位置を 2:1 の位置へ．3 連符は動かさない．<straight/> で解除
// - トレモロ: 片手の和音は低い音と残りの交互，両手は左手 → 右手の交互．タイで続く．2 音の間のトレモロは書かれたとおり
// - グリッサンド: 途中の白鍵を柔らかい音色で足す（終わりの音あり・宙で終わる・終わりと始まりを兼ねる）
// - どの奏法でもカーソルの止まる位置（steps）は増やさない
// 楽譜はすべて ♩= 120・4/4（scripts/generate-test-musicxml.py で生成）

/** 拍数を比べる桁（toBeCloseTo の桁） */
const BEAT_DIGITS = 6

/** 時間を短くするための基準テンポ（上限） */
const FAST_BASE_BPM = 300

/** テスト用の奏法の楽譜のテンポ */
const SCORE_BPM = 120

/** 最後まで再生して止まるのを待つ時間（ミリ秒．音源の読み込みを含む） */
const END_TIMEOUT_MS = 50_000

/** カーソルを動かす予約の時刻の許容の幅（秒） */
const STEP_TIME_TOLERANCE_SEC = 0.01

/** 音の高さ（MIDI ノート番号） */
const MIDI = {
  C2: 36,
  G2: 43,
  A2: 45,
  C3: 48,
  C4: 60,
  E4: 64,
  F4: 65,
  G4: 67,
  B4: 71,
  C5: 72,
  D5: 74,
  E5: 76,
  C6: 84,
} as const

/** 拍数を丸める（小数の誤差を無視して並べて比べるため） */
function round(value: number): number {
  return Math.round(value * 1000) / 1000
}

/** 範囲 [from, to) で鳴り始める音（位置の順） */
function notesBetween(score: PlaybackScore, from: number, to: number): NoteEvent[] {
  return score.notes
    .filter((n) => n.time >= from - 1e-6 && n.time < to - 1e-6)
    .sort((a, b) => a.time - b.time || a.midi - b.midi)
}

/** 柔らかい音色の音（トレモロの打ち直し・グリッサンドの途中の音） */
function softNotes(notes: readonly NoteEvent[]): NoteEvent[] {
  return notes.filter((n) => n.isSoft === true)
}

/** 楽譜を開き，基準テンポを上げてカウントを切る（時間を短くする） */
async function openFast(page: Page, fileName: string): Promise<PracticeParts> {
  const parts = await openPractice(page, fileName)
  await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
  return parts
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

test.describe('装飾音（grace-notes.musicxml）', () => {
  /** 装飾音（強さが装飾音の強さの音）を [位置, 高さ, 手] にする */
  async function graces(page: Page): Promise<[number, number, string][]> {
    await page.goto('./')
    const score = await extractPlaybackScore(page, 'grace-notes.musicxml')
    return score.notes
      .filter((n) => n.velocity === GRACE_VELOCITY)
      .map((n): [number, number, string] => [round(n.time), n.midi, n.hand])
      .sort((a, b) => a[0] - b[0] || a[1] - b[1])
  }

  test('小節の途中の装飾音は，本来の音の直前に 1/8 拍ずつ楽譜の順に並ぶ', async ({ page }) => {
    const found = (await graces(page)).filter(([time]) => time < 4)
    expect(found).toEqual([
      [round(1 - GRACE_NOTE_BEATS), MIDI.E4, 'right'],
      [round(2 - 2 * GRACE_NOTE_BEATS), MIDI.F4, 'right'],
      [round(2 - GRACE_NOTE_BEATS), MIDI.G4, 'right'],
    ])
  })

  test('小節の頭の装飾音（和音・左手）は小節の頭から鳴らし，本来の音をその分遅らせる', async ({
    page,
  }) => {
    await page.goto('./')
    const score = await extractPlaybackScore(page, 'grace-notes.musicxml')
    const graceNotes = score.notes.filter((n) => n.velocity === GRACE_VELOCITY && n.time >= 4)
    const mains = notesBetween(score, 4, 4.5).filter((n) => n.velocity === undefined)
    expect(graceNotes.map((n) => [round(n.time), n.midi, n.hand]).sort()).toEqual(
      [
        [4, MIDI.A2, 'left'],
        [4, MIDI.E4, 'right'],
        [4, 67, 'right'],
      ].sort(),
    )
    expect(mains.map((n) => [round(n.time), n.midi])).toEqual([
      [round(4 + GRACE_NOTE_BEATS), MIDI.G2],
      [round(4 + GRACE_NOTE_BEATS), MIDI.C5],
    ])
  })

  test('本来の音の後に付く装飾音（小節の終わり）は鳴らさない', async ({ page }) => {
    await page.goto('./')
    const score = await extractPlaybackScore(page, 'grace-notes.musicxml')
    expect(score.notes.filter((n) => n.midi === MIDI.B4)).toEqual([])
  })

  test('装飾音があってもカーソルの止まる位置は増えない', async ({ page }) => {
    await page.goto('./')
    const score = await extractPlaybackScore(page, 'grace-notes.musicxml')
    expect(score.steps.map((s) => round(s.time))).toEqual([0, 1, 2, 3, 4, 6])
  })

  test('アプリで再生すると，装飾音も含めて展開した音がすべて鳴る', async ({ page }) => {
    const parts = await openFast(page, 'grace-notes.musicxml')
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)
    const record = await requireRecord(page)
    const score = scoreOf(record)
    expect(score.notes.some((n) => n.velocity === GRACE_VELOCITY)).toBe(true)
    expect(record.notes.map((n) => n.noteIndex).sort((a, b) => a - b)).toEqual(
      score.notes.map((_, index) => index),
    )
  })
})

test.describe('スウィング（swing.musicxml）', () => {
  test('スウィングの小節では，拍の裏で始まる音を 2:1 の位置へ遅らせ，前の音の終わりも合わせる', async ({
    page,
  }) => {
    await page.goto('./')
    const score = await extractPlaybackScore(page, 'swing.musicxml')
    const right = notesBetween(score, 0, 4).filter((n) => n.hand === 'right')
    expect(right.map((n) => [round(n.time), round(n.duration)])).toEqual(
      [0, 1, 2, 3].flatMap((beat) => [
        [beat, round(2 / 3)],
        [round(beat + 2 / 3), round(1 / 3)],
      ]),
    )
  })

  test('3 連符は動かさず，同じ小節の 8 分音符の裏拍だけを動かす', async ({ page }) => {
    await page.goto('./')
    const score = await extractPlaybackScore(page, 'swing.musicxml')
    const right = notesBetween(score, 4, 8).filter((n) => n.hand === 'right')
    expect(right.map((n) => round(n.time))).toEqual([
      4,
      round(4 + 1 / 3),
      round(4 + 2 / 3),
      5,
      round(5 + 2 / 3),
      6,
    ])
  })

  test('<straight/> で解除した後の小節は動かさない', async ({ page }) => {
    await page.goto('./')
    const score = await extractPlaybackScore(page, 'swing.musicxml')
    const right = notesBetween(score, 8, 12).filter((n) => n.hand === 'right')
    expect(right.map((n) => n.time)).toEqual([8, 8.5, 9, 9.5, 10, 10.5, 11, 11.5])
  })

  test('カーソルの位置も同じだけ動き，止まる位置の数は変わらない', async ({ page }) => {
    await page.goto('./')
    const score = await extractPlaybackScore(page, 'swing.musicxml')
    expect(score.steps.slice(0, 8).map((s) => s.time)).toEqual(
      [0, 1, 2, 3].flatMap((beat) => [beat, beat + 2 / 3]).map((v) => expect.closeTo(v)),
    )
    // 1 小節目 8・2 小節目 6・3 小節目 8
    expect(score.steps).toHaveLength(22)
  })

  test('3 連符のある小節を含んでも，再生順の小節が楽譜の小節と同じ数になる', async ({ page }) => {
    await page.goto('./')
    const score = await extractPlaybackScore(page, 'swing.musicxml')
    expect(score.measures.map((m) => [m.sourceIndex, m.startTime])).toEqual([
      [0, 0],
      [1, 4],
      [2, 8],
    ])
  })

  test('アプリで再生すると，カーソルはスウィングした位置の時刻に動く', async ({ page }) => {
    const parts = await openFast(page, 'swing.musicxml')
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)
    const record = await requireRecord(page)
    const score = scoreOf(record)
    const start = record.starts[0]
    if (start === undefined) throw new Error('再生を始めた記録がありません')
    const factor = FAST_BASE_BPM / SCORE_BPM
    const firstMeasure = record.steps.filter((s) => s.stepIndex < 8)
    expect(firstMeasure).toHaveLength(8)
    for (const step of firstMeasure) {
      const time = score.steps[step.stepIndex]?.time ?? Number.NaN
      const expected = secondsAt(score.tempos, start.startBeat, time, factor)
      expect(Math.abs(step.audioTime - start.audioTime - expected)).toBeLessThan(
        STEP_TIME_TOLERANCE_SEC,
      )
    }
  })
})

test.describe('3 連符（triplets.musicxml）', () => {
  test('3 連符を含む小節が再生順に重複せず，展開後の小節の数が楽譜の小節の数と同じになる', async ({
    page,
  }) => {
    await page.goto('./')
    const score = await extractPlaybackScore(page, 'triplets.musicxml')
    expect(
      score.measures.map((m) => [m.sourceIndex, round(m.startTime), round(m.duration)]),
    ).toEqual([
      [0, 0, 4],
      [1, 4, 4],
      [2, 8, 4],
      [3, 12, 4],
    ])
  })

  test('3 連符の位置で，カーソルの止まる位置がそれぞれの小節に属する', async ({ page }) => {
    await page.goto('./')
    const score = await extractPlaybackScore(page, 'triplets.musicxml')
    const counts = [0, 1, 2, 3].map((i) => score.steps.filter((s) => s.measureIndex === i).length)
    // 8 分の 3 連符 12・4 分の 3 連符 6・16 分の 3 連符 6 + 8 分の 3 連符 3 + 2 分音符 1・全音符 1
    expect(counts).toEqual([12, 6, 10, 1])
  })
})

test.describe('トレモロ（tremolo.musicxml）', () => {
  /** 展開した再生用データ */
  async function tremoloScore(page: Page): Promise<PlaybackScore> {
    await page.goto('./')
    return extractPlaybackScore(page, 'tremolo.musicxml')
  }

  test('片手のオクターブ（C5・C6）は，C5 と C6 を交互に打つ', async ({ page }) => {
    const score = await tremoloScore(page)
    expect(notesBetween(score, 0, 4).map((n) => n.midi)).toEqual([
      MIDI.C5,
      MIDI.C6,
      MIDI.C5,
      MIDI.C6,
    ])
  })

  test('各組の最初の 1 打はふつうの音色・強さで，以降は柔らかい音色で弱めに打つ', async ({
    page,
  }) => {
    const score = await tremoloScore(page)
    const notes = notesBetween(score, 0, 4)
    expect(notes.map((n) => [n.isSoft === true, (n.velocity ?? 1) < 1])).toEqual([
      [false, false],
      [false, false],
      [true, true],
      [true, true],
    ])
  })

  test('片手の C2・G2・C3 は，C2 と G2+C3 を交互に打ち，G2+C3 を弱める', async ({ page }) => {
    const score = await tremoloScore(page)
    const notes = notesBetween(score, 4, 8)
    const firstPair = notes.filter((n) => n.midi !== MIDI.C2)[0]
    expect({
      lowTimes: notes.filter((n) => n.midi === MIDI.C2).length,
      pairTimes: notes.filter((n) => n.midi === MIDI.G2).map((n) => round(n.time)),
      sameAsC3: notes.filter((n) => n.midi === MIDI.C3).map((n) => round(n.time)),
      firstIsLow: notes[0]?.midi,
      pairScale: firstPair?.velocity,
    }).toEqual({
      lowTimes: 2,
      pairTimes: notes.filter((n) => n.midi === MIDI.C3).map((n) => round(n.time)),
      sameAsC3: notes.filter((n) => n.midi === MIDI.G2).map((n) => round(n.time)),
      firstIsLow: MIDI.C2,
      pairScale: expect.closeTo(tremoloPartScale(2, 1)),
    })
  })

  test('両手のトレモロは，左手 → 右手 → 左手 … と交互に打つ', async ({ page }) => {
    const score = await tremoloScore(page)
    expect(notesBetween(score, 8, 12).map((n) => n.hand)).toEqual([
      'left',
      'right',
      'left',
      'right',
    ])
  })

  test('タイで続くトレモロは，続きの小節でも打ち直し，続きの最初の 1 打も柔らかい音色で打つ', async ({
    page,
  }) => {
    const score = await tremoloScore(page)
    const continued = notesBetween(score, 16, 18).filter((n) => n.midi === MIDI.C5)
    // 斜線 2 本（16 分）で 2 拍 = 8 打
    expect({ count: continued.length, firstSoft: continued[0]?.isSoft }).toEqual({
      count: 8,
      firstSoft: true,
    })
  })

  test('タイの前の最後の 1 打は，続きの最初の打の頭から 0.11 秒後まで伸ばす（切れ目を作らない）', async ({
    page,
  }) => {
    const score = await tremoloScore(page)
    const last = notesBetween(score, 12, 16).at(-1)
    const overlapBeats = (TREMOLO_OVERLAP_SEC * SCORE_BPM) / 60
    expect(last === undefined ? null : last.time + last.duration).toBeCloseTo(
      16 + overlapBeats,
      BEAT_DIGITS,
    )
  })

  test('2 音の間のトレモロ（start・stop）は，書かれた音のとおりに 1 つずつ鳴らす', async ({
    page,
  }) => {
    const score = await tremoloScore(page)
    expect(
      notesBetween(score, 18, 20).map((n) => [n.time, n.duration, n.midi, n.isSoft ?? false]),
    ).toEqual([
      [18, 1, MIDI.D5, false],
      [19, 1, MIDI.E5, false],
    ])
  })

  test('トレモロがあってもカーソルの止まる位置は増えない', async ({ page }) => {
    const score = await tremoloScore(page)
    expect(score.steps.map((s) => s.time)).toEqual([0, 2, 4, 6, 8, 10, 12, 16, 18, 19])
  })

  test('「右手」で再生すると，両手のトレモロでは右手の番の打だけが鳴り，最後まで再生できる', async ({
    page,
  }) => {
    const parts = await openFast(page, 'tremolo.musicxml')
    await settingsParts(page).handButton('右手').click()
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)
    const record = await requireRecord(page)
    const score = scoreOf(record)
    const inBothHands = record.notes.filter((n) => {
      const time = score.notes[n.noteIndex]?.time ?? Number.NaN
      return time >= 8 && time < 12
    })
    expect(inBothHands.map((n) => n.hand)).toEqual(['right', 'right'])
    expect(record.notes.length).toBe(score.notes.filter((n) => n.hand === 'right').length)
  })
})

test.describe('グリッサンド（glissando.musicxml）', () => {
  /** 展開した再生用データ */
  async function glissandoScore(page: Page): Promise<PlaybackScore> {
    await page.goto('./')
    return extractPlaybackScore(page, 'glissando.musicxml')
  }

  test('終わりの音があるもの（C4 → C5）は，途中の白鍵を柔らかい音色で，終わりの音の頭より前に鳴らす', async ({
    page,
  }) => {
    const score = await glissandoScore(page)
    const glide = softNotes(notesBetween(score, 0, 4))
    expect({
      midis: glide.map((n) => n.midi),
      beforeEnd: glide.every((n) => n.time > 0 && n.time < 2),
      weaker: glide.every((n) => (n.velocity ?? 1) < 1),
    }).toEqual({ midis: [62, 64, 65, 67, 69, 71], beforeEnd: true, weaker: true })
  })

  test('終わりの音そのものはふつうの音色で 1 度だけ鳴らす', async ({ page }) => {
    const score = await glissandoScore(page)
    expect(
      notesBetween(score, 0, 4)
        .filter((n) => n.midi === MIDI.C5)
        .map((n) => [n.time, n.isSoft ?? false]),
    ).toEqual([[2, false]])
  })

  test('宙で終わる下行（C6 → C5）は，終わりの高さまでの白鍵を始まりの音の長さの中で鳴らす', async ({
    page,
  }) => {
    const score = await glissandoScore(page)
    const glide = softNotes(notesBetween(score, 4, 8))
    expect({
      midis: glide.map((n) => n.midi),
      inside: glide.every((n) => n.time + n.duration <= 6 + 1e-6),
    }).toEqual({ midis: [83, 81, 79, 77, 76, 74, MIDI.C5], inside: true })
  })

  test('前の終わりと次の始まりを兼ねる音（C4 → G4 → C4）では，上行と下行の両方を鳴らす', async ({
    page,
  }) => {
    const score = await glissandoScore(page)
    const glide = softNotes(notesBetween(score, 8, 12))
    expect({
      up: glide.filter((n) => n.time < 9).map((n) => n.midi),
      down: glide.filter((n) => n.time > 9).map((n) => n.midi),
    }).toEqual({ up: [62, 64, 65], down: [65, 64, 62] })
  })

  test('組にならない start は，鳴らし方を変えない', async ({ page }) => {
    const score = await glissandoScore(page)
    expect(
      notesBetween(score, 12, 16)
        .filter((n) => n.hand === 'right')
        .map((n) => [n.time, n.duration, n.midi, n.isSoft ?? false]),
    ).toEqual([
      [12, 2, MIDI.G4, false],
      [14, 2, 69, false],
    ])
  })

  test('グリッサンドがあってもカーソルの止まる位置は増えない', async ({ page }) => {
    const score = await glissandoScore(page)
    expect(score.steps.map((s) => s.time)).toEqual([0, 2, 4, 6, 8, 9, 10, 12, 14])
  })

  test('宙で終わるグリッサンドの小節だけをループすると，周ごとに途中の音も鳴る', async ({
    page,
  }) => {
    const parts = await openFast(page, 'glissando.musicxml')
    const session = await openTouchSession(page)
    await setLoop(page, session, parts, 1, 1)
    await play(parts)
    await expect
      .poll(async () => (await requireLoopRecord(page)).loopWraps.length, { timeout: 40_000 })
      .toBeGreaterThanOrEqual(1)
    await parts.stopButton.click()

    const record = await requireLoopRecord(page)
    const score = scoreOf(record)
    const wrap = record.loopWraps[0]?.audioTime ?? Number.NaN
    const firstCycle = record.notes.filter((n) => n.audioTime < wrap - 1e-4)
    const softIndices = score.notes.flatMap((n, index) => (n.isSoft === true ? [index] : []))
    expect(softIndices).toHaveLength(7)
    expect(firstCycle.map((n) => n.noteIndex).filter((i) => softIndices.includes(i))).toEqual(
      softIndices,
    )
  })

  test('グリッサンドの小節から再生を始めると，その小節のグリッサンドが鳴る', async ({ page }) => {
    const parts = await openFast(page, 'glissando.musicxml')
    const session = await openTouchSession(page)
    await tapMeasure(page, session, parts.viewer, 2)
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'paused')
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const record = await requireRecord(page)
    const score = scoreOf(record)
    const played = record.notes.map((n) => score.notes[n.noteIndex])
    expect(played.every((n) => n !== undefined && n.time >= 8 - 1e-6)).toBe(true)
    expect(
      played
        .filter((n) => n?.isSoft === true && n.time < 12)
        .map((n) => n?.midi)
        .sort(),
    ).toEqual([62, 62, 64, 64, 65, 65])
  })
})
