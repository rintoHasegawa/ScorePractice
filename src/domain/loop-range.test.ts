import { describe, expect, test } from 'vitest'
import {
  IDLE_LOOP_SELECTION,
  LOOP_HIGHLIGHT_PADDING_PX,
  START_LOOP_SELECTION,
  isInLoopRange,
  isSameLoopRange,
  loopHighlightRects,
  loopRangeOf,
  selectLoopMeasure,
} from './loop-range.ts'
import type { MeasureBox } from './measure-hit.ts'

// 区間ループの範囲（SPEC_01「練習モード > 区間ループ」，SPEC_02「区間ループの扱い」）を確かめる．
// - 「ループ」→ 開始の小節 → 終了の小節の順にタップして範囲を決める
// - 終了に開始より前の小節を選んだら入れ替える．同じ小節を 2 回なら 1 小節だけのループ
// - 範囲は楽譜上の小節（sourceIndex）の開始と終了で持ち，楽譜上で薄い色を付ける

/** 小節の表示位置を作る */
function box(
  sourceIndex: number,
  leftPx: number,
  topPx: number,
  widthPx = 100,
  heightPx = 80,
): MeasureBox {
  return { sourceIndex, leftPx, topPx, widthPx, heightPx }
}

/**
 * 1 段に perSystem 個ずつ小節を並べた表示位置を作る．
 * 段 s の小節は上端 s * 200 px，左端 20 + 列 * 100 px，高さ 80 px．
 */
function boxesOf(count: number, perSystem: number): MeasureBox[] {
  return Array.from({ length: count }, (_, i) =>
    box(i, 20 + (i % perSystem) * 100, Math.floor(i / perSystem) * 200),
  )
}

describe('loopRangeOf', () => {
  test('開始より後の小節を終了に選ぶと，そのままの範囲になる', () => {
    expect(loopRangeOf(1, 3)).toEqual({ start: 1, end: 3 })
  })

  test('終了に開始より前の小節を選ぶと，開始と終了が入れ替わる', () => {
    expect(loopRangeOf(5, 2)).toEqual({ start: 2, end: 5 })
  })

  test('同じ小節を 2 回選ぶと，1 小節だけの範囲になる', () => {
    expect(loopRangeOf(4, 4)).toEqual({ start: 4, end: 4 })
  })

  test('曲の最初の小節（0）を含む範囲を作れる', () => {
    expect(loopRangeOf(0, 2)).toEqual({ start: 0, end: 2 })
  })

  test('負の小節番号は，プログラムの誤りとして投げる', () => {
    expect(() => loopRangeOf(-1, 2)).toThrow()
  })

  test('整数でない小節番号は，プログラムの誤りとして投げる', () => {
    expect(() => loopRangeOf(1, 2.5)).toThrow()
  })
})

describe('isInLoopRange', () => {
  test('範囲の開始の小節は，範囲に入る', () => {
    expect(isInLoopRange({ start: 2, end: 4 }, 2)).toBe(true)
  })

  test('範囲の終了の小節は，範囲に入る', () => {
    expect(isInLoopRange({ start: 2, end: 4 }, 4)).toBe(true)
  })

  test('範囲の間の小節は，範囲に入る', () => {
    expect(isInLoopRange({ start: 2, end: 4 }, 3)).toBe(true)
  })

  test('開始の直前の小節は，範囲に入らない', () => {
    expect(isInLoopRange({ start: 2, end: 4 }, 1)).toBe(false)
  })

  test('終了の直後の小節は，範囲に入らない', () => {
    expect(isInLoopRange({ start: 2, end: 4 }, 5)).toBe(false)
  })

  test('1 小節だけの範囲では，その小節だけが入る', () => {
    const range = { start: 3, end: 3 }
    expect([2, 3, 4].map((i) => isInLoopRange(range, i))).toEqual([false, true, false])
  })
})

describe('isSameLoopRange', () => {
  test('開始と終了が同じ範囲は，同じとみなす', () => {
    expect(isSameLoopRange({ start: 1, end: 3 }, { start: 1, end: 3 })).toBe(true)
  })

  test('開始が違う範囲は，違うとみなす', () => {
    expect(isSameLoopRange({ start: 1, end: 3 }, { start: 2, end: 3 })).toBe(false)
  })

  test('終了が違う範囲は，違うとみなす', () => {
    expect(isSameLoopRange({ start: 1, end: 3 }, { start: 1, end: 4 })).toBe(false)
  })

  test('どちらもループなし（null）なら，同じとみなす', () => {
    expect(isSameLoopRange(null, null)).toBe(true)
  })

  test('片方だけがループなしなら，違うとみなす', () => {
    expect(isSameLoopRange(null, { start: 0, end: 0 })).toBe(false)
    expect(isSameLoopRange({ start: 0, end: 0 }, null)).toBe(false)
  })
})

describe('selectLoopMeasure', () => {
  test('開始のタップ待ちで小節をタップすると，終了のタップ待ちになり，範囲はまだ決まらない', () => {
    const result = selectLoopMeasure(START_LOOP_SELECTION, 2)
    expect(result.selection).toEqual({ phase: 'selecting-end', start: 2 })
    expect(result.range).toBeNull()
  })

  test('終了のタップ待ちで後ろの小節をタップすると，範囲が決まり設定を終える', () => {
    const result = selectLoopMeasure({ phase: 'selecting-end', start: 1 }, 3)
    expect(result.range).toEqual({ start: 1, end: 3 })
    expect(result.selection).toEqual(IDLE_LOOP_SELECTION)
  })

  test('終了のタップ待ちで前の小節をタップすると，入れ替えた範囲になる', () => {
    const result = selectLoopMeasure({ phase: 'selecting-end', start: 3 }, 1)
    expect(result.range).toEqual({ start: 1, end: 3 })
  })

  test('開始と同じ小節を終了にタップすると，1 小節だけの範囲になる', () => {
    const first = selectLoopMeasure(START_LOOP_SELECTION, 2)
    const second = selectLoopMeasure(first.selection, 2)
    expect(second.range).toEqual({ start: 2, end: 2 })
    expect(second.selection.phase).toBe('idle')
  })

  test('設定中でないときのタップでは，何も変わらない', () => {
    const result = selectLoopMeasure(IDLE_LOOP_SELECTION, 2)
    expect(result.selection).toEqual(IDLE_LOOP_SELECTION)
    expect(result.range).toBeNull()
  })

  test('負の小節番号は，プログラムの誤りとして投げる', () => {
    expect(() => selectLoopMeasure(START_LOOP_SELECTION, -1)).toThrow()
  })
})

describe('loopHighlightRects', () => {
  test('1 つの段に収まる範囲は，その小節たちを覆う四角形 1 つになる', () => {
    const rects = loopHighlightRects(boxesOf(8, 4), { start: 1, end: 2 }, 0)
    expect(rects).toHaveLength(1)
    expect(rects[0]).toEqual({ leftPx: 120, topPx: 0, widthPx: 200, heightPx: 80 })
  })

  test('1 小節だけの範囲は，その小節の四角形と同じ位置になる', () => {
    const rects = loopHighlightRects(boxesOf(8, 4), { start: 5, end: 5 }, 0)
    expect(rects).toEqual([{ leftPx: 120, topPx: 200, widthPx: 100, heightPx: 80 }])
  })

  test('段をまたぐ範囲は，段ごとに 1 つずつの四角形に分かれ，上から順に並ぶ', () => {
    const rects = loopHighlightRects(boxesOf(12, 4), { start: 2, end: 9 }, 0)
    expect(rects).toEqual([
      { leftPx: 220, topPx: 0, widthPx: 200, heightPx: 80 },
      { leftPx: 20, topPx: 200, widthPx: 400, heightPx: 80 },
      { leftPx: 20, topPx: 400, widthPx: 200, heightPx: 80 },
    ])
  })

  test('四角形は，小節の四角形から上下にはみ出させる量だけ広がる（左右は広げない）', () => {
    const rects = loopHighlightRects(boxesOf(4, 4), { start: 0, end: 0 }, 12)
    expect(rects).toEqual([{ leftPx: 20, topPx: -12, widthPx: 100, heightPx: 104 }])
  })

  test('はみ出させる量を省くと，既定の量（LOOP_HIGHLIGHT_PADDING_PX）だけ上下に広がる', () => {
    const rects = loopHighlightRects(boxesOf(4, 4), { start: 0, end: 0 })
    expect(rects[0]?.topPx).toBeCloseTo(-LOOP_HIGHLIGHT_PADDING_PX)
    expect(rects[0]?.heightPx).toBeCloseTo(80 + LOOP_HIGHLIGHT_PADDING_PX * 2)
  })

  test('小節の表示位置の並び順が楽譜の順でなくても，同じ結果になる', () => {
    const boxes = boxesOf(12, 4)
    const shuffled = [...boxes].reverse()
    expect(loopHighlightRects(shuffled, { start: 2, end: 9 }, 0)).toEqual(
      loopHighlightRects(boxes, { start: 2, end: 9 }, 0),
    )
  })

  test('曲の最後の小節を含む範囲も，最後の小節まで覆う', () => {
    const rects = loopHighlightRects(boxesOf(6, 4), { start: 3, end: 5 }, 0)
    expect(rects).toEqual([
      { leftPx: 320, topPx: 0, widthPx: 100, heightPx: 80 },
      { leftPx: 20, topPx: 200, widthPx: 200, heightPx: 80 },
    ])
  })

  test('同じ段で高さの違う小節があるときは，いちばん下まで覆う', () => {
    const boxes = [box(0, 0, 0, 100, 80), box(1, 100, 0, 100, 120)]
    expect(loopHighlightRects(boxes, { start: 0, end: 1 }, 0)).toEqual([
      { leftPx: 0, topPx: 0, widthPx: 200, heightPx: 120 },
    ])
  })

  test('範囲に入る小節が 1 つも表示されていなければ，四角形は無い', () => {
    expect(loopHighlightRects(boxesOf(4, 4), { start: 10, end: 12 }, 0)).toEqual([])
  })

  test('はみ出させる量が負なら，プログラムの誤りとして投げる', () => {
    expect(() => loopHighlightRects(boxesOf(4, 4), { start: 0, end: 1 }, -1)).toThrow()
  })
})
