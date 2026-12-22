import { defineConfig } from '@playwright/test'

// 画面を実際に動かして確かめるテスト（e2e）の設定．
// ヘッドレスの Chromium で，タブレット相当の画面とタッチ操作を再現する．
// 実行: npm run e2e（開発サーバーは自動で起動・終了する）
// ポートは環境変数 E2E_PORT で変えられる（ワークツリーで別のサーバーと取り合わないため．既定は 5199）
const PORT = Number(process.env.E2E_PORT ?? 5199)

const isCI = process.env.CI !== undefined

export default defineConfig({
  testDir: './e2e',
  // 1 つのテストが止まっても全体が待ち続けないようにする．
  timeout: 60_000,
  // 音源やファイルの読み込みを伴うため，同時実行はしない．
  workers: 1,
  // CI では複数の台に分けて動かす（--shard）．ファイル単位でなくテスト単位で分け，台ごとの時間をそろえる．
  fullyParallel: isCI,
  // CI の機械は速さが安定せず，実時間で進む再生のテストが揺れることがあるため，1 度だけやり直す（結果には flaky と出る）．
  retries: isCI ? 1 : 0,
  // test.only の消し忘れで，ほかのテストが動かないまま合格するのを防ぐ．
  forbidOnly: isCI,
  reporter: [['list']],
  outputDir: './e2e-results',
  use: {
    baseURL: `http://localhost:${PORT}/`,
    // Lenovo Idea Tab Pro を縦向きに置いたときに近い大きさ．
    viewport: { width: 800, height: 1280 },
    hasTouch: true,
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    port: PORT,
    // 手元の .env.local に値があっても，クライアント ID の組み込みなしで動かす（実行時の環境変数は .env のファイルより優先される）
    env: { VITE_GOOGLE_CLIENT_ID: '' },
    reuseExistingServer: true,
  },
})
