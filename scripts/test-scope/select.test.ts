import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { MAPPED_SPECS, selectTestScope } from './select.ts'

const SPECS = [
  'compare.spec.ts',
  'drive-sync.spec.ts',
  'loop.spec.ts',
  'melody.spec.ts',
  'new-feature.spec.ts',
  'piano-roll.spec.ts',
  'samples-import.spec.ts',
  'settings-persistence.spec.ts',
  'spread.spec.ts',
]

const SOURCES = new Map([
  ['src/App.tsx', "import { s } from './domain/shared.ts'"],
  ['src/features/piano-roll/PianoRoll.tsx', "import { roll } from '../../domain/roll.ts'"],
  ['src/domain/roll.ts', "import {\n  key,\n} from './key.ts'"],
  ['src/domain/key.ts', ''],
  ['src/domain/key.test.ts', "import { unused } from './unused.ts'"],
  ['src/domain/shared.ts', ''],
  ['src/domain/unused.ts', ''],
  ['src/screens/compare/CompareScreen.tsx', "import { c } from '../../domain/compare.ts'"],
  ['src/domain/compare.ts', ''],
  ['src/screens/compare/CompareView.tsx', "import { both } from '../../domain/both.ts'"],
  ['src/screens/home/HomeScreen.tsx', "import { both } from '../../domain/both.ts'"],
  ['src/domain/both.ts', ''],
  ['src/features/library/store.ts', "import type { Key } from '../../domain/key.ts'"],
  ['e2e/loop.spec.ts', "import { loop } from './helpers/loop.ts'"],
  ['e2e/spread.spec.ts', "open('four-pages.pdf')"],
  ['e2e/helpers/loop.ts', "import { touch } from './touch.ts'"],
  ['e2e/helpers/touch.ts', "const SCORE = 'long-score.musicxml'"],
])

const scopeOf = (...files: string[]) => selectTestScope(files, SOURCES, SPECS)

const ROLL_SPECS = [
  'melody.spec.ts',
  'new-feature.spec.ts',
  'piano-roll.spec.ts',
  'settings-persistence.spec.ts',
]

describe('selectTestScope', () => {
  test('変更が無ければ，何も動かさない', () => {
    expect(scopeOf()).toEqual({ check: false, e2e: [], e2eAllCauses: [] })
  })

  test('ドキュメントだけの変更では，何も動かさない', () => {
    const scope = scopeOf('docs/04_SPEC/仕様.md', 'README.md', '.claude/settings.json')
    expect(scope).toEqual({ check: false, e2e: [], e2eAllCauses: [] })
  })

  test('単体テストだけの変更では，e2e を省略する', () => {
    expect(scopeOf('src/domain/key.test.ts')).toEqual({ check: true, e2e: [], e2eAllCauses: [] })
  })

  test('機能のファイルの変更では，関係する e2e と，対応表に無い e2e を動かす', () => {
    expect(scopeOf('src/features/piano-roll/PianoRoll.tsx').e2e).toEqual(ROLL_SPECS)
  })

  test('domain の変更では，間接的に使っている機能の e2e を動かす', () => {
    expect(scopeOf('src/domain/key.ts').e2e).toEqual(ROLL_SPECS)
  })

  test('比較ページだけが使う domain の変更では，比較ページの e2e だけを動かす', () => {
    expect(scopeOf('src/domain/compare.ts')).toEqual({
      check: true,
      e2e: ['compare.spec.ts'],
      e2eAllCauses: [],
    })
  })

  test('e2e のテストだけの変更では，そのテストだけを動かす', () => {
    expect(scopeOf('e2e/loop.spec.ts').e2e).toEqual(['loop.spec.ts'])
  })

  test('e2e の共通部分の変更では，間接的に使っているテストを動かす', () => {
    expect(scopeOf('e2e/helpers/touch.ts').e2e).toEqual(['loop.spec.ts'])
  })

  test('テスト用の楽譜の変更では，名前が書かれているテストを動かす', () => {
    expect(scopeOf('src/test-fixtures/four-pages.pdf').e2e).toEqual(['spread.spec.ts'])
    expect(scopeOf('src/test-fixtures/long-score.musicxml').e2e).toEqual(['loop.spec.ts'])
  })

  test('消した e2e のテストは動かさない', () => {
    expect(scopeOf('e2e/deleted.spec.ts').e2e).toEqual([])
  })

  test.each([
    ['対応表に無いファイルから使われる domain', 'src/domain/shared.ts'],
    ['どこからも使われていない（消した場合を含む）domain', 'src/domain/unused.ts'],
    ['アプリの入口', 'src/App.tsx'],
    ['保存', 'src/features/library/score-library-store.ts'],
    ['どのテストからも使われていない e2e の共通部分', 'e2e/helpers/unused.ts'],
    ['どのテストにも名前が無い楽譜', 'src/test-fixtures/unused.musicxml'],
    ['依存パッケージ', 'package-lock.json'],
    ['CI の設定', '.github/workflows/ci.yml'],
    ['知らないファイル', 'unknown.txt'],
  ])('%s の変更では，e2e をすべて動かす', (_, file) => {
    expect(scopeOf('src/features/piano-roll/PianoRoll.tsx', file)).toEqual({
      check: true,
      e2e: 'all',
      e2eAllCauses: [file],
    })
  })
})

describe('selectTestScope（比較ページ）', () => {
  test.each([
    ['比較ページの画面', 'src/screens/compare/CompareScreen.tsx'],
    ['比較ページの入口', 'compare.html'],
    [
      '比較ページの楽譜（MusicXML）',
      'src/test-fixtures/compare-samples/claude/compare-systems.musicxml',
    ],
    [
      '比較ページの段の一覧',
      'src/test-fixtures/compare-samples/work/compare-systems/crops/index.txt',
    ],
    // 名前が他のテストに書かれていても，比較ページの楽譜のフォルダの中は比較ページの e2e だけが使う
    [
      '比較ページの楽譜（他のテストと同じ名前）',
      'src/test-fixtures/compare-samples/four-pages.pdf',
    ],
    ['比較ページの e2e', 'e2e/compare.spec.ts'],
  ])('%s の変更では，比較ページの e2e だけを動かす', (_, file) => {
    expect(scopeOf(file)).toEqual({ check: true, e2e: ['compare.spec.ts'], e2eAllCauses: [] })
  })

  test('比較ページの画面の単体テストだけの変更では，e2e を省略する', () => {
    expect(scopeOf('src/screens/compare/samples-server.test.ts')).toEqual({
      check: true,
      e2e: [],
      e2eAllCauses: [],
    })
  })

  test('比較ページの楽譜を作るスクリプトだけの変更では，e2e を省略する', () => {
    expect(scopeOf('scripts/generate-test-compare-samples.py').e2e).toEqual([])
  })

  test.each([
    ['楽譜の表示', 'src/features/notation/OsmdView.tsx'],
    ['再生', 'src/features/playback/player.ts'],
  ])('%s の変更では，比較ページの e2e も動かす', (_, file) => {
    expect(scopeOf(file).e2e).toContain('compare.spec.ts')
  })

  test('楽譜の表示の変更では，対応表に無い e2e も動かす', () => {
    expect(scopeOf('src/features/notation/OsmdView.tsx').e2e).toContain('new-feature.spec.ts')
  })

  test.each([
    ['ピアノロール', 'src/features/piano-roll/PianoRoll.tsx'],
    ['練習モードの画面', 'src/screens/score/PracticeMode.tsx'],
    ['表示モードの画面', 'src/screens/score/ViewMode.tsx'],
    ['ホーム画面', 'src/screens/home/HomeScreen.tsx'],
  ])('アプリの%s だけの変更では，比較ページの e2e を動かさない', (_, file) => {
    expect(scopeOf(file).e2e).not.toContain('compare.spec.ts')
  })

  test('比較ページとホーム画面が使う domain の変更では，両方の e2e を動かす', () => {
    const e2e = scopeOf('src/domain/both.ts').e2e
    expect(e2e).toContain('compare.spec.ts')
    expect(e2e).toContain('settings-persistence.spec.ts')
  })

  test('ホーム画面も使う samples/ の読み込みの変更では，「samples から追加」の e2e も動かす', () => {
    expect(scopeOf('src/screens/compare/samples-client.ts').e2e).toEqual([
      'compare.spec.ts',
      'new-feature.spec.ts',
      'samples-import.spec.ts',
    ])
  })

  test('比較ページとアプリの機能を一緒に変えると，対応表に無い e2e も動かす', () => {
    expect(scopeOf('compare.html', 'src/features/piano-roll/PianoRoll.tsx').e2e).toEqual([
      'compare.spec.ts',
      ...ROLL_SPECS,
    ])
  })

  test.each(['vite.config.ts', 'playwright.config.ts'])(
    '%s の変更では，e2e をすべて動かす',
    (file) => {
      expect(scopeOf(file)).toEqual({ check: true, e2e: 'all', e2eAllCauses: [file] })
    },
  )
})

test('対応表にある e2e のテストは，すべて実在する', () => {
  const e2eDir = path.resolve(import.meta.dirname, '../../e2e')
  const missing = MAPPED_SPECS.filter((spec) => !existsSync(path.join(e2eDir, `${spec}.spec.ts`)))
  expect(missing).toEqual([])
})
