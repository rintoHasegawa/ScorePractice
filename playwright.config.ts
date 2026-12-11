import { defineConfig } from '@playwright/test'

// 画面を実際に動かして確かめるテスト（e2e）の設定．
// ヘッドレスの Chromium で，タブレット相当の画面とタッチ操作を再現する．
// 実行: npm run e2e（開発サーバーは自動で起動・終了する）
// ポートは環境変数 E2E_PORT で変えられる（ワークツリーで別のサーバーと取り合わないため．既定は 5199）
const PORT = Number(process.env.E2E_PORT ?? 5199)

export default defineConfig({
  testDir: './e2e',
  // 1 つのテストが止まっても全体が待ち続けないようにする．
  timeout: 60_000,
  // 音源やファイルの読み込みを伴うため，同時実行はしない．
  workers: 1,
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
    reuseExistingServer: true,
  },
})
