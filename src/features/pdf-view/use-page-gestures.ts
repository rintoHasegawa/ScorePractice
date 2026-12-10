// 見るだけモードのタッチ操作（スワイプ・端のタップ・ピンチ・拡大中の移動・ダブルタップ）を受け付けるフック．
// 判定の計算は src/domain/ の関数に任せ，ここではポインターイベントの受け付けと状態の受け渡しだけを行う．
import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { distanceBetween, midpointOf } from '../../domain/geometry.ts'
import type { Point, Size } from '../../domain/geometry.ts'
import type { PageDirection } from '../../domain/page-navigation.ts'
import { classifyStroke, isDoubleTap, tapZoneAt } from '../../domain/touch-gesture.ts'
import type { TapRecord } from '../../domain/touch-gesture.ts'
import {
  clampTransform,
  isZoomed,
  panTransform,
  pinchTransform,
  zoomFromPinch,
} from '../../domain/view-transform.ts'
import type { ViewTransform } from '../../domain/view-transform.ts'

/** タッチ操作で呼ぶ処理と，判定に要る今の表示の状態 */
export interface PageGestureHandlers {
  /** 今の表示の状態 */
  getTransform: () => ViewTransform
  /** 拡大率 1 のときのページの表示の大きさと，表示領域の大きさ．まだ決まっていなければ null */
  getLayout: () => { fittedSize: Size; containerSize: Size } | null
  /** 指の動きに合わせて表示の状態を変える（ピンチ・移動の途中．描き直しはしない） */
  onTransformChange: (transform: ViewTransform) => void
  /** ピンチを終えたとき．その拡大率で描き直す */
  onZoomCommit: (transform: ViewTransform) => void
  /** ページ送り（スワイプ・端のタップ） */
  onTurnPage: (direction: PageDirection) => void
  /** ダブルタップ（拡大の解除） */
  onResetZoom: () => void
}

/** 指を置いてからの操作の状態 */
type Gesture =
  | { kind: 'idle' }
  | {
      kind: 'single'
      pointerId: number
      start: Point
      startTimeMs: number
      startTransform: ViewTransform
    }
  | { kind: 'pinch'; startDistancePx: number; startCenter: Point; startTransform: ViewTransform }
  /** ピンチの後，残りの指が離れるのを待っている（残った指でタップ・スワイプにしない） */
  | { kind: 'pinch-ending' }

/**
 * 表示領域の要素でタッチ操作を受け付ける．
 * 要素には CSS で touch-action: none を指定し，ブラウザ自身の拡大・スクロールを止めておくこと．
 */
export function usePageGestures(
  surfaceRef: RefObject<HTMLElement | null>,
  handlers: PageGestureHandlers,
): void {
  // 登録したイベントの処理から，常に最新の handlers を呼ぶ
  const handlersRef = useRef(handlers)
  useEffect(() => {
    handlersRef.current = handlers
  })

  useEffect(() => {
    const surface = surfaceRef.current
    if (surface === null) return
    const pointers = new Map<number, Point>()
    let gesture: Gesture = { kind: 'idle' }
    let lastTap: TapRecord | null = null

    const pointOf = (event: PointerEvent): Point => {
      const rect = surface.getBoundingClientRect()
      return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }

    const startPinch = () => {
      const [first, second] = [...pointers.values()]
      if (first === undefined || second === undefined) return
      gesture = {
        kind: 'pinch',
        startDistancePx: distanceBetween(first, second),
        startCenter: midpointOf(first, second),
        startTransform: handlersRef.current.getTransform(),
      }
    }

    const handlePointerDown = (event: PointerEvent) => {
      // マウスは左ボタンだけを受け付ける
      if (event.pointerType === 'mouse' && event.button !== 0) return
      // 指を表示領域の外へ動かしても，離すまでのイベントを受け取る
      surface.setPointerCapture(event.pointerId)
      pointers.set(event.pointerId, pointOf(event))
      if (pointers.size === 1) {
        gesture = {
          kind: 'single',
          pointerId: event.pointerId,
          start: pointOf(event),
          startTimeMs: event.timeStamp,
          startTransform: handlersRef.current.getTransform(),
        }
      } else if (pointers.size === 2) {
        startPinch()
      }
    }

    const handlePointerMove = (event: PointerEvent) => {
      if (!pointers.has(event.pointerId)) return
      pointers.set(event.pointerId, pointOf(event))
      const layout = handlersRef.current.getLayout()
      if (layout === null) return
      if (gesture.kind === 'single' && gesture.pointerId === event.pointerId) {
        // 拡大していないときの指 1 本の動きはスワイプとして離したときに判定する
        if (!isZoomed(gesture.startTransform.zoom)) return
        const point = pointOf(event)
        const moved = panTransform(
          gesture.startTransform,
          point.x - gesture.start.x,
          point.y - gesture.start.y,
        )
        handlersRef.current.onTransformChange(
          clampTransform(moved, layout.fittedSize, layout.containerSize),
        )
      } else if (gesture.kind === 'pinch') {
        const [first, second] = [...pointers.values()]
        if (first === undefined || second === undefined) return
        const zoom = zoomFromPinch(
          gesture.startTransform.zoom,
          gesture.startDistancePx,
          distanceBetween(first, second),
        )
        const pinched = pinchTransform(
          gesture.startTransform,
          zoom,
          gesture.startCenter,
          midpointOf(first, second),
        )
        handlersRef.current.onTransformChange(
          clampTransform(pinched, layout.fittedSize, layout.containerSize),
        )
      }
    }

    const handleTap = (point: Point, timeMs: number) => {
      const tap: TapRecord = { point, timeMs }
      // ダブルタップの 2 回目は，端であってもページを送らない（2 ページ進んでしまうのを防ぐ）
      if (isDoubleTap(lastTap, tap)) {
        lastTap = null
        handlersRef.current.onResetZoom()
        return
      }
      lastTap = tap
      const layout = handlersRef.current.getLayout()
      if (layout === null) return
      const zone = tapZoneAt(point.x, layout.containerSize.width)
      if (zone !== 'center') handlersRef.current.onTurnPage(zone)
    }

    const handlePointerEnd = (event: PointerEvent) => {
      if (!pointers.has(event.pointerId)) return
      const point = pointOf(event)
      pointers.delete(event.pointerId)
      const isCancelled = event.type === 'pointercancel'
      if (gesture.kind === 'pinch') {
        // ピンチを終えたら，その拡大率で描き直す
        handlersRef.current.onZoomCommit(handlersRef.current.getTransform())
        gesture = pointers.size === 0 ? { kind: 'idle' } : { kind: 'pinch-ending' }
        lastTap = null
        return
      }
      if (gesture.kind === 'single' && gesture.pointerId === event.pointerId && !isCancelled) {
        const stroke = classifyStroke(gesture.start, point, event.timeStamp - gesture.startTimeMs)
        if (stroke.kind === 'tap') {
          handleTap(point, event.timeStamp)
        } else {
          lastTap = null
          // 拡大中のスワイプは表示位置の移動として扱い，ページを送らない
          if (stroke.kind === 'swipe' && !isZoomed(gesture.startTransform.zoom)) {
            handlersRef.current.onTurnPage(stroke.direction)
          }
        }
      }
      if (pointers.size === 0) gesture = { kind: 'idle' }
    }

    surface.addEventListener('pointerdown', handlePointerDown)
    surface.addEventListener('pointermove', handlePointerMove)
    surface.addEventListener('pointerup', handlePointerEnd)
    surface.addEventListener('pointercancel', handlePointerEnd)
    return () => {
      surface.removeEventListener('pointerdown', handlePointerDown)
      surface.removeEventListener('pointermove', handlePointerMove)
      surface.removeEventListener('pointerup', handlePointerEnd)
      surface.removeEventListener('pointercancel', handlePointerEnd)
    }
  }, [surfaceRef])
}
