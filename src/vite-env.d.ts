// ビルド時に組み込む環境変数（import.meta.env）の型の宣言．

interface ImportMetaEnv {
  /**
   * アプリに組み込む OAuth クライアント ID（ENV_02「Google ドライブとの同期の設定」）．
   * 設定していなければ undefined，GitHub の Variables が未設定なら空文字になる
   */
  readonly VITE_GOOGLE_CLIENT_ID?: string
}
