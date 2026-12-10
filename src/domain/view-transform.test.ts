import { describe, expect, test } from 'vitest'
import {
  MAX_CANVAS_PIXELS,
  MAX_ZOOM,
  MIN_ZOOM,
  canvasPixelRatio,
  clampTransform,
  clampZoom,
  fitScale,
  fittedSizeOf,
  fittedTransform,
  isZoomed,
  pageRenderScale,
  panTransform,
  pinchTransform,
  zoomFromPinch,
} from './view-transform.ts'

// SPEC_01「見るだけモード」: 通常はページ全体が画面に収まる大きさで表示する．ピンチで拡大・縮小し，
// 拡大中は指 1 本で表示位置を動かせる．ダブルタップで拡大を解除してページ全体の表示に戻す．
// SPEC_02「PDF 表示」: 画面の解像度（devicePixelRatio）に合わせて描く．

/** A4 縦（pt） */
const A4 = { width: 595, height: 842 }
/** タブレット縦向き相当の表示領域 */
const PORTRAIT = { width: 800, height: 1200 }
/** タブレット横向き相当の表示領域 */
const LANDSCAPE = { width: 1280, height: 700 }

describe('fitScale', () => {
  test('縦長の表示領域では，幅に合わせた倍率になる（高さは収まる）', () => {
    const scale = fitScale(A4, PORTRAIT)
    expect(scale).toBeCloseTo(800 / 595)
    expect(A4.height * scale).toBeLessThanOrEqual(PORTRAIT.height + 1e-9)
  })

  test('横長の表示領域では，高さに合わせた倍率になる（幅は収まる）', () => {
    const scale = fitScale(A4, LANDSCAPE)
    expect(scale).toBeCloseTo(700 / 842)
    expect(A4.width * scale).toBeLessThanOrEqual(LANDSCAPE.width)
  })

  test('ページと表示領域の縦横の比が同じなら，幅も高さもちょうど収まる', () => {
    expect(fitScale({ width: 100, height: 200 }, { width: 300, height: 600 })).toBeCloseTo(3)
  })

  test('ページの幅が 0 だとエラーになる', () => {
    expect(() => fitScale({ width: 0, height: 842 }, PORTRAIT)).toThrow(Error)
  })

  test('表示領域の高さが 0 だとエラーになる', () => {
    expect(() => fitScale(A4, { width: 800, height: 0 })).toThrow(Error)
  })

  test('表示領域の幅が負だとエラーになる', () => {
    expect(() => fitScale(A4, { width: -1, height: 800 })).toThrow(Error)
  })
})

describe('fittedSizeOf', () => {
  test('縦向きでは，ページの幅が表示領域の幅と同じになり，高さは収まる', () => {
    const size = fittedSizeOf(A4, PORTRAIT)
    expect(size.width).toBeCloseTo(800)
    expect(size.height).toBeLessThanOrEqual(PORTRAIT.height + 1e-9)
  })

  test('横向きでは，ページの高さが表示領域の高さと同じになり，幅は収まる', () => {
    const size = fittedSizeOf(A4, LANDSCAPE)
    expect(size.height).toBeCloseTo(700)
    expect(size.width).toBeLessThanOrEqual(LANDSCAPE.width)
  })

  test('ページの縦横の比を保つ', () => {
    const size = fittedSizeOf(A4, LANDSCAPE)
    expect(size.width / size.height).toBeCloseTo(A4.width / A4.height)
  })
})

describe('clampZoom', () => {
  test('拡大率の下限は 1（ページ全体），上限は 4', () => {
    expect(MIN_ZOOM).toBe(1)
    expect(MAX_ZOOM).toBe(4)
  })

  test('範囲内の拡大率はそのまま', () => {
    expect(clampZoom(2.5)).toBeCloseTo(2.5)
  })

  test('1 より小さい拡大率は 1 になる（ページ全体より小さくしない）', () => {
    expect(clampZoom(0.5)).toBe(MIN_ZOOM)
  })

  test('4 より大きい拡大率は 4 になる', () => {
    expect(clampZoom(10)).toBe(MAX_ZOOM)
  })

  test('範囲の両端はそのまま', () => {
    expect(clampZoom(1)).toBe(1)
    expect(clampZoom(4)).toBe(4)
  })
})

describe('isZoomed', () => {
  test('拡大率 1 は拡大中ではない', () => {
    expect(isZoomed(1)).toBe(false)
  })

  test('拡大率 2 は拡大中', () => {
    expect(isZoomed(2)).toBe(true)
  })

  test('1 にごくわずかな誤差が乗っただけでは拡大中としない', () => {
    expect(isZoomed(1.0000001)).toBe(false)
  })
})

describe('clampTransform', () => {
  const fitted = fittedSizeOf(A4, PORTRAIT)

  test('拡大していないとき，ページは表示領域の中央に置かれる', () => {
    const result = clampTransform({ zoom: 1, offsetX: 123, offsetY: -45 }, fitted, PORTRAIT)
    expect(result.offsetX).toBeCloseTo((PORTRAIT.width - fitted.width) / 2)
    expect(result.offsetY).toBeCloseTo((PORTRAIT.height - fitted.height) / 2)
  })

  test('拡大中に右へ動かし過ぎても，ページの左端より外（余白）は見えない', () => {
    const result = clampTransform({ zoom: 2, offsetX: 300, offsetY: -100 }, fitted, PORTRAIT)
    expect(result.offsetX).toBeCloseTo(0)
  })

  test('拡大中に左へ動かし過ぎても，ページの右端が表示領域の右端で止まる', () => {
    const result = clampTransform({ zoom: 2, offsetX: -5000, offsetY: -100 }, fitted, PORTRAIT)
    expect(result.offsetX).toBeCloseTo(PORTRAIT.width - fitted.width * 2)
  })

  test('拡大中に上下へ動かし過ぎても，ページの下端が表示領域の下端で止まる', () => {
    const result = clampTransform({ zoom: 2, offsetX: 0, offsetY: -99999 }, fitted, PORTRAIT)
    expect(result.offsetY).toBeCloseTo(PORTRAIT.height - fitted.height * 2)
  })

  test('拡大中で範囲内の位置はそのまま', () => {
    const result = clampTransform({ zoom: 2, offsetX: -200, offsetY: -300 }, fitted, PORTRAIT)
    expect(result).toEqual({ zoom: 2, offsetX: -200, offsetY: -300 })
  })

  test('範囲外の拡大率は 1〜4 に収める', () => {
    expect(clampTransform({ zoom: 9, offsetX: 0, offsetY: 0 }, fitted, PORTRAIT).zoom).toBe(4)
    expect(clampTransform({ zoom: 0.2, offsetX: 0, offsetY: 0 }, fitted, PORTRAIT).zoom).toBe(1)
  })
})

describe('fittedTransform', () => {
  test('拡大率 1 で，ページ全体が表示領域の中央に収まる', () => {
    const fitted = fittedSizeOf(A4, LANDSCAPE)
    const result = fittedTransform(fitted, LANDSCAPE)
    expect(result.zoom).toBe(1)
    expect(result.offsetX).toBeCloseTo((LANDSCAPE.width - fitted.width) / 2)
    expect(result.offsetY).toBeCloseTo(0)
  })
})

describe('panTransform', () => {
  test('指の動いた分だけ表示位置が動き，拡大率は変わらない', () => {
    expect(panTransform({ zoom: 2, offsetX: -100, offsetY: -50 }, 30, -20)).toEqual({
      zoom: 2,
      offsetX: -70,
      offsetY: -70,
    })
  })
})

describe('zoomFromPinch', () => {
  test('指の間隔が 2 倍になると，拡大率も 2 倍になる', () => {
    expect(zoomFromPinch(1, 100, 200)).toBeCloseTo(2)
  })

  test('指の間隔が半分になると，拡大率も半分になる', () => {
    expect(zoomFromPinch(3, 200, 100)).toBeCloseTo(1.5)
  })

  test('縮めすぎても拡大率は 1 より小さくならない', () => {
    expect(zoomFromPinch(1, 200, 50)).toBe(MIN_ZOOM)
  })

  test('広げすぎても拡大率は 4 を超えない', () => {
    expect(zoomFromPinch(2, 100, 1000)).toBe(MAX_ZOOM)
  })

  test('始めの指の間隔が 0 のときは，始めの拡大率のまま（0 で割らない）', () => {
    expect(zoomFromPinch(2, 0, 100)).toBeCloseTo(2)
  })
})

describe('pinchTransform', () => {
  test('ピンチの中心の下にあったページ上の点が，拡大後も中心の下にある', () => {
    const start = { zoom: 1, offsetX: 0, offsetY: 100 }
    const center = { x: 400, y: 600 }
    const result = pinchTransform(start, 2, center, center)
    // 中心の下のページ上の位置（拡大率 1 の座標）は，前後で同じになる
    const before = {
      x: (center.x - start.offsetX) / start.zoom,
      y: (center.y - start.offsetY) / start.zoom,
    }
    const after = {
      x: (center.x - result.offsetX) / result.zoom,
      y: (center.y - result.offsetY) / result.zoom,
    }
    expect(after.x).toBeCloseTo(before.x)
    expect(after.y).toBeCloseTo(before.y)
  })

  test('指の中点が動くと，ページもその分だけ動く', () => {
    const start = { zoom: 2, offsetX: -100, offsetY: -100 }
    const result = pinchTransform(start, 2, { x: 300, y: 300 }, { x: 350, y: 280 })
    expect(result.offsetX).toBeCloseTo(-50)
    expect(result.offsetY).toBeCloseTo(-120)
  })

  test('結果の拡大率は渡した値になる', () => {
    const result = pinchTransform(
      { zoom: 1, offsetX: 0, offsetY: 0 },
      3,
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    )
    expect(result.zoom).toBe(3)
  })
})

describe('canvasPixelRatio', () => {
  test('画素数が上限以内なら，画面の解像度のまま描く', () => {
    expect(canvasPixelRatio({ width: 800, height: 1131 }, 2)).toBeCloseTo(2)
  })

  test('画面の解像度が 0 以下なら 1 として扱う', () => {
    expect(canvasPixelRatio({ width: 800, height: 1131 }, 0)).toBeCloseTo(1)
  })

  test('画素数がちょうど上限なら，画面の解像度のまま描く', () => {
    expect(canvasPixelRatio({ width: 100, height: 100 }, 2, 40_000)).toBeCloseTo(2)
  })

  test('画素数が上限を超えるときは，上限に収まるまで解像度を下げる', () => {
    const cssSize = { width: 3200, height: 4524 }
    const ratio = canvasPixelRatio(cssSize, 2)
    expect(ratio).toBeLessThan(2)
    expect(cssSize.width * ratio * cssSize.height * ratio).toBeCloseTo(MAX_CANVAS_PIXELS, -2)
  })

  test('大きさが 0 だとエラーになる', () => {
    expect(() => canvasPixelRatio({ width: 0, height: 100 }, 2)).toThrow(Error)
  })
})

describe('pageRenderScale', () => {
  test('拡大率 1 では，収まる倍率に画面の解像度を掛けた倍率で描く', () => {
    expect(pageRenderScale(A4, PORTRAIT, 1, 2)).toBeCloseTo(fitScale(A4, PORTRAIT) * 2)
  })

  test('拡大率 2 では，拡大率 1 の 2 倍の倍率で描く（ぼやけない）', () => {
    expect(pageRenderScale(A4, PORTRAIT, 2, 2)).toBeCloseTo(pageRenderScale(A4, PORTRAIT, 1, 2) * 2)
  })

  test('拡大率 4 で解像度が高くても，描く画素数は上限を超えない', () => {
    const scale = pageRenderScale(A4, PORTRAIT, 4, 3)
    expect(A4.width * scale * A4.height * scale).toBeLessThanOrEqual(MAX_CANVAS_PIXELS * 1.0001)
  })
})
