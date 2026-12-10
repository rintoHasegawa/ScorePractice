// PDF のページを表示する部品．縦向きでは 1 ページずつ，横向きでは 2 ページを並べて（見開き）表示する．
// ページ送り・拡大・縮小・表示位置の移動を受け付ける（SPEC_01「見るだけモード」）．
// canvas は React の外で描いて差し込む（描き終えたものに入れ替えて，ちらつかせないため）．
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AppError } from '../../domain/app-error.ts'
import type { Size } from '../../domain/geometry.ts'
import {
  SINGLE_PAGES_PER_VIEW,
  movePage,
  pagesInView,
  pagesToPrepare,
} from '../../domain/page-navigation.ts'
import type { PageDirection } from '../../domain/page-navigation.ts'
import {
  SPREAD_PAGES_PER_VIEW,
  firstPageOfView,
  layoutView,
  pageIndicatorText,
  pagesPerViewFor,
  placementRenderScale,
} from '../../domain/page-spread.ts'
import type { ViewLayout } from '../../domain/page-spread.ts'
import { FIRST_PDF_PAGE, fitPdfPage } from '../../domain/score-settings.ts'
import { MIN_ZOOM, fittedTransform, isZoomed } from '../../domain/view-transform.ts'
import type { ViewTransform } from '../../domain/view-transform.ts'
import { PageCanvasCache } from './page-canvas-cache.ts'
import type { PageRenderRequest } from './page-canvas-cache.ts'
import type { PdfDocument } from './pdf-document.ts'
import { usePageGestures } from './use-page-gestures.ts'
import './PdfViewer.css'

interface PdfViewerProps {
  /** 表示する PDF（usePdfDocument で開いたもの） */
  document: PdfDocument
  /** ページを描けなかったときに呼ばれる */
  onError: (error: AppError) => void
  /** 最初に表示するページ（1 始まり．1〜ページ数の外なら 1 ページ目．省略なら 1 ページ目） */
  initialPageNumber?: number
  /** ページを移ったときに，移った先のページ番号（見開きでは左のページ）を渡して呼ばれる */
  onPageChange?: (pageNumber: number) => void
}

/** 今表示している画面（1 ページ，または見開きの 2 ページ） */
interface DisplayedView {
  /** 並べたページの canvas（左から順） */
  canvases: HTMLCanvasElement[]
  /** 画面の先頭のページ番号 */
  firstPage: number
  pagesPerView: number
  /** この canvas を描いたときの拡大率 */
  zoom: number
  /** この canvas を描いたときの表示領域の大きさ */
  containerSize: Size
}

/** 2 つの大きさが同じか */
function isSameSize(a: Size, b: Size): boolean {
  return a.width === b.width && a.height === b.height
}

/** 2 つの canvas の並びが同じか */
function isSameCanvases(a: readonly HTMLCanvasElement[], b: readonly HTMLCanvasElement[]): boolean {
  return a.length === b.length && a.every((canvas, index) => canvas === b[index])
}

/** 画面に並べるページの置き場所を求める */
function layoutOf(
  document: PdfDocument,
  firstPage: number,
  pagesPerView: number,
  containerSize: Size,
): ViewLayout {
  const pages = pagesInView(firstPage, document.pageCount, pagesPerView).map((pageNumber) => ({
    pageNumber,
    size: document.pageSizeOf(pageNumber),
  }))
  return layoutView(pages, pagesPerView, containerSize)
}

/** PDF の表示部品 */
function PdfViewer({
  document,
  onError,
  initialPageNumber = FIRST_PDF_PAGE,
  onPageChange,
}: PdfViewerProps) {
  const surfaceRef = useRef<HTMLDivElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const [containerSize, setContainerSize] = useState<Size | null>(null)
  // 保存されていたページが今の PDF に無ければ（ページ数が減った等），1 ページ目から表示する．
  // 見開きでは，このページを含む組を表示する（向きを変えても，このページが画面に残るよう，
  // ページ送りのときだけ書き換え，向きの切り替えでは書き換えない）
  const [pageNumber, setPageNumber] = useState(() =>
    fitPdfPage(initialPageNumber, document.pageCount),
  )
  /** 描いてある（描こうとしている）拡大率．ピンチを終えたときに変わる */
  const [renderZoom, setRenderZoom] = useState(MIN_ZOOM)
  /** 指の動きに合わせて変わる表示の状態．描き直しを伴わないため React の状態にしない */
  const transformRef = useRef<ViewTransform>({ zoom: MIN_ZOOM, offsetX: 0, offsetY: 0 })
  const displayedRef = useRef<DisplayedView | null>(null)
  // 描画の処理から最新の onError を呼ぶ（onError が変わっても描き直さない）
  const onErrorRef = useRef(onError)
  useEffect(() => {
    onErrorRef.current = onError
  })
  const cache = useMemo(() => new PageCanvasCache(document), [document])
  // 想定していない例外は，描画中に投げ直して画面全体のエラー表示に回す
  const [unexpectedError, setUnexpectedError] = useState<unknown>(null)
  if (unexpectedError !== null) throw unexpectedError

  const pagesPerView =
    containerSize === null
      ? SINGLE_PAGES_PER_VIEW
      : pagesPerViewFor(containerSize, document.pageCount)
  const isSpread = pagesPerView === SPREAD_PAGES_PER_VIEW
  const firstPage = firstPageOfView(pageNumber, document.pageCount, pagesPerView)
  /** 拡大率 1 のときの，並べた全体（1 ページ表示ならそのページ）の表示の大きさ */
  const fittedSize =
    containerSize === null ? null : layoutOf(document, firstPage, pagesPerView, containerSize).size

  /** 表示の状態を，表示中の canvas に反映する（canvas を描いた拡大率との差は CSS で拡大して見せる） */
  const applyTransform = () => {
    const pageElement = pageRef.current
    if (pageElement === null) return
    const { zoom, offsetX, offsetY } = transformRef.current
    const scale = zoom / (displayedRef.current?.zoom ?? zoom)
    pageElement.style.transform = `translate(${offsetX}px, ${offsetY}px) scale(${scale})`
    pageElement.dataset.zoom = zoom.toFixed(2)
  }

  /** 表示の状態をページ全体が収まる大きさに戻す */
  const resetTransform = () => {
    if (containerSize === null || fittedSize === null) return
    transformRef.current = fittedTransform(fittedSize, containerSize)
    applyTransform()
  }

  // 表示領域の大きさを見張る．端末の向きが変わったら，拡大を解除して描き直す
  useEffect(() => {
    const surface = surfaceRef.current
    if (surface === null) return
    const observer = new ResizeObserver(() => {
      const { width, height } = surface.getBoundingClientRect()
      if (width <= 0 || height <= 0) return
      setContainerSize((prev) =>
        prev !== null && isSameSize(prev, { width, height }) ? prev : { width, height },
      )
      setRenderZoom(MIN_ZOOM)
    })
    observer.observe(surface)
    return () => observer.disconnect()
  }, [])

  // ページを移ったとき・表示領域の大きさが変わったときは，ページ全体が収まる表示に戻す
  useLayoutEffect(() => {
    if (containerSize === null) return
    const size = layoutOf(document, firstPage, pagesPerView, containerSize).size
    transformRef.current = fittedTransform(size, containerSize)
    applyTransform()
    // applyTransform は ref だけを読むため，依存に含めない
  }, [document, firstPage, pagesPerView, containerSize])

  // 表示中の画面のページと前後の画面のページを描き，描き終えたものから表示に反映する
  useEffect(() => {
    const pageElement = pageRef.current
    if (containerSize === null || pageElement === null) return
    const devicePixelRatio = window.devicePixelRatio
    const layout = layoutOf(document, firstPage, pagesPerView, containerSize)
    const toRequests = (viewLayout: ViewLayout, zoom: number): PageRenderRequest[] =>
      viewLayout.placements.map((placement) => ({
        pageNumber: placement.pageNumber,
        scale: placementRenderScale(placement, zoom, devicePixelRatio),
      }))
    const currentFit = toRequests(layout, MIN_ZOOM)
    const currentZoomed = isZoomed(renderZoom) ? toRequests(layout, renderZoom) : null
    // 前後の画面のページは，ページ送りで表示したときの並べ方の倍率で描いておく
    // （見開きでは，一緒に並べるページによって倍率が変わるため）
    const neighbors = pagesToPrepare(firstPage, document.pageCount, pagesPerView)
      .filter((page) => !layout.placements.some((placement) => placement.pageNumber === page))
      .flatMap((page) => {
        const viewFirstPage = firstPageOfView(page, document.pageCount, pagesPerView)
        const viewLayout = layoutOf(document, viewFirstPage, pagesPerView, containerSize)
        return toRequests(viewLayout, MIN_ZOOM).filter((request) => request.pageNumber === page)
      })
    const requests = [...currentFit, ...(currentZoomed ?? []), ...neighbors]
    cache.retainOnly(requests)

    const display = (canvases: HTMLCanvasElement[], zoom: number) => {
      canvases.forEach((canvas, index) => {
        const placement = layout.placements[index]
        if (placement === undefined) return
        canvas.className = 'pdf-viewer__canvas'
        canvas.style.left = `${placement.x * zoom}px`
        canvas.style.top = `${placement.y * zoom}px`
        canvas.style.width = `${placement.width * zoom}px`
        canvas.style.height = `${placement.height * zoom}px`
        canvas.setAttribute('role', 'img')
        canvas.setAttribute('aria-label', `楽譜の ${placement.pageNumber} ページ目`)
      })
      // canvas は置き場所を指定して重ねるため，並べた全体の大きさを入れ物に持たせる
      pageElement.style.width = `${layout.size.width * zoom}px`
      pageElement.style.height = `${layout.size.height * zoom}px`
      pageElement.replaceChildren(...canvases)
      pageElement.dataset.renderedPage = String(firstPage)
      pageElement.dataset.renderedPages = layout.placements.map((p) => p.pageNumber).join(',')
      displayedRef.current = { canvases, firstPage, pagesPerView, zoom, containerSize }
      applyTransform()
    }

    /** 画面のすべてのページについて，描き終えた canvas があれば返す（1 つでも無ければ null） */
    const peekAll = (pageRequests: readonly PageRenderRequest[]): HTMLCanvasElement[] | null => {
      const canvases = pageRequests.map((request) => cache.peek(request))
      return canvases.every((canvas) => canvas !== null) ? canvases : null
    }

    // 求める拡大率で描いたものがあれば表示する．まだ無ければ，同じ画面の別の拡大率のものを
    // 拡大・縮小して見せておき，それも無ければページ全体の大きさのものを表示する．
    // 見開きでは 2 ページがそろってから入れ替える（片方だけ先に出して，並びが崩れて見えないように）
    const refreshDisplay = () => {
      const targetZoom = currentZoomed === null ? MIN_ZOOM : renderZoom
      const targetCanvases = peekAll(currentZoomed ?? currentFit)
      const displayed = displayedRef.current
      if (targetCanvases !== null) {
        if (displayed === null || !isSameCanvases(displayed.canvases, targetCanvases)) {
          display(targetCanvases, targetZoom)
        }
        return
      }
      if (
        displayed !== null &&
        displayed.firstPage === firstPage &&
        displayed.pagesPerView === pagesPerView &&
        isSameSize(displayed.containerSize, containerSize)
      ) {
        return
      }
      const fitCanvases = peekAll(currentFit)
      if (fitCanvases !== null) {
        display(fitCanvases, MIN_ZOOM)
        return
      }
      pageElement.replaceChildren()
      pageElement.style.width = ''
      pageElement.style.height = ''
      delete pageElement.dataset.renderedPage
      delete pageElement.dataset.renderedPages
      displayedRef.current = null
    }

    let isActive = true
    refreshDisplay()
    for (const request of requests) {
      cache.request(request).then(
        (canvas) => {
          if (isActive && canvas !== null) refreshDisplay()
        },
        (error: unknown) => {
          if (!isActive) return
          if (error instanceof AppError) onErrorRef.current(error)
          else setUnexpectedError(error)
        },
      )
    }
    return () => {
      isActive = false
    }
    // applyTransform は ref だけを読むため，依存に含めない
  }, [document, cache, containerSize, firstPage, pagesPerView, renderZoom])

  // 部品を外すときは，描いている途中のページを取りやめる
  useEffect(() => () => cache.clear(), [cache])

  const turnPage = (direction: PageDirection) => {
    const next = movePage(firstPage, direction, document.pageCount, pagesPerView)
    if (next === firstPage) return
    setPageNumber(next)
    setRenderZoom(MIN_ZOOM)
    onPageChange?.(next)
  }

  usePageGestures(surfaceRef, {
    getTransform: () => transformRef.current,
    getLayout: () =>
      containerSize === null || fittedSize === null ? null : { fittedSize, containerSize },
    onTransformChange: (transform) => {
      transformRef.current = transform
      applyTransform()
    },
    onZoomCommit: (transform) => {
      if (isZoomed(transform.zoom)) {
        transformRef.current = transform
        applyTransform()
        setRenderZoom(transform.zoom)
        return
      }
      resetTransform()
      setRenderZoom(MIN_ZOOM)
    },
    onTurnPage: turnPage,
    onResetZoom: () => {
      resetTransform()
      setRenderZoom(MIN_ZOOM)
    },
  })

  return (
    <div className="pdf-viewer">
      <div
        ref={surfaceRef}
        className="pdf-viewer__surface"
        data-testid="pdf-viewer-surface"
        aria-label="楽譜の PDF"
        role="region"
        data-spread={isSpread ? 'true' : 'false'}
      >
        <div ref={pageRef} className="pdf-viewer__page" data-testid="pdf-page" />
      </div>
      <p className="pdf-viewer__page-indicator" data-testid="pdf-page-indicator" aria-live="polite">
        {pageIndicatorText(firstPage, document.pageCount, pagesPerView)}
      </p>
    </div>
  )
}

export default PdfViewer
