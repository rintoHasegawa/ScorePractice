// 利用者に伝える失敗（ファイルが読み込めない等）を表すエラーの型．
// 画面はこのエラーを捕まえて message を表示する（.claude/rules/error-handling.md）．

/** 利用者に伝える失敗の種類．増やすときはここに足す */
export type AppErrorKind =
  | 'file-unreadable'
  | 'file-unsupported'
  /** 楽譜を表示する部品（OSMD．練習モードを開いたときに読み込む）を読み込めない */
  | 'notation-unavailable'
  /** ピアノの音源（または再生の部品）を読み込めない・音を出せない */
  | 'audio-load-failed'
  /** 楽譜・設定を端末に保存できない・保存したものを読み出せない（容量不足等） */
  | 'storage-failed'
  /** Google へのログインができない（やめた・ポップアップが開けない・クライアント ID が正しくない等） */
  | 'drive-sign-in-failed'
  /** Google ドライブから一覧・ファイルを取り出せない（フォルダが無い・権限が無い・通信できない等） */
  | 'drive-request-failed'

/**
 * 利用者に伝える失敗．message は画面にそのまま出す日本語の文面
 * （何が起きたかと，どうすればよいか）とする．
 */
export class AppError extends Error {
  readonly kind: AppErrorKind

  constructor(kind: AppErrorKind, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'AppError'
    this.kind = kind
  }
}
