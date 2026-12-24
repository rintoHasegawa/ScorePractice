import { describe, expect, test } from 'vitest'
import { GRACE_NOTE_BEATS, GRACE_VELOCITY } from './grace-notes.ts'
import {
  buildPlaybackScore,
  collectChords,
  collectTempoMarks,
  handOfStaff,
  handsOfStaves,
  layOutMeasures,
  mergeTiedNotes,
} from './playback-score-builder.ts'
import type {
  TiedNoteEvent,
  WalkedChord,
  WalkedMeasure,
  WalkedNote,
  WalkedPosition,
} from './playback-score-builder.ts'
import type { Hand, NoteEvent } from './playback-score.ts'
import type { Swing } from './swing.ts'
import {
  TREMOLO_MAX_VELOCITY,
  TREMOLO_MIN_VELOCITY,
  TREMOLO_OVERLAP_SEC,
  tremoloPartScale,
} from './tremolo.ts'

// 再生用データの組み立て（SPEC_02「再生用データ」）を確かめる．
// 長さの入力は全音符 = 1，出力は拍数（4 分音符 = 1）．

/** 4/4 拍子 1 小節の長さ（全音符 = 1） */
const FOUR_FOUR = 1

/** 楽譜をたどって見つけた音を作る（タイなし・右手の段） */
function walkedNote(midi: number, lengthWholeNotes: number, overrides: Partial<WalkedNote> = {}) {
  return {
    lengthWholeNotes,
    midi,
    staffIndex: 0,
    isTiedFromPrevious: false,
    isTiedToNext: false,
    ...overrides,
  } satisfies WalkedNote
}

/** 小節の中の位置を作る（カーソルが止まる・テンポは書かれていない） */
function position(
  offsetWholeNotes: number,
  notes: WalkedNote[],
  overrides: Partial<WalkedPosition> = {},
): WalkedPosition {
  return { offsetWholeNotes, isCursorStop: true, bpm: null, notes, ...overrides }
}

/** 4/4 拍子の小節を作る */
function measure(
  sourceIndex: number,
  positions: WalkedPosition[],
  overrides: Partial<WalkedMeasure> = {},
): WalkedMeasure {
  return {
    sourceIndex,
    lengthWholeNotes: FOUR_FOUR,
    beatsPerMeasure: 4,
    beatUnit: 4,
    positions,
    ...overrides,
  }
}

/** 小節全体の長さの音 1 つだけの 4/4 拍子の小節 */
function wholeNoteMeasure(sourceIndex: number, midi: number): WalkedMeasure {
  return measure(sourceIndex, [position(0, [walkedNote(midi, 1)])])
}

/** タイの情報つきの音を作る */
function tiedNote(
  time: number,
  duration: number,
  midi: number,
  overrides: Partial<TiedNoteEvent> = {},
): TiedNoteEvent {
  return {
    time,
    duration,
    midi,
    hand: 'right',
    isTiedFromPrevious: false,
    isTiedToNext: false,
    ...overrides,
  }
}

describe('handOfStaff', () => {
  test.each<{ name: string; staff: number; hand: Hand }>([
    { name: '1 段目（0）は右手になる', staff: 0, hand: 'right' },
    { name: '2 段目（1）は左手になる', staff: 1, hand: 'left' },
    { name: '3 段目以降（2）も左手になる', staff: 2, hand: 'left' },
  ])('$name', ({ staff, hand }) => {
    expect(handOfStaff(staff)).toBe(hand)
  })

  test.each([
    { name: '負の番号ではエラーになる', staff: -1 },
    { name: '整数でない番号ではエラーになる', staff: 0.5 },
    { name: 'NaN ではエラーになる', staff: Number.NaN },
  ])('$name', ({ staff }) => {
    expect(() => handOfStaff(staff)).toThrow(Error)
  })
})

describe('layOutMeasures', () => {
  test('小節が無ければ空になる', () => {
    expect(layOutMeasures([])).toEqual([])
  })

  test('最初の小節の頭は 0 拍になる', () => {
    const [first] = layOutMeasures([measure(0, [])])
    expect(first?.startTime).toBe(0)
  })

  test('4/4 拍子の小節の長さは 4 拍になる', () => {
    const [first] = layOutMeasures([measure(0, [])])
    expect(first?.duration).toBeCloseTo(4)
  })

  test('小節の頭の位置は，前の小節の長さを積み上げた拍数になる', () => {
    const result = layOutMeasures([measure(0, []), measure(1, []), measure(2, [])])
    expect(result.map((m) => m.startTime)).toEqual([0, 4, 8])
  })

  test('弱起（3/4 拍子で 1 拍だけの最初の小節）は，長さが拍子より短い小節になり，次の小節は 1 拍目から始まる', () => {
    const pickup = measure(0, [], { lengthWholeNotes: 1 / 4, beatsPerMeasure: 3, beatUnit: 4 })
    const next = measure(1, [], { lengthWholeNotes: 3 / 4, beatsPerMeasure: 3, beatUnit: 4 })
    const result = layOutMeasures([pickup, next])
    expect(result).toEqual([
      { sourceIndex: 0, startTime: 0, duration: 1, beatsPerMeasure: 3, beatUnit: 4 },
      { sourceIndex: 1, startTime: 1, duration: 3, beatsPerMeasure: 3, beatUnit: 4 },
    ])
  })

  test('拍子が途中で変わる（4/4 → 3/4 → 6/8）と，各小節の長さと拍子がその小節のものになる', () => {
    const result = layOutMeasures([
      measure(0, []),
      measure(1, [], { lengthWholeNotes: 3 / 4, beatsPerMeasure: 3, beatUnit: 4 }),
      measure(2, [], { lengthWholeNotes: 6 / 8, beatsPerMeasure: 6, beatUnit: 8 }),
      measure(3, [], { lengthWholeNotes: 6 / 8, beatsPerMeasure: 6, beatUnit: 8 }),
    ])
    expect(result.map((m) => [m.startTime, m.duration, m.beatsPerMeasure, m.beatUnit])).toEqual([
      [0, 4, 4, 4],
      [4, 3, 3, 4],
      [7, 3, 6, 8],
      [10, 3, 6, 8],
    ])
  })

  test('繰り返しで同じ小節を 2 度通ると，同じ sourceIndex の小節が別の位置に 2 つ入る', () => {
    const result = layOutMeasures([measure(0, []), measure(1, []), measure(0, []), measure(1, [])])
    expect(result.map((m) => [m.sourceIndex, m.startTime])).toEqual([
      [0, 0],
      [1, 4],
      [0, 8],
      [1, 12],
    ])
  })

  test('3 連符のように割り切れない長さの小節が続いても，頭の位置は小数の誤差の範囲で正しい', () => {
    const third = measure(0, [], { lengthWholeNotes: 1 / 12, beatsPerMeasure: 1, beatUnit: 12 })
    const result = layOutMeasures([third, third, third, measure(1, [])])
    expect(result[3]?.startTime).toBeCloseTo(1)
  })

  test('長さ 0 の小節は，次の小節と同じ位置に並ぶ', () => {
    const result = layOutMeasures([measure(0, [], { lengthWholeNotes: 0 }), measure(1, [])])
    expect(result.map((m) => m.startTime)).toEqual([0, 0])
  })

  test('長さが負の小節があるとエラーになる', () => {
    expect(() => layOutMeasures([measure(0, [], { lengthWholeNotes: -0.25 })])).toThrow(Error)
  })
})

describe('mergeTiedNotes', () => {
  test('音が無ければ空になる', () => {
    expect(mergeTiedNotes([])).toEqual([])
  })

  test('タイの無い音は，そのままの時刻・長さ・高さ・手で出る', () => {
    expect(mergeTiedNotes([tiedNote(1, 2, 60, { hand: 'left' })])).toEqual([
      { time: 1, duration: 2, midi: 60, hand: 'left' },
    ])
  })

  test('タイでつながった 2 つの音は，長さを足した 1 つの音になる', () => {
    const result = mergeTiedNotes([
      tiedNote(0, 2, 60, { isTiedToNext: true }),
      tiedNote(2, 1, 60, { isTiedFromPrevious: true }),
    ])
    expect(result).toEqual([{ time: 0, duration: 3, midi: 60, hand: 'right' }])
  })

  test('3 つの音がタイで続くと，すべての長さを足した 1 つの音になる', () => {
    const result = mergeTiedNotes([
      tiedNote(0, 4, 48, { isTiedToNext: true }),
      tiedNote(4, 4, 48, { isTiedFromPrevious: true, isTiedToNext: true }),
      tiedNote(8, 2, 48, { isTiedFromPrevious: true }),
    ])
    expect(result).toEqual([{ time: 0, duration: 10, midi: 48, hand: 'right' }])
  })

  test('タイの後に同じ高さの音が続いても，タイの無い音は別の音になる', () => {
    const result = mergeTiedNotes([
      tiedNote(0, 2, 60, { isTiedToNext: true }),
      tiedNote(2, 1, 60, { isTiedFromPrevious: true }),
      tiedNote(3, 1, 60),
    ])
    expect(result).toEqual([
      { time: 0, duration: 3, midi: 60, hand: 'right' },
      { time: 3, duration: 1, midi: 60, hand: 'right' },
    ])
  })

  test('和音の一部だけがタイのとき，タイの音だけが伸び，他の音はそのまま残る', () => {
    const result = mergeTiedNotes([
      tiedNote(4, 4, 64),
      tiedNote(4, 4, 67, { isTiedToNext: true }),
      tiedNote(8, 2, 67, { isTiedFromPrevious: true }),
      tiedNote(8, 2, 72),
    ])
    expect(result).toEqual([
      { time: 4, duration: 4, midi: 64, hand: 'right' },
      { time: 4, duration: 6, midi: 67, hand: 'right' },
      { time: 8, duration: 2, midi: 72, hand: 'right' },
    ])
  })

  test('別の手の同じ高さの音とはつながらない', () => {
    const result = mergeTiedNotes([
      tiedNote(0, 2, 60, { hand: 'right', isTiedToNext: true }),
      tiedNote(2, 2, 60, { hand: 'left', isTiedFromPrevious: true }),
    ])
    expect(result).toEqual([
      { time: 0, duration: 2, midi: 60, hand: 'right' },
      { time: 2, duration: 2, midi: 60, hand: 'left' },
    ])
  })

  test('別の高さの音とはつながらない', () => {
    const result = mergeTiedNotes([
      tiedNote(0, 2, 60, { isTiedToNext: true }),
      tiedNote(2, 2, 62, { isTiedFromPrevious: true }),
    ])
    expect(result).toHaveLength(2)
  })

  test('つなぐ先の音が無い（前の音が無い）ときは，別の音として鳴らす', () => {
    expect(mergeTiedNotes([tiedNote(4, 2, 60, { isTiedFromPrevious: true })])).toEqual([
      { time: 4, duration: 2, midi: 60, hand: 'right' },
    ])
  })

  test('前の音の終わりと時刻が合わない（繰り返しで飛んだ等）ときは，別の音として鳴らす', () => {
    const result = mergeTiedNotes([
      tiedNote(0, 4, 60, { isTiedToNext: true }),
      tiedNote(8, 4, 60, { isTiedFromPrevious: true }),
    ])
    expect(result).toEqual([
      { time: 0, duration: 4, midi: 60, hand: 'right' },
      { time: 8, duration: 4, midi: 60, hand: 'right' },
    ])
  })

  test('前の音の終わりと時刻が小数の誤差だけずれていても，つながる', () => {
    const result = mergeTiedNotes([
      tiedNote(0, 1 / 3 + 1 / 3 + 1 / 3, 60, { isTiedToNext: true }),
      tiedNote(1, 1, 60, { isTiedFromPrevious: true }),
    ])
    expect(result).toHaveLength(1)
    expect(result[0]?.duration).toBeCloseTo(2)
  })

  test('左右の手で同時にタイが続いても，それぞれの手で 1 つずつにまとまる', () => {
    const result = mergeTiedNotes([
      tiedNote(0, 4, 67, { hand: 'right', isTiedToNext: true }),
      tiedNote(0, 4, 48, { hand: 'left', isTiedToNext: true }),
      tiedNote(4, 2, 67, { hand: 'right', isTiedFromPrevious: true }),
      tiedNote(4, 2, 48, { hand: 'left', isTiedFromPrevious: true }),
    ])
    expect(result).toEqual([
      { time: 0, duration: 6, midi: 67, hand: 'right' },
      { time: 0, duration: 6, midi: 48, hand: 'left' },
    ])
  })

  test('出てくる音にはタイの情報が含まれない', () => {
    const [note] = mergeTiedNotes([tiedNote(0, 1, 60, { isTiedToNext: true })])
    expect(Object.keys(note ?? {}).sort()).toEqual(['duration', 'hand', 'midi', 'time'])
  })

  describe('同じ手・同じ高さの音が 2 つの声部にあるとき', () => {
    test('タイの途中に同じ頭のタイの無い音があっても，タイの音は 1 つにまとまる', () => {
      const result = mergeTiedNotes([
        tiedNote(0, 4, 60, { isTiedToNext: true }),
        tiedNote(0, 1, 60),
        tiedNote(4, 4, 60, { isTiedFromPrevious: true }),
      ])
      expect(result).toEqual([
        { time: 0, duration: 8, midi: 60, hand: 'right' },
        { time: 0, duration: 1, midi: 60, hand: 'right' },
      ])
    })

    test('タイの音を伸ばしている間にタイの無い音が鳴っても，タイの音は 1 つにまとまる', () => {
      const result = mergeTiedNotes([
        tiedNote(0, 4, 60, { isTiedToNext: true }),
        tiedNote(2, 1, 60),
        tiedNote(4, 4, 60, { isTiedFromPrevious: true }),
      ])
      expect(result).toEqual([
        { time: 0, duration: 8, midi: 60, hand: 'right' },
        { time: 2, duration: 1, midi: 60, hand: 'right' },
      ])
    })

    test('両方の声部がタイで続くと，それぞれ 1 つにまとまる', () => {
      const result = mergeTiedNotes([
        tiedNote(0, 4, 60, { isTiedToNext: true }),
        tiedNote(0, 4, 60, { isTiedToNext: true }),
        tiedNote(4, 4, 60, { isTiedFromPrevious: true, isTiedToNext: true }),
        tiedNote(4, 4, 60, { isTiedFromPrevious: true }),
        tiedNote(8, 2, 60, { isTiedFromPrevious: true }),
      ])
      expect(result).toEqual([
        { time: 0, duration: 10, midi: 60, hand: 'right' },
        { time: 0, duration: 8, midi: 60, hand: 'right' },
      ])
    })

    test('終わりの位置が違うタイは，それぞれ終わりの位置が合う音につながる', () => {
      const result = mergeTiedNotes([
        tiedNote(0, 4, 60, { isTiedToNext: true }),
        tiedNote(1, 1, 60, { isTiedToNext: true }),
        tiedNote(2, 1, 60, { isTiedFromPrevious: true }),
        tiedNote(4, 4, 60, { isTiedFromPrevious: true }),
      ])
      expect(result).toEqual([
        { time: 0, duration: 8, midi: 60, hand: 'right' },
        { time: 1, duration: 2, midi: 60, hand: 'right' },
      ])
    })
  })
})

describe('collectTempoMarks', () => {
  test('位置が無ければ，曲頭に 120 を入れる', () => {
    expect(collectTempoMarks([])).toEqual([{ time: 0, bpm: 120 }])
  })

  test('テンポが書かれていなければ，曲頭に 120 だけを入れる', () => {
    const result = collectTempoMarks([
      { time: 0, bpm: null },
      { time: 2, bpm: null },
      { time: 4, bpm: null },
    ])
    expect(result).toEqual([{ time: 0, bpm: 120 }])
  })

  test('曲頭のテンポがそのまま先頭に入る', () => {
    expect(collectTempoMarks([{ time: 0, bpm: 100 }])).toEqual([{ time: 0, bpm: 100 }])
  })

  test('続けて同じテンポの所は 1 つにまとめる', () => {
    const result = collectTempoMarks([
      { time: 0, bpm: 100 },
      { time: 1, bpm: 100 },
      { time: 2, bpm: 100 },
    ])
    expect(result).toEqual([{ time: 0, bpm: 100 }])
  })

  test('テンポが変わった位置ごとに 1 つずつ入る', () => {
    const result = collectTempoMarks([
      { time: 0, bpm: 120 },
      { time: 4, bpm: 120 },
      { time: 6, bpm: 100 },
      { time: 8, bpm: 80 },
      { time: 11, bpm: 80 },
      { time: 14, bpm: 60 },
    ])
    expect(result).toEqual([
      { time: 0, bpm: 120 },
      { time: 6, bpm: 100 },
      { time: 8, bpm: 80 },
      { time: 14, bpm: 60 },
    ])
  })

  test('元のテンポに戻った所も，新しい指定として入る', () => {
    const result = collectTempoMarks([
      { time: 0, bpm: 120 },
      { time: 4, bpm: 90 },
      { time: 8, bpm: 120 },
    ])
    expect(result).toEqual([
      { time: 0, bpm: 120 },
      { time: 4, bpm: 90 },
      { time: 8, bpm: 120 },
    ])
  })

  test('最初の位置が曲頭より後でも，先頭は time = 0 になる', () => {
    const result = collectTempoMarks([{ time: 1, bpm: 90 }])
    expect(result[0]).toEqual({ time: 0, bpm: 90 })
  })

  test('曲の途中からテンポが書かれている曲では，曲頭が 120 になり，書かれた位置からそのテンポになる', () => {
    const result = collectTempoMarks([
      { time: 0, bpm: null },
      { time: 4, bpm: 90 },
    ])
    expect(result).toEqual([
      { time: 0, bpm: 120 },
      { time: 4, bpm: 90 },
    ])
  })

  test('同じ位置でテンポが 2 度変わると，後の値の 1 つだけが入る', () => {
    const result = collectTempoMarks([
      { time: 0, bpm: 120 },
      { time: 4, bpm: 100 },
      { time: 4, bpm: 80 },
    ])
    expect(result).toEqual([
      { time: 0, bpm: 120 },
      { time: 4, bpm: 80 },
    ])
  })
  test('曲頭のテンポが 0 なら，書かれていないものとして曲頭に 120 を入れる', () => {
    expect(collectTempoMarks([{ time: 0, bpm: 0 }])).toEqual([{ time: 0, bpm: 120 }])
  })

  test('途中のテンポが 0 以下・有限でない所は ♩= 120 として扱い，前の 120 とまとめる', () => {
    const result = collectTempoMarks([
      { time: 0, bpm: 120 },
      { time: 2, bpm: 0 },
      { time: 4, bpm: -30 },
      { time: 6, bpm: Number.NaN },
      { time: 8, bpm: 90 },
      { time: 10, bpm: Number.POSITIVE_INFINITY },
    ])
    expect(result).toEqual([
      { time: 0, bpm: 120 },
      { time: 8, bpm: 90 },
      { time: 10, bpm: 120 },
    ])
  })
})

describe('buildPlaybackScore', () => {
  test('音の時刻は，小節の頭の位置に小節の中の位置を足した拍数になる', () => {
    const score = buildPlaybackScore({
      measures: [
        wholeNoteMeasure(0, 60),
        measure(1, [
          position(0, [walkedNote(62, 1 / 2)]),
          position(1 / 2, [walkedNote(64, 1 / 2)]),
        ]),
      ],
    })
    expect(score.notes).toEqual([
      { time: 0, duration: 4, midi: 60, hand: 'right' },
      { time: 4, duration: 2, midi: 62, hand: 'right' },
      { time: 6, duration: 2, midi: 64, hand: 'right' },
    ])
  })

  test('2 段目の譜表の音は左手，1 段目の音は右手になる', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [position(0, [walkedNote(60, 1), walkedNote(48, 1, { staffIndex: 1 })])]),
      ],
    })
    expect(score.notes.map((n) => [n.midi, n.hand])).toEqual([
      [60, 'right'],
      [48, 'left'],
    ])
  })

  test('3 段目の譜表の音も左手になる', () => {
    const score = buildPlaybackScore({
      measures: [measure(0, [position(0, [walkedNote(36, 1, { staffIndex: 2 })])])],
    })
    expect(score.notes[0]?.hand).toBe<Hand>('left')
  })

  test('カーソルの止まる位置は，その位置の時刻と，属する小節の再生順の添字を持つ', () => {
    const score = buildPlaybackScore({
      measures: [
        wholeNoteMeasure(0, 60),
        measure(1, [
          position(0, [walkedNote(62, 1 / 2)]),
          position(1 / 2, [walkedNote(64, 1 / 2)]),
        ]),
      ],
    })
    expect(score.steps).toEqual([
      { time: 0, measureIndex: 0 },
      { time: 4, measureIndex: 1 },
      { time: 6, measureIndex: 1 },
    ])
  })

  test('休符だけの位置（鳴らす音が無い）でも，カーソルは止まる', () => {
    const score = buildPlaybackScore({
      measures: [measure(0, [position(0, [walkedNote(60, 1 / 2)]), position(1 / 2, [])])],
    })
    expect(score.steps.map((s) => s.time)).toEqual([0, 2])
  })

  test('休符だけの小節は，音を足さずに小節とカーソルの位置を持つ', () => {
    const score = buildPlaybackScore({
      measures: [wholeNoteMeasure(0, 60), measure(1, [position(0, [])]), wholeNoteMeasure(2, 64)],
    })
    expect({
      notes: score.notes.map((n) => n.time),
      steps: score.steps,
      measures: score.measures.map((m) => m.startTime),
    }).toEqual({
      notes: [0, 8],
      steps: [
        { time: 0, measureIndex: 0 },
        { time: 4, measureIndex: 1 },
        { time: 8, measureIndex: 2 },
      ],
      measures: [0, 4, 8],
    })
  })

  test('片方の手にしか音が無い小節では，その手の音だけが入る', () => {
    const score = buildPlaybackScore({
      measures: [measure(0, [position(0, [walkedNote(48, 1, { staffIndex: 1 })])])],
    })
    expect(score.notes).toEqual([{ time: 0, duration: 4, midi: 48, hand: 'left' }])
  })

  test('カーソルが止まらない位置（表示されない音符だけの位置）の音は鳴らすが，カーソルの位置には入れない', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(60, 1 / 2)]),
          position(1 / 2, [walkedNote(64, 1 / 2)], { isCursorStop: false }),
        ]),
      ],
    })
    expect({ notes: score.notes.length, steps: score.steps.map((s) => s.time) }).toEqual({
      notes: 2,
      steps: [0],
    })
  })

  test('弱起の曲では，最初の小節が拍子より短く，次の小節の音はその長さの後から始まる', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [position(0, [walkedNote(67, 1 / 4)])], {
          lengthWholeNotes: 1 / 4,
          beatsPerMeasure: 3,
          beatUnit: 4,
        }),
        measure(1, [position(0, [walkedNote(72, 3 / 4)])], {
          lengthWholeNotes: 3 / 4,
          beatsPerMeasure: 3,
          beatUnit: 4,
        }),
      ],
    })
    expect({
      measures: score.measures.map((m) => [m.startTime, m.duration]),
      notes: score.notes.map((n) => [n.time, n.duration]),
    }).toEqual({
      measures: [
        [0, 1],
        [1, 3],
      ],
      notes: [
        [0, 1],
        [1, 3],
      ],
    })
  })

  test('繰り返しで同じ小節を 2 度通ると，2 度目の音とカーソルの位置は再生順の後の時刻に入る', () => {
    const score = buildPlaybackScore({
      measures: [wholeNoteMeasure(0, 60), wholeNoteMeasure(1, 62), wholeNoteMeasure(1, 62)],
    })
    expect({
      measures: score.measures.map((m) => [m.sourceIndex, m.startTime]),
      notes: score.notes.map((n) => [n.time, n.midi]),
      steps: score.steps,
    }).toEqual({
      measures: [
        [0, 0],
        [1, 4],
        [1, 8],
      ],
      notes: [
        [0, 60],
        [4, 62],
        [8, 62],
      ],
      steps: [
        { time: 0, measureIndex: 0 },
        { time: 4, measureIndex: 1 },
        { time: 8, measureIndex: 2 },
      ],
    })
  })

  test('小節をまたぐタイは，1 つの音にまとまる', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [position(0, [walkedNote(48, 1, { staffIndex: 1, isTiedToNext: true })])]),
        measure(1, [
          position(0, [walkedNote(48, 1 / 2, { staffIndex: 1, isTiedFromPrevious: true })]),
          position(1 / 2, [walkedNote(43, 1 / 2, { staffIndex: 1 })]),
        ]),
      ],
    })
    expect(score.notes).toEqual([
      { time: 0, duration: 6, midi: 48, hand: 'left' },
      { time: 6, duration: 2, midi: 43, hand: 'left' },
    ])
  })

  test('タイの先の音の位置でも，カーソルは止まる', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [position(0, [walkedNote(60, 1, { isTiedToNext: true })])]),
        measure(1, [position(0, [walkedNote(60, 1, { isTiedFromPrevious: true })])]),
      ],
    })
    expect(score.steps.map((s) => s.time)).toEqual([0, 4])
  })

  test('拍子が途中で変わる曲では，6/8 拍子の小節の付点 4 分音符が 1.5 拍おきに並ぶ', () => {
    const score = buildPlaybackScore({
      measures: [
        wholeNoteMeasure(0, 60),
        measure(
          1,
          [position(0, [walkedNote(72, 3 / 8)]), position(3 / 8, [walkedNote(67, 3 / 8)])],
          { lengthWholeNotes: 6 / 8, beatsPerMeasure: 6, beatUnit: 8 },
        ),
      ],
    })
    expect(score.notes.map((n) => [n.time, n.duration])).toEqual([
      [0, 4],
      [4, 1.5],
      [5.5, 1.5],
    ])
  })

  test('テンポが書かれていなければ，テンポは曲頭の 120 だけになる', () => {
    const score = buildPlaybackScore({ measures: [wholeNoteMeasure(0, 60)] })
    expect(score.tempos).toEqual([{ time: 0, bpm: 120 }])
  })

  test('小節の途中でテンポが変わると，その位置の時刻でテンポが入る', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [position(0, [walkedNote(60, 1)], { bpm: 120 })]),
        measure(1, [
          position(0, [walkedNote(67, 1 / 2)], { bpm: 120 }),
          position(1 / 2, [walkedNote(69, 1 / 2)], { bpm: 100 }),
        ]),
      ],
    })
    expect(score.tempos).toEqual([
      { time: 0, bpm: 120 },
      { time: 6, bpm: 100 },
    ])
  })

  test('小節が無ければ，音・カーソル・小節は空で，テンポは曲頭の 120 になる', () => {
    expect(buildPlaybackScore({ measures: [] })).toEqual({
      notes: [],
      steps: [],
      measures: [],
      tempos: [{ time: 0, bpm: 120 }],
    })
  })

  test('長さが負の小節があるとエラーになる', () => {
    expect(() =>
      buildPlaybackScore({ measures: [measure(0, [], { lengthWholeNotes: -1 })] }),
    ).toThrow(Error)
  })

  test('譜表の番号が負の音があるとエラーになる', () => {
    expect(() =>
      buildPlaybackScore({
        measures: [measure(0, [position(0, [walkedNote(60, 1, { staffIndex: -1 })])])],
      }),
    ).toThrow(Error)
  })
})

describe('collectChords', () => {
  /** コード名を作る（小節の頭からの位置は全音符 = 1） */
  function walkedChord(
    offsetWholeNotes: number,
    rootPitchClass: number,
    kindName: string | null = 'major',
    bassPitchClass: number | null = null,
  ): WalkedChord {
    return { offsetWholeNotes, rootPitchClass, kindName, bassPitchClass }
  }

  test('小節の中の位置を，再生順の拍数にする', () => {
    const walked = [
      measure(0, [], { chords: [walkedChord(0, 0)] }),
      measure(1, [], { chords: [walkedChord(1 / 2, 7)] }),
    ]
    expect(collectChords(walked, layOutMeasures(walked)).map((c) => c.time)).toEqual([0, 6])
  })

  test('種類の名前（OSMD の名前）を MusicXML の種類にそろえ，根音とベース音を引き継ぐ', () => {
    const walked = [measure(0, [], { chords: [walkedChord(0, 2, 'minorseventh', 9)] })]
    expect(collectChords(walked, layOutMeasures(walked))).toEqual([
      { time: 0, rootPitchClass: 2, kind: 'minor-seventh', bassPitchClass: 9 },
    ])
  })

  test('読めなかった種類（null）は長三和音になる', () => {
    const walked = [measure(0, [], { chords: [walkedChord(0, 0, null)] })]
    expect(collectChords(walked, layOutMeasures(walked))[0]?.kind).toBe('major')
  })

  test('小節の中のコード名は位置の順に並べる', () => {
    const walked = [measure(0, [], { chords: [walkedChord(1 / 2, 7), walkedChord(0, 0)] })]
    expect(collectChords(walked, layOutMeasures(walked)).map((c) => c.rootPitchClass)).toEqual([
      0, 7,
    ])
  })

  test('同じ位置に 2 つあるときは，先のもの（上の段のもの）を使う', () => {
    const walked = [measure(0, [], { chords: [walkedChord(0, 0), walkedChord(0, 9, 'minor')] })]
    expect(collectChords(walked, layOutMeasures(walked))).toEqual([
      { time: 0, rootPitchClass: 0, kind: 'major', bassPitchClass: null },
    ])
  })

  test('繰り返しで 2 度通る小節のコード名は，2 度入る', () => {
    const m1 = measure(1, [], { chords: [walkedChord(0, 7)] })
    const walked = [measure(0, [], { chords: [walkedChord(0, 0)] }), m1, m1]
    expect(collectChords(walked, layOutMeasures(walked)).map((c) => c.time)).toEqual([0, 4, 8])
  })

  test('N.C.（none）もコード名として入る', () => {
    const walked = [measure(0, [], { chords: [walkedChord(0, 0, 'none')] })]
    expect(collectChords(walked, layOutMeasures(walked))[0]?.kind).toBe('none')
  })

  test('コード名の無い小節だけなら空になる', () => {
    const walked = [measure(0, []), measure(1, [])]
    expect(collectChords(walked, layOutMeasures(walked))).toEqual([])
  })

  test('buildPlaybackScore は，コード名の無い楽譜では chords を省く', () => {
    expect('chords' in buildPlaybackScore({ measures: [wholeNoteMeasure(0, 60)] })).toBe(false)
  })

  test('buildPlaybackScore は，コード名のある楽譜では chords を入れる', () => {
    const score = buildPlaybackScore({
      measures: [measure(0, [position(0, [walkedNote(60, 1)])], { chords: [walkedChord(0, 0)] })],
    })
    expect(score.chords).toEqual([
      { time: 0, rootPitchClass: 0, kind: 'major', bassPitchClass: null },
    ])
  })
})

describe('buildPlaybackScore: 奏法の無い楽譜', () => {
  test('強さ（velocity）と音色（isSoft）を付けない', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(60, 1 / 2, { isTiedToNext: true }), walkedNote(48, 1 / 2)]),
          position(1 / 2, [walkedNote(60, 1 / 2, { isTiedFromPrevious: true })]),
        ]),
      ],
    })
    expect(score.notes.every((n) => !('velocity' in n) && !('isSoft' in n))).toBe(true)
  })
})

describe('buildPlaybackScore: スウィング', () => {
  /** 8 分のスウィング 2:1 */
  const SWING: Swing = { first: 2, second: 1, unitBeats: 0.5 }

  /** 8 分音符を 4 つ並べた位置（スウィングの指定つき） */
  function eighths(swing: Swing | null): WalkedPosition[] {
    return [0, 1, 2, 3].map((i) =>
      position(i / 8, [walkedNote(60 + i, 1 / 8)], swing === null ? {} : { swing }),
    )
  }

  test('拍の裏で始まる音の頭を 2:1 の位置へ遅らせ，その位置で終わる音の終わりも合わせる', () => {
    const score = buildPlaybackScore({ measures: [measure(0, eighths(SWING))] })
    expect(score.notes.map((n) => [n.time, n.duration])).toEqual([
      [0, expect.closeTo(2 / 3)],
      [expect.closeTo(2 / 3), expect.closeTo(1 / 3)],
      [1, expect.closeTo(2 / 3)],
      [expect.closeTo(1 + 2 / 3), expect.closeTo(1 / 3)],
    ])
  })

  test('カーソルの位置も同じだけ動かす（止まる位置の数は変えない）', () => {
    const score = buildPlaybackScore({ measures: [measure(0, eighths(SWING))] })
    expect(score.steps.map((s) => s.time)).toEqual(
      [0, 2 / 3, 1, 1 + 2 / 3].map((v) => expect.closeTo(v)),
    )
  })

  test('<straight/> で解除した後は動かさない', () => {
    const score = buildPlaybackScore({
      measures: [measure(0, eighths(SWING)), measure(1, eighths(null))],
    })
    expect(score.notes.slice(4).map((n) => n.time)).toEqual([4, 4.5, 5, 5.5])
  })

  test('3 連符の位置は動かさない', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(
          0,
          [0, 1, 2].map((i) => position(i / 12, [walkedNote(60 + i, 1 / 12)], { swing: SWING })),
        ),
      ],
    })
    expect(score.notes.map((n) => n.time)).toEqual([0, 1 / 3, 2 / 3].map((v) => expect.closeTo(v)))
  })

  test('コード名の位置も同じだけ動かす', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, eighths(SWING), {
          chords: [
            { offsetWholeNotes: 1 / 8, rootPitchClass: 0, kindName: 'major', bassPitchClass: null },
          ],
        }),
      ],
    })
    expect(score.chords?.[0]?.time).toBeCloseTo(2 / 3)
  })

  test('小節の数と長さは変えない', () => {
    const score = buildPlaybackScore({ measures: [measure(0, eighths(SWING))] })
    expect(score.measures.map((m) => [m.startTime, m.duration])).toEqual([[0, 4]])
  })
})

describe('buildPlaybackScore: スウィングの弱起と動かさない組', () => {
  /** 8 分のスウィング 2:1 */
  const SWING: Swing = { first: 2, second: 1, unitBeats: 0.5 }

  /** スウィングの指定つきの位置を作る（位置と長さは拍数で受け取る） */
  function swungPosition(
    beats: number,
    notes: { midi: number; beats: number; staffIndex?: number }[],
    swing: Swing,
    overrides: Partial<WalkedPosition> = {},
  ): WalkedPosition {
    return position(
      beats / 4,
      notes.map((n) => walkedNote(n.midi, n.beats / 4, { staffIndex: n.staffIndex ?? 0 })),
      { swing, ...overrides },
    )
  }

  /** 音を高さの順に並べた [時刻, 長さ]（高さは書いた順に振る） */
  function byMidi(notes: readonly NoteEvent[]): [number, number][] {
    return [...notes].sort((a, b) => a.midi - b.midi).map((n) => [n.time, n.duration])
  }

  /** 2:1 の 8 分スウィングで，x.5 と x.625 に 32 分音符が続く 1 小節（Prema 72 小節と同じ形の自作データ） */
  function thirtySecondsMeasure(overrides: Partial<WalkedPosition> = {}): WalkedMeasure {
    return measure(0, [
      swungPosition(0, [{ midi: 60, beats: 0.5 }], SWING),
      swungPosition(0.5, [{ midi: 61, beats: 0.125 }], SWING, overrides),
      swungPosition(0.625, [{ midi: 62, beats: 0.125 }], SWING),
      swungPosition(0.75, [{ midi: 63, beats: 0.25 }], SWING),
      swungPosition(1, [{ midi: 64, beats: 0.5 }], SWING),
      swungPosition(1.5, [{ midi: 65, beats: 0.5 }], SWING),
      swungPosition(2, [{ midi: 66, beats: 2 }], SWING),
    ])
  }

  /** 4/4 拍子・1.5 拍の弱起（8 分音符 3 つ）と，次の 4/4 の小節（8 分音符 2 つと 3 拍の音） */
  function pickupMeasures(): WalkedMeasure[] {
    return [
      measure(
        0,
        [0, 0.5, 1].map((b, i) => swungPosition(b, [{ midi: 60 + i, beats: 0.5 }], SWING)),
        { lengthWholeNotes: 1.5 / 4 },
      ),
      measure(1, [
        swungPosition(0, [{ midi: 70, beats: 0.5 }], SWING),
        swungPosition(0.5, [{ midi: 71, beats: 0.5 }], SWING),
        swungPosition(1, [{ midi: 72, beats: 3 }], SWING),
      ]),
    ]
  }

  test('4/4・1.5 拍の弱起では，小節の終わりから数えて，小節の頭の音を約 0.1667 拍へ遅らせ，0.5 拍の音は動かさない', () => {
    const score = buildPlaybackScore({ measures: pickupMeasures() })
    expect(score.notes.filter((n) => n.midi < 70).map((n) => n.time)).toEqual(
      [1 / 6, 0.5, 1 + 1 / 6].map((v) => expect.closeTo(v)),
    )
  })

  test('4/4・0.5 拍の弱起では，小節の頭の音を約 0.1667 拍へ遅らせる', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [swungPosition(0, [{ midi: 60, beats: 0.5 }], SWING)], {
          lengthWholeNotes: 0.5 / 4,
        }),
        measure(1, [swungPosition(0, [{ midi: 70, beats: 4 }], SWING)]),
      ],
    })
    expect(score.notes.find((n) => n.midi === 60)?.time).toBeCloseTo(1 / 6)
  })

  test('弱起の次の小節は小節の頭から数える（頭から 0.5 拍の音を遅らせる）', () => {
    const score = buildPlaybackScore({ measures: pickupMeasures() })
    expect(score.notes.filter((n) => n.midi >= 70).map((n) => n.time)).toEqual(
      [1.5, 1.5 + 2 / 3, 2.5].map((v) => expect.closeTo(v)),
    )
  })

  test('x.5 と x.625 に 32 分音符が続く組は動かさず，書かれたとおりの位置と長さで鳴らす', () => {
    const score = buildPlaybackScore({ measures: [thirtySecondsMeasure()] })
    expect(byMidi(score.notes).slice(0, 4)).toEqual([
      [0, 0.5],
      [0.5, 0.125],
      [0.625, 0.125],
      [0.75, 0.25],
    ])
  })

  test('組を止めても，同じ曲の他の拍の組は遅らせる', () => {
    const score = buildPlaybackScore({ measures: [thirtySecondsMeasure()] })
    expect(byMidi(score.notes).slice(4, 6)).toEqual([
      [1, expect.closeTo(2 / 3)],
      [expect.closeTo(1 + 2 / 3), expect.closeTo(1 / 3)],
    ])
  })

  test('止めた組では，カーソルの止まる位置も動かさない', () => {
    const score = buildPlaybackScore({ measures: [thirtySecondsMeasure()] })
    expect(score.steps.map((s) => s.time).slice(0, 4)).toEqual(
      [0, 0.5, 0.625, 0.75].map((v) => expect.closeTo(v)),
    )
  })

  test('止めた組では，テンポの印の位置も動かさない', () => {
    // 位置ごとの bpm はその位置で効いているテンポのため，x.5 だけ 90 にすると x.5 に 90・x.625 に 120 の印が付く
    const score = buildPlaybackScore({ measures: [thirtySecondsMeasure({ bpm: 90 })] })
    expect(score.tempos.find((t) => t.bpm === 90)?.time).toBeCloseTo(0.5)
  })

  test('3:1 で裏からの 16 分音符 2 つの組は動かさない（長さが無くならない）', () => {
    const swing: Swing = { first: 3, second: 1, unitBeats: 0.5 }
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          swungPosition(0, [{ midi: 60, beats: 0.5 }], swing),
          swungPosition(0.5, [{ midi: 61, beats: 0.25 }], swing),
          swungPosition(0.75, [{ midi: 62, beats: 0.25 }], swing),
          swungPosition(1, [{ midi: 63, beats: 3 }], swing),
        ]),
      ],
    })
    expect(byMidi(score.notes).slice(0, 3)).toEqual([
      [0, 0.5],
      [0.5, 0.25],
      [0.75, 0.25],
    ])
  })

  test('1:3（前へ動かす）で表の 16 分音符 2 つの後の組は動かさない', () => {
    const swing: Swing = { first: 1, second: 3, unitBeats: 0.5 }
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          swungPosition(0, [{ midi: 60, beats: 0.25 }], swing),
          swungPosition(0.25, [{ midi: 61, beats: 0.25 }], swing),
          swungPosition(0.5, [{ midi: 62, beats: 0.5 }], swing),
          swungPosition(1, [{ midi: 63, beats: 3 }], swing),
        ]),
      ],
    })
    expect(byMidi(score.notes).slice(0, 3)).toEqual([
      [0, 0.25],
      [0.25, 0.25],
      [0.5, 0.5],
    ])
  })

  test('2:1 で 8 分の裏と別の手の 3 連符の 3 つ目が重なるときは，組を遅らせる', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          swungPosition(
            0,
            [
              { midi: 60, beats: 0.5 },
              { midi: 40, beats: 1 / 3, staffIndex: 1 },
            ],
            SWING,
          ),
          swungPosition(1 / 3, [{ midi: 41, beats: 1 / 3, staffIndex: 1 }], SWING),
          swungPosition(0.5, [{ midi: 61, beats: 0.5 }], SWING),
          swungPosition(2 / 3, [{ midi: 42, beats: 1 / 3, staffIndex: 1 }], SWING),
          swungPosition(1, [{ midi: 62, beats: 3 }], SWING),
        ]),
      ],
    })
    expect(score.notes.find((n) => n.midi === 61)?.time).toBeCloseTo(2 / 3)
  })

  test('組を止めるかは両手の音で決める（右手の 8 分の裏は，左手の 32 分音符が続けば動かさない）', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          swungPosition(
            0,
            [
              { midi: 60, beats: 0.5 },
              { midi: 40, beats: 0.5, staffIndex: 1 },
            ],
            SWING,
          ),
          swungPosition(
            0.5,
            [
              { midi: 61, beats: 0.5 },
              { midi: 41, beats: 0.125, staffIndex: 1 },
            ],
            SWING,
          ),
          swungPosition(0.625, [{ midi: 42, beats: 0.375, staffIndex: 1 }], SWING),
          swungPosition(1, [{ midi: 62, beats: 3 }], SWING),
        ]),
      ],
    })
    expect(score.notes.find((n) => n.midi === 61)?.time).toBeCloseTo(0.5)
  })

  test.each([
    ['2:1 の 8 分で x.5 と x.625 の 32 分音符', { first: 2, second: 1, unitBeats: 0.5 }],
    ['3:1 の 8 分', { first: 3, second: 1, unitBeats: 0.5 }],
    ['1:3 の 8 分', { first: 1, second: 3, unitBeats: 0.5 }],
    ['2:1 の 16 分', { first: 2, second: 1, unitBeats: 0.25 }],
  ] satisfies [string, Swing][])(
    '%s でも，すべての音の長さが正で，音の頭の順序が書かれた順のまま',
    (_, swing) => {
      // 8 分・16 分・32 分・3 連符を混ぜた両手の 1 小節（高さを書かれた位置の順に振る）
      const starts = [
        [0, 0.5],
        [0.5, 0.125],
        [0.625, 0.125],
        [0.75, 0.25],
        [1, 0.25],
        [1.25, 0.25],
        [1.5, 0.5],
        [2, 1 / 3],
        [2 + 1 / 3, 1 / 3],
        [2 + 2 / 3, 1 / 3],
        [3, 0.75],
        [3.75, 0.25],
      ]
      const score = buildPlaybackScore({
        measures: [
          measure(
            0,
            starts.map(([b = 0, len = 0], i) =>
              swungPosition(
                b,
                [
                  { midi: 60 + i, beats: len },
                  { midi: 30 + i, beats: len, staffIndex: 1 },
                ],
                swing,
              ),
            ),
          ),
        ],
      })
      const right = score.notes.filter((n) => n.hand === 'right').sort((a, b) => a.midi - b.midi)
      const times = right.map((n) => n.time)
      expect({
        allPositive: score.notes.every((n) => n.duration > 0),
        isOrdered: times.every((t, i) => i === 0 || t > (times[i - 1] ?? 0)),
      }).toEqual({ allPositive: true, isOrdered: true })
    },
  )
})

describe('buildPlaybackScore: トレモロ', () => {
  /** トレモロの音（斜線 1 本＝8 分で打つ） */
  function tremoloNote(
    midi: number,
    lengthWholeNotes: number,
    overrides: Partial<WalkedNote> = {},
  ) {
    return walkedNote(midi, lengthWholeNotes, { tremoloStrokes: 1, ...overrides })
  }

  /** 高さで絞った音（位置の順） */
  function notesOf(notes: readonly NoteEvent[], midi: number): NoteEvent[] {
    return notes.filter((n) => n.midi === midi)
  }

  test('1 つの音は，同じ音を書かれた刻みで連打する（♩= 120・2 拍・8 分で 4 打）', () => {
    const score = buildPlaybackScore({
      measures: [measure(0, [position(0, [tremoloNote(60, 1 / 2)])])],
    })
    expect(notesOf(score.notes, 60)).toHaveLength(4)
  })

  test('最初の 1 打は元の強さ・ふつうの音色，以降は柔らかい音色で 0.7〜0.92 の強さになる', () => {
    const score = buildPlaybackScore({
      measures: [measure(0, [position(0, [tremoloNote(60, 1 / 2)])])],
    })
    const [first, ...rest] = notesOf(score.notes, 60)
    expect(first === undefined ? null : ['velocity' in first, 'isSoft' in first]).toEqual([
      false,
      false,
    ])
    for (const n of rest) {
      expect(n.isSoft).toBe(true)
      expect(n.velocity).toBeGreaterThanOrEqual(TREMOLO_MIN_VELOCITY)
      expect(n.velocity).toBeLessThanOrEqual(TREMOLO_MAX_VELOCITY)
    }
  })

  test('最後の 1 打は音の終わりまで鳴らす', () => {
    const score = buildPlaybackScore({
      measures: [measure(0, [position(0, [tremoloNote(60, 1 / 2)]), position(1 / 2, [])])],
    })
    const last = notesOf(score.notes, 60).at(-1)
    expect(last === undefined ? null : last.time + last.duration).toBeCloseTo(2)
  })

  test('各打は次の打の頭から 0.11 秒後まで鳴らし続ける', () => {
    const score = buildPlaybackScore({
      measures: [measure(0, [position(0, [tremoloNote(60, 1 / 2)])])],
    })
    const [first, second] = notesOf(score.notes, 60)
    const overlapBeats = (TREMOLO_OVERLAP_SEC * 120) / 60
    expect(first === undefined ? null : first.time + first.duration).toBeCloseTo(
      (second?.time ?? Number.NaN) + overlapBeats,
    )
  })

  test('片手のオクターブ（C5・C6）は，低い音から 2 組に分けて交互に打つ', () => {
    const score = buildPlaybackScore({
      measures: [measure(0, [position(0, [tremoloNote(72, 1 / 2), tremoloNote(84, 1 / 2)])])],
    })
    const order = [...score.notes].sort((a, b) => a.time - b.time).map((n) => n.midi)
    expect(order).toEqual([72, 84, 72, 84])
  })

  test('交互に打つとき，後の組の最初の 1 打も元の強さ・ふつうの音色で鳴らす', () => {
    const score = buildPlaybackScore({
      measures: [measure(0, [position(0, [tremoloNote(72, 1 / 2), tremoloNote(84, 1 / 2)])])],
    })
    const [firstHigh] = notesOf(score.notes, 84)
    expect(
      firstHigh === undefined ? null : ['velocity' in firstHigh, 'isSoft' in firstHigh],
    ).toEqual([false, false])
  })

  test('片手の C2・G2・C3 は，C2 と G2+C3 に分けて交互に打ち，G2+C3 を約 0.87 倍に弱める', () => {
    const staff = { staffIndex: 1 }
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [
            tremoloNote(36, 1 / 2, staff),
            tremoloNote(43, 1 / 2, staff),
            tremoloNote(48, 1 / 2, staff),
          ]),
        ]),
      ],
    })
    const [firstG] = notesOf(score.notes, 43)
    const [firstC2] = notesOf(score.notes, 36)
    expect({
      lowFirst: firstC2?.time,
      pairTogether: notesOf(score.notes, 43).map((n) => n.time),
      scale: firstG?.velocity,
      soft: firstG?.isSoft,
    }).toEqual({
      lowFirst: 0,
      pairTogether: notesOf(score.notes, 48).map((n) => n.time),
      scale: expect.closeTo(tremoloPartScale(2, 1)),
      soft: undefined,
    })
  })

  test('両手に同じ位置のトレモロがあれば，左手 → 右手 → 左手 … と手の間で交互に打つ', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [tremoloNote(72, 1 / 2), tremoloNote(48, 1 / 2, { staffIndex: 1 })]),
        ]),
      ],
    })
    const order = [...score.notes].sort((a, b) => a.time - b.time).map((n) => n.hand)
    expect(order).toEqual(['left', 'right', 'left', 'right'])
  })

  test('両手のトレモロで，片方の手を消すと残った手は自分の番の打だけになる（半分の数）', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [tremoloNote(72, 1 / 2), tremoloNote(48, 1 / 2, { staffIndex: 1 })]),
        ]),
      ],
    })
    expect(score.notes.filter((n) => n.hand === 'right')).toHaveLength(2)
  })

  test('タイで続く次の音にもトレモロがあれば，続けて打ち直し，続きの最初の 1 打も柔らかい音色で鳴らす', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [position(0, [tremoloNote(60, 1, { isTiedToNext: true })])]),
        measure(1, [position(0, [tremoloNote(60, 1 / 2, { isTiedFromPrevious: true })])]),
      ],
    })
    const continued = notesOf(score.notes, 60).filter((n) => n.time >= 4 - 1e-9)
    expect({ count: continued.length, firstSoft: continued[0]?.isSoft }).toEqual({
      count: 4,
      firstSoft: true,
    })
  })

  test('タイで続く次の音にもトレモロがあれば，前の最後の 1 打を続きの最初の打の頭から 0.11 秒後まで伸ばす', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [position(0, [tremoloNote(60, 1, { isTiedToNext: true })])]),
        measure(1, [position(0, [tremoloNote(60, 1 / 2, { isTiedFromPrevious: true })])]),
      ],
    })
    const before = notesOf(score.notes, 60).filter((n) => n.time < 4 - 1e-9)
    const last = before.at(-1)
    const overlapBeats = (TREMOLO_OVERLAP_SEC * 120) / 60
    expect(last === undefined ? null : last.time + last.duration).toBeCloseTo(4 + overlapBeats)
  })

  test('タイで続く和音のトレモロは，交互の順を途切れさせない（前が低い音で終われば，続きは高い音から）', () => {
    // 2.5 拍目から 1.5 拍（8 分で 3 打: 低・高・低）の後，タイで次の小節へ続く
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, []),
          position(5 / 8, [
            tremoloNote(72, 3 / 8, { isTiedToNext: true }),
            tremoloNote(84, 3 / 8, { isTiedToNext: true }),
          ]),
        ]),
        measure(1, [
          position(0, [
            tremoloNote(72, 1 / 2, { isTiedFromPrevious: true }),
            tremoloNote(84, 1 / 2, { isTiedFromPrevious: true }),
          ]),
        ]),
      ],
    })
    const firstContinued = [...score.notes]
      .filter((n) => n.time >= 4 - 1e-9)
      .sort((a, b) => a.time - b.time)[0]
    expect(firstContinued?.midi).toBe(84)
  })

  test('タイで続く次の音にトレモロが無ければ，最後の 1 打をそのまま伸ばす', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [position(0, [tremoloNote(60, 1, { isTiedToNext: true })])]),
        measure(1, [position(0, [walkedNote(60, 1, { isTiedFromPrevious: true })])]),
      ],
    })
    const notes = notesOf(score.notes, 60)
    const last = notes.at(-1)
    expect({
      count: notes.length,
      end: last === undefined ? null : last.time + last.duration,
    }).toEqual({ count: 8, end: expect.closeTo(8) })
  })

  test('トレモロでもカーソルの止まる位置は増やさない', () => {
    const score = buildPlaybackScore({
      measures: [measure(0, [position(0, [tremoloNote(60, 1)])])],
    })
    expect(score.steps).toEqual([{ time: 0, measureIndex: 0 }])
  })

  test('同じ楽譜からは，毎回同じ打ち方になる', () => {
    const walk = () => ({
      measures: [measure(0, [position(0, [tremoloNote(60, 1, { tremoloStrokes: 3 })])])],
    })
    expect(buildPlaybackScore(walk())).toEqual(buildPlaybackScore(walk()))
  })
})

describe('buildPlaybackScore: グリッサンド', () => {
  /** 柔らかい音色の音（グリッサンドの途中の音） */
  function softNotes(notes: readonly NoteEvent[]): NoteEvent[] {
    return notes.filter((n) => n.isSoft === true)
  }

  test('終わりの音があるもの: 途中の白鍵を柔らかい音色で，終わりの音の頭より前に足す', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(60, 1 / 2, { glissandoStarts: [{ number: 1, endMidi: null }] })]),
          position(1 / 2, [walkedNote(72, 1 / 2, { glissandoStopNumbers: [1] })]),
        ]),
      ],
    })
    const glide = softNotes(score.notes)
    expect({
      midis: glide.map((n) => n.midi),
      inside: glide.every((n) => n.time > 0 && n.time < 2),
      weaker: glide.every((n) => (n.velocity ?? 1) < 1),
      hand: [...new Set(glide.map((n) => n.hand))],
    }).toEqual({ midis: [62, 64, 65, 67, 69, 71], inside: true, weaker: true, hand: ['right'] })
  })

  test('終わりの音があるもの: 始まりの音も途中の音と同じ位置（終わりの音の頭の少し後）まで響かせる', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(60, 1 / 2, { glissandoStarts: [{ number: 1, endMidi: null }] })]),
          position(1 / 2, [walkedNote(72, 1 / 2, { glissandoStopNumbers: [1] })]),
        ]),
      ],
    })
    const start = score.notes.find((n) => n.midi === 60)
    const glideEnds = softNotes(score.notes).map((n) => n.time + n.duration)
    // 2 拍（終わりの音の頭）+ 0.12 秒（♩ = 120 で 0.24 拍）
    expect(start?.duration).toBeCloseTo(2.24)
    expect(Math.max(...glideEnds)).toBeCloseTo(2.24)
  })

  describe('終わりの音があるもの: 始まりの音と終わりの音の間の休符', () => {
    const start = { glissandoStarts: [{ number: 1, endMidi: null }] }
    const stop = { glissandoStopNumbers: [1] }

    /** 音の終わりの位置のうち最も後のもの */
    function lastEndOf(notes: readonly NoteEvent[]): number {
      return Math.max(...notes.map((n) => n.time + n.duration))
    }

    /** 終わりの音（C5）を除いた音．休符の間に鳴っていないかを，その終わりの位置で確かめる */
    function notesBeforeStop(notes: readonly NoteEvent[]): NoteEvent[] {
      return notes.filter((n) => n.midi !== 72)
    }

    /** 0 拍に 4 分音符の C4，1 拍の休符の後，2 拍に C5（♩= 120） */
    const overRest = () =>
      buildPlaybackScore({
        measures: [
          measure(0, [
            position(0, [walkedNote(60, 1 / 4, start)]),
            position(1 / 2, [walkedNote(72, 1 / 2, stop)]),
          ]),
        ],
      })

    test('休符があるときは，始まりの音の長さの中で，その終わりの直前に途中の白鍵を滑らせる', () => {
      const glide = softNotes(overRest().notes)
      // 滑らせる時間は 0.2 秒（0.4 拍）．始まりの音の終わり（1 拍）の 0.4 拍前から
      expect({
        midis: glide.map((n) => n.midi),
        firstTime: glide[0]?.time,
        startsInside: glide.every((n) => n.time < 1),
      }).toEqual({
        midis: [62, 64, 65, 67, 69, 71],
        firstTime: expect.closeTo(0.6),
        startsInside: true,
      })
    })

    test('休符があるときは，始まりの音も途中の音も始まりの音の長さの終わりで離し，休符は無音になる', () => {
      const ends = notesBeforeStop(overRest().notes).map((n) => n.time + n.duration)
      expect(ends).toEqual(Array.from({ length: 7 }, () => expect.closeTo(1)))
    })

    test('休符があっても，終わりの音は書かれた位置のまま鳴る', () => {
      expect(overRest().notes.find((n) => n.midi === 72)?.time).toBeCloseTo(2)
    })

    test('始まりの音が短くて後に休符があるときは，滑らせる時間を始まりの音の長さの 9 割に収める', () => {
      const score = buildPlaybackScore({
        measures: [
          measure(0, [
            position(0, [walkedNote(60, 1 / 16, start)]),
            position(1 / 2, [walkedNote(72, 1 / 2, stop)]),
          ]),
        ],
      })
      // 16 分音符 = 0.25 拍．9 割の 0.225 拍で滑らせるので，0.025 拍から
      expect(softNotes(score.notes)[0]?.time).toBeCloseTo(0.025)
      expect(lastEndOf(notesBeforeStop(score.notes))).toBeCloseTo(0.25)
    })

    test('始まりの音がタイで続き，その後に休符があるときは，結んだ後の長さの終わりまでに滑らせ終える', () => {
      const score = buildPlaybackScore({
        measures: [
          measure(0, [
            position(0, [walkedNote(60, 1 / 4, { ...start, isTiedToNext: true })]),
            position(1 / 4, [walkedNote(60, 1 / 4, { isTiedFromPrevious: true })]),
            position(3 / 4, [walkedNote(72, 1 / 4, stop)]),
          ]),
        ],
      })
      expect(softNotes(score.notes)[0]?.time).toBeCloseTo(1.6)
      expect(lastEndOf(notesBeforeStop(score.notes))).toBeCloseTo(2)
    })

    /** 始まりの音が 8 分で打つトレモロ（2 打）で，終わりの音が stopWholeNotes にある */
    const fromTremolo = (stopWholeNotes: number) =>
      buildPlaybackScore({
        measures: [
          measure(0, [
            position(0, [walkedNote(60, 1 / 4, { ...start, tremoloStrokes: 1 })]),
            position(stopWholeNotes, [walkedNote(72, 1 / 4, stop)]),
          ]),
        ],
      })

    /** 途中の白鍵の音（トレモロの打ち直しも柔らかい音色なので，高さで絞る） */
    function glideNotes(notes: readonly NoteEvent[]): NoteEvent[] {
      return notes.filter((n) => n.midi > 60 && n.midi < 72)
    }

    test('始まりの音がトレモロで後に休符があるときは，トレモロ全体の長さの終わりまでに滑らせ終え，休符は無音になる', () => {
      const { notes } = fromTremolo(1 / 2)
      expect(glideNotes(notes)[0]?.time).toBeCloseTo(0.6)
      expect(lastEndOf(notesBeforeStop(notes))).toBeCloseTo(1)
    })

    test('始まりの音がトレモロで後に休符が無いときは，終わりの音の頭まで滑らせ，その少し後まで響かせる', () => {
      const { notes } = fromTremolo(1 / 4)
      expect(glideNotes(notes)[0]?.time).toBeCloseTo(0.6)
      expect(lastEndOf(glideNotes(notes))).toBeCloseTo(1.24)
    })

    test('終わりの音が交互に打つトレモロの後の組でも，休符が無ければ，その最初の打の頭まで滑らせる', () => {
      // 終わりの C5 は C4 と交互に打ち，書かれた位置（2 拍）より 1 打後に鳴り始める
      const score = buildPlaybackScore({
        measures: [
          measure(0, [
            position(0, [walkedNote(48, 1 / 2, start)]),
            position(1 / 2, [
              walkedNote(60, 1 / 2, { tremoloStrokes: 1 }),
              walkedNote(72, 1 / 2, { ...stop, tremoloStrokes: 1 }),
            ]),
          ]),
        ],
      })
      const stopTime = score.notes.find((n) => n.midi === 72)?.time ?? Number.NaN
      const glide = score.notes.filter((n) => n.midi > 48 && n.midi < 72 && n.midi !== 60)
      expect(stopTime).toBeGreaterThan(2)
      expect(lastEndOf(glide)).toBeCloseTo(stopTime + 0.24)
    })

    /** 2:1 の 8 分スウィングで，始まりの音が 1.5 拍（裏拍まで），終わりの音が stopWholeNotes にある */
    const swungGlissando = (stopWholeNotes: number) => {
      const swing: Swing = { first: 2, second: 1, unitBeats: 0.5 }
      return buildPlaybackScore({
        measures: [
          measure(0, [
            position(0, [walkedNote(60, 3 / 8, start)], { swing }),
            position(stopWholeNotes, [walkedNote(72, 1 / 8, stop)], { swing }),
          ]),
        ],
      })
    }

    test('終わりの音がスウィングの裏拍で遅れても，休符が無ければ，その頭まで滑らせて少し後まで響かせる', () => {
      // 1.5 拍はスウィングで 1 + 2/3 拍になる
      const { notes } = swungGlissando(3 / 8)
      expect(softNotes(notes)[0]?.time).toBeCloseTo(1 + 2 / 3 - 0.4)
      expect(lastEndOf(notesBeforeStop(notes))).toBeCloseTo(1 + 2 / 3 + 0.24)
    })

    test('始まりの音がスウィングの裏拍で終わって後に休符があるときは，スウィングした位置で離す', () => {
      const { notes } = swungGlissando(1 / 2)
      expect(softNotes(notes)[0]?.time).toBeCloseTo(1 + 2 / 3 - 0.4)
      expect(lastEndOf(notesBeforeStop(notes))).toBeCloseTo(1 + 2 / 3)
    })
  })

  test('始まりの音がトレモロのときは，最初の打を終わりの音まで伸ばさない', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [
            walkedNote(60, 1 / 2, {
              tremoloStrokes: 3,
              glissandoStarts: [{ number: 1, endMidi: null }],
            }),
          ]),
          position(1 / 2, [walkedNote(72, 1 / 2, { glissandoStopNumbers: [1] })]),
        ]),
      ],
    })
    const first = score.notes.find((n) => n.midi === 60)
    expect(first?.duration).toBeLessThan(1)
  })

  test('終わりの音と始まりの音は，ふつうの音色・強さのまま鳴らす', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(60, 1 / 2, { glissandoStarts: [{ number: 1, endMidi: null }] })]),
          position(1 / 2, [walkedNote(72, 1 / 2, { glissandoStopNumbers: [1] })]),
        ]),
      ],
    })
    const plain = score.notes.filter((n) => n.isSoft !== true)
    expect(plain.map((n) => [n.time, n.midi, n.velocity])).toEqual([
      [0, 60, undefined],
      [2, 72, undefined],
    ])
  })

  test('宙で終わるもの: 終わりの高さまでの白鍵と終わりの高さを，始まりの音の長さの中に足す', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(72, 1 / 2, { glissandoStarts: [{ number: 1, endMidi: 55 }] })]),
          position(1 / 2, [walkedNote(60, 1 / 2)]),
        ]),
      ],
    })
    const glide = softNotes(score.notes)
    expect({
      midis: glide.map((n) => n.midi),
      end: Math.max(...glide.map((n) => n.time + n.duration)) <= 2 + 1e-9,
    }).toEqual({ midis: [71, 69, 67, 65, 64, 62, 60, 59, 57, 55], end: true })
  })

  test('宙で終わる下行では，始まりの音を滑らせ終える位置より前で離す', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(72, 1 / 2, { glissandoStarts: [{ number: 1, endMidi: 55 }] })]),
        ]),
      ],
    })
    const start = score.notes.find((n) => n.midi === 72)
    expect(start?.duration).toBeLessThan(2)
  })

  test('1 つの音符が前のグリッサンドの終わりと次のグリッサンドの始まりを兼ねると，両方を滑らせる', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(60, 1 / 2, { glissandoStarts: [{ number: 1, endMidi: null }] })]),
          position(1 / 2, [
            walkedNote(67, 1 / 2, {
              glissandoStopNumbers: [1],
              glissandoStarts: [{ number: 2, endMidi: null }],
            }),
          ]),
        ]),
        measure(1, [position(0, [walkedNote(60, 1, { glissandoStopNumbers: [2] })])]),
      ],
    })
    const glide = softNotes(score.notes)
    expect({
      up: glide.filter((n) => n.time < 2).map((n) => n.midi),
      down: glide.filter((n) => n.time > 2).map((n) => n.midi),
    }).toEqual({ up: [62, 64, 65], down: [65, 64, 62] })
  })

  test('組にならない stop は鳴らし方を変えない', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(60, 1 / 2)]),
          position(1 / 2, [walkedNote(72, 1 / 2, { glissandoStopNumbers: [1] })]),
        ]),
      ],
    })
    expect(score.notes).toEqual([
      { time: 0, duration: 2, midi: 60, hand: 'right' },
      { time: 2, duration: 2, midi: 72, hand: 'right' },
    ])
  })

  test('組にならない start（終わりの音も終わりの高さも無い）は鳴らし方を変えない', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(60, 1 / 2, { glissandoStarts: [{ number: 1, endMidi: null }] })]),
          position(1 / 2, [walkedNote(72, 1 / 2)]),
        ]),
      ],
    })
    expect(score.notes).toEqual([
      { time: 0, duration: 2, midi: 60, hand: 'right' },
      { time: 2, duration: 2, midi: 72, hand: 'right' },
    ])
  })

  test('番号の違う stop とは組にしない', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(60, 1 / 2, { glissandoStarts: [{ number: 1, endMidi: null }] })]),
          position(1 / 2, [walkedNote(72, 1 / 2, { glissandoStopNumbers: [2] })]),
        ]),
      ],
    })
    expect(softNotes(score.notes)).toEqual([])
  })

  test('別のパートのグリッサンドが同じ番号で重なっても，それぞれのパートの中で組にする', () => {
    const start = { glissandoStarts: [{ number: 1, endMidi: null }] }
    const stop = { glissandoStopNumbers: [1] }
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [
            walkedNote(60, 1 / 2, { staffIndex: 0, ...start }),
            walkedNote(84, 1 / 2, { staffIndex: 1, ...start }),
          ]),
          position(1 / 2, [
            walkedNote(72, 1 / 2, { staffIndex: 0, ...stop }),
            walkedNote(96, 1 / 2, { staffIndex: 1, ...stop }),
          ]),
        ]),
      ],
      partStaffCounts: [1, 2],
    })
    const glide = softNotes(score.notes)
    expect({
      melody: glide.filter((n) => n.hand === 'melody').map((n) => n.midi),
      right: glide.filter((n) => n.hand === 'right').map((n) => n.midi),
    }).toEqual({ melody: [62, 64, 65, 67, 69, 71], right: [86, 88, 89, 91, 93, 95] })
  })

  test('同じパートの中で段をまたぐグリッサンド（右手から左手へ）は組にする', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [
            walkedNote(72, 1 / 2, {
              staffIndex: 1,
              glissandoStarts: [{ number: 1, endMidi: null }],
            }),
          ]),
          position(1 / 2, [walkedNote(60, 1 / 2, { staffIndex: 2, glissandoStopNumbers: [1] })]),
        ]),
      ],
      partStaffCounts: [1, 2],
    })
    expect(softNotes(score.notes).map((n) => n.midi)).toEqual([71, 69, 67, 65, 64, 62])
  })

  test('左手のグリッサンドの途中の音は左手になる', () => {
    const staff = { staffIndex: 1 }
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [
            walkedNote(48, 1 / 2, { ...staff, glissandoStarts: [{ number: 1, endMidi: null }] }),
          ]),
          position(1 / 2, [walkedNote(60, 1 / 2, { ...staff, glissandoStopNumbers: [1] })]),
        ]),
      ],
    })
    expect([...new Set(softNotes(score.notes).map((n) => n.hand))]).toEqual(['left'])
  })

  test('グリッサンドでもカーソルの止まる位置は増やさない', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(60, 1 / 2, { glissandoStarts: [{ number: 1, endMidi: null }] })]),
          position(1 / 2, [walkedNote(72, 1 / 2, { glissandoStopNumbers: [1] })]),
        ]),
      ],
    })
    expect(score.steps.map((s) => s.time)).toEqual([0, 2])
  })

  test('足した音も含めて，音は位置の順に並ぶ', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(60, 1 / 2, { glissandoStarts: [{ number: 1, endMidi: null }] })]),
          position(1 / 2, [walkedNote(72, 1 / 2, { glissandoStopNumbers: [1] })]),
        ]),
      ],
    })
    const times = score.notes.map((n) => n.time)
    expect(times).toEqual([...times].sort((a, b) => a - b))
  })
})

describe('buildPlaybackScore: 装飾音', () => {
  /** 装飾音の音（強さが GRACE_VELOCITY の音） */
  function graceNotes(notes: readonly NoteEvent[]): NoteEvent[] {
    return notes.filter((n) => n.velocity === GRACE_VELOCITY)
  }

  test('小節の途中: 本来の音の直前に 1/8 拍で置き，本来の音は動かさない', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(60, 1 / 4)]),
          position(1 / 4, [walkedNote(62, 1 / 4)], { graces: [{ staffIndex: 0, midis: [64] }] }),
        ]),
      ],
    })
    expect({
      grace: graceNotes(score.notes).map((n) => [n.time, n.duration, n.midi, n.hand]),
      main: score.notes.find((n) => n.midi === 62),
    }).toEqual({
      grace: [[1 - GRACE_NOTE_BEATS, GRACE_NOTE_BEATS, 64, 'right']],
      main: { time: 1, duration: 1, midi: 62, hand: 'right' },
    })
  })

  test('小節の頭: 前に出さず，本来の音の頭から鳴らして本来の音をその分遅らせる', () => {
    const score = buildPlaybackScore({
      measures: [
        wholeNoteMeasure(0, 55),
        measure(1, [
          position(0, [walkedNote(62, 1 / 4)], { graces: [{ staffIndex: 0, midis: [64] }] }),
        ]),
      ],
    })
    expect({
      grace: graceNotes(score.notes).map((n) => n.time),
      main: score.notes.find((n) => n.midi === 62),
    }).toEqual({
      grace: [4],
      main: { time: 4 + GRACE_NOTE_BEATS, duration: 1 - GRACE_NOTE_BEATS, midi: 62, hand: 'right' },
    })
  })

  test('2 つ続く装飾音は，楽譜の順に並べる', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(60, 1 / 4)]),
          position(1 / 4, [walkedNote(62, 1 / 4)], {
            graces: [
              { staffIndex: 0, midis: [64] },
              { staffIndex: 0, midis: [65] },
            ],
          }),
        ]),
      ],
    })
    expect(graceNotes(score.notes).map((n) => [n.time, n.midi])).toEqual([
      [1 - 2 * GRACE_NOTE_BEATS, 64],
      [1 - GRACE_NOTE_BEATS, 65],
    ])
  })

  test('和音の装飾音は同時に鳴らす', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(60, 1 / 4)]),
          position(1 / 4, [walkedNote(62, 1 / 4)], {
            graces: [{ staffIndex: 0, midis: [64, 67] }],
          }),
        ]),
      ],
    })
    expect(graceNotes(score.notes).map((n) => [n.time, n.midi])).toEqual([
      [1 - GRACE_NOTE_BEATS, 64],
      [1 - GRACE_NOTE_BEATS, 67],
    ])
  })

  test('同じ手の直前の音の鳴り始めより前には出さず，場所に合わせて詰める', () => {
    // 直前の右手の音は 0.75 拍に鳴り始める．3 つの装飾音を 1 拍目までの 0.25 拍に詰める
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(60, 3 / 16)]),
          position(3 / 16, [walkedNote(59, 1 / 16)]),
          position(1 / 4, [walkedNote(62, 1 / 4)], {
            graces: [
              { staffIndex: 0, midis: [64] },
              { staffIndex: 0, midis: [65] },
              { staffIndex: 0, midis: [67] },
            ],
          }),
        ]),
      ],
    })
    const times = graceNotes(score.notes).map((n) => n.time)
    expect(times).toEqual([0.75, 0.75 + 0.25 / 3, 0.75 + 0.5 / 3].map((v) => expect.closeTo(v)))
  })

  test('手は装飾音の書かれた段で決め，別の手の音には縛られない', () => {
    // 右手は 0.75 拍に音があるが，左手の装飾音は 1 拍目の直前に目安の長さで置ける
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(48, 1 / 4, { staffIndex: 1 })]),
          position(3 / 16, [walkedNote(60, 1 / 16)]),
          position(1 / 4, [walkedNote(50, 1 / 4, { staffIndex: 1 })], {
            graces: [
              { staffIndex: 1, midis: [52] },
              { staffIndex: 1, midis: [53] },
              { staffIndex: 1, midis: [55] },
            ],
          }),
        ]),
      ],
    })
    const graces = graceNotes(score.notes)
    expect({
      hands: [...new Set(graces.map((n) => n.hand))],
      times: graces.map((n) => n.time),
    }).toEqual({
      hands: ['left'],
      times: [1 - 3 * GRACE_NOTE_BEATS, 1 - 2 * GRACE_NOTE_BEATS, 1 - GRACE_NOTE_BEATS].map((v) =>
        expect.closeTo(v),
      ),
    })
  })

  test('装飾音の強さは本来の音よりやや弱い', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(60, 1 / 4)]),
          position(1 / 4, [walkedNote(62, 1 / 4)], { graces: [{ staffIndex: 0, midis: [64] }] }),
        ]),
      ],
    })
    // 強さの省略はふつうの強さ（1）
    const velocityOf = (midi: number): number =>
      score.notes.find((n) => n.midi === midi)?.velocity ?? 1
    expect(velocityOf(64)).toBeGreaterThan(0)
    expect(velocityOf(64)).toBeLessThan(velocityOf(62))
  })

  test('装飾音でもカーソルの止まる位置は増やさない', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(60, 1 / 4)], { graces: [{ staffIndex: 0, midis: [64] }] }),
        ]),
      ],
    })
    expect(score.steps).toEqual([{ time: 0, measureIndex: 0 }])
  })

  test('スウィングした音の装飾音は，スウィング後の本来の音の直前に置く', () => {
    const swing: Swing = { first: 2, second: 1, unitBeats: 0.5 }
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(60, 1 / 8)], { swing }),
          position(1 / 8, [walkedNote(62, 1 / 8)], {
            swing,
            graces: [{ staffIndex: 0, midis: [64] }],
          }),
        ]),
      ],
    })
    expect(graceNotes(score.notes)[0]?.time).toBeCloseTo(2 / 3 - GRACE_NOTE_BEATS)
  })
})

describe('handsOfStaves', () => {
  test('パートが 1 つで譜表が 1 段なら，右手になる', () => {
    expect(handsOfStaves([1])).toEqual<Hand[]>(['right'])
  })

  test('パートが 1 つで譜表が 2 段（ピアノだけ）なら，上の段が右手，下の段が左手になる（メロディなし）', () => {
    expect(handsOfStaves([2])).toEqual<Hand[]>(['right', 'left'])
  })

  test('パートが 1 つで譜表が 3 段なら，1 段目が右手，それ以外が左手になる', () => {
    expect(handsOfStaves([3])).toEqual<Hand[]>(['right', 'left', 'left'])
  })

  test('2 段のパートが無い複数のパート（1 段 × 2）は，楽譜全体で 1 段目が右手，それ以外が左手になる', () => {
    expect(handsOfStaves([1, 1])).toEqual<Hand[]>(['right', 'left'])
  })

  test('2 段のパートが無い複数のパート（1 段 × 3）でも，メロディは無い', () => {
    expect(handsOfStaves([1, 1, 1])).toEqual<Hand[]>(['right', 'left', 'left'])
  })

  test('3 段のパートは 2 段のパート（ピアノ）とみなさない', () => {
    expect(handsOfStaves([1, 3])).toEqual<Hand[]>(['right', 'left', 'left', 'left'])
  })

  test('歌（1 段）＋ピアノ（2 段）では，歌がメロディ，ピアノの上の段が右手，下の段が左手になる', () => {
    expect(handsOfStaves([1, 2])).toEqual<Hand[]>(['melody', 'right', 'left'])
  })

  test('ピアノ（2 段）＋歌（1 段）では，ピアノの上の段が右手，下の段が左手，歌がメロディになる', () => {
    expect(handsOfStaves([2, 1])).toEqual<Hand[]>(['right', 'left', 'melody'])
  })

  test('歌が 2 つ（1 段 × 2）とピアノでは，歌の段がどちらもメロディになる', () => {
    expect(handsOfStaves([1, 1, 2])).toEqual<Hand[]>(['melody', 'melody', 'right', 'left'])
  })

  test('2 段のパートが 2 つあれば，上にある方をピアノとし，もう一方の 2 段はどちらもメロディになる', () => {
    expect(handsOfStaves([2, 2])).toEqual<Hand[]>(['right', 'left', 'melody', 'melody'])
  })

  test('歌の後に 2 段のパートが 2 つあれば，最初の 2 段のパートをピアノとする', () => {
    expect(handsOfStaves([1, 2, 2])).toEqual<Hand[]>([
      'melody',
      'right',
      'left',
      'melody',
      'melody',
    ])
  })

  test('3 段のパートと 2 段のパートでは，2 段のパートをピアノとし，3 段のパートはメロディになる', () => {
    expect(handsOfStaves([3, 2])).toEqual<Hand[]>(['melody', 'melody', 'melody', 'right', 'left'])
  })

  test('パートが無ければ，空', () => {
    expect(handsOfStaves([])).toEqual([])
  })

  test('譜表の数が負のパートがあれば，エラーになる', () => {
    expect(() => handsOfStaves([1, -1])).toThrow(Error)
  })

  test('譜表の数が整数でないパートがあれば，エラーになる', () => {
    expect(() => handsOfStaves([1.5, 2])).toThrow(Error)
  })

  test('譜表の数が NaN のパートがあれば，エラーになる', () => {
    expect(() => handsOfStaves([Number.NaN])).toThrow(Error)
  })
})

describe('buildPlaybackScore: パートの役割（メロディ）', () => {
  /** 譜表 0〜2 に 1 つずつ，全音符の音を置いた 1 小節（歌＋ピアノ・ピアノ＋歌の確かめに使う） */
  function threeStaffMeasure(): WalkedMeasure {
    return measure(0, [
      position(0, [
        walkedNote(72, 1, { staffIndex: 0 }),
        walkedNote(64, 1, { staffIndex: 1 }),
        walkedNote(48, 1, { staffIndex: 2 }),
      ]),
    ])
  }

  /** 音を [高さ, 受け持ち] にして高さの順に並べる */
  function handsByMidi(notes: readonly NoteEvent[]): [number, Hand][] {
    return notes.map((n): [number, Hand] => [n.midi, n.hand]).sort((a, b) => a[0] - b[0])
  }

  test('歌（1 段）＋ピアノ（2 段）を渡すと，歌の段の音がメロディ，ピアノの上の段が右手，下の段が左手になる', () => {
    const score = buildPlaybackScore({ measures: [threeStaffMeasure()], partStaffCounts: [1, 2] })
    expect(handsByMidi(score.notes)).toEqual([
      [48, 'left'],
      [64, 'right'],
      [72, 'melody'],
    ])
  })

  test('ピアノ（2 段）＋歌（1 段）を渡すと，ピアノの上の段が右手，下の段が左手，歌の段の音がメロディになる', () => {
    const score = buildPlaybackScore({ measures: [threeStaffMeasure()], partStaffCounts: [2, 1] })
    expect(handsByMidi(score.notes)).toEqual([
      [48, 'melody'],
      [64, 'left'],
      [72, 'right'],
    ])
  })

  test('パートごとの譜表の数を渡さなければ，今までどおり 1 段目が右手，それ以外が左手になる', () => {
    const score = buildPlaybackScore({ measures: [threeStaffMeasure()] })
    expect(handsByMidi(score.notes)).toEqual([
      [48, 'left'],
      [64, 'left'],
      [72, 'right'],
    ])
  })

  test('ピアノだけ（2 段のパート 1 つ）を渡すと，メロディは無い', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(64, 1, { staffIndex: 0 }), walkedNote(48, 1, { staffIndex: 1 })]),
        ]),
      ],
      partStaffCounts: [2],
    })
    expect(handsByMidi(score.notes)).toEqual([
      [48, 'left'],
      [64, 'right'],
    ])
  })

  test('メロディの段に書かれた装飾音は，メロディの音になる', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [
            walkedNote(72, 1 / 4, { staffIndex: 0 }),
            walkedNote(48, 1, { staffIndex: 2 }),
          ]),
          position(1 / 4, [walkedNote(74, 3 / 4, { staffIndex: 0 })], {
            graces: [{ staffIndex: 0, midis: [76] }],
          }),
        ]),
      ],
      partStaffCounts: [1, 2],
    })
    const graces = score.notes.filter((n) => n.velocity === GRACE_VELOCITY)
    expect(graces.map((n) => [n.midi, n.hand])).toEqual([[76, 'melody']])
  })

  test('ピアノの段に書かれた装飾音は，書かれた段の手になる（メロディがあっても）', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [
            walkedNote(72, 1 / 4, { staffIndex: 0 }),
            walkedNote(48, 1 / 4, { staffIndex: 2 }),
          ]),
          position(1 / 4, [walkedNote(50, 3 / 4, { staffIndex: 2 })], {
            graces: [{ staffIndex: 2, midis: [52] }],
          }),
        ]),
      ],
      partStaffCounts: [1, 2],
    })
    const graces = score.notes.filter((n) => n.velocity === GRACE_VELOCITY)
    expect(graces.map((n) => [n.midi, n.hand])).toEqual([[52, 'left']])
  })

  test('メロディの段の装飾音は，同じ位置の直前にあるピアノの音に縛られずに置く', () => {
    // 右手は 0.75 拍に音があるが，メロディの装飾音は 1 拍目の直前に目安の長さで置ける（受け持ちごとに決める）
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [walkedNote(72, 1 / 4, { staffIndex: 0 })]),
          position(3 / 16, [walkedNote(64, 1 / 16, { staffIndex: 1 })]),
          position(1 / 4, [walkedNote(74, 3 / 4, { staffIndex: 0 })], {
            graces: [{ staffIndex: 0, midis: [76] }],
          }),
        ]),
      ],
      partStaffCounts: [1, 2],
    })
    const graces = score.notes.filter((n) => n.velocity === GRACE_VELOCITY)
    expect(graces.map((n) => n.time)).toEqual([expect.closeTo(1 - GRACE_NOTE_BEATS)])
  })

  test('メロディの段にだけ音がある位置にも，カーソルが止まる', () => {
    const score = buildPlaybackScore({
      measures: [
        measure(0, [
          position(0, [
            walkedNote(72, 1 / 4, { staffIndex: 0 }),
            walkedNote(64, 1 / 2, { staffIndex: 1 }),
          ]),
          position(1 / 4, [walkedNote(74, 1 / 4, { staffIndex: 0 })]),
          position(1 / 2, [
            walkedNote(76, 1 / 2, { staffIndex: 0 }),
            walkedNote(65, 1 / 2, { staffIndex: 1 }),
          ]),
        ]),
      ],
      partStaffCounts: [1, 2],
    })
    expect(score.steps.map((step) => step.time)).toEqual([0, 1, 2])
  })
})
