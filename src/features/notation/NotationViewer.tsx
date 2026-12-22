// MusicXML の楽譜を表示する部品．縦に長い 1 枚の楽譜を縦スクロールで見せる．
// 楽譜の横幅は部品の幅に合わせ，幅が変わったら描き直す（描き直しは OSMD の autoResize に任せる）．
// 再生位置のカーソルを表示し，カーソルが次の段に移ったら自動でスクロールする．
// 小節のタップ（指を動かさずに離したもの．スクロールとは区別する）を受け付け，どの小節かを知らせる．
// ループの範囲の小節に，半透明の四角形を重ねて色を付ける．
// 段の改行を指定できる（開発用の比較ページ用．指定しなければ OSMD のとおり）．
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { AppError } from '../../domain/app-error.ts'
import { autoScrollTopForRange, isOtherSystem, isRangeVisible } from '../../domain/auto-scroll.ts'
import type { ScrollViewport, VerticalRange } from '../../domain/auto-scroll.ts'
import type { Point } from '../../domain/geometry.ts'
import { loopHighlightRects } from '../../domain/loop-range.ts'
import type { HighlightRect, LoopRange } from '../../domain/loop-range.ts'
import { measureAtPoint } from '../../domain/measure-hit.ts'
import type { MeasureBox } from '../../domain/measure-hit.ts'
import type { PlaybackScore } from '../../domain/playback-score.ts'
import type { XmlLayoutBreaks } from '../../domain/score-compare.ts'
import { classifyStroke } from '../../domain/touch-gesture.ts'
import { openNotation } from './notation-document.ts'
import type { NotationDocument } from './notation-document.ts'
import { useUserScroll } from './use-user-scroll.ts'
import './NotationViewer.css'

/** カーソルの位置までスクロールする求め．id が変わるたびに 1 度スクロールする */
export interface CursorRevealRequest {
  id: number
  /** true なら必ずスクロールする．false ならカーソルの段が表示範囲から外れているときだけスクロールする */
  isForced: boolean
}

interface NotationViewerProps {
  /** 表示する MusicXML（.musicxml・.xml・.mxl） */
  file: File
  /** 楽譜の大きさの倍率（1 = 標準） */
  scale: number
  /** 楽譜を描き終え，再生用データを取り出したときに呼ばれる */
  onLoad: (playbackScore: PlaybackScore) => void
  /** 読み込めなかった・描けなかったときに呼ばれる */
  onError: (error: AppError) => void
  /** 楽譜の上に重ねる層（カーソル・ループ範囲の色付け等）．楽譜と一緒にスクロールする */
  overlay?: ReactNode
  /** カーソルを置く位置（再生用データの steps の添字）．null または省略ならカーソルを出さない */
  cursorStepIndex?: number | null
  /** カーソルが次の段に移ったら（描き直したときも），その段が上から 3 分の 1 あたりに来るよう自動でスクロールするか */
  isAutoScrollEnabled?: boolean
  /** 自動スクロールが有効な間に，利用者が手でスクロールしたときに呼ばれる */
  onUserScroll?: () => void
  /** カーソルの位置までスクロールする求め */
  cursorRevealRequest?: CursorRevealRequest | null
  /** 小節がタップされたときに，楽譜上の小節の通し番号（MeasureInfo.sourceIndex）を渡して呼ばれる */
  onMeasureTap?: (sourceIndex: number) => void
  /** 色を付ける小節の範囲（ループの範囲・設定中に選んだ開始の小節）．null または省略なら色を付けない */
  highlightRange?: LoopRange | null
  /**
   * 新しい段を始める小節（楽譜上の小節の通し番号．0 始まり）の一覧（開発用の比較ページで，PDF の段とそろえるため）．
   * null または省略なら楽譜（OSMD）のとおりに段を分ける
   */
  systemBreaks?: readonly number[] | null
  /** 楽譜を描き終えるたびに，小節ごとの表示位置を渡して呼ばれる（開発用の比較ページで，段の折り返しを調べるため） */
  onLayout?: (boxes: MeasureBox[]) => void
  /**
   * 読み込んだとき（onLoad の前）に，MusicXML に書かれた段・ページの改行を渡して呼ばれる（開発用の比較ページで，
   * PDF の段と小節を対応づけるため）．読めなければ null
   */
  onXmlLayoutBreaks?: (breaks: XmlLayoutBreaks | null) => void
}

/** 小節の表示位置を調べる，開発時だけの入口（e2e のテストと動作確認で，タップする座標を求めるために使う） */
export interface NotationDebugHandle {
  /** 小節ごとの表示位置（data-testid="notation-sheet" の要素の左上からの px） */
  measureBoxes: () => MeasureBox[]
}

declare global {
  interface Window {
    /** 開発時だけ置く，楽譜の表示の様子を調べる入口（NotationDebugHandle） */
    __scorePracticeNotation?: NotationDebugHandle
  }
}

/** 指を置いてから離すまでの様子（タップの判定に使う） */
interface PressState {
  pointerId: number
  /** 指を置いた位置（画面の左上から） */
  start: Point
  /** 指を置いた時刻（ミリ秒．イベントの timeStamp） */
  startTimeMs: number
  /** 指を置いたときのスクロール位置（スクロールしたものをタップとしない） */
  scrollTopPx: number
}

/** 指を置いている間に，これ以上スクロールしたらタップとしない（px） */
const TAP_MAX_SCROLL_PX = 1

/** スクロールする要素の今の様子 */
function viewportOf(element: HTMLElement): ScrollViewport {
  return {
    scrollTopPx: element.scrollTop,
    viewportHeightPx: element.clientHeight,
    contentHeightPx: element.scrollHeight,
  }
}

/** MusicXML の楽譜の表示 */
function NotationViewer({
  file,
  scale,
  onLoad,
  onError,
  overlay,
  cursorStepIndex = null,
  isAutoScrollEnabled = false,
  onUserScroll,
  cursorRevealRequest = null,
  onMeasureTap,
  highlightRange = null,
  systemBreaks = null,
  onLayout,
  onXmlLayoutBreaks,
}: NotationViewerProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const documentRef = useRef<NotationDocument | null>(null)
  /** 読み込んで描いた楽譜（カーソルを動かす処理を，読み込み後に走らせるために state でも持つ） */
  const [loadedDocument, setLoadedDocument] = useState<NotationDocument | null>(null)
  /** 描いた回数（画面の幅が変わって描き直すと増える．e2e のテストで描き直しを確かめるために出す） */
  const [renderCount, setRenderCount] = useState(0)
  /** 前にカーソルを置いた段の上端（px）と，そのときの描いた回数 */
  const lastCursorRef = useRef<{ topPx: number | null; renderCount: number }>({
    topPx: null,
    renderCount: 0,
  })
  /** 小節の表示位置（描き直すたびに取り直す．取った楽譜と描いた回数で古いかを見分ける） */
  const measureBoxesRef = useRef<{
    document: NotationDocument
    renderCount: number
    boxes: MeasureBox[]
  } | null>(null)
  // 想定していない例外は，描画中に投げ直して画面全体のエラー表示に回す
  const [unexpectedError, setUnexpectedError] = useState<unknown>(null)
  if (unexpectedError !== null) throw unexpectedError

  const { autoScrollTo } = useUserScroll(scrollRef, () => {
    if (isAutoScrollEnabled) onUserScroll?.()
  })

  const handleLoad = useEffectEvent((document: NotationDocument) => {
    // 読み込みの途中で倍率・段の改行の指定が変わっていたら，今の指定で描き直す
    try {
      if (systemBreaks !== null) document.setSystemBreaks(systemBreaks)
      document.setScale(scale)
    } catch (error: unknown) {
      if (!(error instanceof AppError)) throw error
      onError(error)
      return
    }
    setLoadedDocument(document)
    onXmlLayoutBreaks?.(document.xmlLayoutBreaks())
    onLoad(document.playbackScore)
  })
  const handleError = useEffectEvent((error: AppError) => onError(error))
  const currentScale = useEffectEvent(() => scale)

  useEffect(() => {
    // 要素は描画後に必ずある（ref を付けた div は常に描かれる）
    const container = sheetRef.current
    if (container === null) return
    const job = openNotation(container, file, {
      scale: currentScale(),
      onRender: () => setRenderCount((count) => count + 1),
    })
    let isActive = true
    job.promise
      .then(
        (document) => {
          if (!isActive) {
            document.destroy()
            return
          }
          documentRef.current = document
          handleLoad(document)
        },
        (error: unknown) => {
          if (!isActive) return
          if (!(error instanceof AppError)) {
            setUnexpectedError(error)
            return
          }
          handleError(error)
        },
      )
      // 読み込んだ後の処理（再生用データを渡す等）で起きた想定外の例外も，画面全体のエラー表示に回す
      .catch((error: unknown) => setUnexpectedError(error))
    return () => {
      isActive = false
      job.cancel()
      documentRef.current?.destroy()
      documentRef.current = null
      setLoadedDocument(null)
      lastCursorRef.current = { topPx: null, renderCount: 0 }
    }
  }, [file])

  useEffect(() => {
    try {
      documentRef.current?.setScale(scale)
    } catch (error: unknown) {
      if (!(error instanceof AppError)) throw error
      handleError(error)
    }
  }, [scale])

  useEffect(() => {
    try {
      documentRef.current?.setSystemBreaks(systemBreaks)
    } catch (error: unknown) {
      if (!(error instanceof AppError)) throw error
      handleError(error)
    }
  }, [systemBreaks])

  /** カーソルの段が上から 3 分の 1 あたりに来るよう自動でスクロールする．isForced でなければ，表示範囲から外れているときだけ */
  const scrollToCursor = useEffectEvent((isForced: boolean) => {
    const range = loadedDocument?.cursorRange() ?? null
    const scrollElement = scrollRef.current
    if (range === null || scrollElement === null) return
    const viewport = viewportOf(scrollElement)
    if (!isForced && isRangeVisible(range, viewport)) return
    autoScrollTo(autoScrollTopForRange(range, viewport))
  })

  /** カーソルを動かした後，次の段に移ったとき・描き直したときは自動でスクロールする */
  const followCursor = useEffectEvent((range: VerticalRange | null) => {
    const last = lastCursorRef.current
    lastCursorRef.current = { topPx: range?.topPx ?? null, renderCount }
    if (range === null || !isAutoScrollEnabled) return
    if (last.renderCount !== renderCount || isOtherSystem(last.topPx, range.topPx)) {
      scrollToCursor(true)
    }
  })

  useEffect(() => {
    if (loadedDocument === null) return
    if (cursorStepIndex === null) {
      loadedDocument.hideCursor()
      followCursor(null)
      return
    }
    loadedDocument.showCursorAt(cursorStepIndex)
    followCursor(loadedDocument.cursorRange())
  }, [loadedDocument, cursorStepIndex, renderCount])

  // 求められたら，カーソルの段までスクロールする（「再生位置へ」・再生の開始）
  useEffect(() => {
    if (cursorRevealRequest === null) return
    scrollToCursor(cursorRevealRequest.isForced)
  }, [cursorRevealRequest])

  /** 今の描画での小節の表示位置．描き直していなければ前に取ったものを使う */
  const currentMeasureBoxes = useEffectEvent((): MeasureBox[] => {
    if (loadedDocument === null) return []
    const cached = measureBoxesRef.current
    if (
      cached !== null &&
      cached.document === loadedDocument &&
      cached.renderCount === renderCount
    ) {
      return cached.boxes
    }
    const boxes = loadedDocument.measureBoxes()
    measureBoxesRef.current = { document: loadedDocument, renderCount, boxes }
    return boxes
  })

  const notifyLayout = useEffectEvent(() => {
    if (onLayout !== undefined) onLayout(currentMeasureBoxes())
  })

  // 描き終えるたびに，小節の表示位置を知らせる（指定されたときだけ）
  useEffect(() => {
    if (loadedDocument === null) return
    // renderCount は描き直しのたびに知らせるための依存（値そのものは使わない）
    void renderCount
    notifyLayout()
  }, [loadedDocument, renderCount])

  // 色を付ける四角形．OSMD は描き終えてから renderCount を増やすため，描画時に読む小節の位置は描いた後のもの
  const highlightRects = useMemo((): HighlightRect[] => {
    if (loadedDocument === null || highlightRange === null) return []
    // renderCount は描き直しのたびに位置を取り直すための依存（値そのものは使わない）
    void renderCount
    return loopHighlightRects(loadedDocument.measureBoxes(), highlightRange)
  }, [loadedDocument, renderCount, highlightRange])

  /** タップした点（画面の左上から）にある小節を知らせる */
  const handleTap = useEffectEvent((clientPoint: Point) => {
    const sheet = sheetRef.current
    if (sheet === null || onMeasureTap === undefined) return
    const sheetRect = sheet.getBoundingClientRect()
    const sourceIndex = measureAtPoint(currentMeasureBoxes(), {
      x: clientPoint.x - sheetRect.left,
      y: clientPoint.y - sheetRect.top,
    })
    if (sourceIndex !== null) onMeasureTap(sourceIndex)
  })

  // 小節のタップを受け付ける．縦のスクロールはブラウザに任せている（touch-action: pan-y）ため，
  // スクロールが始まると pointercancel が届き，タップにならない
  useEffect(() => {
    const element = scrollRef.current
    if (element === null) return
    let press: PressState | null = null
    const handlePointerDown = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return
      // 2 本目の指が触れたら，タップとしない
      press =
        press === null && event.isPrimary
          ? {
              pointerId: event.pointerId,
              start: { x: event.clientX, y: event.clientY },
              startTimeMs: event.timeStamp,
              scrollTopPx: element.scrollTop,
            }
          : null
    }
    const handlePointerUp = (event: PointerEvent) => {
      const current = press
      if (current === null || current.pointerId !== event.pointerId) return
      press = null
      if (Math.abs(element.scrollTop - current.scrollTopPx) > TAP_MAX_SCROLL_PX) return
      const end = { x: event.clientX, y: event.clientY }
      const stroke = classifyStroke(current.start, end, event.timeStamp - current.startTimeMs)
      if (stroke.kind === 'tap') handleTap(end)
    }
    const handlePointerCancel = () => {
      press = null
    }
    element.addEventListener('pointerdown', handlePointerDown)
    element.addEventListener('pointerup', handlePointerUp)
    element.addEventListener('pointercancel', handlePointerCancel)
    return () => {
      element.removeEventListener('pointerdown', handlePointerDown)
      element.removeEventListener('pointerup', handlePointerUp)
      element.removeEventListener('pointercancel', handlePointerCancel)
    }
  }, [])

  // 開発時だけ，小節の表示位置を調べる入口を置く
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const handle: NotationDebugHandle = { measureBoxes: () => currentMeasureBoxes() }
    window.__scorePracticeNotation = handle
    return () => {
      if (window.__scorePracticeNotation === handle) delete window.__scorePracticeNotation
    }
  }, [])

  return (
    <div
      ref={scrollRef}
      className="notation-viewer"
      data-testid="notation-viewer"
      data-render-count={renderCount}
      // e2e のテストがカーソルの位置を確かめるための値（カーソルを出していなければ出さない）
      data-cursor-step={cursorStepIndex ?? undefined}
    >
      <div className="notation-viewer__content">
        <div ref={sheetRef} className="notation-viewer__sheet" data-testid="notation-sheet" />
        {(overlay !== undefined || highlightRects.length > 0) && (
          <div className="notation-viewer__overlay">
            {highlightRects.map((rect) => (
              <div
                key={`${rect.leftPx}:${rect.topPx}`}
                className="notation-viewer__highlight"
                data-testid="loop-highlight"
                style={{
                  left: rect.leftPx,
                  top: rect.topPx,
                  width: rect.widthPx,
                  height: rect.heightPx,
                }}
              />
            ))}
            {overlay}
          </div>
        )}
      </div>
    </div>
  )
}

export default NotationViewer
