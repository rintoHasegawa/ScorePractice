import { describe, expect, test } from 'vitest'
import { GRACE_NOTE_BEATS, GRACE_VELOCITY, placeGraceNotes } from './grace-notes.ts'

// 装飾音の置き方（SPEC_01「奏法の再生」）を確かめる．
// - 本来の音の直前に，1 つあたり 1/8 拍を目安に順に並べる（拍の前に食い込む）
// - 場所が足りなければ 1/16 拍まで詰め，それでも足りなければ本来の音の頭から鳴らして本来の音を遅らせる

/** 詰めてよい最も短い長さ（1/16 拍） */
const MIN_GRACE_BEATS = GRACE_NOTE_BEATS / 2

describe('定数', () => {
  test('装飾音 1 つの目安は 1/8 拍', () => {
    expect(GRACE_NOTE_BEATS).toBe(1 / 8)
  })

  test('装飾音の強さは本来の音よりやや弱い（0 より大きく 1 より小さい）', () => {
    expect(GRACE_VELOCITY).toBeGreaterThan(0)
    expect(GRACE_VELOCITY).toBeLessThan(1)
  })
})

describe('placeGraceNotes', () => {
  test('場所が足りれば，本来の音の直前に目安の長さで置き，本来の音は遅らせない', () => {
    expect(placeGraceNotes(1, 2, 0, 1)).toEqual({
      times: [2 - GRACE_NOTE_BEATS],
      durationBeats: GRACE_NOTE_BEATS,
      mainDelayBeats: 0,
    })
  })

  test('2 つ続くときは，楽譜の順に並べて最後のものが本来の音の直前で終わる', () => {
    const placement = placeGraceNotes(2, 2, 0, 1)
    expect(placement.times).toEqual([2 - 2 * GRACE_NOTE_BEATS, 2 - GRACE_NOTE_BEATS])
  })

  test('場所がちょうど目安の長さの分だけあれば，目安の長さで置く', () => {
    const placement = placeGraceNotes(2, 2, 2 - 2 * GRACE_NOTE_BEATS, 1)
    expect(placement).toEqual({
      times: [2 - 2 * GRACE_NOTE_BEATS, 2 - GRACE_NOTE_BEATS],
      durationBeats: GRACE_NOTE_BEATS,
      mainDelayBeats: 0,
    })
  })

  test('場所が足りなければ，置ける場所に収まるよう詰める', () => {
    const placement = placeGraceNotes(1, 2, 1.9, 1)
    expect([placement.times[0], placement.durationBeats, placement.mainDelayBeats]).toEqual([
      expect.closeTo(1.9),
      expect.closeTo(0.1),
      0,
    ])
  })

  test('1/16 拍まで詰めれば置けるときは，前に置く（詰められる下限）', () => {
    const placement = placeGraceNotes(1, 2, 2 - MIN_GRACE_BEATS, 1)
    expect([placement.durationBeats, placement.mainDelayBeats]).toEqual([MIN_GRACE_BEATS, 0])
  })

  test('1/16 拍より詰めないと置けないときは，本来の音の頭から鳴らし，本来の音をその分遅らせる', () => {
    expect(placeGraceNotes(1, 2, 2 - MIN_GRACE_BEATS * 0.9, 1)).toEqual({
      times: [2],
      durationBeats: GRACE_NOTE_BEATS,
      mainDelayBeats: GRACE_NOTE_BEATS,
    })
  })

  test('小節の頭の音（置ける場所が無い）に 2 つ付くと，頭から順に鳴らして本来の音を 2 つ分遅らせる', () => {
    expect(placeGraceNotes(2, 4, 4, 1)).toEqual({
      times: [4, 4 + GRACE_NOTE_BEATS],
      durationBeats: GRACE_NOTE_BEATS,
      mainDelayBeats: 2 * GRACE_NOTE_BEATS,
    })
  })

  test('本来の音が短く，遅らせると無くなるときは，本来の音の長さを (数 + 1) 等分した長さにする', () => {
    const placement = placeGraceNotes(2, 0, 0, 0.25)
    expect([placement.times, placement.durationBeats, placement.mainDelayBeats]).toEqual([
      [0, expect.closeTo(0.25 / 3)],
      expect.closeTo(0.25 / 3),
      expect.closeTo((2 * 0.25) / 3),
    ])
  })

  test('本来の音が無い（null）ときは，目安の長さで頭から鳴らす', () => {
    expect(placeGraceNotes(1, 0, 0, null).durationBeats).toBe(GRACE_NOTE_BEATS)
  })

  test.each([0, -1, 1.5, Number.NaN])('装飾音の数が %s ならエラーになる', (count) => {
    expect(() => placeGraceNotes(count, 1, 0, 1)).toThrow(Error)
  })
})
