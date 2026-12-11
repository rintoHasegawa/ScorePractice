import { describe, expect, test } from 'vitest'
import {
  DEFAULT_PRACTICE_VIEW,
  PRACTICE_VIEWS,
  PRACTICE_VIEW_LABELS,
  isNotationVisible,
  isPianoRollVisible,
  parsePracticeView,
  practiceViewOf,
} from './practice-view.ts'

// 練習モードの表示の切り替え（SPEC_01「練習モードの表示の切り替え」，SPEC_02「落ちる音符の表示（練習モード）> 設定の保存」）を確かめる．
// 表示は楽譜（既定）・落ちる音符・半々の 3 つ．曲ごとの設定に保存し，保存されていない・知らない値なら楽譜とする．

describe('PRACTICE_VIEWS', () => {
  test('表示は「楽譜／落ちる音符／半々」の順に並ぶ', () => {
    expect(PRACTICE_VIEWS).toEqual(['score', 'roll', 'split'])
  })
})

describe('DEFAULT_PRACTICE_VIEW', () => {
  test('表示を選んでいないときは楽譜', () => {
    expect(DEFAULT_PRACTICE_VIEW).toBe('score')
  })
})

describe('PRACTICE_VIEW_LABELS', () => {
  test('設定画面のボタンの名前は「楽譜」「落ちる音符」「半々」', () => {
    expect(PRACTICE_VIEWS.map((view) => PRACTICE_VIEW_LABELS[view])).toEqual([
      '楽譜',
      '落ちる音符',
      '半々',
    ])
  })
})

describe('parsePracticeView', () => {
  test.each(['score', 'roll', 'split'] as const)('知っている値（%s）はそのまま使われる', (view) => {
    expect(parsePracticeView(view)).toBe(view)
  })

  test.each([undefined, null, '', 'Score', 'piano-roll', 0, 1, true, ['roll'], { view: 'roll' }])(
    '知らない値・形の違う値（%s）は null になる',
    (value) => {
      expect(parsePracticeView(value)).toBeNull()
    },
  )
})

describe('practiceViewOf', () => {
  test('表示が省略されていれば楽譜', () => {
    expect(practiceViewOf({})).toBe('score')
  })

  test.each(['score', 'roll', 'split'] as const)('表示（%s）があれば，その表示', (view) => {
    expect(practiceViewOf({ view })).toBe(view)
  })
})

describe('isNotationVisible', () => {
  test('楽譜の表示では楽譜が見えている', () => {
    expect(isNotationVisible('score')).toBe(true)
  })

  test('半々の表示では楽譜が見えている', () => {
    expect(isNotationVisible('split')).toBe(true)
  })

  test('落ちる音符だけの表示では楽譜が見えていない', () => {
    expect(isNotationVisible('roll')).toBe(false)
  })
})

describe('isPianoRollVisible', () => {
  test('楽譜の表示では落ちる音符が見えていない', () => {
    expect(isPianoRollVisible('score')).toBe(false)
  })

  test('落ちる音符の表示では落ちる音符が見えている', () => {
    expect(isPianoRollVisible('roll')).toBe(true)
  })

  test('半々の表示では落ちる音符が見えている', () => {
    expect(isPianoRollVisible('split')).toBe(true)
  })
})
