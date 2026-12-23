import { describe, expect, test } from 'vitest'
import type { LoopRange } from './loop-range.ts'
import { noteSpanOf, pianoKeysOf } from './piano-keyboard.ts'
import type { KeyboardRange } from './piano-keyboard.ts'
import {
  DEFAULT_ROLL_FALL_SPEED,
  FAST_MAX_PX_PER_BEAT,
  MAX_PX_PER_BEAT,
  MIN_PX_PER_BEAT,
  FALL_SPEED_PX_PER_SECOND,
  ROLL_FALL_SPEEDS,
  ROLL_FALL_SPEED_LABELS,
  ROLL_FALL_SPEED_PX_PER_SECOND,
  isNoteSoundingAt,
  measureNumberOffsetOf,
  nearestMeasureIndex,
  parseRollFallSpeed,
  pianoRollFrameOf,
  pianoRollTimelineOf,
  pixelsPerBeatOf,
  positionAfterDrag,
  rollPositionOfStep,
  rollScrollTargetOf,
  rollSeekTargetOf,
  wheelDeltaPxOf,
  wrapLivePosition,
} from './piano-roll.ts'
import type { NoteBar, PianoRollFrame, PianoRollFrameInput } from './piano-roll.ts'
import type { CursorStep, Hand, MeasureInfo, NoteEvent, PlaybackScore } from './playback-score.ts'

// 落ちる音符の表示（SPEC_01「落ちる音符の表示」「指・ホイールでの位置の移動」，SPEC_02「落ちる音符の表示（練習モード）」）の計算を確かめる．
// - 表示する並びは，ループなしなら読み込んだ再生用データ，ループ中はループ用の再生用データ（範囲の頭 = 0 拍）
// - 位置 t の音の帯の下端は，鍵盤の上端から (t − 再生位置) × 縮尺 だけ上（帯の下端が鍵盤に届いた瞬間が鳴り始め）
// - 縦の縮尺は，基準テンポ（100%）で，選んだ落ちる速さ（速い 450・標準 300・ゆっくり 200・とてもゆっくり 120 px/秒）で落ちるように決める
//   （領域の高さに依らない．1 拍あたり 16〜240 px．「速い」のときだけ上限は 360 px）．保存されていない・知らない落ちる速さは標準
// - 小節番号は楽譜に書かれる番号（弱起は 0）
// - 帯の高さは 音の長さ × 縮尺 からすき間 2.5 px を引いたもの（最小 3 px）で，白鍵・黒鍵や前後の音では変えない
// - ドラッグは指を下へ動かすと先へ進み，離すと一番近い小節の頭に吸い付く．ループ中は範囲の中だけで動く
// - ホイールも同じく小節の頭に移す．少しだけ回しても，回した向きの隣の小節の頭までは進む

/** 1 小節の長さ（4/4 拍子） */
const MEASURE_BEATS = 4

/** 4/4 拍子の小節を作る */
function measureAt(sourceIndex: number, startTime: number, duration = MEASURE_BEATS): MeasureInfo {
  return { sourceIndex, startTime, duration, beatsPerMeasure: 4, beatUnit: 4 }
}

/** 音を作る */
function note(time: number, duration: number, midi: number, hand: Hand = 'right'): NoteEvent {
  return { time, duration, midi, hand }
}

/**
 * 再生順の小節（楽譜上の番号の並び）から，4/4 拍子の再生用データを作る．
 * 小節 i（再生順）の止まる位置は steps[2i]（頭）・steps[2i + 1]（頭から 2 拍）．
 */
function scoreOfOrder(sourceOrder: readonly number[], notes: NoteEvent[] = []): PlaybackScore {
  const measures = sourceOrder.map((sourceIndex, i) => measureAt(sourceIndex, i * MEASURE_BEATS))
  const steps: CursorStep[] = measures.flatMap((m, i) => [
    { time: m.startTime, measureIndex: i },
    { time: m.startTime + 2, measureIndex: i },
  ])
  return { notes, steps, measures, tempos: [{ time: 0, bpm: 120 }] }
}

/** 4 小節（楽譜上の 0〜3）の，繰り返しの無い再生用データ */
function fourMeasures(notes: NoteEvent[] = []): PlaybackScore {
  return scoreOfOrder([0, 1, 2, 3], notes)
}

/** C4〜C5 の鍵盤（白鍵 8 個） */
const KEYBOARD: KeyboardRange = { lowestMidi: 60, highestMidi: 72 }

/** 既定の基準テンポ（♩= 240 なら縮尺は 300 × 60 ÷ 240 = 75 px/拍） */
const BASE_BPM = 240

/**
 * 幅 800 px・高さ 1000 px・基準テンポ ♩= 240 で描いた 1 枚分を求める．
 * 白鍵の幅は 100 px，鍵盤の高さは 4 分の 1 の 250 px（鍵盤の上端 750 px），縮尺は 75 px/拍（見えるのは 10 拍分）
 */
function frameOf(
  score: PlaybackScore,
  options: Partial<Omit<PianoRollFrameInput, 'timeline'>> & { loop?: LoopRange | null } = {},
): PianoRollFrame {
  return pianoRollFrameOf({
    timeline: pianoRollTimelineOf(score, options.loop ?? null),
    keyboardRange: options.keyboardRange ?? KEYBOARD,
    positionBeats: options.positionBeats ?? 0,
    widthPx: options.widthPx ?? 800,
    heightPx: options.heightPx ?? 1000,
    baseBpm: options.baseBpm ?? BASE_BPM,
    fallSpeed: options.fallSpeed,
    audibleHands: options.audibleHands ?? ['right', 'left'],
  })
}

/** 高さで帯を探す（無ければテストを失敗させる） */
function barOf(frame: PianoRollFrame, midi: number, cycle = 0): NoteBar {
  const found = frame.bars.find((bar) => bar.midi === midi && bar.cycle === cycle)
  if (found === undefined) throw new Error(`高さ ${midi}（周回 ${cycle}）の帯がありません`)
  return found
}

describe('pianoRollTimelineOf', () => {
  test('ループなしなら，読み込んだ再生用データをそのまま表示する', () => {
    const score = fourMeasures()
    const timeline = pianoRollTimelineOf(score, null)
    expect(timeline.score).toBe(score)
    expect(timeline.loop).toBeNull()
  })

  test('ループなしなら，並びの終わりは曲の終わり', () => {
    expect(pianoRollTimelineOf(fourMeasures(), null).endBeats).toBeCloseTo(16)
  })

  test('ループ中は，範囲内の小節を楽譜の順に並べたループ用の再生用データを表示する', () => {
    const timeline = pianoRollTimelineOf(fourMeasures(), { start: 1, end: 2 })
    expect(timeline.loop).not.toBeNull()
    expect(timeline.score.measures.map((m) => m.sourceIndex)).toEqual([1, 2])
    expect(timeline.score.measures[0]?.startTime).toBeCloseTo(0)
  })

  test('ループ中は，並びの終わりは範囲の終わり（範囲の長さ）', () => {
    expect(pianoRollTimelineOf(fourMeasures(), { start: 1, end: 2 }).endBeats).toBeCloseTo(8)
  })

  test('1 小節だけのループは，その小節の長さが並びの終わりになる', () => {
    expect(pianoRollTimelineOf(fourMeasures(), { start: 3, end: 3 }).endBeats).toBeCloseTo(4)
  })

  test('範囲内の小節が再生順に 1 つも無いループは，ループなしとして扱う', () => {
    const score = fourMeasures()
    const timeline = pianoRollTimelineOf(score, { start: 10, end: 12 })
    expect(timeline.loop).toBeNull()
    expect(timeline.score).toBe(score)
    expect(timeline.endBeats).toBeCloseTo(16)
  })

  test('弱起の曲は，ループ中も小節番号に足す数が 0', () => {
    const score: PlaybackScore = {
      ...fourMeasures(),
      measures: [measureAt(0, 0, 1), measureAt(1, 1), measureAt(2, 5)],
    }
    expect(pianoRollTimelineOf(score, { start: 1, end: 2 }).measureNumberOffset).toBe(0)
  })
})

describe('measureNumberOffsetOf', () => {
  test('弱起の無い曲は 1 を足す（楽譜上の最初の小節が 1 番）', () => {
    expect(measureNumberOffsetOf(fourMeasures())).toBe(1)
  })

  test('弱起の曲は 0 を足す（弱起の小節が 0 番）', () => {
    const score: PlaybackScore = {
      ...fourMeasures(),
      measures: [measureAt(0, 0, 1), measureAt(1, 1), measureAt(2, 5)],
    }
    expect(measureNumberOffsetOf(score)).toBe(0)
  })

  test('最後の小節だけが短い曲は弱起ではないので，1 を足す', () => {
    const score: PlaybackScore = {
      ...fourMeasures(),
      measures: [measureAt(0, 0), measureAt(1, 4), measureAt(2, 8, 3)],
    }
    expect(measureNumberOffsetOf(score)).toBe(1)
  })

  test('小節が無い曲は 1 を足す', () => {
    expect(measureNumberOffsetOf(scoreOfOrder([]))).toBe(1)
  })
})

describe('rollPositionOfStep', () => {
  test('ループなしなら，再生エンジンの再生位置の拍数になる', () => {
    const score = fourMeasures()
    // steps[3] は小節 1 の頭から 2 拍（6 拍）
    expect(rollPositionOfStep(pianoRollTimelineOf(score, null), score, 3)).toBeCloseTo(6)
  })

  test('曲の頭（steps[0]）なら 0 拍', () => {
    const score = fourMeasures()
    expect(rollPositionOfStep(pianoRollTimelineOf(score, null), score, 0)).toBeCloseTo(0)
  })

  test('止まる位置が無い曲は 0 拍', () => {
    const score: PlaybackScore = { ...fourMeasures(), steps: [] }
    expect(rollPositionOfStep(pianoRollTimelineOf(score, null), score, 0)).toBe(0)
  })

  test('ループ中に範囲の中の位置なら，ループ用の並びでの拍数になる', () => {
    const score = fourMeasures()
    const timeline = pianoRollTimelineOf(score, { start: 1, end: 2 })
    // steps[5] は小節 2 の頭から 2 拍（元 10 拍）→ ループの頭（元 4 拍）から 6 拍
    expect(rollPositionOfStep(timeline, score, 5)).toBeCloseTo(6)
  })

  test('ループ中に範囲より前の位置なら，範囲の頭（0 拍）になる', () => {
    const score = fourMeasures()
    const timeline = pianoRollTimelineOf(score, { start: 1, end: 2 })
    expect(rollPositionOfStep(timeline, score, 1)).toBe(0)
  })

  test('ループ中に範囲より後の位置なら，範囲の頭（0 拍）になる', () => {
    const score = fourMeasures()
    const timeline = pianoRollTimelineOf(score, { start: 1, end: 2 })
    expect(rollPositionOfStep(timeline, score, 7)).toBe(0)
  })

  test('繰り返しで 2 度目に通る位置は，ループ用の並びの同じ小節の同じ位置になる', () => {
    // 再生順 0,1,2,1,2,3．2 度目の小節 2 は再生順の 4 番目（steps[8]・steps[9]）
    const score = scoreOfOrder([0, 1, 2, 1, 2, 3])
    const timeline = pianoRollTimelineOf(score, { start: 1, end: 2 })
    expect(rollPositionOfStep(timeline, score, 9)).toBeCloseTo(6)
  })
})

describe('wrapLivePosition', () => {
  test('ループなしなら，並びの中の位置はそのまま', () => {
    expect(wrapLivePosition(pianoRollTimelineOf(fourMeasures(), null), 5.5)).toBeCloseTo(5.5)
  })

  test('ループなしなら，曲の終わりを越えた位置は終わりに収める', () => {
    expect(wrapLivePosition(pianoRollTimelineOf(fourMeasures(), null), 20)).toBeCloseTo(16)
  })

  test('負の位置は 0 に収める', () => {
    expect(wrapLivePosition(pianoRollTimelineOf(fourMeasures(), null), -1)).toBe(0)
  })

  test('ループ中は，範囲の終わりを越えた分を頭からの位置にする', () => {
    const timeline = pianoRollTimelineOf(fourMeasures(), { start: 1, end: 2 })
    expect(wrapLivePosition(timeline, 9.5)).toBeCloseTo(1.5)
  })

  test('ループ中に範囲の終わりちょうどなら，頭（0 拍）になる', () => {
    const timeline = pianoRollTimelineOf(fourMeasures(), { start: 1, end: 2 })
    expect(wrapLivePosition(timeline, 8)).toBeCloseTo(0)
  })

  test('ループ中に 2 周以上進んだ位置も，頭からの位置にする', () => {
    const timeline = pianoRollTimelineOf(fourMeasures(), { start: 1, end: 2 })
    expect(wrapLivePosition(timeline, 17)).toBeCloseTo(1)
  })

  test('ループ中に範囲の終わりより前なら，そのまま', () => {
    const timeline = pianoRollTimelineOf(fourMeasures(), { start: 1, end: 2 })
    expect(wrapLivePosition(timeline, 7.5)).toBeCloseTo(7.5)
  })

  test('長さの無い並びなら 0', () => {
    expect(wrapLivePosition(pianoRollTimelineOf(scoreOfOrder([]), null), 3)).toBe(0)
  })
})

describe('pixelsPerBeatOf', () => {
  test('落ちる速さは，基準テンポで 1 秒あたり 300 px', () => {
    expect(FALL_SPEED_PX_PER_SECOND).toBe(300)
  })

  test('♩= 100 なら，1 拍（0.6 秒）で 180 px', () => {
    expect(pixelsPerBeatOf(100)).toBeCloseTo(180)
  })

  test('♩= 120 なら，1 拍（0.5 秒）で 150 px', () => {
    expect(pixelsPerBeatOf(120)).toBeCloseTo(150)
  })

  test('基準テンポが速いほど，1 拍あたりの px は小さい（落ちる速さは同じ）', () => {
    expect(pixelsPerBeatOf(200)).toBeCloseTo(90)
  })

  test('♩= 75 なら，上限ちょうど（240 px/拍）', () => {
    expect(MAX_PX_PER_BEAT).toBe(240)
    expect(pixelsPerBeatOf(75)).toBeCloseTo(240)
  })

  test('♩= 75 より遅いと，上限（240 px/拍）に切り詰める', () => {
    expect(pixelsPerBeatOf(60)).toBeCloseTo(240)
  })

  test('とても遅い基準テンポでも，上限を超えない', () => {
    expect(pixelsPerBeatOf(1)).toBeCloseTo(240)
  })

  test('♩= 1125 なら，下限ちょうど（16 px/拍）', () => {
    expect(MIN_PX_PER_BEAT).toBe(16)
    expect(pixelsPerBeatOf(1125)).toBeCloseTo(16)
  })

  test('とても速い基準テンポでも，下限（16 px/拍）を下回らない', () => {
    expect(pixelsPerBeatOf(5000)).toBeCloseTo(16)
  })

  test('基準テンポが 0 なら，誤りとして投げる', () => {
    expect(() => pixelsPerBeatOf(0)).toThrow(Error)
  })

  test('基準テンポが負なら，誤りとして投げる', () => {
    expect(() => pixelsPerBeatOf(-100)).toThrow(Error)
  })

  test('基準テンポが NaN なら，誤りとして投げる', () => {
    expect(() => pixelsPerBeatOf(Number.NaN)).toThrow(Error)
  })

  test('基準テンポが Infinity なら，誤りとして投げる', () => {
    expect(() => pixelsPerBeatOf(Number.POSITIVE_INFINITY)).toThrow(Error)
  })
})

describe('落ちる速さの選択', () => {
  test('選べるのは，速い・標準・ゆっくり・とてもゆっくりの 4 段階（速い順）', () => {
    expect(ROLL_FALL_SPEEDS).toEqual(['fast', 'standard', 'slow', 'very-slow'])
  })

  test('既定は標準', () => {
    expect(DEFAULT_ROLL_FALL_SPEED).toBe('standard')
  })

  test('1 秒あたりの px は，速い 450・標準 300・ゆっくり 200・とてもゆっくり 120', () => {
    expect(ROLL_FALL_SPEED_PX_PER_SECOND).toEqual({
      fast: 450,
      standard: 300,
      slow: 200,
      'very-slow': 120,
    })
  })

  test('標準の速さは，FALL_SPEED_PX_PER_SECOND と同じ', () => {
    expect(ROLL_FALL_SPEED_PX_PER_SECOND.standard).toBe(FALL_SPEED_PX_PER_SECOND)
  })

  test('表示名は，速い・標準・ゆっくり・とてもゆっくり', () => {
    expect(ROLL_FALL_SPEED_LABELS).toEqual({
      fast: '速い',
      standard: '標準',
      slow: 'ゆっくり',
      'very-slow': 'とてもゆっくり',
    })
  })
})

describe('parseRollFallSpeed', () => {
  test.each(['fast', 'standard', 'slow', 'very-slow'] as const)('%s はそのまま読む', (speed) => {
    expect(parseRollFallSpeed(speed)).toBe(speed)
  })

  test('保存されていない（undefined）なら標準', () => {
    expect(parseRollFallSpeed(undefined)).toBe('standard')
  })

  test('null なら標準', () => {
    expect(parseRollFallSpeed(null)).toBe('standard')
  })

  test.each(['very-fast', 'Fast', 'Slow', 'very_slow', '速い', ''])(
    '知らない文字列（%s）なら標準',
    (value) => {
      expect(parseRollFallSpeed(value)).toBe('standard')
    },
  )

  test.each([0, 120, 300, Number.NaN])('数（%s）なら標準', (value) => {
    expect(parseRollFallSpeed(value)).toBe('standard')
  })

  test.each([true, {}, ['slow']])('文字列でない値（%j）なら標準', (value) => {
    expect(parseRollFallSpeed(value)).toBe('standard')
  })
})

describe('pixelsPerBeatOf: 落ちる速さ', () => {
  test('落ちる速さを省略すると，標準と同じ', () => {
    expect(pixelsPerBeatOf(100)).toBeCloseTo(pixelsPerBeatOf(100, 'standard'))
  })

  test('標準で ♩= 100 なら，180 px/拍', () => {
    expect(pixelsPerBeatOf(100, 'standard')).toBeCloseTo(180)
  })

  test('ゆっくりで ♩= 100 なら，1 拍（0.6 秒）で 120 px', () => {
    expect(pixelsPerBeatOf(100, 'slow')).toBeCloseTo(120)
  })

  test('とてもゆっくりで ♩= 100 なら，1 拍（0.6 秒）で 72 px', () => {
    expect(pixelsPerBeatOf(100, 'very-slow')).toBeCloseTo(72)
  })

  test('遅いほど，同じ基準テンポでの 1 拍あたりの px は小さい（帯が短くなる）', () => {
    const standard = pixelsPerBeatOf(120, 'standard')
    const slow = pixelsPerBeatOf(120, 'slow')
    const verySlow = pixelsPerBeatOf(120, 'very-slow')
    expect(slow).toBeLessThan(standard)
    expect(verySlow).toBeLessThan(slow)
  })

  test('ゆっくりで ♩= 50 なら，上限ちょうど（240 px/拍）', () => {
    expect(pixelsPerBeatOf(50, 'slow')).toBeCloseTo(240)
  })

  test('ゆっくりで ♩= 50 より遅いと，上限（240 px/拍）に切り詰める', () => {
    expect(pixelsPerBeatOf(40, 'slow')).toBeCloseTo(240)
  })

  test('ゆっくりで ♩= 750 なら，下限ちょうど（16 px/拍）', () => {
    expect(pixelsPerBeatOf(750, 'slow')).toBeCloseTo(16)
  })

  test('とてもゆっくりで ♩= 30 なら，上限ちょうど（240 px/拍）', () => {
    expect(pixelsPerBeatOf(30, 'very-slow')).toBeCloseTo(240)
  })

  test('とてもゆっくりで ♩= 30 より遅いと，上限（240 px/拍）に切り詰める', () => {
    expect(pixelsPerBeatOf(20, 'very-slow')).toBeCloseTo(240)
  })

  test('とてもゆっくりで ♩= 31 なら，上限より小さい（切り詰めない）', () => {
    expect(pixelsPerBeatOf(31, 'very-slow')).toBeCloseTo((120 * 60) / 31)
  })

  test('とてもゆっくりで ♩= 450 なら，下限ちょうど（16 px/拍）', () => {
    expect(pixelsPerBeatOf(450, 'very-slow')).toBeCloseTo(16)
  })

  test('とてもゆっくりで ♩= 450 より速いと，下限（16 px/拍）を下回らない', () => {
    expect(pixelsPerBeatOf(600, 'very-slow')).toBeCloseTo(16)
  })

  test('速いで ♩= 100 なら，1 拍（0.6 秒）で 270 px', () => {
    expect(pixelsPerBeatOf(100, 'fast')).toBeCloseTo(270)
  })

  test('速いで ♩= 75 なら，上限ちょうど（360 px/拍）', () => {
    expect(FAST_MAX_PX_PER_BEAT).toBe(360)
    expect(pixelsPerBeatOf(75, 'fast')).toBeCloseTo(360)
  })

  test('速いで ♩= 75 より遅いと，上限（360 px/拍）に切り詰める', () => {
    expect(pixelsPerBeatOf(74, 'fast')).toBeCloseTo(360)
  })

  test('速いでとても遅い基準テンポでも，上限（360 px/拍）を超えない', () => {
    expect(pixelsPerBeatOf(1, 'fast')).toBeCloseTo(360)
  })

  test('速いで ♩= 76 なら，上限より小さい（切り詰めない）', () => {
    expect(pixelsPerBeatOf(76, 'fast')).toBeCloseTo((450 * 60) / 76)
  })

  test('速いで ♩= 1687.5 なら，下限ちょうど（16 px/拍）', () => {
    expect(pixelsPerBeatOf(1687.5, 'fast')).toBeCloseTo(16)
  })

  test('速いで ♩= 1687.5 より速いと，下限（16 px/拍）を下回らない', () => {
    expect(pixelsPerBeatOf(5000, 'fast')).toBeCloseTo(16)
  })

  test.each([200, 120, 76, 75, 60, 40])(
    '♩= %s で，速いの 1 拍あたりの px は標準の 1.5 倍（上限に切り詰める遅い曲でも同じ）',
    (baseBpm) => {
      expect(pixelsPerBeatOf(baseBpm, 'fast')).toBeCloseTo(
        pixelsPerBeatOf(baseBpm, 'standard') * 1.5,
      )
    },
  )

  test.each(['standard', 'slow', 'very-slow'] as const)(
    '「速い」以外（%s）の上限は，240 px/拍のまま',
    (speed) => {
      expect(pixelsPerBeatOf(1, speed)).toBeCloseTo(240)
    },
  )

  test('落ちる速さを選んでも，基準テンポが不正なら誤りとして投げる', () => {
    expect(() => pixelsPerBeatOf(0, 'very-slow')).toThrow(Error)
  })
})

describe('positionAfterDrag', () => {
  test('指を下へ動かすと先へ進む（移動量を縮尺で割った拍数）', () => {
    expect(positionAfterDrag(2, 150, 75, 16)).toBeCloseTo(4)
  })

  test('指を上へ動かすと前へ戻る', () => {
    expect(positionAfterDrag(6, -75, 75, 16)).toBeCloseTo(5)
  })

  test('動かしていなければ元の位置のまま', () => {
    expect(positionAfterDrag(3.5, 0, 75, 16)).toBeCloseTo(3.5)
  })

  test('並びの頭より前には戻らない', () => {
    expect(positionAfterDrag(2, -1000, 75, 16)).toBe(0)
  })

  test('並びの終わりより先には進まない', () => {
    expect(positionAfterDrag(15, 1000, 75, 16)).toBeCloseTo(16)
  })

  test('縮尺が 0 なら，プログラムの誤りとして投げる', () => {
    expect(() => positionAfterDrag(0, 10, 0, 16)).toThrow()
  })
})

describe('nearestMeasureIndex', () => {
  const measures = [measureAt(0, 0), measureAt(1, 4), measureAt(2, 8), measureAt(3, 12)]

  test('小節の頭ちょうどなら，その小節', () => {
    expect(nearestMeasureIndex(measures, 8)).toBe(2)
  })

  test('小節の前半なら，その小節の頭', () => {
    expect(nearestMeasureIndex(measures, 5)).toBe(1)
  })

  test('小節の後半なら，次の小節の頭', () => {
    expect(nearestMeasureIndex(measures, 7)).toBe(2)
  })

  test('前後の小節の頭から同じ近さなら，前の小節', () => {
    expect(nearestMeasureIndex(measures, 6)).toBe(1)
  })

  test('曲の終わりより先なら，最後の小節', () => {
    expect(nearestMeasureIndex(measures, 30)).toBe(3)
  })

  test('小節が無ければ null', () => {
    expect(nearestMeasureIndex([], 3)).toBeNull()
  })
})

describe('rollSeekTargetOf', () => {
  test('ループなしなら，一番近い小節の頭の止まる位置に移す', () => {
    const timeline = pianoRollTimelineOf(fourMeasures(), null)
    expect(rollSeekTargetOf(timeline, 5.2)).toEqual({ stepIndex: 2, positionBeats: 4 })
  })

  test('小節の後半で離すと，次の小節の頭に移す', () => {
    const timeline = pianoRollTimelineOf(fourMeasures(), null)
    expect(rollSeekTargetOf(timeline, 11)).toEqual({ stepIndex: 6, positionBeats: 12 })
  })

  test('その小節に止まる位置が無ければ，その後で最初に止まる位置に移す', () => {
    const score: PlaybackScore = {
      ...fourMeasures(),
      steps: [
        { time: 0, measureIndex: 0 },
        { time: 8, measureIndex: 2 },
      ],
    }
    expect(rollSeekTargetOf(pianoRollTimelineOf(score, null), 4)).toEqual({
      stepIndex: 1,
      positionBeats: 8,
    })
  })

  test('その小節より後に止まる位置が無ければ null', () => {
    const score: PlaybackScore = { ...fourMeasures(), steps: [{ time: 0, measureIndex: 0 }] }
    expect(rollSeekTargetOf(pianoRollTimelineOf(score, null), 12)).toBeNull()
  })

  test('小節が無ければ null', () => {
    expect(rollSeekTargetOf(pianoRollTimelineOf(scoreOfOrder([]), null), 0)).toBeNull()
  })

  test('ループ中は，再生エンジンに渡す位置を元の steps の添字にする', () => {
    const timeline = pianoRollTimelineOf(fourMeasures(), { start: 1, end: 2 })
    // ループ用の並びの 4 拍 = 楽譜上の小節 2 の頭 = 元の steps[4]
    expect(rollSeekTargetOf(timeline, 4.5)).toEqual({ stepIndex: 4, positionBeats: 4 })
  })

  test('ループ中は，範囲より先へドラッグしても範囲の最後の小節にとどまる', () => {
    const timeline = pianoRollTimelineOf(fourMeasures(), { start: 1, end: 2 })
    expect(rollSeekTargetOf(timeline, 100)).toEqual({ stepIndex: 4, positionBeats: 4 })
  })

  test('ループ中は，範囲の頭より前へドラッグしても範囲の頭にとどまる', () => {
    const timeline = pianoRollTimelineOf(fourMeasures(), { start: 1, end: 2 })
    expect(rollSeekTargetOf(timeline, 0)).toEqual({ stepIndex: 2, positionBeats: 0 })
  })

  test('繰り返しのある曲のループでは，範囲の小節を最初に通る位置に移す', () => {
    // 再生順 0,1,2,1,2,3．楽譜上の小節 1 を最初に通るのは再生順の 1 番目（steps[2]）
    const timeline = pianoRollTimelineOf(scoreOfOrder([0, 1, 2, 1, 2, 3]), { start: 1, end: 2 })
    expect(rollSeekTargetOf(timeline, 0)).toEqual({ stepIndex: 2, positionBeats: 0 })
  })
})

describe('rollScrollTargetOf', () => {
  /** 4 小節（頭は 0・4・8・12 拍．小節 i の頭は steps[2i]） */
  const timeline = pianoRollTimelineOf(fourMeasures(), null)

  test('小節の頭から先へ少しだけ動かすと，次の小節の頭に移す', () => {
    expect(rollScrollTargetOf(timeline, 4, 4.3)).toEqual({ stepIndex: 4, positionBeats: 8 })
  })

  test('小節の頭から前へ少しだけ動かすと，前の小節の頭に移す', () => {
    expect(rollScrollTargetOf(timeline, 8, 7.7)).toEqual({ stepIndex: 2, positionBeats: 4 })
  })

  test('小節の前半から先へ少しだけ動かすと，次の小節の頭に移す（今の小節の頭へ戻さない）', () => {
    expect(rollScrollTargetOf(timeline, 5, 5.3)).toEqual({ stepIndex: 4, positionBeats: 8 })
  })

  test('小節の途中から前へ少しだけ動かすと，その小節の頭に移す', () => {
    expect(rollScrollTargetOf(timeline, 5, 4.7)).toEqual({ stepIndex: 2, positionBeats: 4 })
  })

  test('小節の後半から前へ少しだけ動かすと，その小節の頭に移す（次の小節の頭へ進めない）', () => {
    expect(rollScrollTargetOf(timeline, 7.5, 7.2)).toEqual({ stepIndex: 2, positionBeats: 4 })
  })

  test('小節をまたいで先へ大きく動かすと，一番近い小節の頭に移す', () => {
    expect(rollScrollTargetOf(timeline, 0, 7)).toEqual({ stepIndex: 4, positionBeats: 8 })
    expect(rollScrollTargetOf(timeline, 0, 9)).toEqual({ stepIndex: 4, positionBeats: 8 })
  })

  test('小節をまたいで前へ大きく動かすと，一番近い小節の頭に移す', () => {
    expect(rollScrollTargetOf(timeline, 12, 5)).toEqual({ stepIndex: 2, positionBeats: 4 })
    expect(rollScrollTargetOf(timeline, 12, 3)).toEqual({ stepIndex: 2, positionBeats: 4 })
  })

  test('動かし始めの位置に戻したときは，一番近い小節の頭', () => {
    expect(rollScrollTargetOf(timeline, 4, 4)).toEqual({ stepIndex: 2, positionBeats: 4 })
  })

  test('曲の頭で前へ動かしても，曲の頭にとどまる', () => {
    expect(rollScrollTargetOf(timeline, 0, 0)).toEqual({ stepIndex: 0, positionBeats: 0 })
    expect(rollScrollTargetOf(timeline, 1, 0)).toEqual({ stepIndex: 0, positionBeats: 0 })
  })

  test('最後の小節の頭で先へ動かしても，最後の小節の頭にとどまる', () => {
    expect(rollScrollTargetOf(timeline, 12, 12.5)).toEqual({ stepIndex: 6, positionBeats: 12 })
    expect(rollScrollTargetOf(timeline, 12, 16)).toEqual({ stepIndex: 6, positionBeats: 12 })
  })

  test('ループ中は，範囲の中の隣の小節の頭に移し，元の steps の添字を返す', () => {
    const loop = pianoRollTimelineOf(fourMeasures(), { start: 1, end: 2 })
    expect(rollScrollTargetOf(loop, 0, 0.5)).toEqual({ stepIndex: 4, positionBeats: 4 })
    expect(rollScrollTargetOf(loop, 4, 3.5)).toEqual({ stepIndex: 2, positionBeats: 0 })
  })

  test('ループ中は，範囲の終わりより先・頭より前へは動かない', () => {
    const loop = pianoRollTimelineOf(fourMeasures(), { start: 1, end: 2 })
    expect(rollScrollTargetOf(loop, 4, 8)).toEqual({ stepIndex: 4, positionBeats: 4 })
    expect(rollScrollTargetOf(loop, 0, 0)).toEqual({ stepIndex: 2, positionBeats: 0 })
  })

  test('弱起の曲では，短い最初の小節と次の小節の頭の間も 1 つずつ移る', () => {
    // 弱起 1 拍 → 4 拍の小節 2 つ（頭は 0・1・5 拍）
    const pickup: PlaybackScore = {
      notes: [],
      measures: [measureAt(0, 0, 1), measureAt(1, 1), measureAt(2, 5)],
      steps: [
        { time: 0, measureIndex: 0 },
        { time: 1, measureIndex: 1 },
        { time: 5, measureIndex: 2 },
      ],
      tempos: [{ time: 0, bpm: 120 }],
    }
    const pickupTimeline = pianoRollTimelineOf(pickup, null)
    expect(rollScrollTargetOf(pickupTimeline, 0, 0.2)).toEqual({ stepIndex: 1, positionBeats: 1 })
    expect(rollScrollTargetOf(pickupTimeline, 1, 1.2)).toEqual({ stepIndex: 2, positionBeats: 5 })
    expect(rollScrollTargetOf(pickupTimeline, 1, 0.8)).toEqual({ stepIndex: 0, positionBeats: 0 })
  })

  test('繰り返しのある曲では，鳴る順で隣の小節に移す', () => {
    // 再生順 0,1,2,1,2,3．1 度目の小節 2（8 拍）の次は，2 度目の小節 1（12 拍 = steps[6]）
    const repeated = pianoRollTimelineOf(scoreOfOrder([0, 1, 2, 1, 2, 3]), null)
    expect(rollScrollTargetOf(repeated, 8, 8.3)).toEqual({ stepIndex: 6, positionBeats: 12 })
  })

  test('隣の小節に止まる位置が無ければ，回した向きのその先の小節に移す', () => {
    const score: PlaybackScore = {
      ...fourMeasures(),
      steps: [
        { time: 0, measureIndex: 0 },
        { time: 8, measureIndex: 2 },
      ],
    }
    const sparse = pianoRollTimelineOf(score, null)
    expect(rollScrollTargetOf(sparse, 0, 0.3)).toEqual({ stepIndex: 1, positionBeats: 8 })
    expect(rollScrollTargetOf(sparse, 8, 7.7)).toEqual({ stepIndex: 0, positionBeats: 0 })
  })

  test('小節が無ければ null', () => {
    expect(rollScrollTargetOf(pianoRollTimelineOf(scoreOfOrder([]), null), 0, 1)).toBeNull()
  })
})

describe('wheelDeltaPxOf', () => {
  test('px の単位なら，そのまま（向きも変えない）', () => {
    expect(wheelDeltaPxOf(100, 0, 800)).toBe(100)
    expect(wheelDeltaPxOf(-4.5, 0, 800)).toBe(-4.5)
  })

  test('行の単位なら，3 行（1 目盛り）で約 100 px', () => {
    expect(wheelDeltaPxOf(3, 1, 800)).toBeCloseTo(100)
    expect(wheelDeltaPxOf(-3, 1, 800)).toBeCloseTo(-100)
  })

  test('ページの単位なら，領域の高さの分', () => {
    expect(wheelDeltaPxOf(1, 2, 800)).toBe(800)
    expect(wheelDeltaPxOf(-2, 2, 800)).toBe(-1600)
  })
})

describe('isNoteSoundingAt', () => {
  const sounding = note(2, 1, 60)

  test('鳴り始めちょうどは鳴っている', () => {
    expect(isNoteSoundingAt(sounding, 2)).toBe(true)
  })

  test('鳴っている途中は鳴っている', () => {
    expect(isNoteSoundingAt(sounding, 2.5)).toBe(true)
  })

  test('鳴り終わりちょうどは鳴っていない', () => {
    expect(isNoteSoundingAt(sounding, 3)).toBe(false)
  })

  test('鳴り始める前は鳴っていない', () => {
    expect(isNoteSoundingAt(sounding, 1.9)).toBe(false)
  })

  test('鳴り始めとの差が小数の誤差の範囲なら，鳴っている', () => {
    expect(isNoteSoundingAt(sounding, 2 - 1e-9)).toBe(true)
  })

  test('鳴り終わりとの差が小数の誤差の範囲なら，鳴っていない', () => {
    expect(isNoteSoundingAt(sounding, 3 - 1e-9)).toBe(false)
  })
})

describe('pianoRollFrameOf: 鍵盤と縮尺', () => {
  test('鍵盤は描く領域の下に置き，鍵盤の上端より上が帯の落ちる領域になる', () => {
    const frame = frameOf(fourMeasures())
    expect(frame.keyboardTopPx).toBeCloseTo(750)
    for (const key of frame.keys) expect(key.topPx).toBeCloseTo(750)
  })

  test('縦の縮尺は，渡した基準テンポで決まる（♩= 100 なら 180 px/拍）', () => {
    expect(frameOf(fourMeasures(), { baseBpm: 100 }).pxPerBeat).toBeCloseTo(180)
  })

  test('縦の縮尺は，再生用データのテンポではなく渡した基準テンポで決まる', () => {
    // 再生用データのテンポは ♩= 120（150 px/拍になるはずのもの）
    expect(frameOf(fourMeasures(), { baseBpm: 240 }).pxPerBeat).toBeCloseTo(75)
  })

  test('落ちる速さを渡さないと，標準の縮尺になる（♩= 100 なら 180 px/拍）', () => {
    expect(frameOf(fourMeasures(), { baseBpm: 100 }).pxPerBeat).toBeCloseTo(180)
  })

  test('落ちる速さに「速い」を渡すと，縮尺はその速さで決まる（♩= 100 なら 270 px/拍）', () => {
    expect(frameOf(fourMeasures(), { baseBpm: 100, fallSpeed: 'fast' }).pxPerBeat).toBeCloseTo(270)
  })

  test('落ちる速さに「ゆっくり」を渡すと，縮尺はその速さで決まる（♩= 100 なら 120 px/拍）', () => {
    expect(frameOf(fourMeasures(), { baseBpm: 100, fallSpeed: 'slow' }).pxPerBeat).toBeCloseTo(120)
  })

  test('落ちる速さに「とてもゆっくり」を渡すと，縮尺はその速さで決まる（♩= 100 なら 72 px/拍）', () => {
    expect(frameOf(fourMeasures(), { baseBpm: 100, fallSpeed: 'very-slow' }).pxPerBeat).toBeCloseTo(
      72,
    )
  })

  test('落ちる速さが遅いと，同じ高さの領域でも先の音の帯が見える', () => {
    // 標準（♩= 240 で 75 px/拍）では帯の落ちる領域 750 px に 10 拍分．とてもゆっくり（30 px/拍）なら 25 拍分
    const score = scoreOfOrder([0, 1, 2, 3, 4, 5], [note(14, 1, 60)])
    expect(frameOf(score).bars).toHaveLength(0)
    expect(frameOf(score, { fallSpeed: 'very-slow' }).bars).toHaveLength(1)
  })

  test('落ちる速さが遅いと，帯の位置もその縮尺で決まる（2 拍先の音の下端は鍵盤の上端から 2 × 縮尺 上）', () => {
    const frame = frameOf(fourMeasures([note(2, 1, 60)]), { fallSpeed: 'slow' })
    // ゆっくりで ♩= 240 なら 200 × 60 ÷ 240 = 50 px/拍
    expect(frame.pxPerBeat).toBeCloseTo(50)
    const bar = barOf(frame, 60)
    expect(bar.topPx + bar.heightPx).toBeCloseTo(frame.keyboardTopPx - 2 * 50)
  })

  test('落ちる速さを選んでも，縦の縮尺は描く領域の高さに依らない', () => {
    const full = frameOf(fourMeasures(), { heightPx: 1000, fallSpeed: 'very-slow' })
    const half = frameOf(fourMeasures(), { heightPx: 500, fallSpeed: 'very-slow' })
    expect(half.pxPerBeat).toBeCloseTo(full.pxPerBeat)
  })

  test('縦の縮尺は，描く領域の高さに依らない（半分の高さでも同じ）', () => {
    const full = frameOf(fourMeasures(), { heightPx: 1000 })
    const half = frameOf(fourMeasures(), { heightPx: 500 })
    expect(half.pxPerBeat).toBeCloseTo(full.pxPerBeat)
  })

  test('描く領域が低いと，見える先が短くなる（同じ音の帯が高い領域では見え，低い領域では見えない）', () => {
    // 高さ 1000 px なら 0〜10 拍が見える．高さ 500 px では帯の落ちる領域が 500 px 未満で，7 拍に届かない
    const score = fourMeasures([note(8, 1, 60)])
    expect(frameOf(score, { heightPx: 1000 }).bars).toHaveLength(1)
    expect(frameOf(score, { heightPx: 500 }).bars).toHaveLength(0)
  })

  test('縦の縮尺は，途中でテンポが変わる曲でも曲全体で一定', () => {
    const score: PlaybackScore = {
      ...fourMeasures(),
      tempos: [
        { time: 0, bpm: 120 },
        { time: 8, bpm: 60 },
      ],
    }
    const head = frameOf(score, { baseBpm: 120, positionBeats: 0 })
    const later = frameOf(score, { baseBpm: 120, positionBeats: 10 })
    expect(later.pxPerBeat).toBeCloseTo(head.pxPerBeat)
  })

  test('鍵盤の範囲は，渡した範囲のまま', () => {
    const frame = frameOf(fourMeasures())
    expect([frame.lowestMidi, frame.highestMidi]).toEqual([60, 72])
  })

  test('鍵は範囲の中のすべての鍵', () => {
    expect(frameOf(fourMeasures()).keys).toHaveLength(13)
  })

  test('ループ中も，縮尺は渡した基準テンポで決まる', () => {
    expect(frameOf(fourMeasures(), { loop: { start: 1, end: 1 } }).pxPerBeat).toBeCloseTo(75)
  })

  test('ループの範囲の頭でテンポが変わっていても，縮尺は渡した基準テンポで決まる', () => {
    const score: PlaybackScore = {
      ...fourMeasures(),
      tempos: [
        { time: 0, bpm: 120 },
        { time: 8, bpm: 60 },
      ],
    }
    const frame = frameOf(score, { baseBpm: 120, loop: { start: 2, end: 3 } })
    expect(frame.pxPerBeat).toBeCloseTo(150)
  })
})

describe('pianoRollFrameOf: 帯の位置と長さ', () => {
  test('今鳴り始める音の帯は，下端が鍵盤の上端に届いている', () => {
    const bar = barOf(frameOf(fourMeasures([note(0, 1, 60)])), 60)
    expect(bar.topPx + bar.heightPx).toBeCloseTo(750)
  })

  test('t 拍の音の帯の下端は，鍵盤の上端から (t − 再生位置) × 縮尺 だけ上', () => {
    const frame = frameOf(fourMeasures([note(5, 1, 64)]), { positionBeats: 2 })
    const bar = barOf(frame, 64)
    expect(bar.topPx + bar.heightPx).toBeCloseTo(750 - 3 * 75)
  })

  test('再生位置が進むと，帯は進んだ拍数 × 縮尺 だけ下へ動く', () => {
    const score = fourMeasures([note(6, 1, 64)])
    const before = barOf(frameOf(score, { positionBeats: 1 }), 64)
    const after = barOf(frameOf(score, { positionBeats: 1.5 }), 64)
    expect(after.topPx - before.topPx).toBeCloseTo(0.5 * 75)
  })

  test('帯の縦の長さは音の長さに比例する（1 拍長いと縮尺の分だけ長い）', () => {
    const frame = frameOf(fourMeasures([note(1, 1, 62), note(1, 2, 65)]))
    expect(barOf(frame, 65).heightPx - barOf(frame, 62).heightPx).toBeCloseTo(75)
  })

  test('帯の縦の長さは，音の長さ × 縮尺 とほぼ同じ（切れ目の分だけ短い）', () => {
    const bar = barOf(frameOf(fourMeasures([note(1, 2, 65)])), 65)
    expect(bar.heightPx).toBeLessThanOrEqual(150)
    expect(bar.heightPx).toBeGreaterThan(147)
  })

  test('帯の縦の長さは，音の長さ × 縮尺 からすき間 2.5 px を引いた長さ', () => {
    // 16 分音符（0.25 拍）= 18.75 px．帯の幅まで伸ばしたりしない
    expect(barOf(frameOf(fourMeasures([note(1, 0.25, 65)])), 65).heightPx).toBeCloseTo(16.25)
    expect(barOf(frameOf(fourMeasures([note(1, 2, 65)])), 65).heightPx).toBeCloseTo(147.5)
  })

  test('同じ長さの音の帯は，白鍵でも黒鍵でも同じ高さ', () => {
    for (const duration of [0.125, 0.25, 1, 3]) {
      const frame = frameOf(fourMeasures([note(1, duration, 60), note(1, duration, 61)]))
      expect(barOf(frame, 61).heightPx).toBeCloseTo(barOf(frame, 60).heightPx)
    }
  })

  test('帯の高さは，前後にすぐ続く音があっても変わらない', () => {
    const alone = frameOf(fourMeasures([note(1, 0.25, 60)]))
    const packed = frameOf(
      fourMeasures([note(0.75, 0.25, 61), note(1, 0.25, 60), note(1.25, 0.25, 62)]),
    )
    expect(barOf(packed, 60).heightPx).toBeCloseTo(barOf(alone, 60).heightPx)
  })

  test('続けて弾く短い音の帯は，縦に重ならない（白鍵と黒鍵の間も）', () => {
    const frame = frameOf(
      fourMeasures([note(1, 0.125, 60), note(1.125, 0.125, 61), note(1.25, 0.125, 62)]),
    )
    const [first, second, third] = [barOf(frame, 60), barOf(frame, 61), barOf(frame, 62)]
    expect(second.topPx + second.heightPx).toBeLessThan(first.topPx)
    expect(third.topPx + third.heightPx).toBeLessThan(second.topPx)
  })

  test('とても短い音の帯も，高さは 3 px を下回らず，下端は鳴り始めの位置のまま', () => {
    const bar = barOf(frameOf(fourMeasures([note(1, 0.01, 60)])), 60)
    expect(bar.heightPx).toBeCloseTo(3)
    expect(bar.topPx + bar.heightPx).toBeCloseTo(750 - 75)
  })

  test('帯には，黒鍵の音かが付く', () => {
    const frame = frameOf(fourMeasures([60, 61, 64, 65, 66, 70].map((midi) => note(0, 1, midi))))
    const blackMidis = frame.bars.filter((bar) => bar.isBlack).map((bar) => bar.midi)
    expect(blackMidis.sort((a, b) => a - b)).toEqual([61, 66, 70])
  })

  test('帯の横の位置と幅は，同じ高さの鍵の帯の範囲と同じ', () => {
    const frame = frameOf(fourMeasures([note(0, 1, 64), note(0, 1, 66)]))
    const keys = pianoKeysOf(KEYBOARD, 800, 750, 250)
    for (const midi of [64, 66]) {
      const bar = barOf(frame, midi)
      const span = noteSpanOf(keys, midi)
      expect(span).not.toBeNull()
      expect(bar.leftPx).toBeCloseTo(span?.leftPx ?? Number.NaN)
      expect(bar.widthPx).toBeCloseTo(span?.widthPx ?? Number.NaN)
    }
  })

  test('帯には音の高さと手が付く', () => {
    const bar = barOf(frameOf(fourMeasures([note(0, 1, 60, 'left')])), 60)
    expect(bar.hand).toBe('left')
    expect(bar.noteIndex).toBe(0)
  })

  test('鳴り終わった音の帯は出さない', () => {
    const frame = frameOf(fourMeasures([note(0, 1, 60)]), { positionBeats: 1 })
    expect(frame.bars).toHaveLength(0)
  })

  test('鳴っている途中の音の帯は出す（下端は鍵盤の上端より下）', () => {
    const frame = frameOf(fourMeasures([note(0, 2, 60)]), { positionBeats: 1 })
    const bar = barOf(frame, 60)
    expect(bar.topPx + bar.heightPx).toBeCloseTo(750 + 75)
  })

  test('帯の落ちる領域より上（先）の音の帯は出さない', () => {
    // 見えるのは 0〜10 拍
    const frame = frameOf(fourMeasures([note(10.5, 1, 60)]))
    expect(frame.bars).toHaveLength(0)
  })

  test('帯の落ちる領域の上端ちょうどで鳴り始める音の帯は出す', () => {
    const frame = frameOf(fourMeasures([note(10, 1, 60)]))
    expect(frame.bars).toHaveLength(1)
  })

  test('鍵盤の範囲に無い音の帯は出さない', () => {
    const frame = frameOf(fourMeasures([note(0, 1, 50), note(0, 1, 80)]))
    expect(frame.bars).toHaveLength(0)
  })
})

describe('pianoRollFrameOf: 鳴っている音', () => {
  test('再生位置ちょうどで鳴り始める音は，鳴っている（止まっている間も最初に押す鍵が分かる）', () => {
    const frame = frameOf(fourMeasures([note(0, 1, 60)]))
    expect(frame.activeMidis).toEqual([60])
    expect(barOf(frame, 60).isSounding).toBe(true)
  })

  test('まだ鳴り始めていない音は，鳴っていない', () => {
    const frame = frameOf(fourMeasures([note(1, 1, 60)]))
    expect(frame.activeMidis).toEqual([])
    expect(barOf(frame, 60).isSounding).toBe(false)
  })

  test('鳴り終わりちょうどの音は，鳴っていない', () => {
    const frame = frameOf(fourMeasures([note(0, 1, 60), note(1, 1, 62)]), { positionBeats: 1 })
    expect(frame.activeMidis).toEqual([62])
  })

  test('鳴っている音は小さい順に重複なく並ぶ', () => {
    const frame = frameOf(
      fourMeasures([note(0, 2, 67), note(0, 1, 60, 'left'), note(0, 2, 64), note(1, 1, 60)]),
      { positionBeats: 1 },
    )
    expect(frame.activeMidis).toEqual([60, 64, 67])
  })

  test('鳴っている鍵には，その音の手が付く', () => {
    const frame = frameOf(fourMeasures([note(0, 1, 60, 'left'), note(0, 1, 64, 'right')]))
    expect(frame.keys.find((key) => key.midi === 60)?.activeHand).toBe('left')
    expect(frame.keys.find((key) => key.midi === 64)?.activeHand).toBe('right')
  })

  test('鳴っていない鍵の手は null', () => {
    const frame = frameOf(fourMeasures([note(0, 1, 60)]))
    expect(frame.keys.find((key) => key.midi === 62)?.activeHand).toBeNull()
  })

  test('両手が同じ鍵を鳴らしていれば，右手の色にする', () => {
    const frame = frameOf(fourMeasures([note(0, 1, 60, 'right'), note(0, 1, 60, 'left')]))
    expect(frame.keys.find((key) => key.midi === 60)?.activeHand).toBe('right')
  })

  test('鳴らさない側（自分が弾く側）の音の鍵にも色を付ける', () => {
    const frame = frameOf(fourMeasures([note(0, 1, 60, 'left')]), { audibleHands: ['right'] })
    expect(frame.activeMidis).toEqual([60])
  })
})

describe('pianoRollFrameOf: 鳴らす側と弾く側', () => {
  test('両手を鳴らすときは，すべての帯が鳴らす側', () => {
    const frame = frameOf(fourMeasures([note(0, 1, 60, 'right'), note(0, 1, 64, 'left')]))
    expect(frame.bars.every((bar) => bar.isAudible)).toBe(true)
  })

  test('右手だけを鳴らすときは，左手の帯が弾く側（消さずに出す）', () => {
    const frame = frameOf(fourMeasures([note(0, 1, 60, 'right'), note(0, 1, 64, 'left')]), {
      audibleHands: ['right'],
    })
    expect(barOf(frame, 60).isAudible).toBe(true)
    expect(barOf(frame, 64).isAudible).toBe(false)
  })

  test('「なし」のときは，すべての帯が弾く側', () => {
    const frame = frameOf(fourMeasures([note(0, 1, 60, 'right'), note(0, 1, 64, 'left')]), {
      audibleHands: [],
    })
    expect(frame.bars).toHaveLength(2)
    expect(frame.bars.every((bar) => !bar.isAudible)).toBe(true)
  })

  test('弾く側の帯を先に，鳴らす側の帯を後に並べる（鳴らす側を上に重ねて描くため）', () => {
    const frame = frameOf(
      fourMeasures([note(0, 1, 60, 'right'), note(0, 1, 64, 'left'), note(1, 1, 62, 'right')]),
      { audibleHands: ['right'] },
    )
    expect(frame.bars.map((bar) => bar.isAudible)).toEqual([false, true, true])
  })
})

describe('pianoRollFrameOf: 小節線と拍の線', () => {
  test('見える範囲の小節の頭に小節線を引く', () => {
    // 見えるのは 0〜10 拍．小節の頭は 0・4・8
    const lines = frameOf(fourMeasures()).measureLines
    expect(lines.map((line) => line.time)).toEqual([0, 4, 8])
  })

  test('小節線の位置は，その拍数の帯の下端と同じ高さ', () => {
    const lines = frameOf(fourMeasures(), { positionBeats: 1 }).measureLines
    const line = lines.find((l) => l.measureIndex === 1)
    expect(line?.yPx).toBeCloseTo(750 - 3 * 75)
  })

  test('小節番号は，楽譜に書かれる番号（最初の小節が 1）', () => {
    const lines = frameOf(fourMeasures()).measureLines
    expect(lines.map((line) => line.number)).toEqual([1, 2, 3])
  })

  test('弱起の曲は，弱起の小節を 0 番とする', () => {
    const score: PlaybackScore = {
      ...fourMeasures(),
      measures: [measureAt(0, 0, 1), measureAt(1, 1), measureAt(2, 5)],
    }
    const lines = frameOf(score).measureLines.filter((line) => line.measureIndex !== null)
    expect(lines.map((line) => line.number)).toEqual([0, 1, 2])
  })

  test('繰り返しで 2 度通る小節は，2 度とも同じ番号', () => {
    // 再生順 0,1,0,1（小節番号 1,2,1,2）
    const lines = frameOf(scoreOfOrder([0, 1, 0, 1]), { positionBeats: 4 }).measureLines
    expect(lines.filter((l) => l.measureIndex !== null).map((l) => l.number)).toEqual([2, 1, 2])
  })

  test('曲の終わりが見えていれば，番号の無い終わりの線を引く', () => {
    const lines = frameOf(fourMeasures(), { positionBeats: 8 }).measureLines
    const end = lines.find((line) => line.measureIndex === null)
    expect(end?.time).toBeCloseTo(16)
    expect(end?.number).toBeNull()
  })

  test('曲の終わりが見えていなければ，終わりの線は無い', () => {
    const lines = frameOf(fourMeasures()).measureLines
    expect(lines.some((line) => line.measureIndex === null)).toBe(false)
  })

  test('拍の線は小節の頭を除いた各拍に引く', () => {
    const beats = frameOf(fourMeasures()).beatLines.map((line) => line.time)
    expect(beats).toEqual([1, 2, 3, 5, 6, 7, 9, 10])
  })

  test('6/8 拍子の小節は，8 分音符ごとに拍の線を引く', () => {
    const score: PlaybackScore = {
      ...fourMeasures(),
      measures: [{ ...measureAt(0, 0, 3), beatsPerMeasure: 6, beatUnit: 8 }],
    }
    const beats = frameOf(score).beatLines.map((line) => line.time)
    expect(beats).toEqual([0.5, 1, 1.5, 2, 2.5])
  })

  test('弱起の小節の拍の線は，メトロノームと同じく小節の終わりから数えた拍に引く', () => {
    // 4/4 で 1.5 拍の弱起: 4 拍目は 0.5（小節の頭から数えた 1.0 ではない）
    const score: PlaybackScore = {
      ...fourMeasures(),
      measures: [measureAt(0, 0, 1.5), measureAt(1, 1.5), measureAt(2, 5.5)],
    }
    const beats = frameOf(score).beatLines.map((line) => line.time)
    expect(beats).toEqual([0.5, 2.5, 3.5, 4.5, 6.5, 7.5, 8.5])
  })
})

describe('pianoRollFrameOf: ループ', () => {
  /** 楽譜上の小節ごとに違う高さの音（小節 i の頭に 60 + 2i，1 拍） */
  function scoreWithMeasureNotes(): PlaybackScore {
    return fourMeasures([note(0, 1, 60), note(4, 1, 62), note(8, 1, 64), note(12, 1, 65)])
  }

  test('ループの範囲の外の音の帯は出さない', () => {
    const frame = frameOf(scoreWithMeasureNotes(), { loop: { start: 1, end: 2 } })
    const midis = new Set(frame.bars.map((bar) => bar.midi))
    expect(midis.has(60)).toBe(false)
    expect(midis.has(65)).toBe(false)
  })

  test('範囲の頭の音は，ループ用の並びの 0 拍で鳴る（帯の下端が鍵盤の上端）', () => {
    const frame = frameOf(scoreWithMeasureNotes(), { loop: { start: 1, end: 2 } })
    const bar = barOf(frame, 62)
    expect(bar.time).toBeCloseTo(0)
    expect(bar.topPx + bar.heightPx).toBeCloseTo(750)
  })

  test('範囲の終わりの先に，次の周回の帯を続けて出す', () => {
    // 範囲は 8 拍．見えるのは 0〜10 拍．次の周回の範囲の頭の音は 8 拍
    const frame = frameOf(scoreWithMeasureNotes(), { loop: { start: 1, end: 2 } })
    const next = barOf(frame, 62, 1)
    expect(next.time).toBeCloseTo(8)
    expect(next.topPx + next.heightPx).toBeCloseTo(750 - 8 * 75)
  })

  test('次の周回の帯は，鳴っているとはしない', () => {
    const frame = frameOf(scoreWithMeasureNotes(), { loop: { start: 1, end: 2 } })
    expect(barOf(frame, 62, 1).isSounding).toBe(false)
  })

  test('次の周回の帯は，今の周回の同じ音と同じ noteIndex', () => {
    const frame = frameOf(scoreWithMeasureNotes(), { loop: { start: 1, end: 2 } })
    expect(barOf(frame, 62, 1).noteIndex).toBe(barOf(frame, 62, 0).noteIndex)
  })

  test('ループなしなら，すべての帯は周回 0', () => {
    const frame = frameOf(scoreWithMeasureNotes(), { positionBeats: 8 })
    expect(frame.bars.every((bar) => bar.cycle === 0)).toBe(true)
  })

  test('範囲の頭（と次の周回の頭）にループの線を引く', () => {
    const frame = frameOf(scoreWithMeasureNotes(), { loop: { start: 1, end: 2 } })
    expect(frame.loopLines.map((line) => line.time)).toEqual([0, 8])
    expect(frame.loopLines[1]?.yPx).toBeCloseTo(750 - 8 * 75)
  })

  test('ループなしなら，ループの線は無い', () => {
    const frame = frameOf(scoreWithMeasureNotes())
    expect(frame.loopLines).toEqual([])
    expect(frame.loopBounds).toBeNull()
  })

  test('ループの今の周回の頭と終わりの位置を返す', () => {
    const frame = frameOf(scoreWithMeasureNotes(), {
      loop: { start: 1, end: 2 },
      positionBeats: 2,
    })
    expect(frame.loopBounds?.startYPx).toBeCloseTo(750 + 2 * 75)
    expect(frame.loopBounds?.endYPx).toBeCloseTo(750 - 6 * 75)
  })

  test('ループ中は曲の終わりの線を引かない', () => {
    const frame = frameOf(scoreWithMeasureNotes(), { loop: { start: 1, end: 2 }, positionBeats: 6 })
    expect(frame.measureLines.some((line) => line.measureIndex === null)).toBe(false)
  })

  test('ループ中の小節番号は，楽譜に書かれる番号（次の周回も同じ番号）', () => {
    const frame = frameOf(scoreWithMeasureNotes(), { loop: { start: 1, end: 2 } })
    expect(frame.measureLines.map((line) => line.number)).toEqual([2, 3, 2])
  })

  test('1 小節だけのループでは，2 周先の帯まで続けて出す', () => {
    // 範囲は 4 拍．見えるのは 0〜10 拍 → 周回 0・1・2
    const frame = frameOf(scoreWithMeasureNotes(), { loop: { start: 3, end: 3 } })
    expect(frame.bars.map((bar) => bar.cycle)).toEqual([0, 1, 2])
    expect(frame.bars.every((bar) => bar.midi === 65)).toBe(true)
  })

  test('曲の最初の小節を含むループでは，最初の小節の音が 0 拍で鳴る', () => {
    const frame = frameOf(scoreWithMeasureNotes(), { loop: { start: 0, end: 0 } })
    expect(frame.activeMidis).toEqual([60])
  })
})

describe('pianoRollFrameOf: メロディ', () => {
  /** 右手（64）・左手（60）・メロディ（67）が拍 0 から 1 拍鳴る楽譜（鍵盤は C4〜C5） */
  function threePartsScore(): PlaybackScore {
    return fourMeasures([note(0, 1, 64, 'right'), note(0, 1, 60, 'left'), note(0, 1, 67, 'melody')])
  }

  /** 鍵の受け持ち（光らせる色） */
  function activeHandOf(frame: PianoRollFrame, midi: number): Hand | null | undefined {
    return frame.keys.find((key) => key.midi === midi)?.activeHand
  }

  test('メロディがオンのときは，メロディの帯を出す', () => {
    const frame = frameOf(threePartsScore(), { audibleHands: ['right', 'left', 'melody'] })
    expect(barOf(frame, 67).hand).toBe('melody')
  })

  test('メロディがオフのときは，メロディの帯を出さない', () => {
    const frame = frameOf(threePartsScore(), { audibleHands: ['right', 'left'] })
    expect(frame.bars.map((bar) => bar.hand).sort()).toEqual(['left', 'right'])
  })

  test('メロディがオンのときは，メロディの鍵をメロディの色で光らせる', () => {
    const frame = frameOf(threePartsScore(), { audibleHands: ['right', 'left', 'melody'] })
    expect(activeHandOf(frame, 67)).toBe('melody')
  })

  test('メロディがオンのときは，鳴っている音にメロディの音も入る', () => {
    const frame = frameOf(threePartsScore(), { audibleHands: ['right', 'left', 'melody'] })
    expect(frame.activeMidis).toEqual([60, 64, 67])
  })

  test('メロディがオフのときは，メロディの鍵を光らせない', () => {
    const frame = frameOf(threePartsScore(), { audibleHands: ['right', 'left'] })
    expect(activeHandOf(frame, 67)).toBeNull()
  })

  test('メロディがオフのときは，鳴っている音にメロディの音を入れない', () => {
    const frame = frameOf(threePartsScore(), { audibleHands: ['right', 'left'] })
    expect(frame.activeMidis).toEqual([60, 64])
  })

  test('「なし」＋メロディでは，メロディの帯だけが鳴らす側で，ピアノの帯は弾く側', () => {
    const frame = frameOf(threePartsScore(), { audibleHands: ['melody'] })
    expect(frame.bars.map((bar) => [bar.hand, bar.isAudible]).sort()).toEqual([
      ['left', false],
      ['melody', true],
      ['right', false],
    ])
  })

  test('「なし」＋メロディなしでは，ピアノの帯だけが弾く側として出る', () => {
    const frame = frameOf(threePartsScore(), { audibleHands: [] })
    expect(frame.bars.map((bar) => [bar.hand, bar.isAudible]).sort()).toEqual([
      ['left', false],
      ['right', false],
    ])
  })

  test('メロディがオフでも，ピアノの手の鍵は光らせる（鳴らさない側の手も含む）', () => {
    const frame = frameOf(threePartsScore(), { audibleHands: ['right'] })
    expect([activeHandOf(frame, 64), activeHandOf(frame, 60)]).toEqual(['right', 'left'])
  })

  test('同じ鍵を右手とメロディが鳴らしていれば，右手の色にする', () => {
    const frame = frameOf(fourMeasures([note(0, 1, 64, 'melody'), note(0, 1, 64, 'right')]), {
      audibleHands: ['right', 'left', 'melody'],
    })
    expect(activeHandOf(frame, 64)).toBe('right')
  })

  test('同じ鍵を左手とメロディが鳴らしていれば，左手の色にする（メロディが先に並んでいても）', () => {
    const frame = frameOf(fourMeasures([note(0, 1, 64, 'melody'), note(0, 1, 64, 'left')]), {
      audibleHands: ['right', 'left', 'melody'],
    })
    expect(activeHandOf(frame, 64)).toBe('left')
  })

  test('同じ鍵を 3 つの受け持ちが鳴らしていれば，右手の色にする', () => {
    const frame = frameOf(
      fourMeasures([note(0, 1, 64, 'melody'), note(0, 1, 64, 'left'), note(0, 1, 64, 'right')]),
      { audibleHands: ['right', 'left', 'melody'] },
    )
    expect(activeHandOf(frame, 64)).toBe('right')
  })

  test('同じ鍵をピアノとメロディが鳴らしていて，ピアノの手が鳴らさない側でも，ピアノの手の色にする', () => {
    const frame = frameOf(fourMeasures([note(0, 1, 64, 'melody'), note(0, 1, 64, 'left')]), {
      audibleHands: ['melody'],
    })
    expect(activeHandOf(frame, 64)).toBe('left')
  })

  test('メロディの音が鳴り終わった位置では，メロディの鍵を光らせない', () => {
    const frame = frameOf(fourMeasures([note(0, 1, 67, 'melody')]), {
      audibleHands: ['melody'],
      positionBeats: 1,
    })
    expect(activeHandOf(frame, 67)).toBeNull()
  })

  test('鍵盤の範囲は，メロディのオン・オフで変わらない', () => {
    const on = frameOf(threePartsScore(), { audibleHands: ['right', 'left', 'melody'] })
    const off = frameOf(threePartsScore(), { audibleHands: ['right', 'left'] })
    expect([off.lowestMidi, off.highestMidi, off.keys.length]).toEqual([
      on.lowestMidi,
      on.highestMidi,
      on.keys.length,
    ])
  })

  test('メロディがオフでも，ループの次の周回にメロディの帯を出さない', () => {
    const score = fourMeasures([note(0, 1, 64, 'right'), note(4, 1, 67, 'melody')])
    const frame = frameOf(score, {
      audibleHands: ['right', 'left'],
      loop: { start: 1, end: 1 },
    })
    expect(frame.bars.some((bar) => bar.hand === 'melody')).toBe(false)
  })

  test('メロディがオンなら，ループの中のメロディの帯を出す', () => {
    const score = fourMeasures([note(0, 1, 64, 'right'), note(4, 1, 67, 'melody')])
    const frame = frameOf(score, {
      audibleHands: ['right', 'left', 'melody'],
      loop: { start: 1, end: 1 },
    })
    expect(barOf(frame, 67).hand).toBe('melody')
  })
})
