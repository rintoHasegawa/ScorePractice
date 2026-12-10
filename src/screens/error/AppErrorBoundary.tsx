// 画面全体のエラー表示（エラーバウンダリ）．想定していない例外で画面が白くならないよう，
// 「問題が起きました」の表示とホーム画面へ戻るボタンに切り替える（SPEC_02「エラーの扱い」）．
import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import './AppErrorBoundary.css'

interface AppErrorBoundaryProps {
  children: ReactNode
  /** 「ホーム画面に戻る」が押されたときに呼ばれる．表示する画面をホーム画面に戻す */
  onReturnHome: () => void
}

interface AppErrorBoundaryState {
  hasError: boolean
}

/** 子の描画中に起きた想定外の例外を受け止め，画面全体のエラー表示に切り替える */
class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true }
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(error, info.componentStack)
  }

  handleReturnHome = (): void => {
    this.props.onReturnHome()
    this.setState({ hasError: false })
  }

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children
    return (
      <main className="app-error-boundary" role="alert">
        <p className="app-error-boundary__message">問題が起きました．</p>
        <button
          type="button"
          className="app-error-boundary__button"
          onClick={this.handleReturnHome}
        >
          ホーム画面に戻る
        </button>
      </main>
    )
  }
}

export default AppErrorBoundary
