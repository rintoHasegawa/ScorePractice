import { describe, expect, test } from 'vitest'
import type { MeasureInfo } from './playback-score.ts'
import {
  swingAt,
  swingExemptTimes,
  swingOf,
  swingOffset,
  swingOriginOf,
  swingTime,
} from './swing.ts'
import type { Swing, SwingSegment } from './swing.ts'

// スウィング（SPEC_01「奏法の再生」）の計算を確かめる．
// - 組にする音の後の音の位置（8 分のスウィングなら拍の裏．小節の頭から数える）だけを first:second の比の位置へ遅らせる
// - 3 連符など，その位置ちょうどでない音は動かさない
// - <swing-type> は 8 分（既定）・16 分・4 分・32 分に対応する

/** 8 分のスウィング 2:1（3 連符のはねるリズム） */
const EIGHTH_TWO_TO_ONE: Swing = { first: 2, second: 1, unitBeats: 0.5 }

/** 小節を作る */
function measure(startTime: number, duration: number): MeasureInfo {
  return { sourceIndex: 0, startTime, duration, beatsPerMeasure: duration, beatUnit: 4 }
}

/** 4/4 拍子の弱起の小節（楽譜の最初の小節で，4 拍より短い）を作る */
function pickup(duration: number): MeasureInfo {
  return { sourceIndex: 0, startTime: 0, duration, beatsPerMeasure: 4, beatUnit: 4 }
}

/** 4/4 拍子の弱起の次以降の小節を作る */
function fourFour(sourceIndex: number, startTime: number): MeasureInfo {
  return { sourceIndex, startTime, duration: 4, beatsPerMeasure: 4, beatUnit: 4 }
}

/** 曲頭から効くスウィングの切り替わり */
function from0(swing: Swing): SwingSegment[] {
  return [{ time: 0, swing }]
}

/** 音を作る（位置と長さは拍数） */
function note(time: number, duration: number): { time: number; duration: number } {
  return { time, duration }
}

describe('swingOf', () => {
  test('<swing-type> が無ければ 8 分のスウィングになる', () => {
    expect(swingOf(2, 1, null)).toEqual(EIGHTH_TWO_TO_ONE)
  })

  test.each([
    ['quarter', 1],
    ['eighth', 0.5],
    ['16th', 0.25],
    ['32nd', 0.125],
  ])('<swing-type> %s では，組にする音 1 つが %s 拍になる', (swingType, unitBeats) => {
    expect(swingOf(3, 2, swingType)?.unitBeats).toBe(unitBeats)
  })

  test('<straight/>（first・second が null）はスウィングしない', () => {
    expect(swingOf(null, null, null)).toBeNull()
  })

  test('second だけが null でもスウィングしない', () => {
    expect(swingOf(2, null, null)).toBeNull()
  })

  test.each([
    ['0', 0, 1],
    ['負の数', -2, 1],
    ['NaN', Number.NaN, 1],
    ['無限大', Number.POSITIVE_INFINITY, 1],
  ])('比に %s があればスウィングしない', (_label, first, second) => {
    expect(swingOf(first, second, null)).toBeNull()
  })

  test('知らない <swing-type>（half）はスウィングしない', () => {
    expect(swingOf(2, 1, 'half')).toBeNull()
  })
})

describe('swingOffset', () => {
  test('スウィングしない（null）ときは動かさない', () => {
    expect(swingOffset(0.5, null)).toBe(0.5)
  })

  test('拍の頭は動かさない', () => {
    expect(swingOffset(1, EIGHTH_TWO_TO_ONE)).toBe(1)
  })

  test('8 分の 2:1 では，拍の裏（0.5 拍）が 2/3 拍に動く', () => {
    expect(swingOffset(0.5, EIGHTH_TWO_TO_ONE)).toBeCloseTo(2 / 3)
  })

  test('2 拍目の裏（1.5 拍）は，2 拍目の頭から 2/3 拍の位置に動く', () => {
    expect(swingOffset(1.5, EIGHTH_TWO_TO_ONE)).toBeCloseTo(1 + 2 / 3)
  })

  test('3:1 では，拍の裏が 3/4 拍に動く', () => {
    expect(swingOffset(0.5, { first: 3, second: 1, unitBeats: 0.5 })).toBeCloseTo(0.75)
  })

  test('1:1 では，拍の裏は動かない', () => {
    expect(swingOffset(0.5, { first: 1, second: 1, unitBeats: 0.5 })).toBeCloseTo(0.5)
  })

  test('3 連符の位置（1/3 拍・2/3 拍）は動かさない', () => {
    expect([swingOffset(1 / 3, EIGHTH_TWO_TO_ONE), swingOffset(2 / 3, EIGHTH_TWO_TO_ONE)]).toEqual([
      1 / 3,
      2 / 3,
    ])
  })

  test('8 分のスウィングでは 16 分の位置（0.25 拍）は動かさない', () => {
    expect(swingOffset(0.25, EIGHTH_TWO_TO_ONE)).toBe(0.25)
  })

  test('16 分のスウィングでは，拍の半分ごとに組にして 0.25 拍・0.75 拍を動かす', () => {
    const swing: Swing = { first: 2, second: 1, unitBeats: 0.25 }
    expect([swingOffset(0.25, swing), swingOffset(0.5, swing), swingOffset(0.75, swing)]).toEqual([
      expect.closeTo(1 / 3),
      0.5,
      expect.closeTo(0.5 + 1 / 3),
    ])
  })

  test('小数の誤差で拍の裏よりわずかに前でも，拍の裏として動かす', () => {
    expect(swingOffset(0.5 - 1e-9, EIGHTH_TWO_TO_ONE)).toBeCloseTo(2 / 3)
  })
})

describe('swingAt', () => {
  const segments: SwingSegment[] = [
    { time: 4, swing: EIGHTH_TWO_TO_ONE },
    { time: 8, swing: null },
  ]

  test('最初の切り替わりより前はスウィングしない', () => {
    expect(swingAt(segments, 2)).toBeNull()
  })

  test('切り替わる位置ちょうどから効く', () => {
    expect(swingAt(segments, 4)).toEqual(EIGHTH_TWO_TO_ONE)
  })

  test('<straight/> の後はスウィングしない', () => {
    expect(swingAt(segments, 9)).toBeNull()
  })

  test('切り替わりが無ければスウィングしない', () => {
    expect(swingAt([], 1)).toBeNull()
  })
})

describe('swingTime', () => {
  const measures = [measure(0, 4), measure(4, 4)]
  const always: SwingSegment[] = [{ time: 0, swing: EIGHTH_TWO_TO_ONE }]

  test('切り替わりが無ければ動かさない', () => {
    expect(swingTime(4.5, measures, [])).toBe(4.5)
  })

  test('効いている区間の拍の裏を動かす', () => {
    expect(swingTime(4.5, measures, always)).toBeCloseTo(4 + 2 / 3)
  })

  test('スウィングを解除した後の拍の裏は動かさない', () => {
    const segments: SwingSegment[] = [...always, { time: 4, swing: null }]
    expect(swingTime(4.5, measures, segments)).toBe(4.5)
  })

  test('小節の終わりちょうどの位置は次の小節の頭として扱い，動かさない', () => {
    // 3/8 拍子（1.5 拍）の小節の終わり（1.5 拍）は，前の小節から数えると 2 拍目の裏にあたる
    const short = [measure(0, 1.5), measure(1.5, 1.5)]
    expect(swingTime(1.5, short, always)).toBe(1.5)
  })

  test('位置は小節の頭から数える（弱起の 0.5 拍の小節の後では，小節の頭から 0.5 拍の位置を動かす）', () => {
    const pickup = [measure(0, 0.5), measure(0.5, 4)]
    expect([swingTime(1, pickup, always), swingTime(1.5, pickup, always)]).toEqual([
      expect.closeTo(0.5 + 2 / 3),
      1.5,
    ])
  })

  test('どの小節にも入らない位置（曲の終わりより後）は動かさない', () => {
    expect(swingTime(8.5, measures, always)).toBe(8.5)
  })
})

describe('swingOriginOf', () => {
  test('ふつうの小節は小節の頭から数える', () => {
    expect(swingOriginOf(fourFour(1, 4))).toBe(4)
  })

  test('弱起の小節は小節の終わりから数える（4/4 の 1.5 拍の弱起は，終わりから 4 拍さかのぼった位置）', () => {
    expect(swingOriginOf(pickup(1.5))).toBeCloseTo(-2.5)
  })

  test('拍子が正しくない小節は小節の頭から数える', () => {
    expect(swingOriginOf({ ...pickup(1.5), beatsPerMeasure: 1.5 })).toBe(0)
  })

  test('楽譜の最初の小節でも，拍子どおりの長さなら小節の頭から数える', () => {
    expect(swingOriginOf(fourFour(0, 0))).toBe(0)
  })
})

describe('swingTime: 弱起の小節', () => {
  const always = from0(EIGHTH_TWO_TO_ONE)

  test('4/4・2:1・1.5 拍の弱起では，小節の頭から 0.5 拍の位置（終わりから数えて拍の頭）は動かさない', () => {
    const measures = [pickup(1.5), fourFour(1, 1.5)]
    expect(swingTime(0.5, measures, always)).toBeCloseTo(0.5)
  })

  test('4/4・2:1・1.5 拍の弱起では，小節の頭（終わりから数えて拍の裏）を約 0.1667 拍へ遅らせる', () => {
    const measures = [pickup(1.5), fourFour(1, 1.5)]
    expect(swingTime(0, measures, always)).toBeCloseTo(1 / 6)
  })

  test('4/4・2:1・1.5 拍の弱起では，小節の頭から 1 拍の位置（終わりから数えて拍の裏）を約 1.1667 拍へ遅らせる', () => {
    const measures = [pickup(1.5), fourFour(1, 1.5)]
    expect(swingTime(1, measures, always)).toBeCloseTo(1 + 1 / 6)
  })

  test('4/4・2:1・0.5 拍の弱起では，小節の頭を約 0.1667 拍へ遅らせる', () => {
    const measures = [pickup(0.5), fourFour(1, 0.5)]
    expect(swingTime(0, measures, always)).toBeCloseTo(1 / 6)
  })

  test('弱起の次の小節は小節の頭から数える（頭から 0.5 拍の位置を遅らせる）', () => {
    const measures = [pickup(1.5), fourFour(1, 1.5)]
    expect(swingTime(2, measures, always)).toBeCloseTo(1.5 + 2 / 3)
  })

  test('弱起の次の小節の頭は動かさない', () => {
    const measures = [pickup(1.5), fourFour(1, 1.5)]
    expect(swingTime(1.5, measures, always)).toBeCloseTo(1.5)
  })
})

describe('swingTime: 動かさない組', () => {
  const measures = [fourFour(0, 0), fourFour(1, 4)]
  const always = from0(EIGHTH_TWO_TO_ONE)

  test('動かさない組の後の音の位置は動かさない', () => {
    expect(swingTime(0.5, measures, always, [0.5])).toBe(0.5)
  })

  test('動かさない組に入らない拍の裏は，そのまま遅らせる', () => {
    expect(swingTime(1.5, measures, always, [0.5])).toBeCloseTo(1 + 2 / 3)
  })
})

describe('swingExemptTimes', () => {
  const measures = [fourFour(0, 0), fourFour(1, 4)]

  test('スウィングが無ければ，動かさない組は無い', () => {
    expect(swingExemptTimes([note(0, 0.5), note(0.5, 0.5)], [0, 0.5], measures, [])).toEqual([])
  })

  test('8 分音符が並ぶだけなら，動かさない組は無い', () => {
    const notes = [0, 0.5, 1, 1.5].map((t) => note(t, 0.5))
    expect(swingExemptTimes(notes, [0, 0.5, 1, 1.5], measures, from0(EIGHTH_TWO_TO_ONE))).toEqual(
      [],
    )
  })

  test('2:1 で 8 分の裏と別の手の 3 連符の 3 つ目が重なるだけなら，組は動かす', () => {
    const notes = [
      note(0, 0.5),
      note(0.5, 0.5),
      note(0, 1 / 3),
      note(1 / 3, 1 / 3),
      note(2 / 3, 1 / 3),
    ]
    expect(
      swingExemptTimes(notes, [0, 1 / 3, 0.5, 2 / 3], measures, from0(EIGHTH_TWO_TO_ONE)),
    ).toEqual([])
  })

  test('2:1 で裏から 32 分音符が続く（x.5 と x.625）と，追い越すため組を動かさない', () => {
    const notes = [note(0, 0.5), note(0.5, 0.125), note(0.625, 0.125), note(0.75, 0.25)]
    const result = swingExemptTimes(
      notes,
      [0, 0.5, 0.625, 0.75],
      measures,
      from0(EIGHTH_TWO_TO_ONE),
    )
    expect(result.map((t) => Math.round(t * 1000) / 1000)).toEqual([0.5])
  })

  test('3:1 で裏から 16 分音符が 2 つ続くと，音の長さが無くなるため組を動かさない', () => {
    const swing: Swing = { first: 3, second: 1, unitBeats: 0.5 }
    const notes = [note(0, 0.5), note(0.5, 0.25), note(0.75, 0.25)]
    expect(swingExemptTimes(notes, [0, 0.5, 0.75], measures, from0(swing))).toEqual([
      expect.closeTo(0.5),
    ])
  })

  test('1:3（前へ動かす）で表の 16 分音符 2 つの後ろの音の長さが無くなると，組を動かさない', () => {
    const swing: Swing = { first: 1, second: 3, unitBeats: 0.5 }
    const notes = [note(0, 0.25), note(0.25, 0.25), note(0.5, 0.5)]
    expect(swingExemptTimes(notes, [0, 0.25, 0.5], measures, from0(swing))).toEqual([
      expect.closeTo(0.5),
    ])
  })

  test('1:3（前へ動かす）でも，8 分音符が並ぶだけなら組は動かす', () => {
    const swing: Swing = { first: 1, second: 3, unitBeats: 0.5 }
    const notes = [note(0, 0.5), note(0.5, 0.5)]
    expect(swingExemptTimes(notes, [0, 0.5], measures, from0(swing))).toEqual([])
  })

  test('動かす先までの間にカーソルの止まる位置があれば，組を動かさない', () => {
    const notes = [note(0, 0.5), note(0.5, 0.5)]
    expect(swingExemptTimes(notes, [0, 0.5, 0.625], measures, from0(EIGHTH_TWO_TO_ONE))).toEqual([
      expect.closeTo(0.5),
    ])
  })

  test('止める組は，その組だけで，他の拍の組は動かす', () => {
    const notes = [note(0, 0.5), note(0.5, 0.125), note(0.625, 0.375), note(1, 0.5), note(1.5, 0.5)]
    const result = swingExemptTimes(
      notes,
      [0, 0.5, 0.625, 1, 1.5],
      measures,
      from0(EIGHTH_TWO_TO_ONE),
    )
    expect(result).toEqual([expect.closeTo(0.5)])
  })
})
