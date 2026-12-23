// 落ちる音符の表示．画面の下の鍵盤に向かって，音符の帯が上から落ちてくる様子を canvas に描く（SPEC_01「落ちる音符の表示」）．
// 再生中は requestAnimationFrame で 1 フレームごとに再生位置を読み直して描く（React の state は更新しない）．
// 指の上下のドラッグとホイールで再生位置を前後に動かせる（再生中・カウント中は，一時停止を頼んでから動かす）．
// 動かしている間の滑らかな位置はここだけで持ち，移り先の小節の頭を知らせる．
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { KeyboardRange } from '../../domain/piano-keyboard.ts'
import {
  pianoRollFrameOf,
  positionAfterDrag,
  rollScrollTargetOf,
  rollSeekTargetOf,
  wheelDeltaPxOf,
  wrapLivePosition,
} from '../../domain/piano-roll.ts'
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
  /** 再生中またはカウント中か（true になったら，ドラッグ・ホイールの途中でも取りやめて再生の位置を描く） */
  isRunning: boolean
  /** 再生中の今の位置（表示する並びの拍数．ループ中は範囲の終わりを越えることがある）．読めなければ null */
  getLivePositionBeats: () => number | null
  /**
   * 再生で鳴らす受け持ち（ほかの手の帯は，自分が弾く側として描く）．
   * melody を含まなければメロディの帯は出さない（メロディは自分が弾く側ではないため）
   */
  audibleHands: readonly Hand[]
  /** 指のドラッグ・ホイールで再生位置を動かせるか（再生中・カウント中も true．音の読み込み中等は false） */
  canMovePosition: boolean
  /** ドラッグ・ホイールで位置を動かし始めるときに呼ばれる．再生中・カウント中なら，その場で一時停止する */
  onPauseRequest: () => void
  /**
   * 移り先の小節の頭が決まったときに，その再生位置（読み込んだ楽譜の steps の添字）を渡して呼ばれる．
   * ドラッグでは指を離したとき，ホイールでは回している間に移り先が変わるたび
   */
  onSeekRequest: (stepIndex: number) => void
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
  /** 起点の指の位置（指を置いた所．再生を一時停止して動かし始めたときは，その時点の所） */
  startYPx: number
  /** 起点の再生位置（拍数） */
  startBeats: number
  /** 今の指の位置にあたる再生位置（拍数） */
  positionBeats: number
  /** 動かし始めたか（DRAG_THRESHOLD_PX より動くまでは，触れただけとして位置を変えない） */
  isDragging: boolean
}

/** ホイールを回し始めてから，止まって小節の頭に落ち着くまでの様子 */
interface WheelState {
  /** 動かし始める前に回した量（px．下へ回すと正） */
  pendingPx: number
  /** 動かし始めたか（DRAG_THRESHOLD_PX より回すまでは，位置を変えない） */
  isScrolling: boolean
  /** 動かし始めたときの再生位置（拍数） */
  startBeats: number
  /** 回した量にあたる今の位置（拍数） */
  positionBeats: number
  /** 最後に知らせた移り先（steps の添字）．まだなら null */
  targetStepIndex: number | null
}

/** これより指・ホイールが動いたら位置を動かし始める（px．触れただけで位置が動いたり再生が止まったりしないようにする） */
const DRAG_THRESHOLD_PX = 6

/** ホイールがこの間止まったら，小節の頭に落ち着かせる（ミリ秒） */
const WHEEL_SETTLE_MS = 150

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
  isRunning,
  getLivePositionBeats,
  audibleHands,
  canMovePosition,
  onPauseRequest,
  onSeekRequest,
  message = null,
}: PianoRollProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState<AreaSize | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const wheelRef = useRef<WheelState | null>(null)
  const wheelTimerRef = useRef<number | null>(null)
  const frameRef = useRef<PianoRollFrame | null>(null)
  const lastAttributeUpdateRef = useRef(0)

  /** ホイールの様子を捨て，落ち着かせるタイマーを止める */
  const clearWheel = useEffectEvent(() => {
    if (wheelTimerRef.current !== null) window.clearTimeout(wheelTimerRef.current)
    wheelTimerRef.current = null
    wheelRef.current = null
  })
  /** ドラッグとホイールを取りやめる */
  const cancelMove = useEffectEvent(() => {
    dragRef.current = null
    clearWheel()
  })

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

  /**
   * 今描く再生位置（ドラッグ・ホイールで動かしている間はその位置，再生中は再生の時計から）．
   * 一時停止を頼んだ直後は isPlaying がまだ true のことがあるため，動かしている位置を先に見る
   */
  const currentPosition = useEffectEvent((): number => {
    if (timeline === null) return 0
    const drag = dragRef.current
    if (drag !== null && drag.isDragging) return drag.positionBeats
    const wheel = wheelRef.current
    if (wheel !== null && wheel.isScrolling) return wheel.positionBeats
    if (isPlaying) {
      const live = getLivePositionBeats()
      return live === null ? positionBeats : wrapLivePosition(timeline, live)
    }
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

  // 別の操作で再生が始まった・動かせなくなった・表示する並びが変わったら，ドラッグとホイールは取りやめる．
  // 自分で頼んだ一時停止では isRunning が false になるだけなので，取りやめない
  useEffect(() => {
    if (isRunning || !canMovePosition) cancelMove()
  }, [isRunning, canMovePosition])
  useEffect(() => cancelMove, [timeline])

  // 止まっている間は，描き直すたびに（位置・設定・大きさが変わったら）1 度だけ描く
  useEffect(() => {
    if (!isPlaying) draw(false)
  })

  // 再生中は 1 フレームごとに再生位置を読み直して描く
  useEffect(() => {
    if (!isPlaying) return
    let requestId = 0
    const tick = () => {
      draw(true)
      requestId = window.requestAnimationFrame(tick)
    }
    requestId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(requestId)
  }, [isPlaying])

  const canMove = useEffectEvent(() => canMovePosition && timeline !== null)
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
  /** 指が DRAG_THRESHOLD_PX を超えて動いたときの，動かし始めの様子．再生中・カウント中なら一時停止を頼む */
  const beginDrag = useEffectEvent((drag: DragState, clientYPx: number): DragState => {
    if (!isRunning) return { ...drag, isDragging: true }
    // 指を置いてからも位置が進んでいるので，帯が跳ばないよう，今の位置と指の位置を起点にし直す
    const startBeats = currentPosition()
    onPauseRequest()
    return { ...drag, startYPx: clientYPx, startBeats, isDragging: true }
  })
  const requestDragSeek = useEffectEvent((beats: number) => {
    if (timeline === null) return
    const target = rollSeekTargetOf(timeline, beats)
    if (target !== null) onSeekRequest(target.stepIndex)
  })
  /** ホイールで回した量（px．下へ回すと正）だけ位置を動かし，移り先の小節が変わったら知らせる */
  const scrollBy = useEffectEvent((deltaPx: number) => {
    const frame = frameRef.current
    if (frame === null || timeline === null) return
    let wheel = wheelRef.current ?? {
      pendingPx: 0,
      isScrolling: false,
      startBeats: 0,
      positionBeats: 0,
      targetStepIndex: null,
    }
    let movePx = deltaPx
    if (!wheel.isScrolling) {
      movePx += wheel.pendingPx
      if (Math.abs(movePx) < DRAG_THRESHOLD_PX) {
        wheelRef.current = { ...wheel, pendingPx: movePx }
        return
      }
      const startBeats = currentPosition()
      onPauseRequest()
      wheel = { ...wheel, isScrolling: true, startBeats, positionBeats: startBeats }
    }
    // 上へ回す（負）と先へ進む．端に着いた後に逆へ回したらすぐ動くよう，端に収めた位置に足していく
    const nextBeats = positionAfterDrag(
      wheel.positionBeats,
      -movePx,
      frame.pxPerBeat,
      timeline.endBeats,
    )
    const target = rollScrollTargetOf(timeline, wheel.startBeats, nextBeats)
    const targetStepIndex = target?.stepIndex ?? wheel.targetStepIndex
    wheelRef.current = { ...wheel, positionBeats: nextBeats, targetStepIndex }
    // 落ち着く前に「再生」を押しても移り先から始まるよう，回している間も知らせる
    if (targetStepIndex !== null && targetStepIndex !== wheel.targetStepIndex) {
      onSeekRequest(targetStepIndex)
    }
    draw(false)
  })

  // 指のドラッグとホイールで再生位置を動かす．縦の動きはブラウザのスクロールに使わせない（touch-action: none）
  useEffect(() => {
    const element = containerRef.current
    if (element === null) return
    const handlePointerDown = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return
      if (!event.isPrimary || !canMove()) {
        dragRef.current = null
        // ドラッグの途中で 2 本目の指が触れたときに，動かした先の表示のまま残さない
        draw(false)
        return
      }
      // ホイールの途中で触れたら，先に移り先の小節の頭に落ち着かせる
      settleWheel()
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
      let drag = dragRef.current
      if (drag === null || drag.pointerId !== event.pointerId) return
      if (!canMove()) {
        dragRef.current = null
        draw(false)
        return
      }
      if (!drag.isDragging) {
        if (Math.abs(event.clientY - drag.startYPx) < DRAG_THRESHOLD_PX) return
        drag = beginDrag(drag, event.clientY)
      }
      dragRef.current = { ...drag, positionBeats: dragPositionOf(drag, event.clientY) }
      draw(false)
    }
    const handlePointerUp = (event: PointerEvent) => {
      const drag = dragRef.current
      if (drag === null || drag.pointerId !== event.pointerId) return
      dragRef.current = null
      if (drag.isDragging && canMove()) requestDragSeek(dragPositionOf(drag, event.clientY))
      draw(false)
    }
    const handlePointerCancel = () => {
      dragRef.current = null
      draw(false)
    }
    const settleWheel = () => {
      const isScrolling = wheelRef.current?.isScrolling === true
      clearWheel()
      // 移り先は回している間に知らせてあるので，描き直すだけでよい
      if (isScrolling) draw(false)
    }
    const handleWheel = (event: WheelEvent) => {
      // Ctrl 付き（トラックパッドのピンチを含む）は画面の拡大なので，ブラウザに任せる
      if (event.ctrlKey || event.deltaY === 0) return
      event.preventDefault()
      if (!canMove() || dragRef.current !== null) return
      if (wheelTimerRef.current !== null) window.clearTimeout(wheelTimerRef.current)
      wheelTimerRef.current = window.setTimeout(settleWheel, WHEEL_SETTLE_MS)
      scrollBy(wheelDeltaPxOf(event.deltaY, event.deltaMode, element.clientHeight))
    }
    element.addEventListener('pointerdown', handlePointerDown)
    element.addEventListener('pointermove', handlePointerMove)
    element.addEventListener('pointerup', handlePointerUp)
    element.addEventListener('pointercancel', handlePointerCancel)
    // preventDefault できるよう，passive にしない
    element.addEventListener('wheel', handleWheel, { passive: false })
    return () => {
      element.removeEventListener('pointerdown', handlePointerDown)
      element.removeEventListener('pointermove', handlePointerMove)
      element.removeEventListener('pointerup', handlePointerUp)
      element.removeEventListener('pointercancel', handlePointerCancel)
      element.removeEventListener('wheel', handleWheel)
      clearWheel()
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
