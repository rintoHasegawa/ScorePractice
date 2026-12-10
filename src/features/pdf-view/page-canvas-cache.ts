// 描いたページの canvas を覚えておく入れ物．表示中のページに加えて前後のページも先に描いておき，
// ページ送りで待たせない（SPEC_02「PDF 表示」）．
import type { PageRenderJob, PdfDocument } from './pdf-document.ts'

/** 描いてほしいページ 1 つ */
export interface PageRenderRequest {
  /** 1 始まりのページ番号 */
  pageNumber: number
  /** 1 pt を canvas の何画素で描くか */
  scale: number
}

interface CacheEntry {
  canvas: HTMLCanvasElement
  isReady: boolean
  job: PageRenderJob
  /** 描き終えたら canvas，取りやめたら null．失敗したら AppError で失敗する */
  promise: Promise<HTMLCanvasElement | null>
}

/** ページ番号と倍率から，入れ物の中での名前を作る（倍率の小数の誤差で別物にならないよう丸める） */
function keyOf(request: PageRenderRequest): string {
  return `${request.pageNumber}@${request.scale.toFixed(4)}`
}

/** 描いたページの canvas の入れ物（1 つの PDF に 1 つ作る） */
export class PageCanvasCache {
  readonly #document: PdfDocument
  readonly #entries = new Map<string, CacheEntry>()

  constructor(document: PdfDocument) {
    this.#document = document
  }

  /** 描き終えた canvas があれば返す．無い（描いている途中を含む）ときは null */
  peek(request: PageRenderRequest): HTMLCanvasElement | null {
    const entry = this.#entries.get(keyOf(request))
    return entry?.isReady === true ? entry.canvas : null
  }

  /**
   * ページを描く．同じページ・倍率を描いている途中・描き終えたものがあれば，それを使う．
   * @returns 描き終えた canvas．途中で取りやめた（retainOnly で外した）ときは null
   */
  request(request: PageRenderRequest): Promise<HTMLCanvasElement | null> {
    const key = keyOf(request)
    const existing = this.#entries.get(key)
    if (existing !== undefined) return existing.promise
    const canvas = document.createElement('canvas')
    const job = this.#document.renderPage(request.pageNumber, canvas, request.scale)
    const entry: CacheEntry = {
      canvas,
      isReady: false,
      job,
      promise: job.promise.then(
        (result) => {
          if (result === 'cancelled') return null
          entry.isReady = true
          return canvas
        },
        (error: unknown) => {
          // 失敗したものは覚えておかない（次に頼まれたときに描き直す）
          if (this.#entries.get(key) === entry) this.#entries.delete(key)
          throw error
        },
      ),
    }
    this.#entries.set(key, entry)
    return entry.promise
  }

  /**
   * 指定したもの以外を入れ物から外す（描いている途中のものは取りやめる）．
   * 外した canvas が画面に表示されていても，そのまま表示は続く（入れ物が覚えなくなるだけ）．
   */
  retainOnly(requests: readonly PageRenderRequest[]): void {
    const keys = new Set(requests.map(keyOf))
    for (const [key, entry] of this.#entries) {
      if (keys.has(key)) continue
      if (!entry.isReady) entry.job.cancel()
      this.#entries.delete(key)
    }
  }

  /** すべて外す（描いている途中のものは取りやめる） */
  clear(): void {
    this.retainOnly([])
  }
}
