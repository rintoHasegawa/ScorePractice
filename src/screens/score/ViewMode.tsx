// 見るだけモード（PDF の表示）．PDF を開いて表示部品（src/features/pdf-view/）に渡し，
// 読み込めなかったときは理由を表示する（スタイルは ScoreScreen.css）．
import { useState } from 'react'
import type { AppError } from '../../domain/app-error.ts'
import PdfViewer from '../../features/pdf-view/PdfViewer.tsx'
import { usePdfDocument } from '../../features/pdf-view/use-pdf-document.ts'

interface ViewModeProps {
  /** 表示する PDF */
  pdfFile: File
  /** 最初に表示するページ（1 始まり．ページ数を超えるときは 1 ページ目．省略なら 1 ページ目） */
  initialPageNumber?: number
  /** ページを移ったときに，移った先のページ番号を渡して呼ばれる */
  onPageChange?: (pageNumber: number) => void
}

/** 見るだけモードの中身 */
function ViewMode({ pdfFile, initialPageNumber, onPageChange }: ViewModeProps) {
  const documentState = usePdfDocument(pdfFile)
  const [renderError, setRenderError] = useState<AppError | null>(null)

  const handleRenderError = (error: AppError) => {
    console.error(error)
    setRenderError(error)
  }

  if (documentState.status === 'loading') {
    return (
      <section className="score-screen__placeholder" aria-label="見るだけモード" aria-busy="true">
        <p>PDF を読み込んでいます…</p>
      </section>
    )
  }
  if (documentState.status === 'failed') return <LoadError error={documentState.error} />
  if (renderError !== null) return <LoadError error={renderError} />
  return (
    <section className="score-screen__view-mode" aria-label="見るだけモード">
      <PdfViewer
        document={documentState.document}
        onError={handleRenderError}
        initialPageNumber={initialPageNumber}
        onPageChange={onPageChange}
      />
    </section>
  )
}

interface LoadErrorProps {
  error: AppError
}

/** PDF を読み込めなかった・描けなかったときの表示．楽譜画面にとどまり，理由を出す（戻るボタンでホーム画面へ戻れる） */
function LoadError({ error }: LoadErrorProps) {
  return (
    <section className="score-screen__placeholder" aria-label="見るだけモード">
      <p className="score-screen__error" role="alert">
        {error.message}
      </p>
    </section>
  )
}

export default ViewMode
