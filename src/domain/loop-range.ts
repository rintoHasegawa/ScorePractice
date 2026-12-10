// 区間ループの範囲（SPEC_01「区間ループ」）．範囲の決め方（開始・終了の小節のタップ），範囲内かの判定，
// 楽譜の上に重ねる色付けの四角形の計算を行う純粋な関数．範囲は楽譜上の小節の通し番号（MeasureInfo.sourceIndex）で持つ．
import type { MeasureBox } from './measure-hit.ts'

/** ループの範囲（楽譜上の小節の通し番号．start ≦ end．両端の小節を含む）．SPEC_02 ScoreSettings.loop と同じ形 */
export interface LoopRange {
  start: number
  end: number
}

/**
 * ループの設定の途中の様子．
 * - idle: 設定していない（ループの有無は問わない）
 * - selecting-start: 開始の小節のタップを待っている
 * - selecting-end: 終了の小節のタップを待っている（start は開始に選んだ小節）
 */
export type LoopSelection =
  { phase: 'idle' } | { phase: 'selecting-start' } | { phase: 'selecting-end'; start: number }

/** ループの設定をしていない様子 */
export const IDLE_LOOP_SELECTION: LoopSelection = { phase: 'idle' }

/** ループの設定を始めた直後の様子（開始の小節のタップを待つ） */
export const START_LOOP_SELECTION: LoopSelection = { phase: 'selecting-start' }

/** 楽譜の上に重ねる四角形 1 つ（楽譜を描いている要素の左上からの px） */
export interface HighlightRect {
  leftPx: number
  topPx: number
  widthPx: number
  heightPx: number
}

/** ループの範囲の色を，小節の四角形（5 線の上端〜下端）から上下にはみ出させる量（px．符尾や加線の音符を覆うため） */
export const LOOP_HIGHLIGHT_PADDING_PX = 12

/** 同じ段の小節とみなす，上端の位置の差の上限（px．同じ段の小節は上端がそろう） */
const SAME_SYSTEM_TOLERANCE_PX = 1

/** 楽譜上の小節の通し番号として正しいか（0 以上の整数） */
function assertSourceIndex(sourceIndex: number): void {
  if (!Number.isInteger(sourceIndex) || sourceIndex < 0) {
    throw new Error(`小節の通し番号が不正です: ${sourceIndex}`)
  }
}

/**
 * 開始・終了にタップした小節から，ループの範囲を作る．
 * 終了に開始より前の小節を選んだときは入れ替える．同じ小節なら 1 小節だけの範囲になる．
 */
export function loopRangeOf(first: number, second: number): LoopRange {
  assertSourceIndex(first)
  assertSourceIndex(second)
  return { start: Math.min(first, second), end: Math.max(first, second) }
}

/** 楽譜上の小節がループの範囲に入っているか */
export function isInLoopRange(range: LoopRange, sourceIndex: number): boolean {
  return sourceIndex >= range.start && sourceIndex <= range.end
}

/** 2 つのループの範囲が同じか（どちらも null なら同じ） */
export function isSameLoopRange(a: LoopRange | null, b: LoopRange | null): boolean {
  if (a === null || b === null) return a === b
  return a.start === b.start && a.end === b.end
}

/** ループの設定中に小節がタップされたときの結果 */
export interface LoopSelectionResult {
  /** 次の設定の様子 */
  selection: LoopSelection
  /** 範囲が決まったときはその範囲．まだ決まっていなければ null */
  range: LoopRange | null
}

/**
 * ループの設定中に小節がタップされたときの，次の様子．
 * 開始のタップ待ちなら終了のタップ待ちへ進め，終了のタップ待ちなら範囲を決めて設定を終える．
 * 設定中でない（idle）ときは何も変えない．
 */
export function selectLoopMeasure(
  selection: LoopSelection,
  sourceIndex: number,
): LoopSelectionResult {
  assertSourceIndex(sourceIndex)
  switch (selection.phase) {
    case 'idle':
      return { selection, range: null }
    case 'selecting-start':
      return { selection: { phase: 'selecting-end', start: sourceIndex }, range: null }
    case 'selecting-end':
      return { selection: IDLE_LOOP_SELECTION, range: loopRangeOf(selection.start, sourceIndex) }
  }
}

/**
 * ループの範囲に色を付ける四角形．範囲内の小節を段ごとにまとめ，段 1 つにつき 1 つの四角形にする（段をまたぐ範囲は段ごとに分かれる）．
 * @param boxes 小節の表示位置の一覧（順は問わない）
 * @param range 色を付ける範囲
 * @param paddingPx 小節の四角形から上下にはみ出させる量（px．0 以上）
 * @returns 楽譜の上から順の四角形
 */
export function loopHighlightRects(
  boxes: readonly MeasureBox[],
  range: LoopRange,
  paddingPx: number = LOOP_HIGHLIGHT_PADDING_PX,
): HighlightRect[] {
  if (!(paddingPx >= 0)) throw new Error(`paddingPx は 0 以上にしてください: ${paddingPx}`)
  const inRange = boxes
    .filter((box) => isInLoopRange(range, box.sourceIndex))
    .sort((a, b) => a.sourceIndex - b.sourceIndex)
  const rects: HighlightRect[] = []
  let current: { left: number; right: number; top: number; bottom: number } | null = null
  for (const box of inRange) {
    const right = box.leftPx + box.widthPx
    const bottom = box.topPx + box.heightPx
    if (current !== null && Math.abs(current.top - box.topPx) <= SAME_SYSTEM_TOLERANCE_PX) {
      current.left = Math.min(current.left, box.leftPx)
      current.right = Math.max(current.right, right)
      current.bottom = Math.max(current.bottom, bottom)
      continue
    }
    if (current !== null) rects.push(rectOf(current, paddingPx))
    current = { left: box.leftPx, right, top: box.topPx, bottom }
  }
  if (current !== null) rects.push(rectOf(current, paddingPx))
  return rects
}

/** 左右上下の端から，上下にはみ出させた四角形を作る */
function rectOf(
  edges: { left: number; right: number; top: number; bottom: number },
  paddingPx: number,
): HighlightRect {
  return {
    leftPx: edges.left,
    topPx: edges.top - paddingPx,
    widthPx: edges.right - edges.left,
    heightPx: edges.bottom - edges.top + paddingPx * 2,
  }
}
