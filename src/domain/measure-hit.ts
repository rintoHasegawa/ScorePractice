// 楽譜の小節のタップ判定（SPEC_02「楽譜表示（練習モード）」）．
// 小節の表示位置（四角形）と，タップされた座標を突き合わせて，楽譜上のどの小節かを求める．
// 位置はすべて，楽譜を描いている要素（縦に長い 1 枚）の左上からの px で表す．
import type { Point } from './geometry.ts'

/** 小節の外側をタップしても，その小節とみなす距離の上限（px．加線の上の音符や，段の間の少し外れた所を拾うため） */
export const MEASURE_TAP_TOLERANCE_PX = 32

/**
 * 楽譜上の小節 1 つの表示位置．右手・左手の段と，その間をまとめた 1 つの四角形．
 * ループ範囲の色付け（ステップ 9）にも同じものを使う．
 */
export interface MeasureBox {
  /** 楽譜上の小節の通し番号（MeasureInfo.sourceIndex と同じ） */
  sourceIndex: number
  /** 左端（楽譜の左端から） */
  leftPx: number
  /** 上端（楽譜の上端から） */
  topPx: number
  widthPx: number
  heightPx: number
}

/** 点から四角形までの距離（中にあれば 0） */
function distanceToBox(box: MeasureBox, point: Point): number {
  const dx = Math.max(box.leftPx - point.x, 0, point.x - (box.leftPx + box.widthPx))
  const dy = Math.max(box.topPx - point.y, 0, point.y - (box.topPx + box.heightPx))
  return Math.hypot(dx, dy)
}

/**
 * タップした点にある小節（楽譜上の小節の通し番号）．
 * 点を含む小節があればそれを，無ければ tolerancePx 以内で最も近い小節を返す．どれも遠ければ null．
 * @param boxes 小節の表示位置の一覧（順は問わない）
 * @param point タップした点（楽譜の左上から）
 * @param tolerancePx 小節の外側でもその小節とみなす距離の上限（px．0 以上）
 */
export function measureAtPoint(
  boxes: readonly MeasureBox[],
  point: Point,
  tolerancePx: number = MEASURE_TAP_TOLERANCE_PX,
): number | null {
  if (!(tolerancePx >= 0)) throw new Error(`tolerancePx は 0 以上にしてください: ${tolerancePx}`)
  let nearest: number | null = null
  let nearestDistance = Number.POSITIVE_INFINITY
  for (const box of boxes) {
    const distance = distanceToBox(box, point)
    if (distance < nearestDistance) {
      nearest = box.sourceIndex
      nearestDistance = distance
    }
  }
  return nearestDistance <= tolerancePx ? nearest : null
}
