// 画面上の点と大きさの型と，それを扱う小さな計算．
// 見るだけモードのタッチ操作と拡大の計算で共通に使う．

/** 画面上の点（CSS ピクセル） */
export interface Point {
  x: number
  y: number
}

/** 大きさ．単位は使う側で決める（PDF のページは pt，画面は CSS ピクセル） */
export interface Size {
  width: number
  height: number
}

/**
 * 大きさが正の値かを確かめる（幅か高さが 0 以下・NaN なら例外を投げる）
 * @param name エラーメッセージに出す，確かめる値の名前
 */
export function assertPositiveSize(size: Size, name: string): void {
  if (!(size.width > 0 && size.height > 0)) {
    throw new Error(`${name} の幅と高さは正の値にしてください: ${size.width} x ${size.height}`)
  }
}

/** 2 点の間の距離 */
export function distanceBetween(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/** 2 点の中点 */
export function midpointOf(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}
