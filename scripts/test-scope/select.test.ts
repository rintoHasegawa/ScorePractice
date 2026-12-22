import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { MAPPED_SPECS, selectTestScope } from './select.ts'

const SPECS = [
  'drive-sync.spec.ts',
  'loop.spec.ts',
  'melody.spec.ts',
  'new-feature.spec.ts',
  'piano-roll.spec.ts',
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

  test('比較ページだけが使う domain の変更では，e2e を省略する', () => {
    expect(scopeOf('src/domain/compare.ts')).toEqual({ check: true, e2e: [], e2eAllCauses: [] })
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

test('対応表にある e2e のテストは，すべて実在する', () => {
  const e2eDir = path.resolve(import.meta.dirname, '../../e2e')
  const missing = MAPPED_SPECS.filter((spec) => !existsSync(path.join(e2eDir, `${spec}.spec.ts`)))
  expect(missing).toEqual([])
})
