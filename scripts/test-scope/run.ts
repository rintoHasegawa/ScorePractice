// 変更したファイルに関係するチェックだけを動かす（どれを動かすかは select.ts が決める）．
// 実行: npm run check:changed / npm run e2e:changed（ローカル），--github（CI の範囲を決めるジョブ．--github --all ですべて）
// 比べる相手は環境変数 TEST_BASE（既定は origin/main）．分かれた所からの変更に，未コミットの変更と新しいファイルを加える．
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { selectTestScope } from './select.ts'
import type { SourceFiles, TestScope } from './select.ts'
import { E2E_SECONDS, fallbackSeconds, planShards } from './shards.ts'

const rootDir = path.resolve(import.meta.dirname, '../..')

/** git を実行し，NUL 区切りの出力をファイル名の一覧にする（日本語のファイル名もそのまま受け取る） */
function gitFiles(...args: string[]): string[] {
  return execFileSync('git', args, { cwd: rootDir, encoding: 'utf8' }).split('\0').filter(Boolean)
}

/** 分かれた所から今の作業フォルダまでに変わったファイル（消したもの・未コミットのものを含む） */
function changedFiles(base: string): string[] {
  const mergeBase = execFileSync('git', ['merge-base', base, 'HEAD'], {
    cwd: rootDir,
    encoding: 'utf8',
  }).trim()
  return [
    ...new Set([
      // 名前の変更は「消した＋足した」として扱い，元の場所に関係するテストも拾う
      ...gitFiles('diff', '--name-only', '--no-renames', '-z', mergeBase),
      ...gitFiles('ls-files', '--others', '--exclude-standard', '-z'),
    ]),
  ]
}

function readSources(): SourceFiles {
  return new Map(
    ['src', 'e2e'].flatMap((dir) =>
      readdirSync(path.join(rootDir, dir), { recursive: true, encoding: 'utf8' })
        .filter((name) => /\.tsx?$/.test(name))
        .map((name): [string, string] => [
          `${dir}/${name.replaceAll(path.sep, '/')}`,
          readFileSync(path.join(rootDir, dir, name), 'utf8'),
        ]),
    ),
  )
}

function describeE2e({ e2e, e2eAllCauses }: TestScope): string {
  if (e2e === 'all') return `すべて（原因: ${e2eAllCauses.join('，')}）`
  return e2e.length === 0 ? '省略' : e2e.join(' ')
}

/** npm のコマンドを実行し，失敗したらその終了コードで終わる */
function runNpm(args: readonly string[]): void {
  const { status } = spawnSync('npm', args, {
    cwd: rootDir,
    stdio: 'inherit',
    // Windows の npm は .cmd のため，シェルを通さないと起動できない
    shell: process.platform === 'win32',
  })
  if (status !== 0) process.exit(status ?? 1)
}

const mode = process.argv[2]
if (mode !== '--check' && mode !== '--e2e' && mode !== '--github') {
  console.error('使い方: node scripts/test-scope/run.ts --check | --e2e | --github')
  process.exit(2)
}

/** すべてのチェックを動かすか（CI を手で起動したとき．変更を見ない） */
const isAll = mode === '--github' && process.argv[3] === '--all'

const base = process.env.TEST_BASE ?? 'origin/main'
const allSpecs = readdirSync(path.join(rootDir, 'e2e'))
  .filter((name) => name.endsWith('.spec.ts'))
  .sort()
const sources = readSources()
const scope: TestScope = isAll
  ? { check: true, e2e: 'all', e2eAllCauses: ['手で起動した'] }
  : selectTestScope(changedFiles(base), sources, allSpecs)

console.log(`比べる相手: ${isAll ? 'なし（すべて）' : base}`)
console.log(`型・lint・整形・単体テスト: ${scope.check ? '実行' : '省略'}`)
console.log(`e2e: ${describeE2e(scope)}`)

if (mode === '--check' && scope.check) runNpm(['run', 'check'])
if (mode === '--e2e' && scope.e2e.length > 0) {
  const specs = scope.e2e === 'all' ? [] : scope.e2e.map((spec) => `e2e/${spec}`)
  runNpm(['run', 'e2e', '--', ...specs])
}
if (mode === '--github') {
  const specs = scope.e2e === 'all' ? allSpecs : scope.e2e
  // ファイルごとの所要時間の見込みから，台の数と各台のファイルを決める（shards.ts）
  const shards = planShards(
    specs,
    (spec) => E2E_SECONDS[spec] ?? fallbackSeconds(sources.get(`e2e/${spec}`) ?? ''),
  ).map(({ index, specs: shardSpecs }) => ({
    index,
    specs: shardSpecs.map((spec) => `e2e/${spec}`).join(' '),
  }))
  for (const shard of shards) console.log(`台 ${shard.index}: ${shard.specs}`)
  const outputs = {
    check: String(scope.check),
    e2e: String(shards.length > 0),
    shards: JSON.stringify(shards),
  }
  const lines = Object.entries(outputs).map(([key, value]) => `${key}=${value}\n`)
  const outputFile = process.env.GITHUB_OUTPUT
  if (outputFile === undefined) console.log(lines.join(''))
  else appendFileSync(outputFile, lines.join(''))
}
