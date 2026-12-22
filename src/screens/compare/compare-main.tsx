// 開発用の比較ページ（compare.html）の入口．本番のアプリ（index.html）とは別の入口で，ビルドには含めない．
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../../index.css'
import CompareScreen from './CompareScreen.tsx'

// 要素は compare.html に必ずある
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CompareScreen />
  </StrictMode>,
)
