import { describe, expect, test } from 'vitest'
import {
  MAX_BASE_BPM,
  MAX_TEMPO_RATE,
  MIN_BASE_BPM,
  MIN_TEMPO_RATE,
  TEMPO_RATE_STEP,
  canStepTempoRate,
  clampBaseBpm,
  displayedBpmAt,
  effectiveBaseBpm,
  normalizeTempoRate,
  quarterBpmOf,
  scoreBaseBpm,
  stepTempoRate,
  tempoFactor,
  tempoRatePercent,
  writtenBpmOrDefault,
} from './tempo.ts'
import type { TempoMark } from './playback-score.ts'

// テンポの変更の計算（SPEC_01「テンポ」「再生パネル」，SPEC_02「再生の仕組み」のテンポ変更）を確かめる．
// - 割合は「−」「＋」で 5% ずつ，50%〜100%
// - 100% は曲の基準テンポ（MusicXML のテンポ．無ければ ♩= 120）
// - 基準テンポは ♩= 20〜300 で上書きでき，途中のテンポの変化にも同じ比を掛ける
// - 表示する実際のテンポは，再生位置のテンポ × 基準テンポの比 × 割合を整数に丸めたもの

/** テンポが途中で変わらない曲 */
function single(bpm: number): TempoMark[] {
  return [{ time: 0, bpm }]
}

/** ♩= 120 → 100 → 80 → 60 と 4 小節（4/4）ごとに変わる曲 */
function descending(): TempoMark[] {
  return [
    { time: 0, bpm: 120 },
    { time: 4, bpm: 100 },
    { time: 8, bpm: 80 },
    { time: 12, bpm: 60 },
  ]
}

describe('テンポの割合の定数', () => {
  test('範囲は 50%〜100%', () => {
    expect(MIN_TEMPO_RATE).toBeCloseTo(0.5)
    expect(MAX_TEMPO_RATE).toBeCloseTo(1)
  })

  test('刻みは 5%', () => {
    expect(TEMPO_RATE_STEP).toBeCloseTo(0.05)
  })
})

describe('基準テンポの定数', () => {
  test('範囲は ♩= 20〜300', () => {
    expect(MIN_BASE_BPM).toBe(20)
    expect(MAX_BASE_BPM).toBe(300)
  })
})

describe('normalizeTempoRate', () => {
  test.each([
    { name: '範囲の中の 5% 刻みの値はそのまま', rate: 0.85, expected: 0.85 },
    { name: '下限（50%）ちょうどはそのまま', rate: 0.5, expected: 0.5 },
    { name: '上限（100%）ちょうどはそのまま', rate: 1, expected: 1 },
    { name: '下限より小さい値は 50% にする', rate: 0.3, expected: 0.5 },
    { name: '上限より大きい値は 100% にする', rate: 1.4, expected: 1 },
    {
      name: '小数の誤差を含む値は，刻みの値ちょうどにそろえる',
      rate: 0.8500000000000001,
      expected: 0.85,
    },
  ])('$name', ({ rate, expected }) => {
    expect(normalizeTempoRate(rate)).toBe(expected)
  })

  test('5% の刻みからずれた値は，近い刻みにそろえる', () => {
    expect(normalizeTempoRate(0.83)).toBe(0.85)
    expect(normalizeTempoRate(0.81)).toBe(0.8)
  })

  test('数でない値は，プログラムの誤りとして投げる', () => {
    expect(() => normalizeTempoRate(Number.NaN)).toThrow()
    expect(() => normalizeTempoRate(Number.POSITIVE_INFINITY)).toThrow()
  })
})

describe('stepTempoRate', () => {
  test('「−」で 5% 下がる', () => {
    expect(stepTempoRate(1, -1)).toBe(0.95)
  })

  test('「＋」で 5% 上がる', () => {
    expect(stepTempoRate(0.8, 1)).toBe(0.85)
  })

  test('下限（50%）では「−」で変わらない', () => {
    expect(stepTempoRate(0.5, -1)).toBe(0.5)
  })

  test('上限（100%）では「＋」で変わらない', () => {
    expect(stepTempoRate(1, 1)).toBe(1)
  })

  test('100% から「−」を 10 回で 50% になり，誤差がたまらない', () => {
    let rate = 1
    const visited: number[] = []
    for (let i = 0; i < 10; i++) {
      rate = stepTempoRate(rate, -1)
      visited.push(rate)
    }
    expect(visited).toEqual([0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55, 0.5])
  })

  test('50% から「＋」を 10 回で 100% に戻り，誤差がたまらない', () => {
    let rate = 0.5
    for (let i = 0; i < 10; i++) rate = stepTempoRate(rate, 1)
    expect(rate).toBe(1)
  })

  test('「−」と「＋」を繰り返しても元の割合に戻る', () => {
    let rate = 0.85
    for (let i = 0; i < 20; i++) rate = stepTempoRate(stepTempoRate(rate, -1), 1)
    expect(rate).toBe(0.85)
  })
})

describe('canStepTempoRate', () => {
  test('範囲の中では，どちらの向きにも変えられる', () => {
    expect(canStepTempoRate(0.75, -1)).toBe(true)
    expect(canStepTempoRate(0.75, 1)).toBe(true)
  })

  test('下限（50%）では「−」を押せない', () => {
    expect(canStepTempoRate(0.5, -1)).toBe(false)
  })

  test('下限（50%）でも「＋」は押せる', () => {
    expect(canStepTempoRate(0.5, 1)).toBe(true)
  })

  test('上限（100%）では「＋」を押せない', () => {
    expect(canStepTempoRate(1, 1)).toBe(false)
  })

  test('上限（100%）でも「−」は押せる', () => {
    expect(canStepTempoRate(1, -1)).toBe(true)
  })

  test('下限の 1 つ上（55%）では「−」を押せる', () => {
    expect(canStepTempoRate(0.55, -1)).toBe(true)
  })
})

describe('tempoRatePercent', () => {
  test('割合を整数の百分率で返す', () => {
    expect(tempoRatePercent(0.8)).toBe(80)
    expect(tempoRatePercent(0.5)).toBe(50)
    expect(tempoRatePercent(1)).toBe(100)
  })

  test('小数の誤差を含む割合でも整数になる', () => {
    expect(tempoRatePercent(0.55 + 0.1)).toBe(65)
  })
})

describe('clampBaseBpm', () => {
  test.each([
    { name: '範囲の中の値はそのまま', bpm: 100, expected: 100 },
    { name: '下限（20）ちょうどはそのまま', bpm: 20, expected: 20 },
    { name: '上限（300）ちょうどはそのまま', bpm: 300, expected: 300 },
    { name: '上限より大きい値は 300 にする', bpm: 301, expected: 300 },
  ])('$name', ({ bpm, expected }) => {
    expect(clampBaseBpm(bpm)).toBe(expected)
  })

  test('下限より小さい値は 20 にする', () => {
    expect(clampBaseBpm(19)).toBe(20)
    expect(clampBaseBpm(-5)).toBe(20)
  })

  test('小数は整数に丸める', () => {
    expect(clampBaseBpm(96.4)).toBe(96)
    expect(clampBaseBpm(96.6)).toBe(97)
  })

  test('数でない値は，プログラムの誤りとして投げる', () => {
    expect(() => clampBaseBpm(Number.NaN)).toThrow()
  })
})

describe('scoreBaseBpm', () => {
  test('楽譜の基準テンポは，曲の最初のテンポ', () => {
    expect(scoreBaseBpm(descending())).toBe(120)
  })

  test('テンポが 1 つの曲では，そのテンポ', () => {
    expect(scoreBaseBpm(single(100))).toBe(100)
  })
})

describe('effectiveBaseBpm', () => {
  test('上書きしていなければ，楽譜のテンポを使う', () => {
    expect(effectiveBaseBpm(descending(), null)).toBe(120)
  })

  test('上書きしていれば，その値を使う', () => {
    expect(effectiveBaseBpm(descending(), 90)).toBe(90)
  })
})

describe('tempoFactor', () => {
  test('100% で上書きが無ければ，楽譜のテンポのまま（倍率 1）', () => {
    expect(tempoFactor(single(100), 1, null)).toBeCloseTo(1)
  })

  test('割合をそのまま倍率にする', () => {
    expect(tempoFactor(single(100), 0.8, null)).toBeCloseTo(0.8)
  })

  test('基準テンポを上書きすると，上書きした値と楽譜のテンポの比を掛ける', () => {
    expect(tempoFactor(single(120), 1, 60)).toBeCloseTo(0.5)
  })

  test('基準テンポの比と割合を掛け合わせる', () => {
    // 楽譜 ♩= 100 → 基準 150（1.5 倍）× 80%
    expect(tempoFactor(single(100), 0.8, 150)).toBeCloseTo(1.2)
  })

  test('楽譜と同じ値で上書きしても，倍率は割合のまま', () => {
    expect(tempoFactor(single(100), 0.75, 100)).toBeCloseTo(0.75)
  })
})

describe('displayedBpmAt', () => {
  test('100% で上書きが無ければ，楽譜のテンポを表示する', () => {
    expect(displayedBpmAt(single(100), 0, 1, null)).toBe(100)
  })

  test('割合を掛けたテンポを表示する（例: ♩= 120 の 80% は 96）', () => {
    expect(displayedBpmAt(single(120), 0, 0.8, null)).toBe(96)
  })

  test('下限（50%）では楽譜のテンポの半分を表示する', () => {
    expect(displayedBpmAt(single(120), 0, 0.5, null)).toBe(60)
  })

  test('整数に丸めて表示する', () => {
    // 100 × 0.85 = 85，115 × 0.85 = 97.75 → 98
    expect(displayedBpmAt(single(115), 0, 0.85, null)).toBe(98)
    // 93 × 0.55 = 51.15 → 51
    expect(displayedBpmAt(single(93), 0, 0.55, null)).toBe(51)
  })

  test('途中でテンポが変わる曲では，再生位置で効いているテンポに割合を掛ける', () => {
    const tempos = descending()
    expect(displayedBpmAt(tempos, 0, 0.8, null)).toBe(96)
    expect(displayedBpmAt(tempos, 5, 0.8, null)).toBe(80)
    expect(displayedBpmAt(tempos, 9, 0.8, null)).toBe(64)
    expect(displayedBpmAt(tempos, 14, 0.8, null)).toBe(48)
  })

  test('テンポが変わる位置ちょうどでは，新しいテンポを使う', () => {
    expect(displayedBpmAt(descending(), 4, 1, null)).toBe(100)
  })

  test('テンポが変わる直前では，前のテンポを使う', () => {
    expect(displayedBpmAt(descending(), 3.5, 1, null)).toBe(120)
  })

  test('基準テンポを上書きすると，曲の最初のテンポがその値になる', () => {
    expect(displayedBpmAt(descending(), 0, 1, 90)).toBe(90)
  })

  test('基準テンポを上書きすると，途中のテンポにも同じ比を掛ける（♩= 120 → 60 の曲で基準 100 なら 100 → 50）', () => {
    const tempos: TempoMark[] = [
      { time: 0, bpm: 120 },
      { time: 8, bpm: 60 },
    ]
    expect(displayedBpmAt(tempos, 0, 1, 100)).toBe(100)
    expect(displayedBpmAt(tempos, 8, 1, 100)).toBe(50)
  })

  test('基準テンポの上書きと割合を合わせて表示する', () => {
    const tempos: TempoMark[] = [
      { time: 0, bpm: 120 },
      { time: 8, bpm: 60 },
    ]
    // 100 × 80% = 80，50 × 80% = 40
    expect(displayedBpmAt(tempos, 0, 0.8, 100)).toBe(80)
    expect(displayedBpmAt(tempos, 8, 0.8, 100)).toBe(40)
  })

  test('テンポの書かれていない曲（♩= 120 が入っている）では，120 を基準に表示する', () => {
    expect(displayedBpmAt(single(120), 0, 0.75, null)).toBe(90)
  })
})

describe('writtenBpmOrDefault', () => {
  test.each([
    { name: '書かれた正のテンポはそのまま使う', bpm: 90, expected: 90 },
    {
      name: '0 より少しでも大きいテンポは，書かれたテンポとしてそのまま使う',
      bpm: 0.5,
      expected: 0.5,
    },
    { name: '書かれていない（null）ときは ♩= 120 にする', bpm: null, expected: 120 },
    { name: '0 のときは書かれていないものとして ♩= 120 にする', bpm: 0, expected: 120 },
    { name: '負のときは書かれていないものとして ♩= 120 にする', bpm: -60, expected: 120 },
  ])('$name', ({ bpm, expected }) => {
    expect(writtenBpmOrDefault(bpm)).toBe(expected)
  })

  test('有限でない（NaN・無限大）ときは書かれていないものとして ♩= 120 にする', () => {
    expect(
      [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY].map(writtenBpmOrDefault),
    ).toEqual([120, 120, 120])
  })
})

describe('quarterBpmOf', () => {
  test.each([
    ['quarter', 0, 60, 60],
    ['half', 0, 60, 120],
    ['eighth', 0, 120, 60],
    ['quarter', 1, 60, 90],
    ['quarter', 2, 80, 140],
    ['half', 1, 40, 120],
  ])('%s（付点 %d 個）= %d は，4 分音符で毎分 %d になる', (beatUnit, dotCount, perMinute, bpm) => {
    expect(quarterBpmOf(beatUnit, dotCount, perMinute)).toBeCloseTo(bpm)
  })

  test.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    '数字が %d なら null になる',
    (value) => {
      expect(quarterBpmOf('quarter', 0, value)).toBeNull()
    },
  )

  test('知らない拍の単位なら null になる', () => {
    expect(quarterBpmOf('unknown', 0, 60)).toBeNull()
  })
})
