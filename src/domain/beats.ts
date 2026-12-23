// 拍数（4 分音符 = 1）の変換と比較．拍数は小数の誤差が出るため，比較はここの関数を使う（coding-style.md「数値の扱い」）．

/** 全音符 1 つの拍数 */
export const BEATS_PER_WHOLE_NOTE = 4

/** 1 分の秒数（テンポ（拍 / 分）と秒の換算に使う） */
export const SECONDS_PER_MINUTE = 60

/** 同じ位置とみなす拍数の差．楽譜で使う最も短い音（128 分音符の 3 連符等）よりも十分小さくする */
export const BEAT_EPSILON = 1e-6

/** 全音符を 1 とした長さ（MusicXML を読むライブラリの単位）を拍数にする */
export function wholeNotesToBeats(wholeNotes: number): number {
  return wholeNotes * BEATS_PER_WHOLE_NOTE
}

/** 2 つの拍数が同じ位置か（小数の誤差を許す） */
export function isSameBeat(a: number, b: number): boolean {
  return Math.abs(a - b) < BEAT_EPSILON
}

/** 拍数を位置の順に並べ，同じ位置（isSameBeat）のものを 1 つにする（最も前の値を残す．元の配列は変えない） */
export function uniqueSortedBeats(times: readonly number[]): number[] {
  const sorted = [...times].sort((a, b) => a - b)
  const unique: number[] = []
  for (const time of sorted) {
    const last = unique[unique.length - 1]
    if (last === undefined || !isSameBeat(last, time)) unique.push(time)
  }
  return unique
}

/**
 * 位置の順に並んだ要素のうち，位置が time 以下（同じ位置を含む）の最後の要素の添字．無ければ null．
 * 先頭から順に見て，time より後（同じ位置を除く）の要素が出たところで止める
 * @param timeOf 要素の位置（拍数）を取り出す関数
 */
export function lastIndexAtOrBefore<T>(
  items: readonly T[],
  time: number,
  timeOf: (item: T) => number,
): number | null {
  let found: number | null = null
  for (const [index, item] of items.entries()) {
    if (timeOf(item) > time + BEAT_EPSILON) break
    found = index
  }
  return found
}
