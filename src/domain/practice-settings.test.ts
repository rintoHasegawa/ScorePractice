import { describe, expect, test } from 'vitest'
import {
  DEFAULT_IS_CHORDS_ENABLED,
  DEFAULT_IS_COUNT_IN_ENABLED,
  DEFAULT_IS_MELODY_ENABLED,
  DEFAULT_PRACTICE_SETTINGS,
  HAND_SELECTIONS,
  audibleHandsOf,
  audiblePartsOf,
  isChordsEnabledIn,
  isMelodyEnabledIn,
} from './practice-settings.ts'
import type { HandSelection } from './practice-settings.ts'
import { practiceViewOf } from './practice-view.ts'

// 練習モードの再生の設定（SPEC_01「再生パネル」の手の切り替え・テンポ，SPEC_02「保存」の ScoreSettings）を確かめる．

describe('HAND_SELECTIONS', () => {
  test('手の切り替えは「両手／右手／左手／なし」の順に並ぶ', () => {
    expect(HAND_SELECTIONS).toEqual(['both', 'right', 'left', 'none'])
  })
})

describe('DEFAULT_PRACTICE_SETTINGS', () => {
  test('設定を変えていないときは両手を鳴らす', () => {
    expect(DEFAULT_PRACTICE_SETTINGS.hands).toBe('both')
  })

  test('設定を変えていないときのテンポの割合は 100%', () => {
    expect(DEFAULT_PRACTICE_SETTINGS.tempoRate).toBe(1)
  })

  test('設定を変えていないときは基準テンポを上書きしない（楽譜のテンポを使う）', () => {
    expect(DEFAULT_PRACTICE_SETTINGS.baseBpmOverride).toBeNull()
  })

  test('設定を変えていないときはメトロノームを鳴らさない', () => {
    expect(DEFAULT_PRACTICE_SETTINGS.metronome).toBe(false)
  })

  test('設定を変えていないときはループが無い', () => {
    expect(DEFAULT_PRACTICE_SETTINGS.loop).toBeNull()
  })

  test('設定を変えていないときの表示は楽譜', () => {
    expect(practiceViewOf(DEFAULT_PRACTICE_SETTINGS)).toBe('score')
  })
})

describe('DEFAULT_IS_COUNT_IN_ENABLED', () => {
  test('再生前のカウントの初期値はオン', () => {
    expect(DEFAULT_IS_COUNT_IN_ENABLED).toBe(true)
  })
})

describe('audibleHandsOf', () => {
  test('両手を選ぶと，右手と左手の両方を鳴らす', () => {
    expect([...audibleHandsOf('both')].sort()).toEqual(['left', 'right'])
  })

  test('右手を選ぶと，右手だけを鳴らす', () => {
    expect(audibleHandsOf('right')).toEqual(['right'])
  })

  test('左手を選ぶと，左手だけを鳴らす', () => {
    expect(audibleHandsOf('left')).toEqual(['left'])
  })

  test('なしを選ぶと，どちらの手も鳴らさない', () => {
    expect(audibleHandsOf('none')).toEqual([])
  })
})

describe('コードのオン・オフ', () => {
  test('既定値はオフ', () => {
    expect(DEFAULT_IS_CHORDS_ENABLED).toBe(false)
  })

  test('設定を変えていないとき（項目を省略）はオフ', () => {
    expect(isChordsEnabledIn(DEFAULT_PRACTICE_SETTINGS)).toBe(false)
  })

  test('オンにした設定ではオン', () => {
    expect(isChordsEnabledIn({ chords: true })).toBe(true)
  })

  test('オフにした設定ではオフ', () => {
    expect(isChordsEnabledIn({ chords: false })).toBe(false)
  })
})

describe('メロディのオン・オフ', () => {
  test('既定値はオン', () => {
    expect(DEFAULT_IS_MELODY_ENABLED).toBe(true)
  })

  test('設定を変えていないとき（項目を省略）はオン', () => {
    expect(isMelodyEnabledIn(DEFAULT_PRACTICE_SETTINGS)).toBe(true)
  })

  test('項目の無い設定（メロディを足す前に保存された設定）ではオン', () => {
    expect(isMelodyEnabledIn({})).toBe(true)
  })

  test('オンにした設定ではオン', () => {
    expect(isMelodyEnabledIn({ melody: true })).toBe(true)
  })

  test('オフにした設定ではオフ', () => {
    expect(isMelodyEnabledIn({ melody: false })).toBe(false)
  })
})

describe('audibleHandsOf: メロディ', () => {
  test.each<HandSelection>(['both', 'right', 'left', 'none'])(
    '手の切り替え（%s）で鳴らす手にはメロディを含まない',
    (selection) => {
      expect(audibleHandsOf(selection)).not.toContain('melody')
    },
  )
})

describe('audiblePartsOf', () => {
  test.each<[HandSelection, string[]]>([
    ['both', ['left', 'melody', 'right']],
    ['right', ['melody', 'right']],
    ['left', ['left', 'melody']],
    ['none', ['melody']],
  ])('メロディがオンのとき，%s を選ぶと %j を鳴らす', (selection, expected) => {
    expect([...audiblePartsOf(selection, true)].sort()).toEqual(expected)
  })

  test.each<[HandSelection, string[]]>([
    ['both', ['left', 'right']],
    ['right', ['right']],
    ['left', ['left']],
    ['none', []],
  ])(
    'メロディがオフのとき，%s を選ぶと %j を鳴らす（メロディは鳴らさない）',
    (selection, expected) => {
      expect([...audiblePartsOf(selection, false)].sort()).toEqual(expected)
    },
  )
})
