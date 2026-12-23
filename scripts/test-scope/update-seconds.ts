// CI の e2e の実行記録から，ファイルごとの所要時間の見込み（shards.ts の E2E_SECONDS）を書き直す（集計の計算は seconds.ts）．
// 実行: npm run e2e:seconds（すべてのファイルを動かした直近の成功した ci の実行を探す）
//       npm run e2e:seconds -- <実行の ID>（実行を指定する）
// gh（GitHub CLI）でログインしておく．書き直した後は git diff で差分を確かめてコミットする．
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { isAllE2eScope, rewriteE2eSeconds, secondsBySpec, updateTable } from './seconds.ts'
import { E2E_SECONDS } from './shards.ts'

const rootDir = path.resolve(import.meta.dirname, '../..')
const shardsFile = path.join(import.meta.dirname, 'shards.ts')

/** 探す ci の実行の数（新しい順） */
const SEARCH_LIMIT = 30

/** gh の出力の上限（すべてのジョブのログは数 MB になる） */
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024

/** CI のワークフローのファイル名と，範囲を決めるジョブの名前（.github/workflows/ci.yml） */
const WORKFLOW = 'ci.yml'
const SCOPE_JOB = 'scope'

function gh(...args: string[]): string {
  return execFileSync('gh', args, { cwd: rootDir, encoding: 'utf8', maxBuffer: MAX_OUTPUT_BYTES })
}

/** gh の JSON の出力を読む（形は gh の --json の指定で決まるため，確かめずに受け取る） */
function ghJson<T>(...args: string[]): T {
  return JSON.parse(gh(...args)) as T
}

interface RunInfo {
  databaseId: number
  createdAt: string
  conclusion: string
}

/** 実行の範囲を決めるジョブのログ（ジョブが無ければ空） */
function scopeLogOf(runId: number): string {
  const { jobs } = ghJson<{ jobs: { name: string; databaseId: number }[] }>(
    'run',
    'view',
    String(runId),
    '--json',
    'jobs',
  )
  const scopeJob = jobs.find(({ name }) => name === SCOPE_JOB)
  return scopeJob === undefined
    ? ''
    : gh('run', 'view', '--job', String(scopeJob.databaseId), '--log')
}

/** すべてのファイルを動かした直近の成功した実行を探す */
function findLatestAllRun(): RunInfo {
  const runs = ghJson<RunInfo[]>(
    'run',
    'list',
    '--workflow',
    WORKFLOW,
    '--status',
    'success',
    '--limit',
    String(SEARCH_LIMIT),
    '--json',
    'databaseId,createdAt,conclusion',
  )
  for (const run of runs) {
    if (isAllE2eScope(scopeLogOf(run.databaseId))) return run
  }
  console.error(
    `直近 ${SEARCH_LIMIT} 回の成功した ${WORKFLOW} の実行に，e2e をすべてのファイルで動かしたものがありません．` +
      'Actions の画面から ci を手で起動するか，実行の ID を指定してください（npm run e2e:seconds -- <ID>）',
  )
  process.exit(1)
}

/** 指定した実行を読む．成功していない・一部のファイルだけを動かした実行なら，注意を出して続ける */
function viewRun(runId: number): RunInfo {
  const run = ghJson<RunInfo>(
    'run',
    'view',
    String(runId),
    '--json',
    'databaseId,createdAt,conclusion',
  )
  if (run.conclusion !== 'success')
    console.warn(
      `注意: run ${runId} は成功していません（${run.conclusion || '実行中'}）．失敗したテストの時間も数えます`,
    )
  if (!isAllE2eScope(scopeLogOf(runId)))
    console.warn(
      `注意: run ${runId} は e2e を一部のファイルだけで動かした実行です．動かなかったファイルは前の値を残します`,
    )
  return run
}

/** 日本時間の日付（YYYY-MM-DD） */
function japanDate(iso: string): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date(iso))
}

const arg = process.argv[2]
if (arg !== undefined && !/^\d+$/.test(arg)) {
  console.error('使い方: npm run e2e:seconds [-- <ci の実行の ID>]')
  process.exit(2)
}

const run = arg === undefined ? findLatestAllRun() : viewRun(Number(arg))
console.log(`集計元: run ${run.databaseId}（${run.createdAt}）`)

const measured = secondsBySpec(gh('run', 'view', String(run.databaseId), '--log'))
if (Object.keys(measured).length === 0) {
  console.error(`run ${run.databaseId} のログに e2e のテストの結果が見つかりません`)
  process.exit(1)
}

const specs = readdirSync(path.join(rootDir, 'e2e')).filter((name) => name.endsWith('.spec.ts'))
const { table, kept, dropped } = updateTable(E2E_SECONDS, measured, specs)

for (const [spec, seconds] of Object.entries(table)) {
  const before = E2E_SECONDS[spec]
  const note = kept.includes(spec) ? '（記録に無いため前の値のまま）' : ''
  console.log(`${spec}: ${before ?? '-'} → ${seconds}${note}`)
}
for (const spec of dropped) console.log(`${spec}: 今の e2e/ に無いため外す`)
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
console.log(`合計: ${sum(Object.values(E2E_SECONDS))} → ${sum(Object.values(table))} 秒`)

const source = readFileSync(shardsFile, 'utf8')
const rewritten = rewriteE2eSeconds(source, table, {
  runId: String(run.databaseId),
  date: japanDate(run.createdAt),
})
writeFileSync(shardsFile, rewritten)
console.log('scripts/test-scope/shards.ts を書き直しました（git diff で差分を確かめてください）')
