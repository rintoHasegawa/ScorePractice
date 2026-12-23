// 変更したファイルから，動かす必要のあるチェックと e2e のテストを選ぶ（計算だけ．git の呼び出しと実行は run.ts）．
// 迷ったら多めに動かす: 対応表に無いファイルが 1 つでも変わっていれば，e2e をすべて動かす．

/** 動かすチェックの範囲 */
export type TestScope = Readonly<{
  /** 型チェック・lint・整形の確認・単体テスト・ビルドを動かすか */
  check: boolean
  /** 動かす e2e のテスト（e2e/ からのパス）．all はすべて */
  e2e: 'all' | readonly string[]
  /** e2e をすべて動かすことにした原因のファイル（それ以外は空） */
  e2eAllCauses: readonly string[]
}>

/** src/ と e2e/ のファイルの一覧（リポジトリの直下からのパス → 中身） */
export type SourceFiles = ReadonlyMap<string, string>

/** 再生が関わる e2e */
const PLAYBACK_SPECS = [
  'chords',
  'folder-import',
  'hands',
  'library',
  'loop',
  'melody',
  'metronome',
  'piano-roll',
  'playback',
  'playing-techniques',
  'settings-persistence',
  'start-position',
  'tempo',
  'wake-lock',
] as const

/** 練習モードの e2e */
const PRACTICE_SPECS = [...PLAYBACK_SPECS, 'playback-score', 'practice-notation'] as const

/** 開発用の比較ページ（compare.html）の e2e．アプリ（index.html）とは別の入口で，別の開発サーバーで動かす */
const COMPARE_SPEC = 'compare'

/** 比較ページの e2e が使う自作の楽譜（samples/ と同じ形のフォルダ．ファイル名からは使うテストを引けない） */
const COMPARE_FIXTURE_DIR = 'src/test-fixtures/compare-samples/'

/**
 * パスの先頭 → 関係する e2e（e2e/<名前>.spec.ts）．上から順に見て，最初に合ったものを使う．
 * ここに無い src/ のファイル（App.tsx・features/library/ 等）は，すべての画面に関わるものとして扱う．
 */
const E2E_AREAS: readonly (readonly [prefix: string, specs: readonly string[]])[] = [
  // samples/ の読み込みは，ホーム画面の「samples から追加」も使う
  ['src/screens/compare/samples-client.', [COMPARE_SPEC, 'samples-import']],
  ['src/screens/compare/', [COMPARE_SPEC]],
  ['compare.html', [COMPARE_SPEC]],
  [
    'src/screens/home/',
    [
      'drive-sync',
      'drive-sync-embedded',
      'error-boundary',
      'folder-import',
      'library',
      'navigation',
      'samples-import',
      'settings-persistence',
      'smoke',
    ],
  ],
  ['src/features/drive-sync/', ['drive-sync', 'drive-sync-embedded']],
  [
    'src/features/pdf-view/',
    ['library', 'navigation', 'settings-persistence', 'spread', 'view-mode', 'wake-lock'],
  ],
  [
    'src/screens/score/ViewMode.',
    ['library', 'navigation', 'settings-persistence', 'spread', 'view-mode', 'wake-lock'],
  ],
  ['src/features/piano-roll/', ['melody', 'piano-roll', 'settings-persistence']],
  ['src/screens/score/PracticeRollPane.', ['melody', 'piano-roll', 'settings-persistence']],
  // 比較ページも，再生と楽譜の表示（段の改行の指定を含む）を使う
  ['src/features/playback/', [...PLAYBACK_SPECS, COMPARE_SPEC]],
  ['src/features/notation/', [...PRACTICE_SPECS, COMPARE_SPEC]],
  ['src/screens/score/Practice', PRACTICE_SPECS],
  ['src/features/wake-lock/', ['error-boundary', 'wake-lock']],
]

/** 対応表に出てくる e2e の名前（重複なし） */
export const MAPPED_SPECS: readonly string[] = [
  ...new Set(E2E_AREAS.flatMap(([, specs]) => specs)),
].sort()

/** アプリにもテストにも関わらないファイルか */
function isUnrelated(file: string): boolean {
  return (
    file.endsWith('.md') ||
    ['docs/', '.claude/', '.devcontainer/'].some((prefix) => file.startsWith(prefix)) ||
    ['.gitignore', '.gitattributes', '.github/dependabot.yml'].includes(file)
  )
}

/** チェック（lint・単体テスト等）は要るが，画面の動きには関わらないファイルか */
function isCheckOnly(file: string): boolean {
  return (
    /\.test\.tsx?$/.test(file) ||
    file.startsWith('scripts/omr/') ||
    /^scripts\/[^/]+\.py$/.test(file) ||
    ['.oxlintrc.json', '.prettierrc.json', '.prettierignore'].includes(file) ||
    // ci.yml 以外のワークフロー（公開等）は，PR のチェックの動きに関わらない
    (file.startsWith('.github/workflows/') && file !== '.github/workflows/ci.yml')
  )
}

/** 対応表から，ファイルに関係する e2e を引く（表に無ければ null） */
function areaSpecsOf(file: string): readonly string[] | null {
  return E2E_AREAS.find(([prefix]) => file.startsWith(prefix))?.[1] ?? null
}

/** import 元の相対パスを，リポジトリの直下からのパスにする */
function resolveImport(fromFile: string, specifier: string): string {
  return new URL(specifier, `file:///${fromFile}`).pathname.slice(1)
}

/**
 * ファイル → それを import しているファイル（単体テストは除く）の対応を作る．
 * 型だけの import（import type）は，実行時の動きが変わらず，型チェックで確かめられるため，たどらない．
 */
function importersOf(sources: SourceFiles): Map<string, string[]> {
  const importers = new Map<string, string[]>()
  for (const [file, content] of sources) {
    if (/\.test\.tsx?$/.test(file)) continue
    const runtimeContent = content.replaceAll(/\bimport type\b[^'"]*['"][^'"]+['"]/g, '')
    for (const match of runtimeContent.matchAll(
      /(?:\bfrom|\bimport)\s*\(?\s*['"](\.[^'"]+)['"]/g,
    )) {
      const target = resolveImport(file, match[1])
      importers.set(target, [...(importers.get(target) ?? []), file])
    }
  }
  return importers
}

/**
 * src/domain/ のファイルに関係する e2e を，それを（間接的にでも）使う画面・機能から求める．
 * 対応表に無いファイルから使われている，またはどこからも使われていなければ null（すべて動かす）．
 */
function domainSpecsOf(
  file: string,
  importers: ReadonlyMap<string, string[]>,
): readonly string[] | null {
  const specs = new Set<string>()
  const visited = new Set([file])
  const queue = [file]
  let reachedArea = false
  for (let current = queue.pop(); current !== undefined; current = queue.pop()) {
    for (const importer of importers.get(current) ?? []) {
      if (visited.has(importer)) continue
      visited.add(importer)
      if (importer.startsWith('src/domain/')) {
        queue.push(importer)
        continue
      }
      const areaSpecs = areaSpecsOf(importer)
      if (areaSpecs === null) return null
      reachedArea = true
      for (const spec of areaSpecs) specs.add(spec)
    }
  }
  return reachedArea ? [...specs] : null
}

/** e2e の共通部分を（間接的にでも）使うテストのファイル名．どのテストからも使われていなければ null */
function helperSpecsOf(
  files: readonly string[],
  importers: ReadonlyMap<string, string[]>,
): readonly string[] | null {
  const visited = new Set(files)
  const queue = [...files]
  for (let current = queue.pop(); current !== undefined; current = queue.pop()) {
    for (const importer of importers.get(current) ?? []) {
      if (visited.has(importer)) continue
      visited.add(importer)
      queue.push(importer)
    }
  }
  const specs = [...visited].filter((file) => file.endsWith('.spec.ts'))
  return specs.length > 0 ? specs.map((file) => file.slice('e2e/'.length)) : null
}

/**
 * テスト用の楽譜を使うテストのファイル名．名前（拡張子を除く）が書かれているファイルから求める．
 * 比較ページの楽譜のフォルダの中は，比較ページの e2e が使う
 */
function fixtureSpecsOf(
  file: string,
  sources: SourceFiles,
  importers: ReadonlyMap<string, string[]>,
): readonly string[] | null {
  if (file.startsWith(COMPARE_FIXTURE_DIR)) return [`${COMPARE_SPEC}.spec.ts`]
  const stem = file.slice(file.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '')
  const users = [...sources]
    .filter(([source, content]) => source.startsWith('e2e/') && content.includes(stem))
    .map(([source]) => source)
  return helperSpecsOf(users, importers)
}

/**
 * 変更したファイルから，動かす範囲を決める．
 * allSpecs は e2e/ にあるテストのファイル名の一覧．対応表に載っていないテスト（足したばかりのもの等）は，
 * 漏れないよう，画面に関わる変更があれば必ず動かす．
 */
export function selectTestScope(
  changedFiles: readonly string[],
  sources: SourceFiles,
  allSpecs: readonly string[],
): TestScope {
  const related = changedFiles.filter((file) => !isUnrelated(file))
  const importers = importersOf(sources)
  const selected = new Set<string>()
  const causes: string[] = []
  let touchesApp = false
  for (const file of related) {
    if (isCheckOnly(file)) continue
    const specFile = /^e2e\/([^/]+\.spec\.ts)$/.exec(file)?.[1]
    if (specFile !== undefined) {
      // 消したテストは動かせないので飛ばす
      if (allSpecs.includes(specFile)) selected.add(specFile)
      continue
    }
    if (file.startsWith('e2e/helpers/') || file.startsWith('src/test-fixtures/')) {
      const users = file.startsWith('e2e/')
        ? helperSpecsOf([file], importers)
        : fixtureSpecsOf(file, sources, importers)
      if (users === null) causes.push(file)
      else for (const spec of users) selected.add(spec)
      continue
    }
    const specs = file.startsWith('src/domain/')
      ? domainSpecsOf(file, importers)
      : areaSpecsOf(file)
    if (specs === null) {
      causes.push(file)
      continue
    }
    // 比較ページだけに関わる変更は，アプリの画面（対応表に無い e2e が確かめうるもの）には関わらない
    if (specs.some((spec) => spec !== COMPARE_SPEC)) touchesApp = true
    for (const spec of specs) selected.add(`${spec}.spec.ts`)
  }
  if (causes.length > 0) return { check: true, e2e: 'all', e2eAllCauses: causes }
  if (touchesApp) {
    for (const spec of allSpecs) {
      if (!MAPPED_SPECS.includes(spec.replace(/\.spec\.ts$/, ''))) selected.add(spec)
    }
  }
  return {
    check: related.length > 0,
    e2e: allSpecs.filter((spec) => selected.has(spec)),
    e2eAllCauses: [],
  }
}
