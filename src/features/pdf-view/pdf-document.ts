// PDF.js の薄い包み．PDF を開き，ページの大きさを返し，ページを canvas に描く．
// PDF.js の例外はここで AppError に包み直す（.claude/rules/error-handling.md）．
import {
  GlobalWorkerOptions,
  PasswordException,
  RenderingCancelledException,
  getDocument,
} from 'pdfjs-dist'
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
// Worker のファイルは CDN から読まず，ビルドに含める（オフラインで動かすため）
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { AppError } from '../../domain/app-error.ts'
import type { Size } from '../../domain/geometry.ts'

// PDF の解析は Web Worker で行い，画面の操作を止めない
GlobalWorkerOptions.workerSrc = pdfWorkerUrl

/**
 * PDF.js のデータ（cMap 等）を配信している場所の URL（末尾は /）．
 * vite.config.ts の pdfjsAssets がアプリと一緒に配信する．
 */
function pdfjsAssetUrl(dir: string): string {
  return new URL(`${import.meta.env.BASE_URL}pdfjs/${dir}/`, window.location.href).href
}

/** ページを描き終えたか，途中で取りやめたか */
export type RenderResult = 'completed' | 'cancelled'

/** 描画中のページ．cancel で取りやめると，promise は 'cancelled' で終わる */
export interface PageRenderJob {
  promise: Promise<RenderResult>
  cancel: () => void
}

/** 読み込み中の PDF．cancel で取りやめる（画面を離れたとき等） */
export interface PdfLoadJob {
  promise: Promise<PdfDocument>
  cancel: () => void
}

/** 開いた PDF 1 つ */
export class PdfDocument {
  /** 元のファイル名（メッセージに使う） */
  readonly fileName: string
  /** 各ページの大きさ（pt．ページの回転を反映済み）．添字はページ番号 - 1 */
  readonly pageSizes: readonly Size[]
  readonly #proxy: PDFDocumentProxy
  /** PDF を閉じるときに使う（PDF.js では，読み込みの task を destroy すると PDF が閉じる） */
  readonly #loadingTask: PDFDocumentLoadingTask

  constructor(
    fileName: string,
    loadingTask: PDFDocumentLoadingTask,
    proxy: PDFDocumentProxy,
    pageSizes: readonly Size[],
  ) {
    this.fileName = fileName
    this.#loadingTask = loadingTask
    this.#proxy = proxy
    this.pageSizes = pageSizes
  }

  /** 全ページ数 */
  get pageCount(): number {
    return this.pageSizes.length
  }

  /** ページの大きさ（pt）．pageNumber は 1 始まり */
  pageSizeOf(pageNumber: number): Size {
    const size = this.pageSizes[pageNumber - 1]
    if (size === undefined) throw new Error(`ページ番号が範囲外です: ${pageNumber}`)
    return size
  }

  /**
   * ページを canvas に描く．canvas の画素数は，ページの大きさ（pt）× scale にする．
   * 描けなかったときは AppError で失敗する．
   * @param pageNumber 1 始まりのページ番号
   * @param scale 1 pt を canvas の何画素で描くか
   */
  renderPage(pageNumber: number, canvas: HTMLCanvasElement, scale: number): PageRenderJob {
    let isCancelled = false
    let renderTask: RenderTask | null = null
    const run = async (): Promise<RenderResult> => {
      try {
        const page = await this.#proxy.getPage(pageNumber)
        if (isCancelled) return 'cancelled'
        const viewport = page.getViewport({ scale })
        canvas.width = Math.max(1, Math.floor(viewport.width))
        canvas.height = Math.max(1, Math.floor(viewport.height))
        renderTask = page.render({ canvas, viewport })
        await renderTask.promise
        return 'completed'
      } catch (error: unknown) {
        if (isCancelled || error instanceof RenderingCancelledException) return 'cancelled'
        throw new AppError(
          'file-unreadable',
          `「${this.fileName}」の ${pageNumber} ページ目を表示できませんでした．` +
            'ファイルが壊れていないか確かめて，開き直してください．',
          { cause: error },
        )
      }
    }
    return {
      promise: run(),
      cancel: () => {
        isCancelled = true
        renderTask?.cancel()
      },
    }
  }

  /** PDF を閉じ，Worker が持つデータを解放する */
  async destroy(): Promise<void> {
    await this.#loadingTask.destroy()
  }
}

/** PDF.js の読み込みの失敗を，利用者向けのメッセージの AppError に包む */
function toLoadError(fileName: string, error: unknown): AppError {
  if (error instanceof AppError) return error
  if (error instanceof PasswordException) {
    return new AppError(
      'file-unsupported',
      `「${fileName}」はパスワードで保護されているため開けません．` +
        'パスワードを外した PDF を選んでください．',
      { cause: error },
    )
  }
  return new AppError(
    'file-unreadable',
    `「${fileName}」は PDF として読み込めませんでした．` +
      'ファイルが壊れていないか，PDF のファイルかを確かめて，選び直してください．',
    { cause: error },
  )
}

/**
 * PDF のファイルを開く．開けなかったときは AppError で失敗する（取りやめたときも失敗する）．
 * 全ページの大きさを先に読んでおく（楽譜の PDF はページ数が少なく，ページ送りのたびに待たせないため）．
 */
export function openPdfDocument(file: File): PdfLoadJob {
  let loadingTask: PDFDocumentLoadingTask | null = null
  let isCancelled = false
  const run = async (): Promise<PdfDocument> => {
    let task: PDFDocumentLoadingTask | null = null
    try {
      const data = new Uint8Array(await file.arrayBuffer())
      if (isCancelled) throw new Error('PDF の読み込みを取りやめました')
      task = getDocument({
        data,
        cMapUrl: pdfjsAssetUrl('cmaps'),
        standardFontDataUrl: pdfjsAssetUrl('standard_fonts'),
        wasmUrl: pdfjsAssetUrl('wasm'),
        iccUrl: pdfjsAssetUrl('iccs'),
      })
      loadingTask = task
      const proxy = await task.promise
      const pageSizes: Size[] = []
      for (let pageNumber = 1; pageNumber <= proxy.numPages; pageNumber++) {
        const page = await proxy.getPage(pageNumber)
        const viewport = page.getViewport({ scale: 1 })
        pageSizes.push({ width: viewport.width, height: viewport.height })
      }
      if (pageSizes.length === 0) {
        throw new AppError(
          'file-unreadable',
          `「${file.name}」にはページがありません．別の PDF を選んでください．`,
        )
      }
      return new PdfDocument(file.name, task, proxy, pageSizes)
    } catch (error: unknown) {
      // 途中で失敗したときは，開きかけた PDF を閉じて Worker のデータを残さない
      if (task !== null) {
        task.destroy().catch((destroyError: unknown) => console.error(destroyError))
      }
      throw toLoadError(file.name, error)
    }
  }
  return {
    promise: run(),
    cancel: () => {
      isCancelled = true
      loadingTask?.destroy().catch((error: unknown) => console.error(error))
    },
  }
}
