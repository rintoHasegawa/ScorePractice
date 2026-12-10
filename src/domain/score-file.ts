// 楽譜ファイル（PDF・MusicXML）の種類の判定と，開いた楽譜の形．
// 対応する拡張子は SPEC_01「読み込めるファイル」に従う．
import { AppError } from './app-error.ts'

/** 楽譜ファイルの種類 */
export type ScoreFileKind = 'pdf' | 'musicxml'

/** 種類ごとの対応する拡張子（小文字・先頭のドット付き） */
export const SCORE_FILE_EXTENSIONS: Readonly<Record<ScoreFileKind, readonly string[]>> = {
  pdf: ['.pdf'],
  musicxml: ['.musicxml', '.xml', '.mxl'],
}

/** 画面に出す種類の名前 */
export const SCORE_FILE_KIND_LABELS: Readonly<Record<ScoreFileKind, string>> = {
  pdf: 'PDF',
  musicxml: 'MusicXML',
}

/** 楽譜画面のモード．view = 見るだけモード（PDF），practice = 練習モード（MusicXML） */
export type ScoreMode = 'view' | 'practice'

/** 開いている楽譜．ファイルは端末に保存せず，メモリ上で持つだけ．無い側は null */
export interface OpenedScore {
  title: string
  pdf: File | null
  musicXml: File | null
}

/** ファイル名の拡張子（小文字・先頭のドット付き）．拡張子が無ければ null */
function extensionOf(fileName: string): string | null {
  const dotIndex = fileName.lastIndexOf('.')
  // 先頭のドット（隠しファイル名）や末尾のドットは拡張子とみなさない
  if (dotIndex <= 0 || dotIndex === fileName.length - 1) return null
  return fileName.slice(dotIndex).toLowerCase()
}

/** ファイル名の拡張子から楽譜ファイルの種類を判定する．対応していない拡張子なら null */
export function detectScoreFileKind(fileName: string): ScoreFileKind | null {
  const extension = extensionOf(fileName)
  if (extension === null) return null
  if (SCORE_FILE_EXTENSIONS.pdf.includes(extension)) return 'pdf'
  if (SCORE_FILE_EXTENSIONS.musicxml.includes(extension)) return 'musicxml'
  return null
}

/** ファイル名から曲名を作る（拡張子を除く）．除くと空になる場合はファイル名をそのまま使う */
export function titleFromFileName(fileName: string): string {
  const extension = extensionOf(fileName)
  if (extension === null) return fileName
  return fileName.slice(0, fileName.length - extension.length)
}

/**
 * 選ばれたファイルが，求める種類の楽譜として開けるかを確かめる．
 * 開けないときは，ファイル名と理由を含む AppError を投げる．
 * @param sizeBytes ファイルの大きさ（バイト）
 * @param expectedKind 利用者が押したボタンの種類（「PDF を開く」なら 'pdf'）
 */
export function assertScoreFileOpenable(
  fileName: string,
  sizeBytes: number,
  expectedKind: ScoreFileKind,
): void {
  const actualKind = detectScoreFileKind(fileName)
  if (actualKind === null) {
    throw new AppError(
      'file-unsupported',
      `「${fileName}」は読み込めない種類のファイルです．` +
        `${describeKind('pdf')} か ${describeKind('musicxml')} のファイルを選んでください．`,
    )
  }
  if (actualKind !== expectedKind) {
    const actualLabel = SCORE_FILE_KIND_LABELS[actualKind]
    throw new AppError(
      'file-unsupported',
      `「${fileName}」は ${SCORE_FILE_KIND_LABELS[expectedKind]} ではなく ${actualLabel} のファイルです．` +
        `「${actualLabel} を開く」から選び直してください．`,
    )
  }
  if (sizeBytes === 0) {
    throw new AppError(
      'file-unreadable',
      `「${fileName}」は中身が空のため読み込めませんでした．ファイルを確かめて，選び直してください．`,
    )
  }
}

/** 「PDF（.pdf）」のような，種類と拡張子の説明 */
function describeKind(kind: ScoreFileKind): string {
  return `${SCORE_FILE_KIND_LABELS[kind]}（${SCORE_FILE_EXTENSIONS[kind].join('，')}）`
}

/** 1 つのファイルから，開いている楽譜を作る */
export function createOpenedScore(file: File, kind: ScoreFileKind): OpenedScore {
  return {
    title: titleFromFileName(file.name),
    pdf: kind === 'pdf' ? file : null,
    musicXml: kind === 'musicxml' ? file : null,
  }
}

/** 楽譜に，そのモードで表示するファイルがあるか */
export function canUseMode(score: OpenedScore, mode: ScoreMode): boolean {
  return mode === 'view' ? score.pdf !== null : score.musicXml !== null
}

/**
 * MusicXML があれば練習モード，無ければ見るだけモード（前回のモードを持たないときの，楽譜を開いたときのモード）．
 * ライブラリから開くときは，前回のモードを考える openingModeOf を使う
 */
export function initialModeOf(score: OpenedScore): ScoreMode {
  return canUseMode(score, 'practice') ? 'practice' : 'view'
}

/**
 * ライブラリから楽譜を開いたときのモード（SPEC_01「画面の構成」）．両方ある楽譜は前回使っていたモードで開き，
 * 片方しか無い楽譜は，ある側のモードで開く
 * @param lastMode 前回使っていたモード（初回は既定値の練習モード）
 */
export function openingModeOf(score: OpenedScore, lastMode: ScoreMode): ScoreMode {
  return canUseMode(score, lastMode) ? lastMode : initialModeOf(score)
}

/**
 * 「楽譜を追加」等で選ばれたファイルが楽譜として取り込めるかを確かめ，取り込めなければ理由を返す
 * （ファイル名を含む，画面に出す日本語の文面）．取り込めるなら null．
 * @param sizeBytes ファイルの大きさ（バイト）
 * @param expectedKind 求める種類（既にある楽譜への追加・差し替えのとき）．どちらでもよければ null
 */
export function scoreFileProblemOf(
  fileName: string,
  sizeBytes: number,
  expectedKind: ScoreFileKind | null,
): string | null {
  const actualKind = detectScoreFileKind(fileName)
  if (actualKind === null) {
    return (
      `「${fileName}」は読み込めない種類のファイルです．` +
      `${describeKind('pdf')} か ${describeKind('musicxml')} のファイルを選んでください．`
    )
  }
  if (expectedKind !== null && actualKind !== expectedKind) {
    const expectedLabel = SCORE_FILE_KIND_LABELS[expectedKind]
    return (
      `「${fileName}」は ${expectedLabel} ではなく ${SCORE_FILE_KIND_LABELS[actualKind]} のファイルです．` +
      `${describeKind(expectedKind)} のファイルを選んでください．`
    )
  }
  if (sizeBytes === 0) {
    return `「${fileName}」は中身が空のため読み込めませんでした．ファイルを確かめて，選び直してください．`
  }
  return null
}
