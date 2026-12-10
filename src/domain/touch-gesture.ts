// 見るだけモードのタッチ操作の判定（タップかスワイプか，端のタップか，ダブルタップか）．
// 時刻はミリ秒の数値で受け取る（現在時刻に依存しないよう，呼ぶ側が渡す）．
import { distanceBetween } from './geometry.ts'
import type { Point } from './geometry.ts'
import type { PageDirection } from './page-navigation.ts'

/** ページ送りに使う端の範囲（画面幅に対する割合．左右それぞれ） */
export const EDGE_TAP_RATIO = 0.2

/** タップとみなす指の移動距離の上限（CSS ピクセル） */
export const TAP_MAX_MOVE_PX = 12

/** タップとみなす指を置いていた時間の上限（ミリ秒） */
export const TAP_MAX_DURATION_MS = 500

/** スワイプとみなす横方向の移動距離の下限（CSS ピクセル） */
export const SWIPE_MIN_DISTANCE_PX = 50

/** スワイプとみなす指を置いていた時間の上限（ミリ秒．ゆっくり動かしたものはスワイプにしない） */
export const SWIPE_MAX_DURATION_MS = 800

/** スワイプとみなす，横の移動距離が縦の移動距離の何倍以上か（斜めの動きを除くため） */
export const SWIPE_MIN_HORIZONTAL_RATIO = 1.5

/** ダブルタップとみなす 2 回のタップの間隔の上限（ミリ秒） */
export const DOUBLE_TAP_MAX_INTERVAL_MS = 300

/** ダブルタップとみなす 2 回のタップの位置の差の上限（CSS ピクセル） */
export const DOUBLE_TAP_MAX_DISTANCE_PX = 40

/** タップした場所．previous = 左端，next = 右端，center = それ以外 */
export type TapZone = PageDirection | 'center'

/** 1 本の指を置いてから離すまでの動きの種類 */
export type StrokeKind =
  | { kind: 'tap' }
  | { kind: 'swipe'; direction: PageDirection }
  /** タップでもスワイプでもない（ゆっくりした移動・縦の移動等） */
  | { kind: 'other' }

/** 1 回のタップ（ダブルタップの判定に使う） */
export interface TapRecord {
  point: Point
  /** タップした時刻（ミリ秒） */
  timeMs: number
}

/**
 * タップした位置が，画面の左端・右端・それ以外のどれか．
 * @param x 表示領域の左端から見たタップの位置（CSS ピクセル）
 * @param widthPx 表示領域の幅（CSS ピクセル）
 */
export function tapZoneAt(x: number, widthPx: number): TapZone {
  if (!(widthPx > 0)) throw new Error(`widthPx は正の値にしてください: ${widthPx}`)
  const edgeWidthPx = widthPx * EDGE_TAP_RATIO
  if (x < edgeWidthPx) return 'previous'
  if (x > widthPx - edgeWidthPx) return 'next'
  return 'center'
}

/**
 * 1 本の指の動きが，タップかスワイプかそれ以外かを判定する．
 * 左へのスワイプ（指を右から左へ動かす）は次のページ，右へのスワイプは前のページとする．
 * @param start 指を置いた位置
 * @param end 指を離した位置
 * @param durationMs 指を置いていた時間（ミリ秒）
 */
export function classifyStroke(start: Point, end: Point, durationMs: number): StrokeKind {
  const deltaX = end.x - start.x
  const deltaY = end.y - start.y
  if (distanceBetween(start, end) <= TAP_MAX_MOVE_PX) {
    return durationMs <= TAP_MAX_DURATION_MS ? { kind: 'tap' } : { kind: 'other' }
  }
  const isHorizontal = Math.abs(deltaX) >= Math.abs(deltaY) * SWIPE_MIN_HORIZONTAL_RATIO
  if (
    isHorizontal &&
    Math.abs(deltaX) >= SWIPE_MIN_DISTANCE_PX &&
    durationMs <= SWIPE_MAX_DURATION_MS
  ) {
    return { kind: 'swipe', direction: deltaX < 0 ? 'next' : 'previous' }
  }
  return { kind: 'other' }
}

/**
 * 今回のタップが，前回のタップと合わせてダブルタップになるか．
 * @param previous 前回のタップ．無ければ null
 */
export function isDoubleTap(previous: TapRecord | null, current: TapRecord): boolean {
  if (previous === null) return false
  const intervalMs = current.timeMs - previous.timeMs
  return (
    intervalMs >= 0 &&
    intervalMs <= DOUBLE_TAP_MAX_INTERVAL_MS &&
    distanceBetween(previous.point, current.point) <= DOUBLE_TAP_MAX_DISTANCE_PX
  )
}
