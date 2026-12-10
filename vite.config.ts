import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

// Vite（開発サーバー・ビルド）と Vitest（テスト）の設定．
// https://vite.dev/config/
// アプリを配信するパス．手元では '/'，GitHub Pages では '/リポジトリ名/' になる．
// 公開用のビルドでは，環境変数 BASE_PATH で指定する（.github/workflows/deploy.yml）．
const base = process.env.BASE_PATH ?? '/'

export default defineConfig({
  base,
  plugins: [
    react(),
    // PWA 化: ホーム画面への追加と，オフラインで動かすための Service Worker を生成する．
    VitePWA({
      // 新しい版を公開したら，次回の起動時に自動で入れ替える．
      registerType: 'autoUpdate',
      workbox: {
        // オフラインで動かすため，アプリのファイルをすべて端末に保存する．
        // 楽譜表示のライブラリ（OSMD 等）を含むと既定の上限 2 MiB を超えるため，上限を上げる．
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
      },
      manifest: {
        name: 'ScorePractice',
        short_name: 'ScorePractice',
        description: 'ピアノ練習のための楽譜アプリ',
        lang: 'ja',
        // ブラウザの枠を出さず，単独のアプリのように表示する．
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#1f2937',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  test: {
    // テストファイルは対象のファイルの隣に *.test.ts(x) として置く．
    include: ['src/**/*.test.{ts,tsx}'],
  },
})
