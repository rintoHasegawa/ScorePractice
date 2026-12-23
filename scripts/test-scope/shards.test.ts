import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  E2E_SECONDS,
  MAX_SHARDS,
  SECONDS_PER_SHARD,
  fallbackSeconds,
  planShards,
} from './shards.ts'

/** 秒数の表からファイル名と見込みを作る */
function secondsFrom(table: Record<string, number>): (spec: string) => number {
  return (spec) => {
    const seconds = table[spec]
    if (seconds === undefined) throw new Error(`見込みがありません: ${spec}`)
    return seconds
  }
}

/** n 個のファイル名（a00.spec.ts …） */
function specNames(n: number): string[] {
  return Array.from({ length: n }, (_, i) => `f${String(i).padStart(2, '0')}.spec.ts`)
}

/** 台ごとの合計秒数 */
function shardSums(
  plan: ReturnType<typeof planShards>,
  secondsOf: (spec: string) => number,
): number[] {
  return plan.map((shard) => shard.specs.reduce((sum, spec) => sum + secondsOf(spec), 0))
}

describe('planShards', () => {
  test('ファイルが無ければ台を作らない', () => {
    expect(planShards([], () => 100)).toEqual([])
  })

  test('台の番号は 1 から順に振られる', () => {
    const plan = planShards(specNames(5), () => 180)
    expect(plan.map((shard) => shard.index)).toEqual([1, 2, 3, 4, 5])
  })

  test.each([
    ['合計が 180 秒以下なら 1 台', [60, 60, 60], 1],
    ['合計が 1 秒でも 1 台', [1], 1],
    ['合計が 181 秒なら 2 台', [100, 81], 2],
    ['合計が 360 秒なら 2 台', [120, 120, 120], 2],
    ['合計が 361 秒なら 3 台', [121, 120, 120], 3],
  ])('合計 180 秒ごとに 1 台（%s）', (_label, seconds, expected) => {
    const specs = specNames(seconds.length)
    const table = Object.fromEntries(specs.map((spec, i) => [spec, seconds[i] ?? 0]))
    expect(planShards(specs, secondsFrom(table))).toHaveLength(expected)
  })

  test('合計がどれだけ多くても最大 6 台', () => {
    expect(MAX_SHARDS).toBe(6)
    expect(planShards(specNames(30), () => 1000)).toHaveLength(6)
  })

  test('ファイルの数より多くの台は作らない（空の台を作らない）', () => {
    const plan = planShards(['a.spec.ts', 'b.spec.ts'], () => 1000)
    expect(plan).toHaveLength(2)
    for (const shard of plan) expect(shard.specs.length).toBeGreaterThan(0)
  })

  test('見込みが 0 秒ばかりでも 1 台は作る', () => {
    expect(planShards(['a.spec.ts', 'b.spec.ts'], () => 0)).toHaveLength(1)
  })

  test('すべてのファイルが漏れなく，重複なく，どこかの台に入る', () => {
    const specs = Object.keys(E2E_SECONDS)
    const plan = planShards(specs, secondsFrom({ ...E2E_SECONDS }))
    const assigned = plan.flatMap((shard) => shard.specs)
    expect(assigned).toHaveLength(specs.length)
    expect(new Set(assigned)).toEqual(new Set(specs))
  })

  test('各台のファイルは名前の順に並ぶ', () => {
    const specs = Object.keys(E2E_SECONDS)
    for (const shard of planShards(specs, secondsFrom({ ...E2E_SECONDS })))
      expect(shard.specs).toEqual([...shard.specs].sort())
  })

  test('長いファイルから順に，その時点で合計の最も短い台に入れる', () => {
    // 合計 540 秒 → 3 台．長い順に 200→台1，150→台2，100→台3，50→台3（100），40→台2（150）
    const table = {
      'a.spec.ts': 200,
      'b.spec.ts': 150,
      'c.spec.ts': 100,
      'd.spec.ts': 50,
      'e.spec.ts': 40,
    }
    const plan = planShards(
      ['e.spec.ts', 'd.spec.ts', 'c.spec.ts', 'b.spec.ts', 'a.spec.ts'],
      secondsFrom(table),
    )
    expect(plan).toEqual([
      { index: 1, specs: ['a.spec.ts'] },
      { index: 2, specs: ['b.spec.ts', 'e.spec.ts'] },
      { index: 3, specs: ['c.spec.ts', 'd.spec.ts'] },
    ])
  })

  test('名前の順に入れるより台ごとの偏りが小さい（実際の見込みの表で）', () => {
    const specs = Object.keys(E2E_SECONDS)
    const secondsOf = secondsFrom({ ...E2E_SECONDS })
    const sums = shardSums(planShards(specs, secondsOf), secondsOf)
    const total = sums.reduce((a, b) => a + b, 0)
    const longest = Math.max(...Object.values(E2E_SECONDS))
    // 最も長い台でも，平均にいちばん長いファイル 1 つ分を足した長さを超えない
    expect(Math.max(...sums)).toBeLessThanOrEqual(total / sums.length + longest)
    // 実際の表では，最長と最短の台の差がいちばん長いファイルより小さい
    expect(Math.max(...sums) - Math.min(...sums)).toBeLessThan(longest)
  })

  test('同じ秒数のファイルは，渡す順によらず同じ振り分けになる', () => {
    const specs = ['d.spec.ts', 'b.spec.ts', 'a.spec.ts', 'c.spec.ts', 'e.spec.ts', 'f.spec.ts']
    const secondsOf = () => 100
    const plan = planShards(specs, secondsOf)
    expect(planShards([...specs].reverse(), secondsOf)).toEqual(plan)
    expect(planShards([...specs].sort(), secondsOf)).toEqual(plan)
    // 600 秒 → 4 台．名前の順に a→1，b→2，c→3，d→4，e→1，f→2
    expect(plan).toEqual([
      { index: 1, specs: ['a.spec.ts', 'e.spec.ts'] },
      { index: 2, specs: ['b.spec.ts', 'f.spec.ts'] },
      { index: 3, specs: ['c.spec.ts'] },
      { index: 4, specs: ['d.spec.ts'] },
    ])
  })

  test('渡した配列を書き換えない', () => {
    const specs = ['b.spec.ts', 'a.spec.ts']
    planShards(specs, () => 10)
    expect(specs).toEqual(['b.spec.ts', 'a.spec.ts'])
  })

  test('1 台あたりの秒数は 180 秒', () => {
    expect(SECONDS_PER_SHARD).toBe(180)
  })
})

describe('fallbackSeconds', () => {
  test('テストの数 × 3 秒で見積もる', () => {
    const source = [
      "import { test } from '@playwright/test'",
      "test('一つ目', async () => {})",
      '  test(`二つ目`, async () => {})',
      "test.describe('まとまり', () => {",
      "  test('三つ目', async () => {})",
      '})',
    ].join('\n')
    expect(fallbackSeconds(source)).toBe(9)
  })

  test('テストが見つからなくても 3 秒（1 つ分）と見積もる', () => {
    expect(fallbackSeconds('')).toBe(3)
    expect(fallbackSeconds("import { test } from '@playwright/test'")).toBe(3)
  })

  test('test.describe や test.beforeEach はテストとして数えない', () => {
    const source = [
      "test.describe('まとまり', () => {",
      '  test.beforeEach(async () => {})',
      "  test('一つ目', async () => {})",
      '})',
    ].join('\n')
    expect(fallbackSeconds(source)).toBe(3)
  })
})

describe('E2E_SECONDS', () => {
  test('表のファイルはすべて e2e/ に実在する（消した・名前を変えたファイルが残っていない）', () => {
    const e2eDir = path.resolve(import.meta.dirname, '../../e2e')
    const missing = Object.keys(E2E_SECONDS).filter((spec) => !existsSync(path.join(e2eDir, spec)))
    expect(missing).toEqual([])
  })

  test('秒数はすべて正の数', () => {
    for (const seconds of Object.values(E2E_SECONDS)) expect(seconds).toBeGreaterThan(0)
  })
})
