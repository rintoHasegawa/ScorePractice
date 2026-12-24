// e2e で指の操作（スワイプ・ピンチ・タップ）を再現する補助関数．
// Chromium の CDP（Input.dispatchTouchEvent）で，複数の指と指の移動を送る．
import type { CDPSession, Locator, Page } from '@playwright/test'

/** 画面上の点（ビューポートの左上から見た CSS ピクセル） */
export interface TouchPoint {
  x: number
  y: number
}

/** 指の移動を何段階に分けて送るか */
const MOVE_STEPS = 8

/** 要素の大きさを測り直す回数の上限と，測り直すまでの間隔（ミリ秒） */
const BOX_RETRY_COUNT = 20
const BOX_RETRY_INTERVAL_MS = 50

/**
 * 要素の左上と大きさ（ビューポート基準）．
 * 描き直しで要素が差し替えられる瞬間（PDF のページを拡大後に描き直すとき等）に測ると，大きさが取れないことがある．
 * その場合は少し待って測り直す
 */
export async function boxOf(
  locator: Locator,
): Promise<{ x: number; y: number; width: number; height: number }> {
  for (let attempt = 0; attempt < BOX_RETRY_COUNT; attempt += 1) {
    const box = await locator.boundingBox()
    if (box !== null) return box
    await locator.page().waitForTimeout(BOX_RETRY_INTERVAL_MS)
  }
  throw new Error('要素が表示されていません')
}

/** CDP の操作口を開く */
export async function openTouchSession(page: Page): Promise<CDPSession> {
  return page.context().newCDPSession(page)
}

/** 2 点の間を割合 t で結んだ点 */
function lerp(a: TouchPoint, b: TouchPoint, t: number): TouchPoint {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

/**
 * 指 1 本で from から to へ動かして離す（スワイプ・拡大中の表示位置の移動）．
 * 置いた・動かした・離したを続けて送る．1 つずつ処理が済むのを待つと，画面の処理が重いときに
 * 指を置いていた時間が延び，アプリがスワイプとみなす上限（800 ms）を超えることがある
 */
export async function swipe(session: CDPSession, from: TouchPoint, to: TouchPoint): Promise<void> {
  const points = Array.from({ length: MOVE_STEPS }, (_, index) =>
    lerp(from, to, (index + 1) / MOVE_STEPS),
  )
  await Promise.all([
    session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: from.x, y: from.y, id: 1 }],
    }),
    ...points.map((point) =>
      session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: point.x, y: point.y, id: 1 }],
      }),
    ),
    session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }),
  ])
}

/**
 * 指 2 本で center を中心にピンチする．
 * @param startDistance 始めの指の間隔（CSS ピクセル）
 * @param endDistance 終わりの指の間隔（広げると拡大）
 */
export async function pinch(
  session: CDPSession,
  center: TouchPoint,
  startDistance: number,
  endDistance: number,
): Promise<void> {
  const fingersAt = (distance: number) => [
    { x: center.x - distance / 2, y: center.y, id: 1 },
    { x: center.x + distance / 2, y: center.y, id: 2 },
  ]
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: fingersAt(startDistance),
  })
  for (let step = 1; step <= MOVE_STEPS; step++) {
    const distance = startDistance + ((endDistance - startDistance) * step) / MOVE_STEPS
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: fingersAt(distance),
    })
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}
