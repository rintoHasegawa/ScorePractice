import { describe, expect, test } from 'vitest'
import {
  beatLengthOf,
  countInPattern,
  hasValidTimeSignature,
  isPickupMeasure,
  measureClicks,
  metronomeClicks,
  nominalMeasureDuration,
} from './metronome.ts'
import type { MetronomeClick } from './metronome.ts'
import type { MeasureInfo } from './playback-score.ts'

// メトロノームとカウントの拍の位置（SPEC_01「練習モード > メトロノームとカウント」）を確かめる．
// - クリック音は拍子の拍ごと（6/8 拍子は 8 分音符ごとに 6 回，3/4 拍子は 4 分音符ごとに 3 回）．小節の 1 拍目は音を変える
// - 弱起の小節（楽譜の最初の，拍子より短い小節）は小節の終わりから数えて足りる分だけ鳴らす（3/4 で 1 拍の弱起は 3 拍目として 1 回）
// - それ以外の短い小節は，小節の頭から入る分だけ鳴らす
// - カウントは，再生を始める位置の小節の拍子で 1 小節分（弱起の小節から始めるときも拍子どおりの 1 小節分）

/** 小節を作る（拍子の既定は 4/4．長さの既定は拍子どおり） */
function measure(
  sourceIndex: number,
  startTime: number,
  beatsPerMeasure = 4,
  beatUnit = 4,
  duration = (beatsPerMeasure * 4) / beatUnit,
): MeasureInfo {
  return { sourceIndex, startTime, duration, beatsPerMeasure, beatUnit }
}

/** クリック音の並びを，1 拍目を X・それ以外を x とした文字列にする */
function patternOf(clicks: readonly MetronomeClick[]): string {
  return clicks.map((c) => (c.isDownbeat ? 'X' : 'x')).join('')
}

/** クリック音の位置の一覧 */
function timesOf(clicks: readonly MetronomeClick[]): number[] {
  return clicks.map((c) => c.time)
}

/** 位置の一覧が期待どおりか（小数の誤差を許す） */
function expectTimes(actual: readonly number[], expected: readonly number[]): void {
  expect(actual).toHaveLength(expected.length)
  expected.forEach((time, i) => expect(actual[i]).toBeCloseTo(time))
}

describe('beatLengthOf', () => {
  test('4 分の拍子の 1 拍は，4 分音符 1 つ（1 拍）', () => {
    expect(beatLengthOf(4)).toBeCloseTo(1)
  })

  test('8 分の拍子の 1 拍は，8 分音符 1 つ（0.5 拍）', () => {
    expect(beatLengthOf(8)).toBeCloseTo(0.5)
  })

  test('2 分の拍子の 1 拍は，2 分音符 1 つ（2 拍）', () => {
    expect(beatLengthOf(2)).toBeCloseTo(2)
  })

  test('拍子の分母が 0 なら，プログラムの誤りとして投げる', () => {
    expect(() => beatLengthOf(0)).toThrow()
  })

  test.each([-4, 2.5, Number.NaN])(
    '拍子の分母が %s（正の整数でない）なら，分母が不正だと投げる',
    (beatUnit) => {
      expect(() => beatLengthOf(beatUnit)).toThrow('拍子の分母が不正です')
    },
  )
})

describe('hasValidTimeSignature', () => {
  test.each([
    [4, 4],
    [6, 8],
    [1, 1],
  ])('%s/%s 拍子は正しい', (beatsPerMeasure, beatUnit) => {
    expect(hasValidTimeSignature({ beatsPerMeasure, beatUnit })).toBe(true)
  })

  test.each([
    [0, 4],
    [-3, 4],
    [1.5, 4],
    [Number.NaN, 4],
    [4, 0],
    [4, -4],
    [4, 2.5],
    [4, Number.NaN],
  ])('%s/%s 拍子は正しくない（分子・分母とも正の整数でない）', (beatsPerMeasure, beatUnit) => {
    expect(hasValidTimeSignature({ beatsPerMeasure, beatUnit })).toBe(false)
  })
})

describe('nominalMeasureDuration', () => {
  test('4/4 拍子の 1 小節は 4 拍', () => {
    expect(nominalMeasureDuration({ beatsPerMeasure: 4, beatUnit: 4 })).toBeCloseTo(4)
  })

  test('3/4 拍子の 1 小節は 3 拍', () => {
    expect(nominalMeasureDuration({ beatsPerMeasure: 3, beatUnit: 4 })).toBeCloseTo(3)
  })

  test('6/8 拍子の 1 小節は 3 拍（4 分音符で数えて）', () => {
    expect(nominalMeasureDuration({ beatsPerMeasure: 6, beatUnit: 8 })).toBeCloseTo(3)
  })

  test('拍子の分子が 0 なら，プログラムの誤りとして投げる', () => {
    expect(() => nominalMeasureDuration({ beatsPerMeasure: 0, beatUnit: 4 })).toThrow()
  })

  test.each([-3, 1.5, Number.NaN])(
    '拍子の分子が %s（正の整数でない）なら，分子が不正だと投げる',
    (beatsPerMeasure) => {
      expect(() => nominalMeasureDuration({ beatsPerMeasure, beatUnit: 4 })).toThrow(
        '拍子の分子が不正です',
      )
    },
  )

  test('拍子の分子と分母がどちらも不正なら，分子が不正だと投げる', () => {
    expect(() => nominalMeasureDuration({ beatsPerMeasure: 0, beatUnit: 0 })).toThrow(
      '拍子の分子が不正です',
    )
  })

  test('拍子の分母が不正なら，分母が不正だと投げる', () => {
    expect(() => nominalMeasureDuration({ beatsPerMeasure: 4, beatUnit: 0 })).toThrow(
      '拍子の分母が不正です',
    )
  })
})

describe('isPickupMeasure', () => {
  test('楽譜の最初の小節が拍子より短ければ，弱起の小節', () => {
    expect(isPickupMeasure(measure(0, 0, 3, 4, 1))).toBe(true)
  })

  test('楽譜の最初の小節が拍子どおりの長さなら，弱起ではない', () => {
    expect(isPickupMeasure(measure(0, 0, 3, 4))).toBe(false)
  })

  test('最初でない短い小節（最後の小節等）は，弱起ではない', () => {
    expect(isPickupMeasure(measure(3, 7, 3, 4, 2))).toBe(false)
  })

  test('楽譜の最初の小節を繰り返しで 2 度目に通っても，短ければ弱起の小節として扱う', () => {
    // 弱起は楽譜上の小節（sourceIndex）で決まり，再生順の位置には依らない
    expect(isPickupMeasure(measure(0, 10, 3, 4, 1))).toBe(true)
  })
})

describe('measureClicks', () => {
  test('4/4 拍子の小節は，4 分音符ごとに 4 回鳴り，頭だけが 1 拍目', () => {
    const clicks = measureClicks(measure(1, 4))
    expectTimes(timesOf(clicks), [4, 5, 6, 7])
    expect(patternOf(clicks)).toBe('Xxxx')
  })

  test('3/4 拍子の小節は，4 分音符ごとに 3 回鳴る', () => {
    const clicks = measureClicks(measure(2, 8, 3, 4))
    expectTimes(timesOf(clicks), [8, 9, 10])
    expect(patternOf(clicks)).toBe('Xxx')
  })

  test('6/8 拍子の小節は，8 分音符ごとに 6 回鳴る', () => {
    const clicks = measureClicks(measure(3, 11, 6, 8))
    expectTimes(timesOf(clicks), [11, 11.5, 12, 12.5, 13, 13.5])
    expect(patternOf(clicks)).toBe('Xxxxxx')
  })

  test('2/2 拍子の小節は，2 分音符ごとに 2 回鳴る', () => {
    const clicks = measureClicks(measure(1, 4, 2, 2))
    expectTimes(timesOf(clicks), [4, 6])
    expect(patternOf(clicks)).toBe('Xx')
  })

  test('3/4 拍子で 1 拍の弱起は，3 拍目として 1 回だけ鳴り，1 拍目の音にはしない', () => {
    const clicks = measureClicks(measure(0, 0, 3, 4, 1))
    expectTimes(timesOf(clicks), [0])
    expect(patternOf(clicks)).toBe('x')
  })

  test('4/4 拍子で 2 拍の弱起は，小節の終わりから数えて 3・4 拍目の 2 回鳴る', () => {
    const clicks = measureClicks(measure(0, 0, 4, 4, 2))
    expectTimes(timesOf(clicks), [0, 1])
    expect(patternOf(clicks)).toBe('xx')
  })

  test('4/4 拍子で 1 拍半の弱起は，小節の終わりから数えて足りる 1 拍分（4 拍目）だけ鳴る', () => {
    // 4 拍目の頭は小節の終わりの 1 拍前（0.5 拍の位置）
    const clicks = measureClicks(measure(0, 0, 4, 4, 1.5))
    expectTimes(timesOf(clicks), [0.5])
    expect(patternOf(clicks)).toBe('x')
  })

  test('6/8 拍子で 8 分音符 1 つの弱起は，6 拍目として 1 回鳴る', () => {
    const clicks = measureClicks(measure(0, 0, 6, 8, 0.5))
    expectTimes(timesOf(clicks), [0])
    expect(patternOf(clicks)).toBe('x')
  })

  test('弱起と組になる最後の短い小節（3/4 で 2 拍）は，小節の頭から 2 回鳴り，頭が 1 拍目', () => {
    const clicks = measureClicks(measure(3, 7, 3, 4, 2))
    expectTimes(timesOf(clicks), [7, 8])
    expect(patternOf(clicks)).toBe('Xx')
  })

  test('途中の短い小節（4/4 で 3 拍）は，小節の頭から入る分だけ鳴る', () => {
    const clicks = measureClicks(measure(2, 8, 4, 4, 3))
    expectTimes(timesOf(clicks), [8, 9, 10])
    expect(patternOf(clicks)).toBe('Xxx')
  })
})

describe('metronomeClicks', () => {
  test('拍子が途中で変わる曲（4/4→4/4→3/4→6/8→6/8）は，各小節の拍子に従って鳴る', () => {
    const measures = [
      measure(0, 0),
      measure(1, 4),
      measure(2, 8, 3, 4),
      measure(3, 11, 6, 8),
      measure(4, 14, 6, 8),
    ]
    const clicks = metronomeClicks(measures)
    expect(patternOf(clicks)).toBe('XxxxXxxxXxxXxxxxxXxxxxx')
    // 6/8 の小節に入ると 0.5 拍おきになる
    expectTimes(timesOf(clicks).slice(8, 14), [8, 9, 10, 11, 11.5, 12])
  })

  test('3/4 拍子で 1 拍の弱起の曲は，弱起を 3 拍目として数え，次の小節の頭が 1 拍目になる', () => {
    const measures = [
      measure(0, 0, 3, 4, 1),
      measure(1, 1, 3, 4),
      measure(2, 4, 3, 4),
      measure(3, 7, 3, 4, 2),
    ]
    const clicks = metronomeClicks(measures)
    expect(patternOf(clicks)).toBe('xXxxXxxXx')
    expectTimes(timesOf(clicks), [0, 1, 2, 3, 4, 5, 6, 7, 8])
  })

  test('繰り返し記号で同じ小節を 2 度通る曲では，通るたびに鳴る', () => {
    // 再生順 0,1,0,1（4/4）
    const measures = [measure(0, 0), measure(1, 4), measure(0, 8), measure(1, 12)]
    const clicks = metronomeClicks(measures)
    expect(clicks).toHaveLength(16)
    expect(patternOf(clicks)).toBe('XxxxXxxxXxxxXxxx')
  })

  test('クリック音は位置の順に並ぶ', () => {
    const measures = [measure(0, 0, 3, 4, 1), measure(1, 1, 6, 8), measure(2, 4)]
    const times = timesOf(metronomeClicks(measures))
    expect([...times].sort((a, b) => a - b)).toEqual(times)
  })

  test('小節が無ければ，クリック音も無い', () => {
    expect(metronomeClicks([])).toEqual([])
  })
})

describe('countInPattern', () => {
  test('4/4 拍子では，4 分音符ごとに 4 回鳴らし，長さは 4 拍．頭だけが 1 拍目', () => {
    const pattern = countInPattern({ beatsPerMeasure: 4, beatUnit: 4 })
    expectTimes(
      pattern.clicks.map((c) => c.offset),
      [0, 1, 2, 3],
    )
    expect(pattern.clicks.map((c) => (c.isDownbeat ? 'X' : 'x')).join('')).toBe('Xxxx')
    expect(pattern.duration).toBeCloseTo(4)
  })

  test('3/4 拍子では，3 回鳴らし，長さは 3 拍', () => {
    const pattern = countInPattern({ beatsPerMeasure: 3, beatUnit: 4 })
    expect(pattern.clicks).toHaveLength(3)
    expect(pattern.duration).toBeCloseTo(3)
  })

  test('6/8 拍子では，8 分音符ごとに 6 回鳴らし，長さは 3 拍', () => {
    const pattern = countInPattern({ beatsPerMeasure: 6, beatUnit: 8 })
    expectTimes(
      pattern.clicks.map((c) => c.offset),
      [0, 0.5, 1, 1.5, 2, 2.5],
    )
    expect(pattern.duration).toBeCloseTo(3)
  })

  test('弱起の小節から始めるときも，拍子どおりの 1 小節分を鳴らす', () => {
    const pickup = measure(0, 0, 3, 4, 1)
    const pattern = countInPattern(pickup)
    expect(pattern.clicks).toHaveLength(3)
    expect(pattern.clicks[0]?.isDownbeat).toBe(true)
    expect(pattern.duration).toBeCloseTo(3)
  })

  test('最後のクリック音から 1 拍後に，カウントが終わる', () => {
    const pattern = countInPattern({ beatsPerMeasure: 4, beatUnit: 4 })
    expect(pattern.duration - (pattern.clicks.at(-1)?.offset ?? Number.NaN)).toBeCloseTo(1)
  })

  test('拍子の分母が不正なら，プログラムの誤りとして投げる', () => {
    expect(() => countInPattern({ beatsPerMeasure: 4, beatUnit: 0 })).toThrow()
  })
})
