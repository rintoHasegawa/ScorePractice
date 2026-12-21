import { defineConfig } from '@playwright/test'

// 変換した楽譜をアプリと同じ読み込みにかけて確かめる（scripts/omr/app-check.spec.ts）ための設定．
// 実行: OMR_FILE=<.mxl のパス> npx playwright test -c scripts/omr/playwright.config.ts
// e2e（npm run e2e）とは別のポートを使う（OMR_PORT で変えられる）．ただしポートは別でも，同じ作業フォルダでは
// Vite のプロセスロックで 2 つ目の dev サーバーは起動できない（詳細は docs/02_ENV/ENV_04_開発コマンド.md）
const PORT = Number(process.env.OMR_PORT ?? 5198)

export default defineConfig({
  testDir: '.',
  testMatch: 'app-check.spec.ts',
  // 長い曲の読み込みと描画に時間がかかる
  timeout: 180_000,
  workers: 1,
  reporter: [['line']],
  outputDir: '../../e2e-results/omr',
  use: { baseURL: `http://localhost:${PORT}/` },
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    port: PORT,
    reuseExistingServer: true,
  },
})
