// 取り込みの確認の一覧（SPEC_01「ホーム画面 > 取り込みの確認」）．新しく追加・変更あり・同じ・重複の件数と中身を並べ，
// 変更ありのファイルは 1 件ずつ上書きするかをチェックで選ばせる（最初は全部にチェック）．
import { useState } from 'react'
import type { ReactNode } from 'react'
import { SCORE_FILE_KIND_LABELS } from '../../domain/score-file.ts'
import type { ScoreFileKind } from '../../domain/score-file.ts'
import { addedImportFilesOf } from '../../domain/score-import.ts'
import type { ScoreImportReview } from '../../domain/score-import.ts'
import type { ExistingScoreFilePlan } from '../../domain/score-library.ts'
import HomeDialog from './HomeDialog.tsx'
import './ImportReviewDialog.css'

interface ImportReviewDialogProps {
  review: ScoreImportReview
  /** 計画が指すファイルの名前（計画の fileIndex で引く．フォルダからは相対パス） */
  fileNames: readonly string[]
  /** 「取り込む」で呼ばれる．上書きするものとしてチェックの付いた「変更あり」を渡す */
  onConfirm: (overwrites: ExistingScoreFilePlan[]) => void
  onCancel: () => void
}

/** 取り込みの確認の一覧のダイアログ */
function ImportReviewDialog({ review, fileNames, onConfirm, onCancel }: ImportReviewDialogProps) {
  /** 上書きするとチェックした「変更あり」のファイル（計画の fileIndex） */
  const [checked, setChecked] = useState<ReadonlySet<number>>(
    () => new Set(review.changed.map((item) => item.file.fileIndex)),
  )
  const added = addedImportFilesOf(review)
  const nameOf = (fileIndex: number) => fileNames[fileIndex] ?? ''

  const toggle = (fileIndex: number) => {
    setChecked((prev) => {
      const next = new Set(prev)
      if (next.has(fileIndex)) next.delete(fileIndex)
      else next.add(fileIndex)
      return next
    })
  }

  return (
    <HomeDialog title="楽譜の取り込み" testId="import-review-dialog" onClose={onCancel}>
      <p className="home-dialog__message">
        次のとおり取り込みます．変更のあるファイルは，チェックしたものだけを上書きします（曲の設定はそのまま．MusicXML
        を上書きすると，その曲のループの範囲は消えます）．
      </p>
      <div className="import-review__sections">
        <ReviewSection label="新しく追加" status="new" count={added.length}>
          {added.map((item) => (
            <ReviewRow
              key={item.fileIndex}
              status="new"
              title={item.title}
              kind={item.kind}
              detail={nameOf(item.fileIndex)}
            />
          ))}
        </ReviewSection>
        <ReviewSection label="変更あり" status="changed" count={review.changed.length}>
          {review.changed.map((item) => (
            <ReviewRow
              key={item.file.fileIndex}
              status="changed"
              title={item.title}
              kind={item.file.kind}
              detail={nameOf(item.file.fileIndex)}
            >
              <input
                type="checkbox"
                className="import-review__checkbox"
                aria-label={`「${item.title}」の ${SCORE_FILE_KIND_LABELS[item.file.kind]} を上書きする`}
                data-testid="import-review-overwrite"
                checked={checked.has(item.file.fileIndex)}
                onChange={() => toggle(item.file.fileIndex)}
              />
            </ReviewRow>
          ))}
        </ReviewSection>
        <ReviewSection
          label="同じ（何もしない）"
          status="unchanged"
          count={review.unchanged.length}
        >
          {review.unchanged.map((item) => (
            <ReviewRow
              key={item.file.fileIndex}
              status="unchanged"
              title={item.title}
              kind={item.file.kind}
              detail={nameOf(item.file.fileIndex)}
            />
          ))}
        </ReviewSection>
        <ReviewSection
          label="重複で取り込めない"
          status="duplicate"
          count={review.duplicates.length}
        >
          {review.duplicates.map((item) => (
            <ReviewRow
              key={`${item.kind}:${item.title}`}
              status="duplicate"
              title={item.title}
              kind={item.kind}
              detail={item.paths.join('，')}
            />
          ))}
        </ReviewSection>
      </div>
      <div className="home-dialog__buttons">
        {/* 誤って押しても何も起きない側に，最初の入力の焦点を置く */}
        <button
          type="button"
          className="home-dialog__button"
          autoFocus
          data-testid="import-review-cancel"
          onClick={onCancel}
        >
          キャンセル
        </button>
        <button
          type="button"
          className="home-dialog__button home-dialog__button--primary"
          data-testid="import-review-confirm"
          onClick={() =>
            onConfirm(review.changed.filter((item) => checked.has(item.file.fileIndex)))
          }
        >
          取り込む
        </button>
      </div>
    </HomeDialog>
  )
}

/** 一覧の区分 */
type ReviewStatus = 'new' | 'changed' | 'unchanged' | 'duplicate'

interface ReviewSectionProps {
  label: string
  status: ReviewStatus
  count: number
  children: ReactNode
}

/** 区分ごとの見出し（件数）と，その中身の一覧．0 件のときは見出しだけを出す */
function ReviewSection({ label, status, count, children }: ReviewSectionProps) {
  return (
    <section className="import-review__section" data-testid={`import-review-section-${status}`}>
      <h3 className="import-review__heading">
        {label}{' '}
        <span data-testid={`import-review-count-${status}`} data-count={count}>
          {count}
        </span>{' '}
        件
      </h3>
      {count > 0 && <ul className="import-review__list">{children}</ul>}
    </section>
  )
}

interface ReviewRowProps {
  status: ReviewStatus
  title: string
  kind: ScoreFileKind
  /** ファイル名（重複のときは重なったファイルの相対パス） */
  detail: string
  /** 行の左に置く操作（上書きのチェック） */
  children?: ReactNode
}

/** 一覧の 1 行（曲名・ファイルの種類・ファイル名） */
function ReviewRow({ status, title, kind, detail, children }: ReviewRowProps) {
  return (
    <li
      className="import-review__item"
      data-testid="import-review-item"
      data-status={status}
      data-title={title}
      data-kind={kind}
    >
      <label className="import-review__label">
        {children}
        <span className="import-review__text">
          <span className="import-review__title">
            「{title}」の {SCORE_FILE_KIND_LABELS[kind]}
          </span>
          <span className="import-review__detail">{detail}</span>
        </span>
      </label>
    </li>
  )
}

export default ImportReviewDialog
