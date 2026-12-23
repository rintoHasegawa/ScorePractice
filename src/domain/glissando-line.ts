// 宙で終わるグリッサンド（終わりの音が楽譜に無いもの）の波線の形を求める計算（SPEC_01「楽譜の表示」）．
// 長さの単位は使う側で決める（五線の間隔 staffSpace と同じ単位で返す）．
import type { Point } from './geometry.ts'

/** 1 段（五線上の線と間の 1 つ分）の高さの，五線の間隔に対する割合 */
const STAFF_STEP_PER_SPACE = 0.5

/** 線の長さ（横幅）の下限．五線の間隔に対する割合（次の音符との間が狭くても，波に見える長さを取る） */
export const GLISSANDO_LINE_MIN_WIDTH_SPACES = 1.5

/** 波 1 つ（山と谷 1 組）の長さ．五線の間隔に対する割合 */
export const GLISSANDO_WAVE_LENGTH_SPACES = 0.9

/** 波の振れ幅（線からの片側の高さ）．五線の間隔に対する割合 */
export const GLISSANDO_WAVE_AMPLITUDE_SPACES = 0.22

/** SVG の path の数値を丸める小数の桁数 */
const PATH_DECIMALS = 2

/** 宙で終わるグリッサンドの線の右端を求める材料 */
export interface FloatingGlissandoEndInput {
  /** 線の左端（始まりの音符の右．y は始まりの音符の高さ） */
  start: Point
  /** 右端の x の目安（次の音符・休符の手前，または小節の右端の手前） */
  limitX: number
  /** 始まりの高さから終わりの高さまでの段の数（上へ正．staffStepOf の差） */
  staffSteps: number
  /** 五線の間隔（線と線の間） */
  staffSpace: number
}

/**
 * 宙で終わるグリッサンドの線の右端．x は limitX（左端から GLISSANDO_LINE_MIN_WIDTH_SPACES より近ければ，その長さまで延ばす），
 * y は左端から段の数だけ上下にずらした高さ（1 段 = 五線の間隔の半分．画面の下へ y が増える）
 */
export function floatingGlissandoEnd(input: FloatingGlissandoEndInput): Point {
  const { start, limitX, staffSteps, staffSpace } = input
  if (!(staffSpace > 0)) throw new Error(`五線の間隔は正の値にしてください: ${staffSpace}`)
  return {
    x: Math.max(limitX, start.x + GLISSANDO_LINE_MIN_WIDTH_SPACES * staffSpace),
    y: start.y - staffSteps * STAFF_STEP_PER_SPACE * staffSpace,
  }
}

/**
 * start から end へ向かう波線の，SVG の path の d 属性．
 * 2 点を結ぶ直線に沿って，半波ずつ 2 次ベジェ曲線で左右に振る（半波の数は長さに最も近い整数．最低 2）．
 * 始まりと終わりは直線の上に来る
 * @param staffSpace 五線の間隔（波の長さ・振れ幅の基準）
 */
export function wavyLinePath(start: Point, end: Point, staffSpace: number): string {
  if (!(staffSpace > 0)) throw new Error(`五線の間隔は正の値にしてください: ${staffSpace}`)
  const dx = end.x - start.x
  const dy = end.y - start.y
  const length = Math.hypot(dx, dy)
  const move = `M ${format(start.x)} ${format(start.y)}`
  if (length === 0) return move
  const halfWaveLength = (GLISSANDO_WAVE_LENGTH_SPACES * staffSpace) / 2
  const halfWaves = Math.max(2, Math.round(length / halfWaveLength))
  // 2 次ベジェ曲線の頂点は制御点までの半分の高さになるため，振れ幅の 2 倍だけ離す
  const bend = 2 * GLISSANDO_WAVE_AMPLITUDE_SPACES * staffSpace
  /** 線の向きに垂直な向き（長さ 1） */
  const normal = { x: -dy / length, y: dx / length }
  const segments: string[] = [move]
  for (let index = 0; index < halfWaves; index += 1) {
    const side = index % 2 === 0 ? 1 : -1
    const middleRatio = (index + 0.5) / halfWaves
    const endRatio = (index + 1) / halfWaves
    const control = {
      x: start.x + dx * middleRatio + normal.x * bend * side,
      y: start.y + dy * middleRatio + normal.y * bend * side,
    }
    const point = { x: start.x + dx * endRatio, y: start.y + dy * endRatio }
    segments.push(
      `Q ${format(control.x)} ${format(control.y)} ${format(point.x)} ${format(point.y)}`,
    )
  }
  return segments.join(' ')
}

/** path の数値を短く書く（丸めた後の -0 は 0 にする） */
function format(value: number): string {
  const rounded = Number(value.toFixed(PATH_DECIMALS))
  return String(rounded === 0 ? 0 : rounded)
}
