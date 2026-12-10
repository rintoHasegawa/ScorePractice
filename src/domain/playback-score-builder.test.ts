import { describe, expect, test } from 'vitest'
import {
  buildPlaybackScore,
  collectTempoMarks,
  handOfStaff,
  layOutMeasures,
  mergeTiedNotes,
} from './playback-score-builder.ts'
import type {
  TiedNoteEvent,
  WalkedMeasure,
  WalkedNote,
  WalkedPosition,
} from './playback-score-builder.ts'
import type { Hand } from './playback-score.ts'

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
  test('1 段目（0）は右手になる', () => {
    expect(handOfStaff(0)).toBe<Hand>('right')
  })

  test('2 段目（1）は左手になる', () => {
    expect(handOfStaff(1)).toBe<Hand>('left')
  })

  test('3 段目以降（2）も左手になる', () => {
    expect(handOfStaff(2)).toBe<Hand>('left')
  })

  test('負の番号ではエラーになる', () => {
    expect(() => handOfStaff(-1)).toThrow(Error)
  })

  test('整数でない番号ではエラーになる', () => {
    expect(() => handOfStaff(0.5)).toThrow(Error)
  })

  test('NaN ではエラーになる', () => {
    expect(() => handOfStaff(Number.NaN)).toThrow(Error)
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
