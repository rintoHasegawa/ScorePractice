// 押すと端末のファイル選択を開くボタン（ホーム画面の「楽譜を追加」「フォルダから追加」と，曲ごとのファイルの追加・差し替え）．
import { useRef } from 'react'
import type { ChangeEvent, ReactNode } from 'react'

interface FileInputButtonProps {
  /** ボタンに出す内容 */
  children: ReactNode
  className: string
  /** ファイル選択で示す候補の絞り込み（input の accept） */
  accept: string
  /** ファイル選択の入力欄の名前（読み上げ・テストで使う） */
  inputLabel: string
  /** 複数のファイルを選べるか */
  isMultiple?: boolean
  /**
   * ファイルではなくフォルダを選ばせるか（input の webkitdirectory．フォルダの下のすべての階層のファイルが渡る）．
   * 使えない環境では，ふつうのファイル選択になる
   */
  isDirectory?: boolean
  isDisabled?: boolean
  testId?: string
  /** ファイル選択の入力欄（隠れている input）の data-testid（e2e のテストがファイルを直接渡すため） */
  inputTestId?: string
  /** ファイルが選ばれたときに，選んだ順のファイルを渡して呼ばれる（選択を取り消したときは呼ばれない） */
  onFilesSelected: (files: File[]) => void
}

/** 押すと端末のファイル選択を開くボタン */
function FileInputButton({
  children,
  className,
  accept,
  inputLabel,
  isMultiple = false,
  isDirectory = false,
  isDisabled = false,
  testId,
  inputTestId,
  onFilesSelected,
}: FileInputButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null)

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const files = Array.from(input.files ?? [])
    // 同じファイルを続けて選んでも change が起きるよう，選択を空に戻す
    input.value = ''
    if (files.length === 0) return
    onFilesSelected(files)
  }

  return (
    <>
      <button
        type="button"
        className={className}
        disabled={isDisabled}
        data-testid={testId}
        onClick={() => inputRef.current?.click()}
      >
        {children}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={isMultiple}
        // React は webkitdirectory を真偽の属性として扱わないため，付けるときは空文字を渡す
        webkitdirectory={isDirectory ? '' : undefined}
        aria-label={inputLabel}
        data-testid={inputTestId}
        hidden
        onChange={handleChange}
      />
    </>
  )
}

export default FileInputButton
