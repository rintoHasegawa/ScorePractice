import { describe, expect, test } from 'vitest'
import type { MeasureInfo, PlaybackScore } from './playback-score.ts'
import { isMelodyEnabledIn } from './practice-settings.ts'
import { practiceViewOf } from './practice-view.ts'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_SCORE_SETTINGS,
  NOTATION_SCALES,
  fitLoopToScore,
  fitPdfPage,
  normalizeAppSettings,
  normalizeScoreSettings,
  practiceSettingsOf,
  sourceMeasureCountOf,
} from './score-settings.ts'
import type { ScoreSettings } from './score-settings.ts'

// 曲ごとの設定とアプリ全体の設定（SPEC_01「曲ごとに覚えておく設定」「楽譜の表示」，SPEC_02「保存」）を確かめる．

/** 既定値から一部だけを変えた，保存されていた値（形の正しいもの） */
function savedSettings(overrides: Partial<ScoreSettings> = {}): ScoreSettings {
  return { ...DEFAULT_SCORE_SETTINGS, ...overrides }
}

/** 楽譜上の小節の通し番号を，再生順に並べた再生用データ（4/4 拍子） */
function scoreWithSourceOrder(sourceOrder: readonly number[]): PlaybackScore {
  const measures: MeasureInfo[] = sourceOrder.map((sourceIndex, i) => ({
    sourceIndex,
    startTime: i * 4,
    duration: 4,
    beatsPerMeasure: 4,
    beatUnit: 4,
  }))
  return { notes: [], steps: [], measures, tempos: [{ time: 0, bpm: 120 }] }
}

describe('DEFAULT_SCORE_SETTINGS', () => {
  test('初めて開く曲は練習モード・1 ページ目・両手・100%・楽譜のとおりのテンポ・メトロノームなし・ループなし', () => {
    expect(DEFAULT_SCORE_SETTINGS).toEqual({
      lastMode: 'practice',
      lastPdfPage: 1,
      hands: 'both',
      tempoRate: 1,
      baseBpmOverride: null,
      metronome: false,
      loop: null,
    })
  })
})

describe('DEFAULT_APP_SETTINGS', () => {
  test('アプリ全体の設定の既定値は，カウントあり・楽譜の大きさは中・落ちる速さは標準', () => {
    expect(DEFAULT_APP_SETTINGS).toEqual({
      isCountInEnabled: true,
      notationSize: 'medium',
      rollFallSpeed: 'standard',
    })
  })
})

describe('NOTATION_SCALES', () => {
  test('「中」は標準の大きさ（1 倍）', () => {
    expect(NOTATION_SCALES.medium).toBe(1)
  })

  test('「小」は 0.8 倍', () => {
    expect(NOTATION_SCALES.small).toBeCloseTo(0.8)
  })

  test('「大」は 1.25 倍', () => {
    expect(NOTATION_SCALES.large).toBeCloseTo(1.25)
  })
})

describe('normalizeScoreSettings', () => {
  test('形の正しい値は，そのまま使われる', () => {
    const saved = savedSettings({
      lastMode: 'view',
      lastPdfPage: 3,
      hands: 'left',
      tempoRate: 0.75,
      baseBpmOverride: 90,
      metronome: true,
      loop: { start: 1, end: 2 },
    })
    expect(normalizeScoreSettings(saved)).toEqual(saved)
  })

  test.each([undefined, null, 'settings', 42, [1, 2]])(
    '設定が保存されていない・オブジェクトでない値（%s）は，すべて既定値になる',
    (value) => {
      expect(normalizeScoreSettings(value)).toEqual(DEFAULT_SCORE_SETTINGS)
    },
  )

  test('項目が足りないときは，足りない項目だけが既定値になる', () => {
    expect(normalizeScoreSettings({ hands: 'right', metronome: true })).toEqual({
      ...DEFAULT_SCORE_SETTINGS,
      hands: 'right',
      metronome: true,
    })
  })

  describe('最後に使ったモード', () => {
    test.each(['view', 'practice'] as const)('%s はそのまま使われる', (mode) => {
      expect(normalizeScoreSettings(savedSettings({ lastMode: mode })).lastMode).toBe(mode)
    })

    test.each(['edit', '', 1, null])('形の違う値（%s）は練習モードになる', (value) => {
      expect(normalizeScoreSettings({ lastMode: value }).lastMode).toBe('practice')
    })
  })

  describe('見るだけモードで最後に見ていたページ', () => {
    test('1 ページ目はそのまま使われる', () => {
      expect(normalizeScoreSettings({ lastPdfPage: 1 }).lastPdfPage).toBe(1)
    })

    test('大きなページ番号も（ページ数が分かる前は）そのまま使われる', () => {
      expect(normalizeScoreSettings({ lastPdfPage: 250 }).lastPdfPage).toBe(250)
    })

    test.each([0, -1, 1.5, Number.NaN, '2', null])(
      '形の違う値（%s）は 1 ページ目になる',
      (value) => {
        expect(normalizeScoreSettings({ lastPdfPage: value }).lastPdfPage).toBe(1)
      },
    )
  })

  describe('テンポの割合', () => {
    test.each([
      { name: '下限の 50% はそのまま使われる', rate: 0.5 },
      { name: '上限の 100% はそのまま使われる', rate: 1 },
      { name: '範囲内の 80% はそのまま使われる', rate: 0.8 },
    ])('$name', ({ rate }) => {
      expect(normalizeScoreSettings({ tempoRate: rate }).tempoRate).toBeCloseTo(rate)
    })

    test.each([
      { name: '50% を下回る値は 100% になる', rate: 0.45 },
      { name: '100% を上回る値は 100% になる', rate: 1.05 },
      { name: '0 は（下限に寄せず）100% になる', rate: 0 },
    ])('$name', ({ rate }) => {
      expect(normalizeScoreSettings({ tempoRate: rate }).tempoRate).toBe(1)
    })

    test.each([Number.NaN, Number.POSITIVE_INFINITY, '0.8', null])(
      '数でない値（%s）は 100% になる',
      (value) => {
        expect(normalizeScoreSettings({ tempoRate: value }).tempoRate).toBe(1)
      },
    )
  })

  describe('基準テンポ', () => {
    test.each([
      { name: '下限の ♩= 20 はそのまま使われる', bpm: 20 },
      { name: '上限の ♩= 300 はそのまま使われる', bpm: 300 },
    ])('$name', ({ bpm }) => {
      expect(normalizeScoreSettings({ baseBpmOverride: bpm }).baseBpmOverride).toBe(bpm)
    })

    test.each([
      { name: 'null（楽譜のとおり）はそのまま使われる', bpm: null },
      { name: '♩= 20 を下回る値は楽譜のとおり（null）になる', bpm: 19 },
      { name: '♩= 300 を上回る値は楽譜のとおり（null）になる', bpm: 301 },
    ])('$name', ({ bpm }) => {
      expect(normalizeScoreSettings({ baseBpmOverride: bpm }).baseBpmOverride).toBeNull()
    })

    test.each([Number.NaN, '90', true])('数でない値（%s）は楽譜のとおり（null）になる', (value) => {
      expect(normalizeScoreSettings({ baseBpmOverride: value }).baseBpmOverride).toBeNull()
    })
  })

  describe('手の切り替え', () => {
    test.each(['both', 'right', 'left', 'none'] as const)('%s はそのまま使われる', (hands) => {
      expect(normalizeScoreSettings({ hands }).hands).toBe(hands)
    })

    test.each(['both-hands', '', 0, null])('形の違う値（%s）は両手になる', (value) => {
      expect(normalizeScoreSettings({ hands: value }).hands).toBe('both')
    })
  })

  describe('メトロノーム', () => {
    test.each([true, false])('%s はそのまま使われる', (metronome) => {
      expect(normalizeScoreSettings({ metronome }).metronome).toBe(metronome)
    })

    test.each(['true', 1, null])('形の違う値（%s）はメトロノームなしになる', (value) => {
      expect(normalizeScoreSettings({ metronome: value }).metronome).toBe(false)
    })
  })

  describe('コードのオン・オフ', () => {
    test.each([true, false])('%s はそのまま使われる', (chords) => {
      expect(normalizeScoreSettings({ chords }).chords).toBe(chords)
    })

    test('コードのオン・オフを保存する前のデータ（項目が無い）は，項目を省略する（コードなし）', () => {
      expect('chords' in normalizeScoreSettings({ hands: 'right' })).toBe(false)
    })

    test.each(['true', 1, null])('形の違う値（%s）は項目を省略する（コードなし）', (value) => {
      expect('chords' in normalizeScoreSettings({ chords: value })).toBe(false)
    })

    test('設定が保存されていないときは，項目を省略する（コードなし）', () => {
      expect('chords' in normalizeScoreSettings(undefined)).toBe(false)
    })
  })

  describe('メロディのオン・オフ', () => {
    test.each([true, false])('%s はそのまま使われる', (melody) => {
      expect(normalizeScoreSettings({ melody }).melody).toBe(melody)
    })

    test('オフにした設定は，読み直してもオフ', () => {
      expect(isMelodyEnabledIn(normalizeScoreSettings({ melody: false }))).toBe(false)
    })

    test('メロディのオン・オフを保存する前のデータ（項目が無い）は，メロディありになる', () => {
      expect(isMelodyEnabledIn(normalizeScoreSettings({ hands: 'right', chords: true }))).toBe(true)
    })

    test.each(['false', 0, 1, null, {}])('形の違う値（%s）はメロディありになる', (value) => {
      expect(isMelodyEnabledIn(normalizeScoreSettings({ melody: value }))).toBe(true)
    })

    test('設定が保存されていないときは，メロディありになる', () => {
      expect(isMelodyEnabledIn(normalizeScoreSettings(undefined))).toBe(true)
    })

    test('メロディの値が壊れていても，ほかの項目はそのまま使われる', () => {
      const settings = normalizeScoreSettings({ melody: 'off', hands: 'left', chords: true })
      expect([settings.hands, settings.chords]).toEqual(['left', true])
    })
  })

  describe('ループの範囲', () => {
    test('null（ループなし）はそのまま使われる', () => {
      expect(normalizeScoreSettings({ loop: null }).loop).toBeNull()
    })

    test('1 小節だけのループ（開始と終了が同じ）はそのまま使われる', () => {
      expect(normalizeScoreSettings({ loop: { start: 2, end: 2 } }).loop).toEqual({
        start: 2,
        end: 2,
      })
    })

    test('曲の最初の小節（0）から始まるループはそのまま使われる', () => {
      expect(normalizeScoreSettings({ loop: { start: 0, end: 3 } }).loop).toEqual({
        start: 0,
        end: 3,
      })
    })

    test.each([
      ['開始が終了より後', { start: 3, end: 1 }],
      ['負の小節番号', { start: -1, end: 2 }],
      ['整数でない小節番号', { start: 0.5, end: 2 }],
      ['終了が無い', { start: 1 }],
      ['文字列の小節番号', { start: '1', end: '2' }],
      ['配列', [1, 2]],
      ['文字列', '1-2'],
    ])('形の違う値（%s）はループなしになる', (_label, value) => {
      expect(normalizeScoreSettings({ loop: value }).loop).toBeNull()
    })
  })

  describe('練習モードの表示', () => {
    test.each(['score', 'roll', 'split'] as const)('%s はそのまま使われる', (view) => {
      expect(normalizeScoreSettings(savedSettings({ view })).view).toBe(view)
    })

    test('保存されていなければ，表示の項目が無い（楽譜の表示で開く）', () => {
      const normalized = normalizeScoreSettings({ hands: 'right' })
      expect('view' in normalized).toBe(false)
      expect(practiceViewOf(normalized)).toBe('score')
    })

    test.each(['piano', 'Roll', '', 1, null, true, ['roll']])(
      '知らない値・形の違う値（%s）は，表示の項目が無い（楽譜の表示で開く）',
      (value) => {
        const normalized = normalizeScoreSettings({ view: value })
        expect('view' in normalized).toBe(false)
        expect(practiceViewOf(normalized)).toBe('score')
      },
    )

    test('表示が壊れていても，他の項目はそのまま使われる', () => {
      expect(normalizeScoreSettings({ hands: 'left', view: 'unknown' }).hands).toBe('left')
    })

    test('表示の項目の無い既存の保存データは，既定値と同じになる', () => {
      expect(normalizeScoreSettings(savedSettings())).toEqual(DEFAULT_SCORE_SETTINGS)
    })
  })

  test('一部の項目が壊れていても，他の項目はそのまま使われる', () => {
    const normalized = normalizeScoreSettings({
      ...savedSettings({ hands: 'right', tempoRate: 0.6, loop: { start: 0, end: 1 } }),
      metronome: 'yes',
    })
    expect(normalized).toEqual({
      ...DEFAULT_SCORE_SETTINGS,
      hands: 'right',
      tempoRate: 0.6,
      loop: { start: 0, end: 1 },
    })
  })
})

describe('normalizeAppSettings', () => {
  test('形の正しい値は，そのまま使われる', () => {
    expect(
      normalizeAppSettings({
        isCountInEnabled: false,
        notationSize: 'large',
        rollFallSpeed: 'slow',
      }),
    ).toEqual({
      isCountInEnabled: false,
      notationSize: 'large',
      rollFallSpeed: 'slow',
    })
  })

  test('保存されていないときは既定値（カウントあり・中・標準）になる', () => {
    expect(
      normalizeAppSettings({
        isCountInEnabled: undefined,
        notationSize: undefined,
        rollFallSpeed: undefined,
      }),
    ).toEqual(DEFAULT_APP_SETTINGS)
  })

  test.each(['small', 'medium', 'large'] as const)('楽譜の大きさ %s はそのまま使われる', (size) => {
    expect(
      normalizeAppSettings({ isCountInEnabled: true, notationSize: size, rollFallSpeed: undefined })
        .notationSize,
    ).toBe(size)
  })

  test.each(['huge', '', 1.25, null])('形の違う楽譜の大きさ（%s）は中になる', (value) => {
    expect(
      normalizeAppSettings({
        isCountInEnabled: true,
        notationSize: value,
        rollFallSpeed: undefined,
      }).notationSize,
    ).toBe('medium')
  })

  test.each(['false', 0, null])('形の違うカウントの値（%s）はカウントありになる', (value) => {
    expect(
      normalizeAppSettings({
        isCountInEnabled: value,
        notationSize: 'small',
        rollFallSpeed: undefined,
      }).isCountInEnabled,
    ).toBe(true)
  })

  test.each(['fast', 'standard', 'slow', 'very-slow'] as const)(
    '落ちる速さ %s はそのまま使われる',
    (speed) => {
      expect(
        normalizeAppSettings({
          isCountInEnabled: true,
          notationSize: 'medium',
          rollFallSpeed: speed,
        }).rollFallSpeed,
      ).toBe(speed)
    },
  )

  test.each(['very-fast', 'Slow', '', 200, null, true])(
    '形の違う落ちる速さ（%s）は標準になる',
    (value) => {
      expect(
        normalizeAppSettings({
          isCountInEnabled: true,
          notationSize: 'medium',
          rollFallSpeed: value,
        }).rollFallSpeed,
      ).toBe('standard')
    },
  )

  test('落ちる速さの無い既存の保存データは，ほかの項目はそのまま，落ちる速さは標準になる', () => {
    expect(
      normalizeAppSettings({
        isCountInEnabled: false,
        notationSize: 'small',
        rollFallSpeed: undefined,
      }),
    ).toEqual({ isCountInEnabled: false, notationSize: 'small', rollFallSpeed: 'standard' })
  })

  test('落ちる速さが壊れていても，ほかの項目はそのまま使われる', () => {
    expect(
      normalizeAppSettings({ isCountInEnabled: false, notationSize: 'large', rollFallSpeed: 'x' }),
    ).toEqual({ isCountInEnabled: false, notationSize: 'large', rollFallSpeed: 'standard' })
  })
})

describe('practiceSettingsOf', () => {
  test('曲ごとの設定から，練習モードの再生の設定（手・テンポ・基準テンポ・メトロノーム・ループ）だけを取り出す', () => {
    const settings = savedSettings({
      lastMode: 'view',
      lastPdfPage: 4,
      hands: 'none',
      tempoRate: 0.55,
      baseBpmOverride: 200,
      metronome: true,
      loop: { start: 0, end: 0 },
    })
    expect(practiceSettingsOf(settings)).toEqual({
      hands: 'none',
      tempoRate: 0.55,
      baseBpmOverride: 200,
      metronome: true,
      loop: { start: 0, end: 0 },
    })
  })
})

describe('practiceSettingsOf: 練習モードの表示', () => {
  test.each(['score', 'roll', 'split'] as const)('表示（%s）を取り出す', (view) => {
    expect(practiceSettingsOf(savedSettings({ view })).view).toBe(view)
  })

  test('表示が保存されていなければ，表示の項目が無い（楽譜の表示）', () => {
    const settings = practiceSettingsOf(savedSettings())
    expect('view' in settings).toBe(false)
    expect(practiceViewOf(settings)).toBe('score')
  })
})

describe('practiceSettingsOf: コードのオン・オフ', () => {
  test('コードのオン・オフを引き継ぐ', () => {
    expect(practiceSettingsOf(savedSettings({ chords: true })).chords).toBe(true)
  })

  test('オフにした設定も引き継ぐ', () => {
    expect(practiceSettingsOf(savedSettings({ chords: false })).chords).toBe(false)
  })

  test('項目の無い設定では，項目を省略する（コードなし）', () => {
    expect('chords' in practiceSettingsOf(savedSettings())).toBe(false)
  })
})

describe('sourceMeasureCountOf', () => {
  test('繰り返しの無い楽譜は，再生順の小節の数が楽譜の小節数になる', () => {
    expect(sourceMeasureCountOf(scoreWithSourceOrder([0, 1, 2, 3]))).toBe(4)
  })

  test('繰り返し記号で同じ小節を 2 度通る楽譜は，2 度目を数えない', () => {
    expect(sourceMeasureCountOf(scoreWithSourceOrder([0, 1, 2, 1, 2, 3]))).toBe(4)
  })

  test('1 小節だけの楽譜は 1', () => {
    expect(sourceMeasureCountOf(scoreWithSourceOrder([0]))).toBe(1)
  })

  test('小節の無い楽譜は 0', () => {
    expect(sourceMeasureCountOf(scoreWithSourceOrder([]))).toBe(0)
  })
})

describe('fitLoopToScore', () => {
  const fourMeasures = scoreWithSourceOrder([0, 1, 2, 3])

  test('ループなしはループなしのまま', () => {
    expect(fitLoopToScore(null, fourMeasures)).toBeNull()
  })

  test('楽譜の最後の小節で終わるループはそのまま使われる', () => {
    expect(fitLoopToScore({ start: 1, end: 3 }, fourMeasures)).toEqual({ start: 1, end: 3 })
  })

  test('曲の最初から最後までのループはそのまま使われる', () => {
    expect(fitLoopToScore({ start: 0, end: 3 }, fourMeasures)).toEqual({ start: 0, end: 3 })
  })

  test('最後の小節だけの 1 小節のループはそのまま使われる', () => {
    expect(fitLoopToScore({ start: 3, end: 3 }, fourMeasures)).toEqual({ start: 3, end: 3 })
  })

  test('終わりが楽譜の小節数を超えるループは，ループなしになる', () => {
    expect(fitLoopToScore({ start: 1, end: 4 }, fourMeasures)).toBeNull()
  })

  test('開始も終わりも楽譜の外にあるループは，ループなしになる', () => {
    expect(fitLoopToScore({ start: 10, end: 12 }, fourMeasures)).toBeNull()
  })

  test('繰り返しのある楽譜では，楽譜上の小節数で判定する', () => {
    const repeated = scoreWithSourceOrder([0, 1, 0, 1, 2])
    expect(fitLoopToScore({ start: 0, end: 2 }, repeated)).toEqual({ start: 0, end: 2 })
    expect(fitLoopToScore({ start: 0, end: 3 }, repeated)).toBeNull()
  })
})

describe('fitPdfPage', () => {
  test('ページ数の中のページはそのまま使われる', () => {
    expect(fitPdfPage(3, 4)).toBe(3)
  })

  test('最後のページはそのまま使われる', () => {
    expect(fitPdfPage(4, 4)).toBe(4)
  })

  test('1 ページ目はそのまま使われる', () => {
    expect(fitPdfPage(1, 4)).toBe(1)
  })

  test('ページ数を超えるページは 1 ページ目になる', () => {
    expect(fitPdfPage(5, 4)).toBe(1)
  })

  test('1 ページしか無い PDF では，2 ページ目は 1 ページ目になる', () => {
    expect(fitPdfPage(2, 1)).toBe(1)
  })

  test.each([0, -1, 2.5, Number.NaN])(
    'ページ番号として形の違う値（%s）は 1 ページ目になる',
    (page) => {
      expect(fitPdfPage(page, 4)).toBe(1)
    },
  )

  test.each([0, -1, 1.5])('ページ数が 1 以上の整数でない（%s）ときは例外になる', (pageCount) => {
    expect(() => fitPdfPage(1, pageCount)).toThrow()
  })
})

describe('practiceSettingsOf: メロディのオン・オフ', () => {
  test('オフにした設定を引き継ぐ', () => {
    expect(isMelodyEnabledIn(practiceSettingsOf(savedSettings({ melody: false })))).toBe(false)
  })

  test('オンにした設定を引き継ぐ', () => {
    expect(isMelodyEnabledIn(practiceSettingsOf(savedSettings({ melody: true })))).toBe(true)
  })

  test('項目の無い設定では，メロディありになる', () => {
    expect(isMelodyEnabledIn(practiceSettingsOf(savedSettings()))).toBe(true)
  })
})
