// 開発用の比較ページ（compare.html）で使う計算．PDF から切り出した小節の画像（scripts/omr/crop-bars.py の出力）と，
// 変換した MusicXML の小節を突き合わせる．小節番号は MusicXML の小節の通し番号（1 始まり．musicxml-tool.py と同じ）で持つ．
import type { PlaybackScore } from './playback-score.ts'

/** 開発サーバーが返す samples/ の一覧（vite.config.ts の samplesServer） */
export interface SamplesIndex {
  /** samples/ 直下の PDF のファイル名 */
  pdfs: string[]
  /** 変換した MusicXML の，samples/ からの相対パス（例: claude/Prema.mxl） */
  scores: string[]
  /** samples/work/ の作業フォルダ */
  works: WorkFolder[]
}

/** samples/work/ の作業フォルダ 1 つ */
export interface WorkFolder {
  /** フォルダの名前（例: Prema） */
  name: string
  /** crops/index.txt があるか（crop-bars.py を実行済みか） */
  hasCropIndex: boolean
  /** crops/bars/ の画像のファイル名 */
  barImages: string[]
}

/** 切り出した小節の画像 1 枚（bars/n<通し番号>-p<ページ>-s<段>-b<段の中の順>.png） */
export interface BarImage {
  fileName: string
  /** crop-bars.py の通し番号（1 始まり．楽譜の小節番号とずれることがある） */
  imageNumber: number
  page: number
  system: number
  /** 段の中での順（1 始まり） */
  barInSystem: number
}

/** crops/index.txt の 1 行（段 1 つ） */
export type CropSystem =
  | {
      kind: 'bars'
      /** 段の画像（crops/ からの相対パス．例: systems/p1-s1.png） */
      systemImage: string
      /** この段の小節の画像の通し番号の範囲（両端を含む） */
      firstImageNumber: number
      lastImageNumber: number
    }
  | {
      kind: 'tiles'
      systemImage: string
      /** 小節線が見つからず，横に分けた画像（crops/ からの相対パス） */
      tileImages: string[]
    }

/** ずらし量の指定 1 つ．fromBar 以降の小節（次の指定の手前まで）に効く */
export interface BarOffset {
  /** この小節（1 始まり）から効く */
  fromBar: number
  /** 画像の通し番号 = 小節番号 + offset */
  offset: number
}

/** 曲ごとに保存する比較の状態 */
export interface CompareState {
  /** ずらし量の指定（fromBar の昇順．同じ fromBar は 1 つだけ） */
  offsets: BarOffset[]
  /** 小節ごとのメモ（キーは小節番号．空のメモは持たない） */
  notes: Record<number, string>
  /** 手で選んだ作業フォルダの名前．null なら名前で自動で対応付ける */
  workName: string | null
  /** 手で選んだ PDF のファイル名．null なら名前で自動で対応付ける */
  pdfName: string | null
}

/** 何も設定していない比較の状態 */
export const EMPTY_COMPARE_STATE: CompareState = {
  offsets: [],
  notes: {},
  workName: null,
  pdfName: null,
}

/** 小節の画像のファイル名の形（crop-bars.py の bar_name） */
const BAR_IMAGE_PATTERN = /^n(\d+)-p(\d+)-s(\d+)-b(\d+)\.png$/
/** index.txt の小節の画像がある段の行 */
const BARS_LINE_PATTERN = /^(systems\/\S+\.png)\s+小節の画像 \d+ 枚（通し番号 (\d+)〜(\d+)）$/
/** index.txt の小節線が見つからない段の行 */
const TILES_LINE_PATTERN =
  /^(systems\/\S+\.png)\s+小節線が見つからない（(bars\/\S+?)-t1〜t(\d+)\.png/

/** 小節番号として正しいか（1 以上の整数） */
function assertBar(bar: number): void {
  if (!Number.isInteger(bar) || bar < 1) {
    throw new Error(`小節番号が不正です: ${bar}`)
  }
}

/** 小節の画像のファイル名を読む．形が違うファイル（横に分けた画像等）は null */
export function parseBarImageName(fileName: string): BarImage | null {
  const match = BAR_IMAGE_PATTERN.exec(fileName)
  if (match === null) return null
  return {
    fileName,
    imageNumber: Number(match[1]),
    page: Number(match[2]),
    system: Number(match[3]),
    barInSystem: Number(match[4]),
  }
}

/** 小節の画像のファイル名の一覧から，通し番号ごとの画像を引けるようにする（形が違うファイルは除く） */
export function barImagesByNumber(fileNames: readonly string[]): Map<number, BarImage> {
  const images = new Map<number, BarImage>()
  for (const fileName of fileNames) {
    const image = parseBarImageName(fileName)
    if (image !== null) images.set(image.imageNumber, image)
  }
  return images
}

/** crops/index.txt を段ごとに読む．読めない行は飛ばす */
export function parseCropIndex(text: string): CropSystem[] {
  const systems: CropSystem[] = []
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    const bars = BARS_LINE_PATTERN.exec(line)
    if (bars !== null) {
      systems.push({
        kind: 'bars',
        systemImage: bars[1],
        firstImageNumber: Number(bars[2]),
        lastImageNumber: Number(bars[3]),
      })
      continue
    }
    const tiles = TILES_LINE_PATTERN.exec(line)
    if (tiles !== null) {
      const tileCount = Number(tiles[3])
      systems.push({
        kind: 'tiles',
        systemImage: tiles[1],
        tileImages: Array.from(
          { length: tileCount },
          (_, index) => `${tiles[2]}-t${index + 1}.png`,
        ),
      })
    }
  }
  return systems
}

/** ずらし量の指定から，ある小節に効くずらし量を求める（指定が無ければ 0） */
export function offsetAt(offsets: readonly BarOffset[], bar: number): number {
  assertBar(bar)
  let offset = 0
  for (const entry of offsets) {
    if (entry.fromBar > bar) break
    offset = entry.offset
  }
  return offset
}

/** 小節番号とずらし量の指定から，見せる画像の通し番号を求める */
export function imageNumberForBar(offsets: readonly BarOffset[], bar: number): number {
  return bar + offsetAt(offsets, bar)
}

/**
 * fromBar 以降のずらし量を offset にした指定を作る（後ろの指定はそのまま残す）．
 * 前の指定と同じずらし量になる指定は，意味が無いため除く（offsets は fromBar の昇順であること）．
 */
export function withOffsetFrom(
  offsets: readonly BarOffset[],
  fromBar: number,
  offset: number,
): BarOffset[] {
  assertBar(fromBar)
  if (!Number.isInteger(offset)) throw new Error(`ずらし量が不正です: ${offset}`)
  const merged = [...offsets.filter((entry) => entry.fromBar !== fromBar), { fromBar, offset }]
  merged.sort((a, b) => a.fromBar - b.fromBar)
  return withoutRedundantOffsets(merged)
}

/** fromBar の指定を除いた指定を作る */
export function withoutOffsetFrom(offsets: readonly BarOffset[], fromBar: number): BarOffset[] {
  // 除いた結果，前と同じずらし量になった指定も除く
  return withoutRedundantOffsets(offsets.filter((entry) => entry.fromBar !== fromBar))
}

/** fromBar の昇順に並んだ指定から，前の指定と同じずらし量になる（意味の無い）指定を除く */
function withoutRedundantOffsets(sorted: readonly BarOffset[]): BarOffset[] {
  const result: BarOffset[] = []
  let previousOffset = 0
  for (const entry of sorted) {
    if (entry.offset === previousOffset) continue
    result.push(entry)
    previousOffset = entry.offset
  }
  return result
}

/** 小節のメモを書き換えた notes を作る（空白だけのメモは消す） */
export function withNote(
  notes: Readonly<Record<number, string>>,
  bar: number,
  text: string,
): Record<number, string> {
  assertBar(bar)
  const next = { ...notes }
  if (text.trim() === '') {
    delete next[bar]
  } else {
    next[bar] = text
  }
  return next
}

/**
 * 見つけた誤りを，Claude に直しを頼める文面にする．
 * 1 行目に楽譜のファイル（samples/ からの相対パス）と小節番号の数え方を書き，続けて「小節 N: メモ」を小節の順に並べる．
 * メモの中の改行は「 / 」に置き換えて 1 行にする．メモが無ければ null
 */
export function buildErrorReport(
  scorePath: string,
  notes: Readonly<Record<number, string>>,
): string | null {
  const lines = Object.entries(notes)
    .map(([bar, text]) => ({ bar: Number(bar), text: text.trim() }))
    .filter((entry) => entry.text !== '')
    .sort((a, b) => a.bar - b.bar)
    .map(({ bar, text }) => `小節 ${bar}: ${text.split(/\r?\n/).join(' / ')}`)
  if (lines.length === 0) return null
  return [`samples/${scorePath} の誤り（小節は MusicXML の通し番号．1 始まり）`, ...lines, ''].join(
    '\n',
  )
}

/** パスからフォルダと拡張子を除いた名前（例: claude/Prema.mxl → Prema） */
export function baseNameOf(filePath: string): string {
  const fileName = filePath.slice(filePath.lastIndexOf('/') + 1)
  const dot = fileName.lastIndexOf('.')
  return dot > 0 ? fileName.slice(0, dot) : fileName
}

/**
 * 名前で対応するものを選ぶ．同じ名前があればそれを，無ければ一方がもう一方の頭に一致するもののうち最も長いものを選ぶ
 * （例: ルパン三世カリオストロの城メドレー と ルパン三世）．見つからなければ null
 */
export function matchByName(name: string, candidates: readonly string[]): string | null {
  if (candidates.includes(name)) return name
  let best: string | null = null
  for (const candidate of candidates) {
    if (candidate === '' || !(name.startsWith(candidate) || candidate.startsWith(name))) continue
    if (best === null || candidate.length > best.length) best = candidate
  }
  return best
}

/** 小節の画像を作るコマンド（リポジトリの直下で実行する）．PDF が分からなければ仮の名前を入れる */
export function cropBarsCommand(pdfName: string | null, workName: string): string {
  const pdf = pdfName ?? '<曲名>.pdf'
  return `python3 -I scripts/omr/crop-bars.py "samples/${pdf}" "samples/work/${workName}/crops"`
}

/** 楽譜上の小節の数（再生用データの小節の通し番号の最大 + 1） */
export function barCountOf(score: PlaybackScore): number {
  let count = 0
  for (const measure of score.measures) count = Math.max(count, measure.sourceIndex + 1)
  return count
}

/** 小節番号を 1〜barCount の範囲に収める */
export function clampBar(bar: number, barCount: number): number {
  return Math.min(Math.max(Math.round(bar), 1), Math.max(barCount, 1))
}

/**
 * 小節（1 始まり）の頭のカーソルの位置（steps の添字）．繰り返しで 2 度通る小節は最初に通るほう．
 * 音符も休符も無い小節は null
 */
export function firstStepIndexOfBar(score: PlaybackScore, bar: number): number | null {
  assertBar(bar)
  const index = score.steps.findIndex(
    (step) => score.measures[step.measureIndex]?.sourceIndex === bar - 1,
  )
  return index < 0 ? null : index
}

/** 画像の通し番号が入っている段（index.txt の小節の画像がある段）．見つからなければ null */
export function systemOfImage(
  systems: readonly CropSystem[],
  imageNumber: number,
): CropSystem | null {
  return (
    systems.find(
      (system) =>
        system.kind === 'bars' &&
        imageNumber >= system.firstImageNumber &&
        imageNumber <= system.lastImageNumber,
    ) ?? null
  )
}

/** 値が文字列の配列か */
function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

/** 値がオブジェクト（null・配列でない）か */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 開発サーバーが返した一覧を確かめて読む．形が違えば null */
export function parseSamplesIndex(value: unknown): SamplesIndex | null {
  if (!isRecord(value) || !isStringArray(value.pdfs) || !isStringArray(value.scores)) return null
  if (!Array.isArray(value.works)) return null
  const works: WorkFolder[] = []
  for (const work of value.works) {
    if (
      !isRecord(work) ||
      typeof work.name !== 'string' ||
      typeof work.hasCropIndex !== 'boolean' ||
      !isStringArray(work.barImages)
    ) {
      return null
    }
    works.push({ name: work.name, hasCropIndex: work.hasCropIndex, barImages: work.barImages })
  }
  return { pdfs: value.pdfs, scores: value.scores, works }
}

/**
 * ホーム画面の「samples から追加」（開発サーバーだけ）で取り込むファイルの，samples/ からの相対パス．
 * samples/ 直下の PDF と，変換した MusicXML（samples/claude/）を，PDF → MusicXML の順に並べる
 * （曲名はファイル名で決まるため，「きらり.pdf」と「claude/きらり.mxl」は 1 曲にまとまる）
 */
export function samplesLibraryPaths(index: SamplesIndex): string[] {
  return [...index.pdfs, ...index.scores]
}

/** 保存しておいた比較の状態を読む．壊れた項目は既定の値にする */
export function parseCompareState(value: unknown): CompareState {
  if (!isRecord(value)) return EMPTY_COMPARE_STATE
  let offsets: BarOffset[] = []
  if (Array.isArray(value.offsets)) {
    for (const entry of value.offsets) {
      if (
        isRecord(entry) &&
        typeof entry.fromBar === 'number' &&
        Number.isInteger(entry.fromBar) &&
        entry.fromBar >= 1 &&
        typeof entry.offset === 'number' &&
        Number.isInteger(entry.offset)
      ) {
        offsets = withOffsetFrom(offsets, entry.fromBar, entry.offset)
      }
    }
  }
  const notes: Record<number, string> = {}
  if (isRecord(value.notes)) {
    for (const [key, text] of Object.entries(value.notes)) {
      const bar = Number(key)
      if (Number.isInteger(bar) && bar >= 1 && typeof text === 'string' && text.trim() !== '') {
        notes[bar] = text
      }
    }
  }
  return {
    offsets,
    notes,
    workName: typeof value.workName === 'string' ? value.workName : null,
    pdfName: typeof value.pdfName === 'string' ? value.pdfName : null,
  }
}
