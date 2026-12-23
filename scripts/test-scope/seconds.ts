// CI の e2e の実行記録（gh run view --log の出力）から，ファイルごとの所要時間を集計し，
// shards.ts の見込みの表（E2E_SECONDS）を書き直す（計算だけ．gh の呼び出しとファイルの読み書きは update-seconds.ts）．

/** list reporter が出す，テスト 1 回分の結果 */
export interface TestAttempt {
  /** テストを見分ける名前（プロジェクト・場所・題名．やり直しの番号は含めない） */
  key: string
  /** e2e/ からのファイル名 */
  spec: string
  /** やり直しの番号（最初の実行は 0） */
  retry: number
  /** かかった時間（ミリ秒） */
  durationMs: number
}

/** 時間の単位ごとのミリ秒（Playwright の msToString が出す単位） */
const UNIT_MS: Readonly<Record<string, number>> = {
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
}

/** 端末の色付けなどのエスケープ（ESC [ … 文字）．制御文字を正規表現に直接書かないよう，文字コードから作る */
const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, 'g')

/** gh run view --log の行の頭（ジョブ名 TAB ステップ名 TAB） */
const GH_LOG_PREFIX = /^[^\t]*\t[^\t]*\t/

/** Actions のログの行の頭の時刻（ステップの最初の行には BOM が付く） */
const LOG_TIMESTAMP = /^\uFEFF?\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z ?/

/**
 * list reporter の，終わったテストの行（例: `  ✓  12 [app] › e2e/a.spec.ts:10:5 › 題名 (retry #1) (1.2s)`）．
 * 印は成功が ✓，失敗が ✘（UTF-8 を出せない端末では ok・x）．飛ばしたテスト（-）は時間が無いため数えない
 */
const TEST_LINE =
  /^\s*(?:✓|✘|ok|x)\s+\d+\s+(?:\[([^\]]+)\] › )?(.+?\.spec\.ts):(\d+):(\d+) › (.*?)(?: \(retry #(\d+)\))? \((\d+(?:\.\d+)?)(ms|s|m|h|d)\)\s*$/

/** 結果の行のファイルの場所の頭（playwright.config.ts の testDir） */
const E2E_DIR_PREFIX = 'e2e/'

/** ログの 1 行から，gh の行の頭・時刻・エスケープを除いた中身を取り出す */
export function stripLogLine(line: string): string {
  return line.replace(GH_LOG_PREFIX, '').replace(ANSI_ESCAPE, '').replace(LOG_TIMESTAMP, '')
}

/** ログの 1 行が終わったテストの行なら，その結果を返す．そうでなければ null */
export function parseTestLine(line: string): TestAttempt | null {
  const match = TEST_LINE.exec(stripLogLine(line))
  if (match === null) return null
  const [, project = '', file = '', lineNo, column, title = '', retry, amount, unit = ''] = match
  const unitMs = UNIT_MS[unit]
  if (unitMs === undefined) return null
  const spec = file.startsWith(E2E_DIR_PREFIX) ? file.slice(E2E_DIR_PREFIX.length) : file
  return {
    key: `[${project}] ${file}:${lineNo}:${column} › ${title}`,
    spec,
    retry: retry === undefined ? 0 : Number(retry),
    durationMs: Number(amount) * unitMs,
  }
}

/**
 * ログから，ファイルごとの所要時間（秒．テストごとの時間の和を整数に丸める．1 秒未満は 1 秒）を集計する．
 * やり直したテストは最後の回（番号の最も大きい回）だけを数える．やり直しは揺れたときだけ起きるため，
 * 失敗した回（時間切れで長くなりやすい）を足すと，ふだんの所要時間より長く見込んでしまう．
 * 最後の回も失敗したテストも，その回の時間で数える（呼び出し側で成功した実行を選ぶ）
 */
export function secondsBySpec(log: string): Record<string, number> {
  const lastAttempts = new Map<string, TestAttempt>()
  for (const line of log.split(/\r?\n/)) {
    const attempt = parseTestLine(line)
    if (attempt === null) continue
    const previous = lastAttempts.get(attempt.key)
    if (previous === undefined || attempt.retry >= previous.retry)
      lastAttempts.set(attempt.key, attempt)
  }
  const totalMs = new Map<string, number>()
  for (const { spec, durationMs } of lastAttempts.values())
    totalMs.set(spec, (totalMs.get(spec) ?? 0) + durationMs)
  return Object.fromEntries(
    [...totalMs].map(([spec, ms]) => [spec, Math.max(1, Math.round(ms / 1000))]),
  )
}

/** CI の範囲を決めるジョブ（scope）のログから，e2e をすべてのファイルで動かした実行かを判定する（run.ts の出力を見る） */
export function isAllE2eScope(scopeLog: string): boolean {
  return scopeLog.split(/\r?\n/).some((line) => stripLogLine(line).startsWith('e2e: すべて'))
}

/** 見込みの表の書き直しの結果 */
export interface TableUpdate {
  /** 新しい表（ファイル名の順） */
  table: Record<string, number>
  /** 実行記録に無く，前の値を残したファイル */
  kept: string[]
  /** 今の e2e/ に無いため，表から外したファイル */
  dropped: string[]
}

/**
 * 実行記録の値で表を書き直す．今の e2e/ にあるファイルだけを載せ，実行記録に無いファイルは前の値を残す
 * （記録の後に足したファイルや，一部だけを動かした実行のときに，手で入れた値や前の集計を失わないため）．
 * どちらにも無いファイルは載せない（shards.ts の fallbackSeconds で見積もる）
 * @param current 今の表
 * @param measured 実行記録から集計した値（secondsBySpec）
 * @param specs 今の e2e/ のファイル名
 */
export function updateTable(
  current: Readonly<Record<string, number>>,
  measured: Readonly<Record<string, number>>,
  specs: readonly string[],
): TableUpdate {
  const specSet = new Set(specs)
  const table: Record<string, number> = {}
  const kept: string[] = []
  for (const spec of [...specSet].sort()) {
    const measuredSeconds = measured[spec]
    const currentSeconds = current[spec]
    if (measuredSeconds !== undefined) table[spec] = measuredSeconds
    else if (currentSeconds !== undefined) {
      table[spec] = currentSeconds
      kept.push(spec)
    }
  }
  const dropped = [...new Set([...Object.keys(current), ...Object.keys(measured)])]
    .filter((spec) => !specSet.has(spec))
    .sort()
  return { table, kept, dropped }
}

/** 集計元の実行 */
export interface SourceRun {
  /** Actions の実行の ID */
  runId: string
  /** 実行した日（YYYY-MM-DD） */
  date: string
}

/** shards.ts の，E2E_SECONDS の説明のコメントと表の部分 */
const E2E_SECONDS_BLOCK =
  /\/\*\*(?:(?!\*\/)[\s\S])*\*\/\nexport const E2E_SECONDS: Readonly<Record<string, number>> = \{[^}]*\}\n/

/**
 * shards.ts の中身の E2E_SECONDS（説明のコメントと表）を書き直す．ほかの部分は変えない．
 * 表は Prettier の整形どおり（1 行に 1 ファイル，シングルクォート，末尾のカンマ）に書く
 * @param source shards.ts の中身
 * @param table 新しい表（この順に書く）
 * @param run 集計元の実行（コメントに書く）
 */
export function rewriteE2eSeconds(
  source: string,
  table: Readonly<Record<string, number>>,
  run: SourceRun,
): string {
  if (!E2E_SECONDS_BLOCK.test(source))
    throw new Error('shards.ts に E2E_SECONDS の説明のコメントと表が見つかりません')
  const entries = Object.entries(table)
  const body =
    entries.length === 0
      ? '{}'
      : `{\n${entries.map(([spec, seconds]) => `  '${spec}': ${seconds},`).join('\n')}\n}`
  const block = [
    '/**',
    ' * ファイルごとの所要時間の見込み（秒．1 つずつ順に動かしたときの合計）．',
    ` * CI のすべてのファイルを動かした実行（${run.date}，run ${run.runId}）のログから，npm run e2e:seconds で集計した値．`,
    ' * テストごとの時間の和のため，台の中で 2 つずつ同時に動かした実行からでも，1 つずつ順に動かしたときの合計の見込みになる',
    ' * （同時に動かすと 1 つずつより少し遅くなる分，やや長めに出る）．実行記録に無いファイルは前の値を残す．',
    ' * テストの足し引きや速さの見直しでずれるが，振り分けの目安にしか使わないため，大きく変わったときに集計し直す',
    ' * （ずれても合否には関わらず，台ごとの時間が偏るだけ）．',
    ' * ここに無いファイルは fallbackSeconds（テストの数から見積もる）を使う',
    ' */',
    `export const E2E_SECONDS: Readonly<Record<string, number>> = ${body}`,
    '',
  ].join('\n')
  // 置き換え先の文字列の $ を特別扱いさせないため，関数で返す
  return source.replace(E2E_SECONDS_BLOCK, () => block)
}
