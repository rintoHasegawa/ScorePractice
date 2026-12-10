import { renderToString } from 'react-dom/server'
import { expect, test } from 'vitest'
import App from './App.tsx'

// テスト環境（Vitest）が動くことを確かめるための最小のテスト．
test('アプリ名が表示される', () => {
  const html = renderToString(<App />)
  expect(html).toContain('ScorePractice')
})
