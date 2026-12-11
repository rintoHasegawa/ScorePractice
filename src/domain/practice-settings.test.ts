import { describe, expect, test } from 'vitest'
import {
  DEFAULT_IS_CHORDS_ENABLED,
  DEFAULT_IS_COUNT_IN_ENABLED,
  DEFAULT_PRACTICE_SETTINGS,
  HAND_SELECTIONS,
  audibleHandsOf,
  isChordsEnabledIn,
} from './practice-settings.ts'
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
