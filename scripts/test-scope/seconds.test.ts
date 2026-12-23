import { readFileSync } from 'node:fs'
import path from 'node:path'
import { format, resolveConfig } from 'prettier'
import { describe, expect, test } from 'vitest'
import {
  isAllE2eScope,
  parseTestLine,
  rewriteE2eSeconds,
  secondsBySpec,
  stripLogLine,
  updateTable,
} from './seconds.ts'
import { E2E_SECONDS } from './shards.ts'

/** 端末の色付けのエスケープ（ESC [ … m） */
const ESC = String.fromCharCode(27)

/** gh run view --log の e2e のジョブの 1 行（ジョブ名 TAB ステップ名 TAB 時刻 中身） */
function ghLine(content: string, job = 'e2e (3)'): string {
  return `${job}\te2e\t2026-12-23T16:53:12.9885095Z ${content}`
}

/** list reporter の終わったテストの行 */
function testLine(
  mark: string,
  file: string,
  title: string,
  duration: string,
  options: { project?: string; retry?: number; line?: number; index?: number } = {},
): string {
  const { project = 'app', retry, line = 10, index = 1 } = options
  const projectPart = project === '' ? '' : `[${project}] › `
  const retryPart = retry === undefined ? '' : ` (retry #${retry})`
  return ghLine(
    `  ${mark}  ${index} ${projectPart}e2e/${file}:${line}:3 › ${title}${retryPart} (${duration})`,
  )
}

/** shards.ts の中身 */
const SHARDS_PATH = path.join(import.meta.dirname, 'shards.ts')

describe('stripLogLine', () => {
  test('gh の行の頭（ジョブ名・ステップ名）と時刻を除く', () => {
    expect(stripLogLine('e2e (3)\te2e\t2026-12-23T16:53:12.9885095Z   ✓  51 a')).toBe('  ✓  51 a')
  })

  test('ステップの最初の行の BOM 付きの時刻も除く', () => {
    expect(
      stripLogLine(
        "scope\tSet up job\t\uFEFF2026-12-23T16:51:01.1301575Z Current runner version: '2'",
      ),
    ).toBe("Current runner version: '2'")
  })

  test('色付けのエスケープを除く', () => {
    expect(stripLogLine(ghLine(`  ${ESC}[32m✓${ESC}[39m  1 a`))).toBe('  ✓  1 a')
  })

  test('頭の無い行はそのまま', () => {
    expect(stripLogLine('  ✓  1 a')).toBe('  ✓  1 a')
  })
})

describe('parseTestLine', () => {
  test('成功したテストの行から，ファイル（e2e/ を除く）と時間を読む', () => {
    const attempt = parseTestLine(testLine('✓', 'compare.spec.ts', '比較ページ › 曲を選ぶ', '1.5s'))
    expect(attempt).toMatchObject({ spec: 'compare.spec.ts', retry: 0, durationMs: 1500 })
  })

  test.each([
    ['500ms', 500],
    ['1.2s', 1200],
    ['1.5m', 90_000],
    ['2h', 7_200_000],
    ['1d', 86_400_000],
  ])('単位つきの時間 %s をミリ秒にする', (duration, ms) => {
    expect(parseTestLine(testLine('✓', 'a.spec.ts', 't', duration))?.durationMs).toBe(ms)
  })

  test('失敗したテスト（✘）も読む', () => {
    expect(parseTestLine(testLine('✘', 'a.spec.ts', 't', '30.0s'))?.durationMs).toBe(30_000)
  })

  test('やり直しの番号を読み，題名の見分けには含めない', () => {
    const first = parseTestLine(testLine('✘', 'a.spec.ts', 't', '3s'))
    const retried = parseTestLine(testLine('✓', 'a.spec.ts', 't', '1s', { retry: 2 }))
    expect(retried?.retry).toBe(2)
    expect(retried?.key).toBe(first?.key)
  })

  test('プロジェクト名が無い行も読む', () => {
    expect(parseTestLine(testLine('✓', 'a.spec.ts', 't', '2s', { project: '' }))).toMatchObject({
      spec: 'a.spec.ts',
      durationMs: 2000,
    })
  })

  test('プロジェクトが違えば別のテストとして見分ける', () => {
    const app = parseTestLine(testLine('✓', 'a.spec.ts', 't', '1s', { project: 'app' }))
    const compare = parseTestLine(testLine('✓', 'a.spec.ts', 't', '1s', { project: 'compare' }))
    expect(app?.key).not.toBe(compare?.key)
  })

  test('場所（行）が違えば同じ題名でも別のテストとして見分ける', () => {
    const a = parseTestLine(testLine('✓', 'a.spec.ts', 't', '1s', { line: 10 }))
    const b = parseTestLine(testLine('✓', 'a.spec.ts', 't', '1s', { line: 20 }))
    expect(a?.key).not.toBe(b?.key)
  })

  test('色付けのエスケープが入った行も読む', () => {
    const line = ghLine(
      `  ${ESC}[32m✓${ESC}[39m  1 [app] › e2e/a.spec.ts:1:1 › t ${ESC}[2m(1.0s)${ESC}[22m`,
    )
    expect(parseTestLine(line)).toMatchObject({ spec: 'a.spec.ts', durationMs: 1000 })
  })

  test.each([
    ['飛ばしたテスト', ghLine('  -  3 [app] › e2e/a.spec.ts:10:3 › t')],
    ['テストではない行', ghLine('Running 60 tests using 2 workers')],
    ['範囲のジョブの出力', ghLine('台 1: e2e/a.spec.ts e2e/b.spec.ts', 'scope')],
    ['空の行', ''],
  ])('%s は null', (_, line) => {
    expect(parseTestLine(line)).toBeNull()
  })
})

describe('secondsBySpec', () => {
  test('ファイルごとにテストの時間を足し，秒に丸める', () => {
    const log = [
      ghLine('Running 3 tests using 2 workers'),
      testLine('✓', 'a.spec.ts', 't1', '1.2s', { line: 1 }),
      testLine('✓', 'a.spec.ts', 't2', '800ms', { line: 2 }),
      testLine('✓', 'b.spec.ts', 't1', '2.6s', { line: 1 }),
    ].join('\n')
    expect(secondsBySpec(log)).toEqual({ 'a.spec.ts': 2, 'b.spec.ts': 3 })
  })

  test('1 秒未満のファイルは 1 秒にする', () => {
    expect(secondsBySpec(testLine('✓', 'a.spec.ts', 't', '120ms'))).toEqual({ 'a.spec.ts': 1 })
  })

  test('丸めはテストごとでなく，ファイルの合計で行う', () => {
    const log = [1, 2, 3].map((n) => testLine('✓', 'a.spec.ts', `t${n}`, '400ms', { line: n }))
    // 0.4 秒ずつ丸めると 0 秒，合計の 1.2 秒を丸めると 1 秒
    expect(secondsBySpec(log.join('\n'))).toEqual({ 'a.spec.ts': 1 })
  })

  test('やり直したテストは番号が最大の回だけを数える', () => {
    const log = [
      testLine('✘', 'a.spec.ts', 't', '30s'),
      testLine('✘', 'a.spec.ts', 't', '30s', { retry: 1 }),
      testLine('✓', 'a.spec.ts', 't', '2s', { retry: 2 }),
      testLine('✓', 'a.spec.ts', 'other', '1s', { line: 20 }),
    ].join('\n')
    expect(secondsBySpec(log)).toEqual({ 'a.spec.ts': 3 })
  })

  test('やり直しの行の順がずれていても，番号が最大の回を数える', () => {
    const log = [
      testLine('✓', 'a.spec.ts', 't', '2s', { retry: 1 }),
      testLine('✘', 'a.spec.ts', 't', '30s'),
    ].join('\n')
    expect(secondsBySpec(log)).toEqual({ 'a.spec.ts': 2 })
  })

  test('最後の回も失敗したテストは，その回の時間で数える', () => {
    const log = [
      testLine('✘', 'a.spec.ts', 't', '10s'),
      testLine('✘', 'a.spec.ts', 't', '12s', { retry: 1 }),
    ].join('\n')
    expect(secondsBySpec(log)).toEqual({ 'a.spec.ts': 12 })
  })

  test('同じ題名でもプロジェクトが違えば両方数える', () => {
    const log = [
      testLine('✓', 'a.spec.ts', 't', '2s', { project: 'app' }),
      testLine('✓', 'a.spec.ts', 't', '3s', { project: 'compare' }),
    ].join('\n')
    expect(secondsBySpec(log)).toEqual({ 'a.spec.ts': 5 })
  })

  test('飛ばしたテストだけのファイルは載せない', () => {
    const log = [
      ghLine('  -  1 [app] › e2e/skip.spec.ts:1:1 › t'),
      testLine('✓', 'a.spec.ts', 't', '2s'),
    ].join('\n')
    expect(secondsBySpec(log)).toEqual({ 'a.spec.ts': 2 })
  })

  test('CRLF の改行でも読む', () => {
    const log = [
      testLine('✓', 'a.spec.ts', 't1', '1s', { line: 1 }),
      testLine('✓', 'a.spec.ts', 't2', '1s', { line: 2 }),
    ]
    expect(secondsBySpec(log.join('\r\n'))).toEqual({ 'a.spec.ts': 2 })
  })

  test('テストの行が無ければ空', () => {
    expect(secondsBySpec(ghLine('Running 0 tests'))).toEqual({})
    expect(secondsBySpec('')).toEqual({})
  })

  test('CI のログの形（複数のジョブ・BOM 付きの行が混ざる）から集計する', () => {
    const log = [
      "scope\tSet up job\t\uFEFF2026-12-23T16:51:01.1301575Z Current runner version: '2.338.2'",
      'scope\tRun node scripts/test-scope/run.ts --github\t2026-12-23T16:51:03.4869777Z 台 1: e2e/compare.spec.ts',
      'e2e (3)\te2e\t\uFEFF2026-12-23T16:53:00.0000000Z Running 3 tests using 2 workers',
      'e2e (3)\te2e\t2026-12-23T16:53:12.9885095Z   ✓  51 [compare] › e2e/compare.spec.ts:147:3 › 比較ページ › 曲を選ぶと，左に段の画像，右に楽譜が出る (1.5s)',
      'e2e (3)\te2e\t2026-12-23T16:53:14.4217258Z   ✓  52 [compare] › e2e/compare.spec.ts:169:3 › 比較ページ › 開いた直後は，左の最初の段が今の段になる (1.4s)',
      'e2e (5)\te2e\t2026-12-23T16:52:18.6104706Z   ✓    1 [app] › e2e/playback-score.spec.ts:117:3 › 基本の 2 段譜（basic-two-hands.musicxml） › 4/4 拍子 (4.2s)',
    ].join('\n')
    expect(secondsBySpec(log)).toEqual({ 'compare.spec.ts': 3, 'playback-score.spec.ts': 4 })
  })
})

describe('isAllE2eScope', () => {
  test('範囲のジョブが「e2e: すべて」を出した実行なら true', () => {
    const log = [
      "scope\tSet up job\t\uFEFF2026-12-23T16:51:01.1301575Z Current runner version: '2.338.2'",
      'scope\tRun node scripts/test-scope/run.ts --github\t2026-12-23T16:51:03.4763438Z e2e: すべて（原因: playwright.config.ts）',
    ].join('\n')
    expect(isAllE2eScope(log)).toBe(true)
  })

  test('ステップの最初の行（BOM 付き）でも見分ける', () => {
    expect(isAllE2eScope('scope\tRun\t\uFEFF2026-12-23T16:51:03.4763438Z e2e: すべて')).toBe(true)
  })

  test('一部のファイルだけを動かした実行なら false', () => {
    const log = [
      'scope\tRun\t2026-12-23T16:51:03.4763438Z e2e: e2e/a.spec.ts e2e/b.spec.ts',
      'scope\tRun\t2026-12-23T16:51:03.4869777Z 台 1: e2e/a.spec.ts',
    ].join('\n')
    expect(isAllE2eScope(log)).toBe(false)
  })

  test('空のログなら false', () => {
    expect(isAllE2eScope('')).toBe(false)
  })
})

describe('updateTable', () => {
  test('実行記録の値で書き直し，ファイル名の順に並べる', () => {
    const result = updateTable(
      { 'b.spec.ts': 10, 'a.spec.ts': 5 },
      { 'b.spec.ts': 12, 'a.spec.ts': 4 },
      ['b.spec.ts', 'a.spec.ts'],
    )
    expect(result).toEqual({ table: { 'a.spec.ts': 4, 'b.spec.ts': 12 }, kept: [], dropped: [] })
    expect(Object.keys(result.table)).toEqual(['a.spec.ts', 'b.spec.ts'])
  })

  test('実行記録に無く，今の e2e/ にあるファイルは前の値を残し，kept に挙げる', () => {
    const result = updateTable({ 'a.spec.ts': 5, 'c.spec.ts': 7 }, { 'a.spec.ts': 6 }, [
      'a.spec.ts',
      'c.spec.ts',
    ])
    expect(result.table).toEqual({ 'a.spec.ts': 6, 'c.spec.ts': 7 })
    expect(result.kept).toEqual(['c.spec.ts'])
    expect(result.dropped).toEqual([])
  })

  test('今の e2e/ に無いファイルは，表と記録のどちらにあっても外し，dropped に挙げる', () => {
    const result = updateTable(
      { 'a.spec.ts': 5, 'old.spec.ts': 9 },
      { 'a.spec.ts': 6, 'gone.spec.ts': 3 },
      ['a.spec.ts'],
    )
    expect(result.table).toEqual({ 'a.spec.ts': 6 })
    expect(result.dropped).toEqual(['gone.spec.ts', 'old.spec.ts'])
    expect(result.kept).toEqual([])
  })

  test('どちらの値も無いファイルは載せない（kept にも入れない）', () => {
    const result = updateTable({}, { 'a.spec.ts': 6 }, ['a.spec.ts', 'new.spec.ts'])
    expect(result.table).toEqual({ 'a.spec.ts': 6 })
    expect(result.kept).toEqual([])
  })

  test('記録に新しく現れたファイルを足す', () => {
    const result = updateTable({ 'a.spec.ts': 5 }, { 'a.spec.ts': 5, 'b.spec.ts': 2 }, [
      'a.spec.ts',
      'b.spec.ts',
    ])
    expect(result.table).toEqual({ 'a.spec.ts': 5, 'b.spec.ts': 2 })
  })

  test('kept・dropped もファイル名の順', () => {
    const result = updateTable(
      { 'z.spec.ts': 1, 'y.spec.ts': 1, 'q.spec.ts': 1, 'p.spec.ts': 1 },
      {},
      ['z.spec.ts', 'y.spec.ts'],
    )
    expect(result.kept).toEqual(['y.spec.ts', 'z.spec.ts'])
    expect(result.dropped).toEqual(['p.spec.ts', 'q.spec.ts'])
  })

  test('渡した表を書き換えない', () => {
    const current = { 'a.spec.ts': 5, 'old.spec.ts': 9 }
    updateTable(current, { 'a.spec.ts': 6 }, ['a.spec.ts'])
    expect(current).toEqual({ 'a.spec.ts': 5, 'old.spec.ts': 9 })
  })
})

describe('rewriteE2eSeconds', () => {
  const run = { runId: '12345678901', date: '2026-12-25' }
  const source = [
    '// 頭のコメント',
    '',
    '/** ほかの定数の説明 */',
    'export const OTHER = 1',
    '',
    '/**',
    ' * 古い説明',
    ' */',
    'export const E2E_SECONDS: Readonly<Record<string, number>> = {',
    "  'a.spec.ts': 1,",
    "  'b.spec.ts': 2,",
    '}',
    '',
    '/** 後ろの関数 */',
    'export function f(): number {',
    '  return E2E_SECONDS["a.spec.ts"] ?? 0',
    '}',
    '',
  ].join('\n')

  /** 書き直した後の E2E_SECONDS の表（空でない表のときだけ使う） */
  function tableOf(rewritten: string): string {
    const start = rewritten.indexOf('export const E2E_SECONDS')
    return rewritten.slice(start, rewritten.indexOf('\n}\n', start) + 2)
  }

  test('表を新しい値で，渡した順に書き直す', () => {
    const rewritten = rewriteE2eSeconds(source, { 'c.spec.ts': 30, 'a.spec.ts': 10 }, run)
    expect(tableOf(rewritten)).toBe(
      [
        'export const E2E_SECONDS: Readonly<Record<string, number>> = {',
        "  'c.spec.ts': 30,",
        "  'a.spec.ts': 10,",
        '}',
      ].join('\n'),
    )
  })

  test('説明のコメントに集計元の実行の ID と日付を書き，古い説明を消す', () => {
    const rewritten = rewriteE2eSeconds(source, { 'a.spec.ts': 10 }, run)
    expect(rewritten).toContain('2026-12-25')
    expect(rewritten).toContain('12345678901')
    expect(rewritten).not.toContain('古い説明')
  })

  test('表とその説明の外は変えない', () => {
    const rewritten = rewriteE2eSeconds(source, { 'a.spec.ts': 10 }, run)
    const head = source.slice(0, source.indexOf('/**\n * 古い説明'))
    const tail = source.slice(source.indexOf('\n}\n') + 3)
    expect(rewritten.startsWith(head)).toBe(true)
    expect(rewritten.endsWith(tail)).toBe(true)
    // ほかの定数の説明（/** … */）を表の説明と取り違えない
    expect(rewritten).toContain('/** ほかの定数の説明 */\nexport const OTHER = 1\n')
  })

  test('表が空なら {} を書く', () => {
    const rewritten = rewriteE2eSeconds(source, {}, run)
    expect(rewritten).toContain(
      'export const E2E_SECONDS: Readonly<Record<string, number>> = {}\n\n/** 後ろの関数 */',
    )
    expect(rewritten).not.toContain("'a.spec.ts': 1,")
  })

  test('ファイル名や ID に $ を含んでも，そのまま書く', () => {
    const rewritten = rewriteE2eSeconds(
      source,
      { "$&$1$'.spec.ts": 3 },
      { runId: '$`$$', date: '$&' },
    )
    expect(rewritten).toContain("  '$&$1$'.spec.ts': 3,")
    expect(rewritten).toContain('（$&，run $`$$）')
  })

  test('表とその説明が無ければ Error', () => {
    expect(() => rewriteE2eSeconds('export const OTHER = 1\n', {}, run)).toThrow(Error)
    // 説明のコメントの無い表も見つからない扱い
    const noComment =
      "export const E2E_SECONDS: Readonly<Record<string, number>> = {\n  'a.spec.ts': 1,\n}\n"
    expect(() => rewriteE2eSeconds(noComment, {}, run)).toThrow(Error)
  })

  test('書き直した結果を，もう一度同じ値で書き直しても変わらない', () => {
    const once = rewriteE2eSeconds(source, { 'a.spec.ts': 10, 'b.spec.ts': 20 }, run)
    expect(rewriteE2eSeconds(once, { 'a.spec.ts': 10, 'b.spec.ts': 20 }, run)).toBe(once)
  })

  test('今の shards.ts を今の表で書き直すと，説明の実行の ID・日付が同じなら中身が変わらない', () => {
    const shards = readFileSync(SHARDS_PATH, 'utf8')
    const match = /（(\d{4}-\d{2}-\d{2})，run (\d+)）/.exec(shards)
    expect(match).not.toBeNull()
    const [, date = '', runId = ''] = match ?? []
    expect(rewriteE2eSeconds(shards, E2E_SECONDS, { runId, date })).toBe(shards)
  })

  test.each([
    ['空の表', {}],
    ['いくつかのファイル', { 'a.spec.ts': 10, 'drive-sync-embedded.spec.ts': 5, 'z.spec.ts': 123 }],
  ])('結果が Prettier の整形どおりになる（%s）', async (_, table) => {
    const shards = readFileSync(SHARDS_PATH, 'utf8')
    const rewritten = rewriteE2eSeconds(shards, table, run)
    const options = (await resolveConfig(SHARDS_PATH)) ?? {}
    expect(await format(rewritten, { ...options, filepath: SHARDS_PATH })).toBe(rewritten)
  })
})
