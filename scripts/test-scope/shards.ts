// CI で e2e を複数の台（シャード）に分けるときの，台の数と，各台で動かすファイルを決める（計算だけ．呼び出しは run.ts）．
// Playwright の --shard はテストの数で均等に分けるため，再生を最後まで待つ遅いテストが集まった台だけが長くなる．
// ここではファイルごとの所要時間の見込みから，台ごとの合計がそろうようにファイルを振り分ける．

/**
 * ファイルごとの所要時間の見込み（秒．1 つずつ順に動かしたときの合計）．
 * CI の全体実行（2026-12，run 51350975016）のログから集計した値（playback・hands・tempo・piano-roll・start-position は，
 * 再生を速くした後の手元の計測で縮んだ分を引いた見込み）．テストの足し引きや速さの見直しでずれるが，
 * 振り分けの目安にしか使わないため，大きく変わったときだけ直す（ずれても合否には関わらず，台ごとの時間が偏るだけ）．
 * ここに無いファイルは fallbackSeconds（テストの数から見積もる）を使う
 */
export const E2E_SECONDS: Readonly<Record<string, number>> = {
  'chords.spec.ts': 92,
  'compare.spec.ts': 7,
  'drive-sync-embedded.spec.ts': 3,
  'drive-sync.spec.ts': 21,
  'error-boundary.spec.ts': 5,
  'folder-import.spec.ts': 11,
  'hands.spec.ts': 26,
  'library.spec.ts': 48,
  'loop.spec.ts': 66,
  'melody.spec.ts': 102,
  'metronome.spec.ts': 95,
  'navigation.spec.ts': 10,
  'piano-roll.spec.ts': 112,
  'playback-score.spec.ts': 52,
  'playback.spec.ts': 88,
  'playing-techniques.spec.ts': 40,
  'practice-notation.spec.ts': 38,
  'samples-import.spec.ts': 2,
  'settings-persistence.spec.ts': 43,
  'smoke.spec.ts': 1,
  'spread.spec.ts': 51,
  'start-position.spec.ts': 50,
  'tempo.spec.ts': 63,
  'view-mode.spec.ts': 35,
  'wake-lock.spec.ts': 21,
}

/** 見込みの無いファイルの，テスト 1 つあたりの秒数（再生を待つテストを含みうるため，全体の平均（約 2 秒）より多めにする） */
const FALLBACK_SECONDS_PER_TEST = 3

/** 1 台に受け持たせる見込みの秒数（1 つずつ順に動かしたときの合計）．台の中では 2 つずつ同時に動かすため，実時間はおよそ半分 */
export const SECONDS_PER_SHARD = 180

/** 台の数の上限 */
export const MAX_SHARDS = 6

/** 1 台が受け持つファイル */
export type ShardPlan = Readonly<{
  /** 台の番号（1 始まり） */
  index: number
  /** e2e/ からのファイル名 */
  specs: readonly string[]
}>

/** テストのファイルの中身から，テストの数を数えて所要時間を見積もる（見込みの表に無いファイル用） */
export function fallbackSeconds(source: string): number {
  const count = source.match(/^\s*test\(/gm)?.length ?? 1
  return Math.max(1, count) * FALLBACK_SECONDS_PER_TEST
}

/**
 * 動かすファイルを台に振り分ける．台の数は見込みの合計から決め（SECONDS_PER_SHARD ごとに 1 台，最大 MAX_SHARDS 台），
 * 見込みの長いファイルから順に，その時点で合計の最も短い台に入れる．空の台は作らない
 * @param specs 動かすファイル（e2e/ からのファイル名）
 * @param secondsOf ファイルの見込みの秒数
 */
export function planShards(
  specs: readonly string[],
  secondsOf: (spec: string) => number,
): ShardPlan[] {
  if (specs.length === 0) return []
  const weighted = specs
    .map((spec) => ({ spec, seconds: secondsOf(spec) }))
    // 同じ秒数ならファイル名の順にして，実行のたびに同じ振り分けにする
    .sort((a, b) => b.seconds - a.seconds || a.spec.localeCompare(b.spec))
  const total = weighted.reduce((sum, { seconds }) => sum + seconds, 0)
  const shardTotal = Math.min(
    MAX_SHARDS,
    specs.length,
    Math.max(1, Math.ceil(total / SECONDS_PER_SHARD)),
  )
  const shards = Array.from({ length: shardTotal }, () => ({ seconds: 0, specs: [] as string[] }))
  for (const { spec, seconds } of weighted) {
    let lightest = shards[0]
    for (const shard of shards)
      if (lightest === undefined || shard.seconds < lightest.seconds) lightest = shard
    if (lightest === undefined) throw new Error('振り分け先の台がありません')
    lightest.seconds += seconds
    lightest.specs.push(spec)
  }
  return shards.map((shard, index) => ({ index: index + 1, specs: [...shard.specs].sort() }))
}
