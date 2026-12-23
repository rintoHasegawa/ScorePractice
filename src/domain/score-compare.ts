// 開発用の比較ページ（compare.html）で使う計算．PDF から切り出した段の画像（scripts/omr/crop-bars.py の出力）と，
// 変換した MusicXML の小節を突き合わせる．小節番号は MusicXML の小節の通し番号（1 始まり．musicxml-tool.py と同じ）で持つ．
import type { MeasureBox } from './measure-hit.ts'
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

/** 曲ごとに保存する比較の状態 */
export interface CompareState {
  /** 手で選んだ作業フォルダの名前．null なら名前で自動で対応付ける */
  workName: string | null
  /** 手で選んだ PDF のファイル名．null なら名前で自動で対応付ける */
  pdfName: string | null
}

/** 何も設定していない比較の状態 */
export const EMPTY_COMPARE_STATE: CompareState = {
  workName: null,
  pdfName: null,
}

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

/** 段と小節の画像を作るコマンド（リポジトリの直下で実行する）．PDF が分からなければ仮の名前を入れる */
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

/** 小節の範囲（両端を含む．小節番号は 1 始まり） */
export interface BarRange {
  firstBar: number
  lastBar: number
}

/** MusicXML に書かれた段・ページの改行．配列の添字は楽譜上の小節の通し番号（0 始まり） */
export interface XmlLayoutBreaks {
  /** その小節から新しい段（<print new-system="yes"/>） */
  newSystem: boolean[]
  /** その小節から新しいページ（<print new-page="yes"/>） */
  newPage: boolean[]
}

/**
 * 段に小節を当てた決め方．
 * - xml: MusicXML の段の改行（そのページの段の数が PDF と同じだったとき）
 * - estimated: PDF の段の小節の画像の枚数をページの最初の小節から数えた（小節線が見つからなかった段は前後から推した）
 */
export type SystemAlignmentMethod = 'xml' | 'estimated'

/** 段 1 つに当てた小節 */
export interface SystemAlignment {
  /** 当てた小節の範囲．推せなかったときは null */
  range: BarRange | null
  method: SystemAlignmentMethod
}

/** 段の画像のパスのページの形（crop-bars.py の systems/p<ページ>-s<段>.png） */
const SYSTEM_IMAGE_PAGE_PATTERN = /(?:^|\/)p(\d+)-s\d+\.png$/

/** 段の画像のパスから，PDF のページの番号を読む．形が違えば null */
export function pageOfSystemImage(systemImage: string): number | null {
  const match = SYSTEM_IMAGE_PAGE_PATTERN.exec(systemImage)
  return match === null ? null : Number(match[1])
}

/** 段の小節の画像の枚数．小節線が見つからなかった段は null */
function barImageCountOf(system: CropSystem): number | null {
  return system.kind === 'bars' ? system.lastImageNumber - system.firstImageNumber + 1 : null
}

/**
 * 小節の範囲 segment に並ぶ段へ，小節の画像の枚数を数えて小節を当てる（systems と同じ並びで返す）．
 * 最初の小節線が見つからなかった段より前は segment の頭から，最後のそれより後は segment の終わりから数える
 * （1 か所の数え違いが反対側へ広がらないように）．小節線が見つからなかった段が 1 つだけなら，その間の小節を当てる．
 * 2 つ以上あるときは，その間の段は推せない（null）．小節線が見つからなかった段が無ければ，最後の段を segment の終わりまでにする
 */
function alignByCount(systems: readonly CropSystem[], segment: BarRange): (BarRange | null)[] {
  const ranges: (BarRange | null)[] = systems.map(() => null)
  const firstTile = systems.findIndex((system) => system.kind === 'tiles')
  const lastTile = systems.findLastIndex((system) => system.kind === 'tiles')
  const forwardEnd = firstTile < 0 ? systems.length : firstTile
  let nextBar = segment.firstBar
  for (let index = 0; index < forwardEnd; index++) {
    const system = systems[index]
    if (system === undefined) break
    const count = barImageCountOf(system) ?? 0
    const isLast = firstTile < 0 && index === systems.length - 1
    const lastBar = isLast ? segment.lastBar : Math.min(nextBar + count - 1, segment.lastBar)
    ranges[index] = nextBar <= lastBar ? { firstBar: nextBar, lastBar } : null
    nextBar += count
  }
  if (firstTile < 0) return ranges
  let previousBar = segment.lastBar
  for (let index = systems.length - 1; index > lastTile; index--) {
    const system = systems[index]
    if (system === undefined) break
    const count = barImageCountOf(system) ?? 0
    const firstBar = Math.max(previousBar - count + 1, segment.firstBar)
    ranges[index] = firstBar <= previousBar ? { firstBar, lastBar: previousBar } : null
    previousBar -= count
  }
  if (firstTile === lastTile && nextBar <= previousBar) {
    ranges[firstTile] = { firstBar: nextBar, lastBar: previousBar }
  }
  return ranges
}

/** 始まりの小節の一覧（昇順）から，小節の範囲の一覧を作る．最後の範囲は lastBar まで */
function rangesFromStarts(starts: readonly number[], lastBar: number): BarRange[] {
  return starts.map((firstBar, index) => ({
    firstBar,
    lastBar: (starts[index + 1] ?? lastBar + 1) - 1,
  }))
}

/** PDF の 1 ページに並ぶ段（systems の添字） */
interface PdfPage {
  page: number
  systemIndexes: number[]
}

/** 段をページごとにまとめる（段の画像の順に，同じページが続く）．ページの番号を読めない段があれば null */
function pdfPagesOf(systems: readonly CropSystem[]): PdfPage[] | null {
  const pages: PdfPage[] = []
  for (const [index, system] of systems.entries()) {
    const page = pageOfSystemImage(system.systemImage)
    if (page === null) return null
    const last = pages.at(-1)
    if (last !== undefined && last.page === page) {
      last.systemIndexes.push(index)
    } else {
      pages.push({ page, systemIndexes: [index] })
    }
  }
  return pages
}

/**
 * PDF の段（crops/index.txt の並び）ごとに，MusicXML の小節を当てる（systems と同じ並びで返す）．
 * 1. MusicXML のページの改行（と小節 1）でページを分け，PDF のページ（段の画像の p<ページ>）と順に対応づける
 *    （1 つのページの数え違いが次のページへ広がらないように）
 * 2. ページの中の MusicXML の段の数（ページの最初の小節と段の改行の数）が PDF のそのページの段の数と同じなら，
 *    MusicXML の段の改行どおりに当てる（xml）
 * 3. 違えば，そのページの中で小節の画像の枚数を数えて当てる（estimated）
 * layout が null・小節の数が barCount と違う・ページの数が合わない・ページの番号を読めない段があるときは，
 * 楽譜全体を 1 つのページとして 3 で当てる．barCount が 0 以下なら，どの段も推せない
 */
export function alignSystems(
  systems: readonly CropSystem[],
  layout: XmlLayoutBreaks | null,
  barCount: number,
): SystemAlignment[] {
  if (barCount <= 0) return systems.map(() => ({ range: null, method: 'estimated' }))
  const estimateAll = (): SystemAlignment[] =>
    alignByCount(systems, { firstBar: 1, lastBar: barCount }).map((range) => ({
      range,
      method: 'estimated',
    }))
  const pdfPages = pdfPagesOf(systems)
  if (
    layout === null ||
    pdfPages === null ||
    layout.newSystem.length !== barCount ||
    layout.newPage.length !== barCount
  ) {
    return estimateAll()
  }
  const pageStarts = [1]
  layout.newPage.forEach((isNewPage, index) => {
    if (isNewPage && index > 0) pageStarts.push(index + 1)
  })
  if (pageStarts.length !== pdfPages.length) return estimateAll()
  const xmlPages = rangesFromStarts(pageStarts, barCount)
  const result: SystemAlignment[] = systems.map(() => ({ range: null, method: 'estimated' }))
  pdfPages.forEach((pdfPage, pageIndex) => {
    const xmlPage = xmlPages[pageIndex]
    if (xmlPage === undefined) return
    const systemStarts = [xmlPage.firstBar]
    for (let bar = xmlPage.firstBar + 1; bar <= xmlPage.lastBar; bar++) {
      if (layout.newSystem[bar - 1] === true) systemStarts.push(bar)
    }
    const pageSystems = pdfPage.systemIndexes.flatMap((index) => systems[index] ?? [])
    const isXmlUsable = systemStarts.length === pageSystems.length
    const ranges = isXmlUsable
      ? rangesFromStarts(systemStarts, xmlPage.lastBar)
      : alignByCount(pageSystems, xmlPage)
    pdfPage.systemIndexes.forEach((systemIndex, at) => {
      result[systemIndex] = {
        range: ranges[at] ?? null,
        method: isXmlUsable ? 'xml' : 'estimated',
      }
    })
  })
  return result
}

/**
 * 右の楽譜で新しい段を始める小節（楽譜上の小節の通し番号．0 始まり）の一覧．段ごとの小節の範囲の最初の小節を，
 * 昇順に重なり無く並べる（範囲が null の段では改行しない）
 */
export function systemBreakSourceIndexes(ranges: readonly (BarRange | null)[]): number[] {
  const indexes = new Set<number>()
  for (const range of ranges) {
    if (range !== null) indexes.add(range.firstBar - 1)
  }
  return [...indexes].sort((a, b) => a - b)
}

/** 同じ段とみなす，小節の上端の位置の差（px．同じ段の小節は上端がそろう） */
const SAME_ROW_TOLERANCE_PX = 1

/**
 * 描いた楽譜の段（行）ごとの，最初の小節の通し番号（0 始まり）．小節の表示位置を楽譜の順に並べたものから，
 * 上端の位置が前の小節と変わった所を段の始まりとする．小節が無ければ空
 */
export function rowStartSourceIndexes(boxes: readonly MeasureBox[]): number[] {
  const sorted = [...boxes].sort((a, b) => a.sourceIndex - b.sourceIndex)
  const starts: number[] = []
  let previousTopPx: number | null = null
  for (const box of sorted) {
    if (previousTopPx === null || Math.abs(box.topPx - previousTopPx) > SAME_ROW_TOLERANCE_PX) {
      starts.push(box.sourceIndex)
    }
    previousTopPx = box.topPx
  }
  return starts
}

/**
 * 段ごとの小節の範囲の途中で，段が折り返されているか（1 段の小節が幅に収まらなかった）．rowStarts は描いた楽譜の段ごとの
 * 最初の小節（楽譜上の小節の通し番号．0 始まり）．どの範囲にも入らない小節（小節を推せない段・最後の段より後）での
 * 折り返しは数えない（そこは改行を指定していないため）
 */
export function hasUnplannedRowStarts(
  rowStarts: readonly number[],
  ranges: readonly (BarRange | null)[],
): boolean {
  return rowStarts.some((start) => {
    const bar = start + 1
    return ranges.some((range) => range !== null && bar > range.firstBar && bar <= range.lastBar)
  })
}

/** 右の楽譜の大きさの倍率の始めの値（左の PDF の段に近い密度．横幅 1280px で 1 段に 3〜4 小節） */
export const INITIAL_NOTATION_SCALE = 0.5
/** 1 段が幅に収まらず折り返したときに，倍率に掛けて小さくする割合 */
export const NOTATION_SCALE_STEP = 0.9
/** これより小さくはしない倍率（読めなくなるため．収まらない段は折り返したままにする） */
export const MIN_NOTATION_SCALE = 0.25

/** 1 段が幅に収まるよう小さくした倍率と，それがどの改行の指定（改行する小節の並びを表す文字列）に対してのものか */
export interface FittedNotationScale {
  breaksKey: string
  scale: number
}

/**
 * 今の改行の指定で使う倍率．小さくした倍率が今の指定に対してのものならそれを，無い・別の指定に対してのものなら
 * 始めの倍率を返す（曲や段の対応が変わったら，大きさを始めからやり直すため）
 */
export function notationScaleFor(fitted: FittedNotationScale | null, breaksKey: string): number {
  return fitted !== null && fitted.breaksKey === breaksKey ? fitted.scale : INITIAL_NOTATION_SCALE
}

/** 1 段が幅に収まらなかったときに次に試す倍率．下限より小さくなるなら null（それ以上は小さくしない） */
export function shrunkNotationScale(scale: number): number | null {
  const next = scale * NOTATION_SCALE_STEP
  return next < MIN_NOTATION_SCALE ? null : next
}

/** 小節（1 始まり）が入っている段の添字（段ごとの小節の範囲の並びの中で最初のもの）．どの段にも入っていなければ null */
export function systemIndexOfBar(ranges: readonly (BarRange | null)[], bar: number): number | null {
  const index = ranges.findIndex(
    (range) => range !== null && bar >= range.firstBar && bar <= range.lastBar,
  )
  return index < 0 ? null : index
}

/** 再生位置（steps の添字）がある小節の番号（1 始まり．MusicXML の通し番号）．範囲外の添字なら null */
export function barOfStep(score: PlaybackScore, stepIndex: number): number | null {
  const step = score.steps[stepIndex]
  if (step === undefined) return null
  const measure = score.measures[step.measureIndex]
  return measure === undefined ? null : measure.sourceIndex + 1
}

/**
 * 縦に並べた段のうち，基準の線（スクロールする領域の上端からの px）にかかっている段の添字．
 * 上端が線より上（線と同じを含む）にある段のうち最後のもの．どの段も線より下なら 0，段が無ければ null
 */
export function systemIndexAtLine(systemTopsPx: readonly number[], linePx: number): number | null {
  if (systemTopsPx.length === 0) return null
  let index = 0
  systemTopsPx.forEach((topPx, candidate) => {
    if (topPx <= linePx) index = candidate
  })
  return index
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
      typeof work.hasCropIndex !== 'boolean'
    ) {
      return null
    }
    works.push({ name: work.name, hasCropIndex: work.hasCropIndex })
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

/** 保存しておいた比較の状態を読む．壊れた項目は既定の値にする（前の版で保存したメモ・ずらし量等，知らない項目は読まない） */
export function parseCompareState(value: unknown): CompareState {
  if (!isRecord(value)) return EMPTY_COMPARE_STATE
  return {
    workName: typeof value.workName === 'string' ? value.workName : null,
    pdfName: typeof value.pdfName === 'string' ? value.pdfName : null,
  }
}
