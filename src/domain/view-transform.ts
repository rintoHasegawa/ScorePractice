// 見るだけモードの拡大・表示位置の計算（収まる倍率，拡大率の範囲，表示位置の制限，描く解像度）．
// 拡大率（zoom）は「ページ全体が画面に収まる大きさ」を 1 とした倍率で表す．
import type { Point, Size } from './geometry.ts'

/** 拡大率の下限（ページ全体が画面に収まる大きさ） */
export const MIN_ZOOM = 1

/** 拡大率の上限 */
export const MAX_ZOOM = 4

/** 拡大率を「拡大していない」とみなす誤差（小数の誤差で拡大中と判定しないため） */
const ZOOM_EPSILON = 0.01

/**
 * 1 枚の canvas に描く画素数の上限．
 * ブラウザの canvas の大きさの制限と，タブレットのメモリを超えないようにする（PDF.js の閲覧画面の既定値と同じ 2^24 程度）
 */
export const MAX_CANVAS_PIXELS = 16_777_216

/**
 * 表示の状態．offsetX・offsetY は，表示領域の左上から見たページの左上の位置（CSS ピクセル）
 */
export interface ViewTransform {
  zoom: number
  offsetX: number
  offsetY: number
}

/** 大きさが正の値かを確かめる */
function assertPositiveSize(size: Size, name: string): void {
  if (!(size.width > 0 && size.height > 0)) {
    throw new Error(`${name} の幅と高さは正の値にしてください: ${size.width} x ${size.height}`)
  }
}

/**
 * ページ全体が表示領域に収まる倍率（縦横の比は保つ）．
 * @param pageSize ページの大きさ（PDF の pt）
 * @param containerSize 表示領域の大きさ（CSS ピクセル）
 * @returns 1 pt を何 CSS ピクセルで表示するか
 */
export function fitScale(pageSize: Size, containerSize: Size): number {
  assertPositiveSize(pageSize, 'pageSize')
  assertPositiveSize(containerSize, 'containerSize')
  return Math.min(containerSize.width / pageSize.width, containerSize.height / pageSize.height)
}

/**
 * 拡大率 1 のときのページの表示の大きさ（ページ全体が表示領域に収まる大きさ．CSS ピクセル）
 * @param pageSize ページの大きさ（PDF の pt）
 * @param containerSize 表示領域の大きさ（CSS ピクセル）
 */
export function fittedSizeOf(pageSize: Size, containerSize: Size): Size {
  const scale = fitScale(pageSize, containerSize)
  return { width: pageSize.width * scale, height: pageSize.height * scale }
}

/**
 * ページを canvas に描くときの倍率（1 pt を canvas の何画素で描くか）．
 * 拡大率と画面の解像度に合わせ，画素数の上限（MAX_CANVAS_PIXELS）を超えないようにする．
 * @param pageSize ページの大きさ（PDF の pt）
 * @param containerSize 表示領域の大きさ（CSS ピクセル）
 * @param zoom 拡大率（ページ全体が収まる大きさが 1）
 * @param devicePixelRatio 画面の解像度（window.devicePixelRatio）
 */
export function pageRenderScale(
  pageSize: Size,
  containerSize: Size,
  zoom: number,
  devicePixelRatio: number,
): number {
  const scale = fitScale(pageSize, containerSize) * zoom
  const cssSize = { width: pageSize.width * scale, height: pageSize.height * scale }
  return scale * canvasPixelRatio(cssSize, devicePixelRatio)
}

/** 拡大率を MIN_ZOOM〜MAX_ZOOM に収める */
export function clampZoom(zoom: number): number {
  return Math.min(Math.max(zoom, MIN_ZOOM), MAX_ZOOM)
}

/** 拡大中か（ページ全体の表示より大きく表示しているか） */
export function isZoomed(zoom: number): boolean {
  return zoom > MIN_ZOOM + ZOOM_EPSILON
}

/** 1 つの軸について，ページの位置を表示領域に合わせて制限する */
function clampAxisOffset(offset: number, contentLength: number, containerLength: number): number {
  // ページが表示領域より小さい軸は，中央に置く
  if (contentLength <= containerLength) return (containerLength - contentLength) / 2
  // ページが大きい軸は，ページの外側（余白）が見えない範囲に収める
  return Math.min(Math.max(offset, containerLength - contentLength), 0)
}

/**
 * 拡大率と表示位置を，表示できる範囲に収める．
 * 拡大率は MIN_ZOOM〜MAX_ZOOM に，位置はページの外側が見えないように（小さい軸は中央に）する．
 * @param fittedSize 拡大率 1 のときのページの表示の大きさ（CSS ピクセル）
 * @param containerSize 表示領域の大きさ（CSS ピクセル）
 */
export function clampTransform(
  transform: ViewTransform,
  fittedSize: Size,
  containerSize: Size,
): ViewTransform {
  const zoom = clampZoom(transform.zoom)
  return {
    zoom,
    offsetX: clampAxisOffset(transform.offsetX, fittedSize.width * zoom, containerSize.width),
    offsetY: clampAxisOffset(transform.offsetY, fittedSize.height * zoom, containerSize.height),
  }
}

/** ページ全体を表示領域の中央に収めた表示の状態（拡大の解除） */
export function fittedTransform(fittedSize: Size, containerSize: Size): ViewTransform {
  return clampTransform({ zoom: MIN_ZOOM, offsetX: 0, offsetY: 0 }, fittedSize, containerSize)
}

/** 表示位置を指の動いた分だけ動かす（範囲の制限はしない．clampTransform と組み合わせる） */
export function panTransform(start: ViewTransform, deltaX: number, deltaY: number): ViewTransform {
  return { ...start, offsetX: start.offsetX + deltaX, offsetY: start.offsetY + deltaY }
}

/**
 * ピンチの途中の表示の状態．ピンチを始めたときに 2 本の指の中点の下にあったページ上の点が，
 * 今の中点の下に来るようにする（範囲の制限はしない．clampTransform と組み合わせる）．
 * @param start ピンチを始めたときの表示の状態
 * @param zoom 新しい拡大率（clampZoom で範囲に収めてから渡す）
 * @param startCenter ピンチを始めたときの 2 本の指の中点（表示領域の左上から見た CSS ピクセル）
 * @param currentCenter 今の 2 本の指の中点
 */
export function pinchTransform(
  start: ViewTransform,
  zoom: number,
  startCenter: Point,
  currentCenter: Point,
): ViewTransform {
  const ratio = zoom / start.zoom
  return {
    zoom,
    offsetX: currentCenter.x - (startCenter.x - start.offsetX) * ratio,
    offsetY: currentCenter.y - (startCenter.y - start.offsetY) * ratio,
  }
}

/**
 * ピンチの指の間隔から新しい拡大率を求める（MIN_ZOOM〜MAX_ZOOM に収める）．
 * @param startZoom ピンチを始めたときの拡大率
 * @param startDistancePx ピンチを始めたときの 2 本の指の間隔
 * @param currentDistancePx 今の 2 本の指の間隔
 */
export function zoomFromPinch(
  startZoom: number,
  startDistancePx: number,
  currentDistancePx: number,
): number {
  if (startDistancePx <= 0) return clampZoom(startZoom)
  return clampZoom((startZoom * currentDistancePx) / startDistancePx)
}

/**
 * canvas に描くときの，CSS ピクセル 1 つあたりの画素数．
 * 画面の解像度（devicePixelRatio）に合わせて描くが，画素数が MAX_CANVAS_PIXELS を超える場合は下げる
 * （下げた分は CSS で引き伸ばして表示するため，少しぼやける）．
 * @param cssSize canvas を表示する大きさ（CSS ピクセル）
 * @param devicePixelRatio 画面の解像度（window.devicePixelRatio）
 */
export function canvasPixelRatio(
  cssSize: Size,
  devicePixelRatio: number,
  maxPixels: number = MAX_CANVAS_PIXELS,
): number {
  assertPositiveSize(cssSize, 'cssSize')
  const ratio = devicePixelRatio > 0 ? devicePixelRatio : 1
  const pixels = cssSize.width * ratio * cssSize.height * ratio
  if (pixels <= maxPixels) return ratio
  return Math.sqrt(maxPixels / (cssSize.width * cssSize.height))
}
