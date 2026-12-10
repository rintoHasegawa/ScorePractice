// PDF のファイルを開き，読み込みの状態を返すフック．画面を離れたら PDF を閉じる．
import { useEffect, useState } from 'react'
import { AppError } from '../../domain/app-error.ts'
import { openPdfDocument } from './pdf-document.ts'
import type { PdfDocument } from './pdf-document.ts'

/** PDF の読み込みの状態 */
export type PdfDocumentState =
  | { status: 'loading' }
  | { status: 'loaded'; document: PdfDocument }
  | { status: 'failed'; error: AppError }

interface LoadedState {
  file: File
  state: PdfDocumentState
}

/**
 * PDF のファイルを開く．ファイルが変わったら開き直し，前の PDF は閉じる．
 * 読み込めなかったときは status が 'failed' になり，error に利用者向けのメッセージが入る．
 */
export function usePdfDocument(file: File): PdfDocumentState {
  const [loaded, setLoaded] = useState<LoadedState | null>(null)
  // 想定していない例外は，描画中に投げ直して画面全体のエラー表示に回す
  const [unexpectedError, setUnexpectedError] = useState<unknown>(null)
  if (unexpectedError !== null) throw unexpectedError

  useEffect(() => {
    const job = openPdfDocument(file)
    let isActive = true
    let openedDocument: PdfDocument | null = null
    job.promise.then(
      (document) => {
        if (!isActive) {
          closeDocument(document)
          return
        }
        openedDocument = document
        setLoaded({ file, state: { status: 'loaded', document } })
      },
      (error: unknown) => {
        if (!isActive) return
        if (!(error instanceof AppError)) {
          setUnexpectedError(error)
          return
        }
        console.error(error)
        setLoaded({ file, state: { status: 'failed', error } })
      },
    )
    return () => {
      isActive = false
      job.cancel()
      if (openedDocument !== null) closeDocument(openedDocument)
    }
  }, [file])

  // ファイルが変わった直後は，前のファイルの状態を見せない
  if (loaded === null || loaded.file !== file) return { status: 'loading' }
  return loaded.state
}

/** PDF を閉じる．閉じる処理の失敗は画面に関係しないため，記録だけする */
function closeDocument(document: PdfDocument): void {
  document.destroy().catch((error: unknown) => console.error(error))
}
