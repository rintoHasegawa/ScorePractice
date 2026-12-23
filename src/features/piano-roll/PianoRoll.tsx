// 落ちる音符の表示．画面の下の鍵盤に向かって，音符の帯が上から落ちてくる様子を canvas に描く（SPEC_01「落ちる音符の表示」）．
// 再生中は requestAnimationFrame で 1 フレームごとに再生位置を読み直して描く（React の state は更新しない）．
// 止まっている間は，指で上下にドラッグして再生位置を前後に動かせる（指を離した位置を知らせる）．
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { KeyboardRange } from '../../domain/piano-keyboard.ts'
import { pianoRollFrameOf, positionAfterDrag, wrapLivePosition } from '../../domain/piano-roll.ts'
import type { PianoRollFrame, PianoRollTimeline, RollFallSpeed } from '../../domain/piano-roll.ts'
import type { Hand } from '../../domain/playback-score.ts'
import { drawPianoRoll } from './draw-piano-roll.ts'
import './PianoRoll.css'

interface PianoRollProps {
  /** 表示する並び．楽譜を読み込むまでは null（帯も鍵盤も描かず，message を出す） */
  timeline: PianoRollTimeline | null
  /** 表示する鍵盤の範囲 */
  keyboardRange: KeyboardRange
  /** 止まっている間（カウント中を含む）の再生位置（表示する並びの拍数） */
  positionBeats: number
  /** 縦の縮尺を決める基準テンポ（4 分音符 / 分．曲の最初のテンポ．上書きしていればその値） */
  baseBpm: number
  /** 落ちる速さ（縦の縮尺を決める） */
  fallSpeed: RollFallSpeed
  /** 再生中か（true の間は，getLivePositionBeats で読んだ位置を 1 フレームごとに描く） */
  isPlaying: boolean
  /** 再生中の今の位置（表示する並びの拍数．ループ中は範囲の終わりを越えることがある）．読めなければ null */
  getLivePositionBeats: () => number | null
  /**
   * 再生で鳴らす受け持ち（ほかの手の帯は，自分が弾く側として描く）．
   * melody を含まなければメロディの帯は出さない（メロディは自分が弾く側ではないため）
   */
  audibleHands: readonly Hand[]
  /** 指のドラッグで再生位置を動かせるか（止まっている間だけ true にする） */
  canDrag: boolean
  /** ドラッグを終えたときに，指を離した位置（表示する並びの拍数）を渡して呼ばれる */
  onSeekRequest: (positionBeats: number) => void
  /** 帯の代わりに出す案内（楽譜の読み込み中等）．無ければ null */
  message?: string | null
}

/** 落ちる音符の表示の様子を調べる，開発時だけの入口（e2e のテストと動作確認で，canvas に描いた内容を読むために使う） */
export interface PianoRollDebugHandle {
  /** 最後に描いた内容（帯・鍵・線の位置は canvas の左上からの CSS の px）．まだ描いていなければ null */
  snapshot: () => PianoRollFrame | null
}

declare global {
  interface Window {
    /** 開発時だけ置く，落ちる音符の表示の様子を調べる入口（PianoRollDebugHandle） */
    __scorePracticePianoRoll?: PianoRollDebugHandle
  }
}

/** 描く領域の大きさ（CSS の px） */
interface AreaSize {
  widthPx: number
  heightPx: number
}

/** 指を置いてから離すまでの様子 */
interface DragState {
  pointerId: number
  startYPx: number
  /** 指を置いたときの再生位置（拍数） */
  startBeats: number
  /** 今の指の位置にあたる再生位置（拍数） */
  positionBeats: number
  /** 動かし始めたか（DRAG_THRESHOLD_PX より動くまでは，触れただけとして位置を変えない） */
  isDragging: boolean
}

/** これより指が動いたらドラッグとする（px．触れただけで位置が動かないようにする） */
const DRAG_THRESHOLD_PX = 6

/** 再生中に data-position-beats・data-active-midis を書き換える間隔（ミリ秒．毎フレーム書き換えると重いため） */
const ATTRIBUTE_UPDATE_INTERVAL_MS = 100

/** data-position-beats に出す桁（小数第 3 位まで） */
const POSITION_ATTRIBUTE_DIGITS = 3

/** 落ちる音符の表示 */
function PianoRoll({
  timeline,
  keyboardRange,
  positionBeats,
  baseBpm,
  fallSpeed,
  isPlaying,
  getLivePositionBeats,
  audibleHands,
  canDrag,
  onSeekRequest,
  message = null,
}: PianoRollProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState<AreaSize | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const frameRef = useRef<PianoRollFrame | null>(null)
  const lastAttributeUpdateRef = useRef(0)

  // 画面の大きさ・向きが変わったら描き直す
  useEffect(() => {
    const element = containerRef.current
    if (element === null) return
    const update = () => {
      const widthPx = element.clientWidth
      const heightPx = element.clientHeight
      setSize((prev) =>
        prev !== null && prev.widthPx === widthPx && prev.heightPx === heightPx
          ? prev
          : { widthPx, heightPx },
      )
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  /** 今描く再生位置（再生中は再生の時計から，ドラッグ中は指の位置から） */
  const currentPosition = useEffectEvent((): number => {
    if (timeline === null) return 0
    if (isPlaying) {
      const live = getLivePositionBeats()
      return live === null ? positionBeats : wrapLivePosition(timeline, live)
    }
    const drag = dragRef.current
    if (drag !== null && drag.isDragging) return drag.positionBeats
    return positionBeats
  })

  /** 今の様子を描く．isThrottled なら，属性の書き換えを ATTRIBUTE_UPDATE_INTERVAL_MS に 1 回に抑える */
  const draw = useEffectEvent((isThrottled: boolean) => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (canvas === null || container === null) return
    if (timeline === null || size === null || size.widthPx <= 0 || size.heightPx <= 0) {
      frameRef.current = null
      return
    }
    // 端末の画素密度に合わせた画素数で描き，ぼやけないようにする（座標は CSS の px で扱う）
    const ratio = window.devicePixelRatio || 1
    const pixelWidth = Math.round(size.widthPx * ratio)
    const pixelHeight = Math.round(size.heightPx * ratio)
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight
    const ctx = canvas.getContext('2d')
    if (ctx === null) return
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    const frame = pianoRollFrameOf({
      timeline,
      keyboardRange,
      positionBeats: currentPosition(),
      widthPx: size.widthPx,
      heightPx: size.heightPx,
      baseBpm,
      fallSpeed,
      audibleHands,
    })
    drawPianoRoll(ctx, frame)
    frameRef.current = frame
    const nowMs = performance.now()
    if (isThrottled && nowMs - lastAttributeUpdateRef.current < ATTRIBUTE_UPDATE_INTERVAL_MS) return
    lastAttributeUpdateRef.current = nowMs
    // 再生中は頻繁に変わるため，React を通さずに直接書き換える
    container.dataset.positionBeats = frame.positionBeats.toFixed(POSITION_ATTRIBUTE_DIGITS)
    container.dataset.activeMidis = frame.activeMidis.join(',')
    container.dataset.activeMelodyMidis = frame.keys
      .filter((key) => key.activeHand === 'melody')
      .map((key) => key.midi)
      .join(',')
  })

  // 止まっている間は，描き直すたびに（位置・設定・大きさが変わったら）1 度だけ描く
  useEffect(() => {
    if (!isPlaying) draw(false)
  })

  // 再生中は 1 フレームごとに再生位置を読み直して描く
  useEffect(() => {
    if (!isPlaying) return
    // 再生が始まったらドラッグは取りやめる（再生中のドラッグは受け付けない）
    dragRef.current = null
    let requestId = 0
    const tick = () => {
      draw(true)
      requestId = window.requestAnimationFrame(tick)
    }
    requestId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(requestId)
  }, [isPlaying])

  const canStartDrag = useEffectEvent(() => canDrag && !isPlaying && timeline !== null)
  const dragPositionOf = useEffectEvent((drag: DragState, clientYPx: number): number => {
    const frame = frameRef.current
    if (frame === null || timeline === null) return drag.startBeats
    return positionAfterDrag(
      drag.startBeats,
      clientYPx - drag.startYPx,
      frame.pxPerBeat,
      timeline.endBeats,
    )
  })
  const requestSeek = useEffectEvent((beats: number) => onSeekRequest(beats))

  // 指のドラッグで再生位置を動かす．縦の動きはブラウザのスクロールに使わせない（touch-action: none）
  useEffect(() => {
    const element = containerRef.current
    if (element === null) return
    const handlePointerDown = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return
      if (!event.isPrimary || !canStartDrag()) {
        dragRef.current = null
        return
      }
      const startBeats = currentPosition()
      dragRef.current = {
        pointerId: event.pointerId,
        startYPx: event.clientY,
        startBeats,
        positionBeats: startBeats,
        isDragging: false,
      }
      element.setPointerCapture(event.pointerId)
    }
    const handlePointerMove = (event: PointerEvent) => {
      const drag = dragRef.current
      if (drag === null || drag.pointerId !== event.pointerId) return
      if (!canStartDrag()) {
        dragRef.current = null
        draw(false)
        return
      }
      if (!drag.isDragging && Math.abs(event.clientY - drag.startYPx) < DRAG_THRESHOLD_PX) return
      dragRef.current = {
        ...drag,
        isDragging: true,
        positionBeats: dragPositionOf(drag, event.clientY),
      }
      draw(false)
    }
    const handlePointerUp = (event: PointerEvent) => {
      const drag = dragRef.current
      if (drag === null || drag.pointerId !== event.pointerId) return
      dragRef.current = null
      if (drag.isDragging && canStartDrag()) requestSeek(dragPositionOf(drag, event.clientY))
      draw(false)
    }
    const handlePointerCancel = () => {
      dragRef.current = null
      draw(false)
    }
    element.addEventListener('pointerdown', handlePointerDown)
    element.addEventListener('pointermove', handlePointerMove)
    element.addEventListener('pointerup', handlePointerUp)
    element.addEventListener('pointercancel', handlePointerCancel)
    return () => {
      element.removeEventListener('pointerdown', handlePointerDown)
      element.removeEventListener('pointermove', handlePointerMove)
      element.removeEventListener('pointerup', handlePointerUp)
      element.removeEventListener('pointercancel', handlePointerCancel)
    }
  }, [])

  // 開発時だけ，描いた内容を調べる入口を置く
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const handle: PianoRollDebugHandle = { snapshot: () => frameRef.current }
    window.__scorePracticePianoRoll = handle
    return () => {
      if (window.__scorePracticePianoRoll === handle) delete window.__scorePracticePianoRoll
    }
  }, [])

  return (
    <div
      ref={containerRef}
      className="piano-roll"
      data-testid="piano-roll"
      // e2e のテストが鍵盤の範囲を確かめるための値（data-position-beats・data-active-midis は描くたびに直接書き換える）
      data-lowest-midi={keyboardRange.lowestMidi}
      data-highest-midi={keyboardRange.highestMidi}
    >
      <canvas ref={canvasRef} className="piano-roll__canvas" data-testid="piano-roll-canvas" />
      {message !== null && <p className="piano-roll__message">{message}</p>}
    </div>
  )
}

export default PianoRoll
