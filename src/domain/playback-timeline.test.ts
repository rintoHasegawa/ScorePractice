import { describe, expect, test } from 'vitest'
import {
  TICKS_PER_BEAT,
  beatsToTicks,
  buildPlaybackTimeline,
  scoreEndTime,
  startTimeOfStep,
  tempoAt,
  ticksToBeats,
} from './playback-timeline.ts'
import type {
  CursorStep,
  MeasureInfo,
  NoteEvent,
  PlaybackScore,
  TempoMark,
} from './playback-score.ts'

// 再生用データの拍数を，再生の時計（Transport）の位置に直す計算（SPEC_02「再生の仕組み」）を確かめる．
// 位置は拍数（4 分音符 = 1）を tick に直して予約し，秒には直さない．

/** 4/4 拍子の小節を，頭の位置と長さから作る */
function measure(
  sourceIndex: number,
  startTime: number,
  duration = 4,
  overrides: Partial<MeasureInfo> = {},
): MeasureInfo {
  return { sourceIndex, startTime, duration, beatsPerMeasure: 4, beatUnit: 4, ...overrides }
}

/** 音を作る */
function note(
  time: number,
  duration: number,
  midi = 60,
  hand: NoteEvent['hand'] = 'right',
): NoteEvent {
  return { time, duration, midi, hand }
}

/** 再生用データを作る（テンポの既定は ♩= 120 の 1 つ） */
function score(overrides: Partial<PlaybackScore> = {}): PlaybackScore {
  return {
    notes: [],
    steps: [],
    measures: [],
    tempos: [{ time: 0, bpm: 120 }],
    ...overrides,
  }
}

describe('TICKS_PER_BEAT', () => {
  test('3 連符と 5 連符の位置が整数の tick で表せる（2・3・5 で割り切れる）', () => {
    expect(TICKS_PER_BEAT % 3).toBe(0)
    expect(TICKS_PER_BEAT % 5).toBe(0)
    // 64 分音符（1/16 拍）も表せる
    expect(TICKS_PER_BEAT % 16).toBe(0)
  })
})

describe('beatsToTicks', () => {
  test('0 拍は 0 tick になる', () => {
    expect(beatsToTicks(0)).toBe(0)
  })

  test('1 拍は 1 拍分の tick になる', () => {
    expect(beatsToTicks(1)).toBe(TICKS_PER_BEAT)
  })

  test('付点 4 分音符（1.5 拍）は 1.5 拍分の tick になる', () => {
    expect(beatsToTicks(1.5)).toBe(TICKS_PER_BEAT * 1.5)
  })

  test('8 分音符の 3 連符 1 つ分（1/3 拍）は，ずれずに整数の tick になる', () => {
    expect(beatsToTicks(1 / 3)).toBe(TICKS_PER_BEAT / 3)
  })

  test('3 連符を 3 つ足した位置（小数の誤差を含む）は 1 拍ちょうどの tick になる', () => {
    expect(beatsToTicks(1 / 3 + 1 / 3 + 1 / 3)).toBe(TICKS_PER_BEAT)
  })

  test('tick で割り切れない拍数は，最も近い整数の tick に丸める', () => {
    // 1/7 拍 = 68.57… tick
    expect(beatsToTicks(1 / 7)).toBe(69)
  })

  test('結果は常に整数になる', () => {
    expect(Number.isInteger(beatsToTicks(12.3456))).toBe(true)
  })

  test('計算の誤差でわずかに負になった拍数は 0 tick にする', () => {
    expect(beatsToTicks(-1e-9)).toBe(0)
  })

  test('負の拍数は誤りとして投げる', () => {
    expect(() => beatsToTicks(-1)).toThrow()
  })

  test('NaN は誤りとして投げる', () => {
    expect(() => beatsToTicks(Number.NaN)).toThrow()
  })

  test('無限大は誤りとして投げる', () => {
    expect(() => beatsToTicks(Number.POSITIVE_INFINITY)).toThrow()
  })
})

describe('ticksToBeats', () => {
  test('0 tick は 0 拍になる', () => {
    expect(ticksToBeats(0)).toBeCloseTo(0)
  })

  test('1 拍分の tick は 1 拍になる', () => {
    expect(ticksToBeats(TICKS_PER_BEAT)).toBeCloseTo(1)
  })

  test('beatsToTicks で直した値を戻すと，元の拍数になる（tick で表せる拍数のとき）', () => {
    for (const beats of [0.25, 1 / 3, 2.5, 7.2]) {
      expect(ticksToBeats(beatsToTicks(beats))).toBeCloseTo(beats)
    }
  })
})

describe('scoreEndTime', () => {
  test('最後の小節の終わりを曲の終わりとする', () => {
    const s = score({ measures: [measure(0, 0), measure(1, 4)], notes: [note(0, 1)] })
    expect(scoreEndTime(s)).toBeCloseTo(8)
  })

  test('最後の小節が休符だけでも，その小節の終わりまでを曲とする', () => {
    const s = score({ measures: [measure(0, 0), measure(1, 4)], notes: [note(0, 4)] })
    expect(scoreEndTime(s)).toBeCloseTo(8)
  })

  test('弱起の曲（最初の小節が短い）では，短い小節の長さを含めて終わりを求める', () => {
    const s = score({
      measures: [
        measure(0, 0, 1, { beatsPerMeasure: 3 }),
        measure(1, 1, 3, { beatsPerMeasure: 3 }),
      ],
    })
    expect(scoreEndTime(s)).toBeCloseTo(4)
  })

  test('最後の小節の終わりより後まで鳴る音があれば，その音の終わりを曲の終わりとする', () => {
    const s = score({ measures: [measure(0, 0)], notes: [note(3, 2)] })
    expect(scoreEndTime(s)).toBeCloseTo(5)
  })

  test('繰り返しで同じ小節を 2 度通る曲は，再生順の最後の小節の終わりを曲の終わりとする', () => {
    // 再生順: 0, 1, 1（2 度目）, 2
    const s = score({
      measures: [measure(0, 0), measure(1, 4), measure(1, 8), measure(2, 12)],
    })
    expect(scoreEndTime(s)).toBeCloseTo(16)
  })

  test('小節も音も無ければ 0 拍とする', () => {
    expect(scoreEndTime(score())).toBeCloseTo(0)
  })
})

describe('tempoAt', () => {
  /** 0 拍から ♩=120，4 拍から ♩=100，6 拍から ♩=80 */
  const tempos: TempoMark[] = [
    { time: 0, bpm: 120 },
    { time: 4, bpm: 100 },
    { time: 6, bpm: 80 },
  ]

  test('曲の頭では最初のテンポになる', () => {
    expect(tempoAt(tempos, 0)).toBe(120)
  })

  test('テンポが変わる前の位置では，前のテンポのままになる', () => {
    expect(tempoAt(tempos, 3.5)).toBe(120)
  })

  test('テンポが変わる位置ちょうどでは，新しいテンポになる', () => {
    expect(tempoAt(tempos, 4)).toBe(100)
  })

  test('小数の誤差でテンポの変わる位置よりわずかに手前でも，新しいテンポになる', () => {
    expect(tempoAt(tempos, 4 - 1e-9)).toBe(100)
  })

  test('テンポが変わる位置の間では，その区間のテンポになる', () => {
    expect(tempoAt(tempos, 5)).toBe(100)
  })

  test('最後のテンポの指定より後では，最後のテンポになる', () => {
    expect(tempoAt(tempos, 100)).toBe(80)
  })

  test('テンポの指定が 1 つだけなら，どの位置でもそのテンポになる', () => {
    expect(tempoAt([{ time: 0, bpm: 120 }], 50)).toBe(120)
  })

  test('テンポの指定が無ければ誤りとして投げる', () => {
    expect(() => tempoAt([], 0)).toThrow()
  })
})

describe('startTimeOfStep', () => {
  const steps: CursorStep[] = [
    { time: 0, measureIndex: 0 },
    { time: 1.5, measureIndex: 0 },
    { time: 4, measureIndex: 1 },
  ]

  test('先頭の位置からは，曲の頭（0 拍）から再生する', () => {
    expect(startTimeOfStep(steps, 0)).toBeCloseTo(0)
  })

  test('途中の位置からは，その位置の拍から再生する', () => {
    expect(startTimeOfStep(steps, 1)).toBeCloseTo(1.5)
  })

  test('最後の位置からは，その位置の拍から再生する', () => {
    expect(startTimeOfStep(steps, 2)).toBeCloseTo(4)
  })

  test('位置の数と同じ添字は範囲外として投げる', () => {
    expect(() => startTimeOfStep(steps, 3)).toThrow()
  })

  test('負の添字は範囲外として投げる', () => {
    expect(() => startTimeOfStep(steps, -1)).toThrow()
  })

  test('整数でない添字は誤りとして投げる', () => {
    expect(() => startTimeOfStep(steps, 0.5)).toThrow()
  })

  test('位置が 1 つも無ければ，先頭の添字でも投げる', () => {
    expect(() => startTimeOfStep([], 0)).toThrow()
  })
})

describe('buildPlaybackTimeline', () => {
  test('音の鳴り始めと鳴り終わりを，拍数から直した tick で予約する', () => {
    const timeline = buildPlaybackTimeline(
      score({ measures: [measure(0, 0)], notes: [note(1, 0.5, 64, 'right')] }),
    )
    expect(timeline.notes).toEqual([
      {
        noteIndex: 0,
        startTicks: TICKS_PER_BEAT,
        endTicks: TICKS_PER_BEAT * 1.5,
        midi: 64,
        hand: 'right',
      },
    ])
  })

  test('音ごとに，元の音の添字・高さ・手を持つ', () => {
    const timeline = buildPlaybackTimeline(
      score({
        measures: [measure(0, 0)],
        notes: [note(0, 1, 60, 'right'), note(0, 2, 48, 'left'), note(2, 1, 67, 'right')],
      }),
    )
    expect(timeline.notes.map((n) => [n.noteIndex, n.midi, n.hand])).toEqual([
      [0, 60, 'right'],
      [1, 48, 'left'],
      [2, 67, 'right'],
    ])
  })

  test('長さが 0 の音も，鳴り終わりを鳴り始めの 1 tick 後にする', () => {
    const timeline = buildPlaybackTimeline(
      score({ measures: [measure(0, 0)], notes: [note(2, 0)] }),
    )
    expect(timeline.notes[0]?.startTicks).toBe(TICKS_PER_BEAT * 2)
    expect(timeline.notes[0]?.endTicks).toBe(TICKS_PER_BEAT * 2 + 1)
  })

  test('tick に丸めると長さが 0 になるほど短い音も，鳴り終わりを鳴り始めより後にする', () => {
    const timeline = buildPlaybackTimeline(
      score({ measures: [measure(0, 0)], notes: [note(1, 1e-5)] }),
    )
    const first = timeline.notes[0]
    expect(first?.endTicks).toBeGreaterThan(first?.startTicks ?? Number.POSITIVE_INFINITY)
  })

  test('3 連符の音は，ずれずに整数の tick で予約する', () => {
    const timeline = buildPlaybackTimeline(
      score({
        measures: [measure(0, 0)],
        notes: [note(0, 1 / 3), note(1 / 3, 1 / 3), note(2 / 3, 1 / 3)],
      }),
    )
    expect(timeline.notes.map((n) => [n.startTicks, n.endTicks])).toEqual([
      [0, 160],
      [160, 320],
      [320, 480],
    ])
  })

  test('カーソルの位置を，steps の添字と tick で予約する', () => {
    const timeline = buildPlaybackTimeline(
      score({
        measures: [measure(0, 0), measure(1, 4)],
        steps: [
          { time: 0, measureIndex: 0 },
          { time: 2, measureIndex: 0 },
          { time: 4, measureIndex: 1 },
        ],
      }),
    )
    expect(timeline.steps).toEqual([
      { stepIndex: 0, ticks: 0 },
      { stepIndex: 1, ticks: TICKS_PER_BEAT * 2 },
      { stepIndex: 2, ticks: TICKS_PER_BEAT * 4 },
    ])
  })

  test('途中のテンポの変化を，tick と曲に書かれたテンポで予約する', () => {
    const timeline = buildPlaybackTimeline(
      score({
        measures: [measure(0, 0), measure(1, 4)],
        tempos: [
          { time: 0, bpm: 120 },
          { time: 6, bpm: 100 },
        ],
      }),
    )
    expect(timeline.tempos).toEqual([
      { ticks: 0, bpm: 120 },
      { ticks: TICKS_PER_BEAT * 6, bpm: 100 },
    ])
  })

  test('曲の終わりを，最後の小節の終わりの tick にする', () => {
    const timeline = buildPlaybackTimeline(
      score({ measures: [measure(0, 0), measure(1, 4)], notes: [note(0, 1)] }),
    )
    expect(timeline.endTicks).toBe(TICKS_PER_BEAT * 8)
  })

  test('曲の終わりは，どの音の鳴り終わりよりも前にならない', () => {
    const timeline = buildPlaybackTimeline(
      score({
        measures: [measure(0, 0), measure(1, 4)],
        notes: [note(0, 4), note(4, 4), note(7, 0)],
      }),
    )
    for (const n of timeline.notes) {
      expect(timeline.endTicks).toBeGreaterThanOrEqual(n.startTicks)
    }
  })

  test('音もカーソルの位置も無い楽譜では，予約が空になる', () => {
    const timeline = buildPlaybackTimeline(score())
    expect(timeline.notes).toEqual([])
    expect(timeline.steps).toEqual([])
    expect(timeline.endTicks).toBe(0)
  })
})

describe('buildPlaybackTimeline: 奏法の強さと音色', () => {
  test('音の強さ（velocity）と柔らかい音色（isSoft）を予約に引き継ぐ', () => {
    const timeline = buildPlaybackTimeline(
      score({
        measures: [measure(0, 0)],
        notes: [{ ...note(0, 1, 60), velocity: 0.75, isSoft: true }],
      }),
    )
    expect(timeline.notes[0]).toMatchObject({ velocity: 0.75, isSoft: true })
  })

  test('強さだけの音（装飾音等）は，柔らかい音色を付けない', () => {
    const timeline = buildPlaybackTimeline(
      score({ measures: [measure(0, 0)], notes: [{ ...note(0, 1, 60), velocity: 0.85 }] }),
    )
    expect([timeline.notes[0]?.velocity, timeline.notes[0]?.isSoft]).toEqual([0.85, undefined])
  })

  test('強さと音色の無い音には，予約でも付けない', () => {
    const timeline = buildPlaybackTimeline(
      score({ measures: [measure(0, 0)], notes: [note(0, 1, 60)] }),
    )
    expect(Object.keys(timeline.notes[0] ?? {}).sort()).toEqual(
      ['endTicks', 'hand', 'midi', 'noteIndex', 'startTicks'].sort(),
    )
  })
})
