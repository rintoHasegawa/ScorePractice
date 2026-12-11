import { describe, expect, test } from 'vitest'
import { buildLoopPlayback, loopStepIndexOf } from './loop-playback.ts'
import type {
  ChordEvent,
  CursorStep,
  MeasureInfo,
  NoteEvent,
  PlaybackScore,
  TempoMark,
} from './playback-score.ts'

// 区間ループ用の再生用データ（SPEC_02「再生用データ > 区間ループの扱い」，SPEC_01「区間ループ」「繰り返し記号」）を確かめる．
// - 範囲内の小節を楽譜の順に 1 回ずつ並べ直す．各小節は元の再生順で最初に通ったときの音・カーソルの位置・テンポを使う
// - ループ用の再生用データは範囲の頭を 0 拍とし，範囲の終わりを曲の終わりとする
// - 範囲の外（または並べ直しで直前に来ない小節）からタイで続いてくる音は鳴らさない
// - 次の小節へ続く音は，ループ用の並びでも元の再生順でも次に同じ小節が続く間だけ伸ばし，そうでなければ小節の終わりで切る
// - ループ用の steps の添字と元の steps の添字の対応を作る．元の位置からループ用の位置へは，最初に通る位置ならそのまま，
//   2 度目以降に通る位置なら同じ小節の同じ位置，範囲の外なら（範囲の頭から始めるため）対応なし

/** 1 小節の長さ（4/4 拍子） */
const MEASURE_BEATS = 4

/** 音を作る（右手） */
function note(time: number, duration: number, midi: number): NoteEvent {
  return { time, duration, midi, hand: 'right' }
}

/**
 * 再生順の小節（楽譜上の番号の並び）から，4/4 拍子の再生用データを作る．
 * 小節 i（再生順）の止まる位置は steps[2i]（頭）・steps[2i + 1]（頭から 2 拍）．
 * 音は各小節の頭に 1 つ（高さは 60 + 楽譜上の番号，長さ 1 拍）．extraNotes を足せる．
 */
function scoreOfOrder(
  sourceOrder: readonly number[],
  options: { extraNotes?: NoteEvent[]; tempos?: TempoMark[]; withDefaultNotes?: boolean } = {},
): PlaybackScore {
  const measures: MeasureInfo[] = sourceOrder.map((sourceIndex, i) => ({
    sourceIndex,
    startTime: i * MEASURE_BEATS,
    duration: MEASURE_BEATS,
    beatsPerMeasure: 4,
    beatUnit: 4,
  }))
  const steps: CursorStep[] = measures.flatMap((m, i) => [
    { time: m.startTime, measureIndex: i },
    { time: m.startTime + 2, measureIndex: i },
  ])
  const defaultNotes =
    options.withDefaultNotes === false
      ? []
      : measures.map((m) => note(m.startTime, 1, 60 + m.sourceIndex))
  const notes = [...defaultNotes, ...(options.extraNotes ?? [])].sort((a, b) => a.time - b.time)
  return { notes, steps, measures, tempos: options.tempos ?? [{ time: 0, bpm: 120 }] }
}

/** 1 番かっこ・2 番かっこ付きの繰り返し（再生順 0,1,2,3,1,2,4,5．楽譜上の 3 が 1 番かっこ，4 が 2 番かっこ） */
const VOLTA_ORDER = [0, 1, 2, 3, 1, 2, 4, 5]

/** 値があることを確かめて返す（無ければテストを失敗させる） */
function must<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new Error(`${label} がありません`)
  return value
}

/** 音の高さで探す（無ければテストを失敗させる） */
function noteOf(notes: readonly NoteEvent[], midi: number): NoteEvent {
  const found = notes.find((n) => n.midi === midi)
  if (found === undefined) throw new Error(`高さ ${midi} の音がありません`)
  return found
}

describe('buildLoopPlayback: 小節の並び', () => {
  test('範囲内の小節だけが楽譜の順に並び，範囲の頭が 0 拍になる', () => {
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2, 3]), { start: 1, end: 2 })
    expect(loop.score.measures.map((m) => m.sourceIndex)).toEqual([1, 2])
    expect(loop.score.measures[0]?.startTime).toBeCloseTo(0)
    expect(loop.score.measures[1]?.startTime).toBeCloseTo(4)
  })

  test('小節の長さと拍子は元のまま引き継ぐ', () => {
    const score = scoreOfOrder([0, 1, 2])
    score.measures[1] = { ...must(score.measures[1], '小節 1'), duration: 3, beatsPerMeasure: 3 }
    const loop = buildLoopPlayback(score, { start: 1, end: 1 })
    expect(loop.score.measures[0]?.duration).toBeCloseTo(3)
    expect(loop.score.measures[0]?.beatsPerMeasure).toBe(3)
  })

  test('1 小節だけの範囲は，その小節 1 つだけになる', () => {
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2, 3]), { start: 2, end: 2 })
    expect(loop.score.measures.map((m) => m.sourceIndex)).toEqual([2])
    expect(loop.score.notes.map((n) => n.midi)).toEqual([62])
  })

  test('曲の最初の小節を含む範囲は，最初の小節から並ぶ', () => {
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2, 3]), { start: 0, end: 1 })
    expect(loop.score.measures.map((m) => m.sourceIndex)).toEqual([0, 1])
  })

  test('曲の最後の小節を含む範囲は，最後の小節まで並ぶ', () => {
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2, 3]), { start: 2, end: 3 })
    expect(loop.score.measures.map((m) => m.sourceIndex)).toEqual([2, 3])
    expect(loop.score.notes.map((n) => n.midi)).toEqual([62, 63])
  })

  test('曲全体を範囲にすると，繰り返しの無い曲では元と同じ並びになる', () => {
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2, 3]), { start: 0, end: 3 })
    expect(loop.score.measures.map((m) => m.sourceIndex)).toEqual([0, 1, 2, 3])
    expect(loop.score.notes).toHaveLength(4)
    expect(loop.score.steps).toHaveLength(8)
  })

  test('弱起（最初の小節が短い）を含む範囲では，短い小節の後の小節がその長さだけずれる', () => {
    const score = scoreOfOrder([0, 1, 2])
    score.measures = [
      { sourceIndex: 0, startTime: 0, duration: 1, beatsPerMeasure: 3, beatUnit: 4 },
      { sourceIndex: 1, startTime: 1, duration: 3, beatsPerMeasure: 3, beatUnit: 4 },
      { sourceIndex: 2, startTime: 4, duration: 3, beatsPerMeasure: 3, beatUnit: 4 },
    ]
    score.steps = [
      { time: 0, measureIndex: 0 },
      { time: 1, measureIndex: 1 },
      { time: 4, measureIndex: 2 },
    ]
    score.notes = [note(0, 1, 60), note(1, 3, 61), note(4, 3, 62)]
    const loop = buildLoopPlayback(score, { start: 0, end: 1 })
    expect(loop.score.measures.map((m) => m.startTime)).toEqual([0, 1])
    expect(noteOf(loop.score.notes, 61).time).toBeCloseTo(1)
  })
})

describe('buildLoopPlayback: 繰り返し記号を含む範囲', () => {
  test('1 番かっこ・2 番かっこが両方範囲に入ると，楽譜の順に 1 回ずつ並ぶ', () => {
    const loop = buildLoopPlayback(scoreOfOrder(VOLTA_ORDER), { start: 1, end: 4 })
    expect(loop.score.measures.map((m) => m.sourceIndex)).toEqual([1, 2, 3, 4])
    expect(loop.score.measures.map((m) => m.startTime)).toEqual([0, 4, 8, 12])
  })

  test('繰り返しで 2 度通る小節は，最初に通ったときの音を使う', () => {
    const score = scoreOfOrder(VOLTA_ORDER, { withDefaultNotes: false })
    // 楽譜上の小節 1 を 1 回目（再生順 1）に通るときは高さ 70，2 回目（再生順 4）に通るときは高さ 80 が鳴る
    score.notes = [note(4, 1, 70), note(16, 1, 80)]
    const loop = buildLoopPlayback(score, { start: 1, end: 2 })
    expect(loop.score.notes.map((n) => n.midi)).toEqual([70])
  })

  test('2 番かっこ（2 度目の後にしか通らない小節）の音は，並べ直した位置で鳴る', () => {
    const loop = buildLoopPlayback(scoreOfOrder(VOLTA_ORDER), { start: 1, end: 4 })
    // 楽譜上の小節 4（2 番かっこ）は再生順では 24 拍目から．ループ用では 1・2・3 の後の 12 拍目
    expect(noteOf(loop.score.notes, 64).time).toBeCloseTo(12)
  })

  test('範囲内の音は，楽譜の順に 1 回ずつ鳴る（2 度目に通るときの音は入らない）', () => {
    const loop = buildLoopPlayback(scoreOfOrder(VOLTA_ORDER), { start: 1, end: 4 })
    expect(loop.score.notes.map((n) => n.midi)).toEqual([61, 62, 63, 64])
  })

  test('2 度通る小節だけの範囲でも，1 回分だけになる', () => {
    const loop = buildLoopPlayback(scoreOfOrder(VOLTA_ORDER), { start: 2, end: 2 })
    expect(loop.score.measures).toHaveLength(1)
    expect(loop.score.steps).toHaveLength(2)
    expect(loop.score.notes).toHaveLength(1)
  })
})

describe('buildLoopPlayback: 音の位置と長さ', () => {
  test('範囲内の音は，範囲の頭を 0 拍とした位置に移る', () => {
    const extra = [note(5.5, 0.5, 90)]
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2, 3], { extraNotes: extra }), {
      start: 1,
      end: 2,
    })
    const moved = noteOf(loop.score.notes, 90)
    expect(moved.time).toBeCloseTo(1.5)
    expect(moved.duration).toBeCloseTo(0.5)
  })

  test('範囲の外の音は入らない', () => {
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2, 3]), { start: 1, end: 2 })
    expect(loop.score.notes.map((n) => n.midi)).toEqual([61, 62])
  })

  test('音の高さと手は元のまま引き継ぐ', () => {
    const extra = [{ time: 4, duration: 1, midi: 40, hand: 'left' as const }]
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2], { extraNotes: extra }), {
      start: 1,
      end: 1,
    })
    expect(loop.score.notes.find((n) => n.midi === 40)?.hand).toBe('left')
  })

  test('範囲の外からタイで続いてくる音は鳴らさない', () => {
    // 楽譜上の小節 0 の 3 拍目から小節 1 の 2 拍目まで続く音
    const extra = [note(2, 3, 90)]
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2, 3], { extraNotes: extra }), {
      start: 1,
      end: 2,
    })
    expect(loop.score.notes.some((n) => n.midi === 90)).toBe(false)
  })

  test('範囲の外へタイで続く音は，範囲の終わりで切る', () => {
    // 楽譜上の小節 2 の 3 拍目から小節 3 の 2 拍目まで続く音（範囲は 1〜2）
    const extra = [note(10, 3, 90)]
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2, 3], { extraNotes: extra }), {
      start: 1,
      end: 2,
    })
    const cut = noteOf(loop.score.notes, 90)
    expect(cut.time).toBeCloseTo(6)
    expect(cut.duration).toBeCloseTo(2)
    expect(cut.time + cut.duration).toBeCloseTo(8)
  })

  test('1 小節だけの範囲で次の小節へ続く音は，その小節の終わりで切る', () => {
    const extra = [note(7, 2, 90)]
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2], { extraNotes: extra }), {
      start: 1,
      end: 1,
    })
    expect(noteOf(loop.score.notes, 90).duration).toBeCloseTo(1)
  })

  test('範囲内で次の小節へタイで続く音は，切らずにそのまま伸ばす', () => {
    // 楽譜上の小節 1 の 4 拍目から小節 2 の 2 拍目まで続く音（範囲は 1〜3）
    const extra = [note(7, 3, 90)]
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2, 3], { extraNotes: extra }), {
      start: 1,
      end: 3,
    })
    const tied = noteOf(loop.score.notes, 90)
    expect(tied.time).toBeCloseTo(3)
    expect(tied.duration).toBeCloseTo(3)
  })

  test('並べ直して次に来る小節が元の再生順の次の小節でないとき（1 番かっこの終わり）は，小節の終わりで切る', () => {
    // 楽譜上の小節 3（1 番かっこ．再生順 12〜16 拍）の 4 拍目から，繰り返しの頭（再生順 16〜，楽譜上の 1）へ続く音．
    // ループ用の並びでは 3 の次は 4（2 番かっこ）が来るため，3 の終わりで切る
    const extra = [note(15, 2, 90)]
    const loop = buildLoopPlayback(scoreOfOrder(VOLTA_ORDER, { extraNotes: extra }), {
      start: 1,
      end: 4,
    })
    const cut = noteOf(loop.score.notes, 90)
    expect(cut.time).toBeCloseTo(11)
    expect(cut.duration).toBeCloseTo(1)
  })

  test('並べ直しで直前に来ない小節から続いてくる音は鳴らさない（2 番かっこの頭へ続いてくる音）', () => {
    // 再生順で 2 度目の楽譜上の小節 2（再生順 20〜24 拍）の 4 拍目から 2 番かっこ（再生順 24〜）へ続く音．
    // 鳴り始める小節（2 度目の 2）はループ用の並びに入らないため，鳴らさない
    const extra = [note(23, 2, 90)]
    const loop = buildLoopPlayback(scoreOfOrder(VOLTA_ORDER, { extraNotes: extra }), {
      start: 1,
      end: 4,
    })
    expect(loop.score.notes.some((n) => n.midi === 90)).toBe(false)
  })
})

describe('buildLoopPlayback: カーソルの位置', () => {
  test('範囲内の止まる位置が，範囲の頭を 0 拍とした位置で並ぶ', () => {
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2, 3]), { start: 1, end: 2 })
    expect(loop.score.steps.map((s) => s.time)).toEqual([0, 2, 4, 6])
    expect(loop.score.steps.map((s) => s.measureIndex)).toEqual([0, 0, 1, 1])
  })

  test('ループ用の止まる位置ごとに，元の止まる位置の添字が対応する', () => {
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2, 3]), { start: 1, end: 2 })
    expect(loop.sourceStepIndices).toEqual([2, 3, 4, 5])
    expect(loop.sourceStepIndices).toHaveLength(loop.score.steps.length)
  })

  test('繰り返しを含む範囲では，各小節を最初に通る位置の添字が対応し，2 番かっこは後ろの位置になる', () => {
    const loop = buildLoopPlayback(scoreOfOrder(VOLTA_ORDER), { start: 1, end: 4 })
    // 楽譜上の 1・2・3 は再生順 1・2・3（steps 2〜7），4 は再生順 6（steps 12・13）
    expect(loop.sourceStepIndices).toEqual([2, 3, 4, 5, 6, 7, 12, 13])
  })
})

describe('buildLoopPlayback: テンポ', () => {
  test('範囲の頭のテンポは，その位置で効いているテンポになる', () => {
    const tempos = [
      { time: 0, bpm: 120 },
      { time: 4, bpm: 90 },
    ]
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2, 3], { tempos }), { start: 2, end: 3 })
    expect(loop.score.tempos[0]?.time).toBeCloseTo(0)
    expect(loop.score.tempos[0]?.bpm).toBeCloseTo(90)
  })

  test('範囲の中でテンポが変わる位置は，範囲の頭を 0 拍とした位置に移る', () => {
    const tempos = [
      { time: 0, bpm: 120 },
      { time: 8, bpm: 60 },
    ]
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2, 3], { tempos }), { start: 1, end: 3 })
    expect(loop.score.tempos.map((t) => [t.time, t.bpm])).toEqual([
      [0, 120],
      [4, 60],
    ])
  })

  test('小節の途中でテンポが変わるときも，その位置を引き継ぐ', () => {
    const tempos = [
      { time: 0, bpm: 120 },
      { time: 6, bpm: 80 },
    ]
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2, 3], { tempos }), { start: 1, end: 1 })
    expect(loop.score.tempos.map((t) => [t.time, t.bpm])).toEqual([
      [0, 120],
      [2, 80],
    ])
  })

  test('先頭のテンポは必ず 0 拍にある', () => {
    const tempos = [
      { time: 0, bpm: 100 },
      { time: 2, bpm: 140 },
    ]
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2], { tempos }), { start: 1, end: 2 })
    expect(loop.score.tempos[0]?.time).toBeCloseTo(0)
    expect(loop.score.tempos[0]?.bpm).toBeCloseTo(140)
  })

  test('並べ直した小節は，元の再生順でその小節を最初に通ったときのテンポを使う', () => {
    // 再生順 0,1,2,3,1,2,4,5 で，2 度目の小節 1（再生順 16 拍〜）からテンポが 60 になる
    const tempos = [
      { time: 0, bpm: 120 },
      { time: 16, bpm: 60 },
    ]
    const loop = buildLoopPlayback(scoreOfOrder(VOLTA_ORDER, { tempos }), { start: 1, end: 2 })
    expect(loop.score.tempos.map((t) => t.bpm)).toEqual([120])
  })
})

describe('buildLoopPlayback: 範囲の誤り', () => {
  test('開始が終了より後の範囲は，プログラムの誤りとして投げる', () => {
    expect(() => buildLoopPlayback(scoreOfOrder([0, 1, 2]), { start: 2, end: 1 })).toThrow()
  })

  test('範囲内の小節が再生順に 1 つも無ければ，止まる位置の無い再生用データになる', () => {
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2]), { start: 5, end: 6 })
    expect(loop.score.steps).toEqual([])
    expect(loop.score.notes).toEqual([])
    expect(loop.sourceStepIndices).toEqual([])
  })
})

describe('loopStepIndexOf', () => {
  test('範囲内の小節を最初に通る位置は，対応するループ用の位置になる', () => {
    const score = scoreOfOrder([0, 1, 2, 3])
    const loop = buildLoopPlayback(score, { start: 1, end: 2 })
    expect(loopStepIndexOf(loop, score, 2)).toBe(0)
    expect(loopStepIndexOf(loop, score, 5)).toBe(3)
  })

  test('範囲の外の位置には対応が無い（範囲の頭から始める）', () => {
    const score = scoreOfOrder([0, 1, 2, 3])
    const loop = buildLoopPlayback(score, { start: 1, end: 2 })
    expect(loopStepIndexOf(loop, score, 0)).toBeNull()
    expect(loopStepIndexOf(loop, score, 7)).toBeNull()
  })

  test('範囲の直前・直後の位置には対応が無い', () => {
    const score = scoreOfOrder([0, 1, 2, 3])
    const loop = buildLoopPlayback(score, { start: 1, end: 2 })
    expect(loopStepIndexOf(loop, score, 1)).toBeNull()
    expect(loopStepIndexOf(loop, score, 6)).toBeNull()
  })

  test('繰り返しで 2 度目に通る位置は，同じ小節の同じ位置に対応する', () => {
    const score = scoreOfOrder(VOLTA_ORDER)
    const loop = buildLoopPlayback(score, { start: 1, end: 4 })
    // 再生順 4（2 度目の楽譜上の 1）の頭から 2 拍（steps 9）→ 楽譜上の 1 の頭から 2 拍（ループ用 1）
    expect(loopStepIndexOf(loop, score, 9)).toBe(1)
    // 再生順 5（2 度目の楽譜上の 2）の頭（steps 10）→ ループ用 2
    expect(loopStepIndexOf(loop, score, 10)).toBe(2)
  })

  test('2 番かっこの位置は，並べ直した位置に対応する', () => {
    const score = scoreOfOrder(VOLTA_ORDER)
    const loop = buildLoopPlayback(score, { start: 1, end: 4 })
    expect(loopStepIndexOf(loop, score, 12)).toBe(6)
  })

  test('対応したループ用の位置は，元の位置と同じ小節の同じ拍にある', () => {
    const score = scoreOfOrder(VOLTA_ORDER)
    const loop = buildLoopPlayback(score, { start: 1, end: 4 })
    for (const sourceStepIndex of score.steps.keys()) {
      const loopIndex = loopStepIndexOf(loop, score, sourceStepIndex)
      if (loopIndex === null) continue
      const sourceStep = must(score.steps[sourceStepIndex], '元の止まる位置')
      const sourceMeasure = must(score.measures[sourceStep.measureIndex], '元の小節')
      const loopStep = must(loop.score.steps[loopIndex], 'ループ用の止まる位置')
      const loopMeasure = must(loop.score.measures[loopStep.measureIndex], 'ループ用の小節')
      expect(loopMeasure.sourceIndex).toBe(sourceMeasure.sourceIndex)
      expect(loopStep.time - loopMeasure.startTime).toBeCloseTo(
        sourceStep.time - sourceMeasure.startTime,
      )
    }
  })

  test('範囲外の添字は，プログラムの誤りとして投げる', () => {
    const score = scoreOfOrder([0, 1, 2])
    const loop = buildLoopPlayback(score, { start: 0, end: 1 })
    expect(() => loopStepIndexOf(loop, score, 6)).toThrow()
    expect(() => loopStepIndexOf(loop, score, -1)).toThrow()
  })
})

describe('buildLoopPlayback: コード名', () => {
  /** コード名を作る（長三和音） */
  function chord(time: number, rootPitchClass: number): ChordEvent {
    return { time, rootPitchClass, kind: 'major', bassPitchClass: null }
  }

  test('コード名の無い楽譜では，ループ用のデータにもコード名を入れない', () => {
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2]), { start: 1, end: 2 })
    expect(loop.score.chords).toBeUndefined()
  })

  test('範囲の中のコード名は，範囲の頭からの位置に移して引き継ぐ', () => {
    const score = { ...scoreOfOrder([0, 1, 2]), chords: [chord(0, 0), chord(6, 7)] }
    const loop = buildLoopPlayback(score, { start: 1, end: 2 })
    expect(loop.score.chords?.find((c) => c.rootPitchClass === 7)?.time).toBeCloseTo(2)
  })

  test('範囲の頭には，元の再生順でその位置に効いているコード（それより前で最後のもの）を置く', () => {
    const score = { ...scoreOfOrder([0, 1, 2, 3]), chords: [chord(0, 0), chord(6, 7)] }
    const loop = buildLoopPlayback(score, { start: 2, end: 3 })
    expect(loop.score.chords).toEqual([{ ...chord(0, 7) }])
  })

  test('範囲の頭ちょうどにコード名があれば，1 つだけ入る', () => {
    const score = { ...scoreOfOrder([0, 1, 2]), chords: [chord(0, 0), chord(4, 7)] }
    const loop = buildLoopPlayback(score, { start: 1, end: 2 })
    expect(loop.score.chords).toEqual([chord(0, 7)])
  })

  test('範囲の頭より前にコードが無ければ（最初のコードより前），範囲の頭には置かない', () => {
    const score = { ...scoreOfOrder([0, 1, 2]), chords: [chord(6, 7)] }
    const loop = buildLoopPlayback(score, { start: 0, end: 2 })
    expect(loop.score.chords).toEqual([chord(6, 7)])
  })

  test('範囲の頭で効いているのが N.C. なら，N.C. を置く', () => {
    const nc: ChordEvent = { time: 2, rootPitchClass: 0, kind: 'none', bassPitchClass: null }
    const score = { ...scoreOfOrder([0, 1, 2]), chords: [chord(0, 0), nc] }
    const loop = buildLoopPlayback(score, { start: 1, end: 2 })
    expect(loop.score.chords?.map((c) => [c.time, c.kind])).toEqual([[0, 'none']])
  })

  test('範囲の外のコード名は入らない', () => {
    const score = {
      ...scoreOfOrder([0, 1, 2, 3]),
      chords: [chord(0, 0), chord(5, 2), chord(13, 9)],
    }
    const loop = buildLoopPlayback(score, { start: 1, end: 2 })
    // 範囲の頭に置く C と，範囲の中の D だけが入り，範囲の後の A は入らない
    expect(loop.score.chords?.map((c) => c.rootPitchClass)).toEqual([0, 2])
  })

  test('2 番かっこの頭（並べ直しで元の次の小節が続かないところ）には，元の再生順でその位置に効いているコードを置く', () => {
    // 再生順 0,1,2,3,1,2,4,5．楽譜上の 3（1 番かっこ）の頭に F，2 度目の 2 の頭に Dm
    const score = {
      ...scoreOfOrder(VOLTA_ORDER),
      chords: [chord(0, 0), chord(12, 5), chord(20, 2)],
    }
    const loop = buildLoopPlayback(score, { start: 3, end: 4 })
    // ループ用の並びは楽譜上の 3（0 拍）・4（4 拍）．4 の頭では元の再生順で Dm が効いている
    expect(loop.score.chords?.map((c) => [c.time, c.rootPitchClass])).toEqual([
      [0, 5],
      [4, 2],
    ])
  })
})

describe('buildLoopPlayback: 奏法の強さと音色', () => {
  test('音の強さ（velocity）と柔らかい音色（isSoft）を引き継ぐ', () => {
    const soft: NoteEvent = { ...note(5, 0.5, 70), velocity: 0.8, isSoft: true }
    const loop = buildLoopPlayback(scoreOfOrder([0, 1, 2], { extraNotes: [soft] }), {
      start: 1,
      end: 1,
    })
    expect(noteOf(loop.score.notes, 70)).toEqual({ ...soft, time: 1 })
  })

  test('強さと音色の無い音には，ループ用のデータでも付けない', () => {
    const loop = buildLoopPlayback(scoreOfOrder([0, 1]), { start: 1, end: 1 })
    expect(noteOf(loop.score.notes, 61)).toEqual(note(0, 1, 61))
  })
})
