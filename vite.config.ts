import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

// Vite（開発サーバー・ビルド）と Vitest（テスト）の設定．
// https://vite.dev/config/
// アプリを配信するパス．手元では '/'，GitHub Pages では '/リポジトリ名/' になる．
// 公開用のビルドでは，環境変数 BASE_PATH で指定する（.github/workflows/deploy.yml）．
const base = process.env.BASE_PATH ?? '/'

/** PDF.js が描画中に読み込むデータのフォルダ（pdfjs-dist の中） */
const PDFJS_ASSET_DIRS = ['cmaps', 'standard_fonts', 'wasm', 'iccs'] as const

/** PDF.js のデータを配信するパス（base からの相対．src/features/pdf-view/pdf-document.ts と合わせる） */
const PDFJS_ASSET_PATH = 'pdfjs/'

/**
 * PDF.js が使うデータ（日本語等の文字の対応表 cMap，埋め込まれていないフォント，画像の展開用の wasm，色の変換表）を，
 * CDN から読まずにアプリと一緒に配信する（オフラインで動かすため）．
 * 開発サーバーでは node_modules から返し，ビルドでは dist/pdfjs/ に書き出す．
 */
function pdfjsAssets(): Plugin {
  const packageDir = path.resolve(import.meta.dirname, 'node_modules/pdfjs-dist')
  const listFiles = () =>
    PDFJS_ASSET_DIRS.flatMap((dir) =>
      readdirSync(path.join(packageDir, dir)).map((file) => `${dir}/${file}`),
    )
  const contentTypeOf = (file: string) =>
    file.endsWith('.js')
      ? 'text/javascript'
      : file.endsWith('.wasm')
        ? 'application/wasm'
        : 'application/octet-stream'
  return {
    name: 'pdfjs-assets',
    configureServer(server) {
      const files = new Set(listFiles())
      const prefix = `${base}${PDFJS_ASSET_PATH}`
      server.middlewares.use((req, res, next) => {
        const urlPath = req.url?.split('?')[0] ?? ''
        const file = urlPath.startsWith(prefix)
          ? decodeURIComponent(urlPath.slice(prefix.length))
          : ''
        // 一覧にあるファイルだけを返す（../ 等で pdfjs-dist の外を読ませない）
        if (!files.has(file)) {
          next()
          return
        }
        res.setHeader('Content-Type', contentTypeOf(file))
        res.end(readFileSync(path.join(packageDir, file)))
      })
    },
    generateBundle() {
      for (const file of listFiles()) {
        this.emitFile({
          type: 'asset',
          fileName: `${PDFJS_ASSET_PATH}${file}`,
          source: readFileSync(path.join(packageDir, file)),
        })
      }
    },
  }
}

export default defineConfig({
  base,
  plugins: [
    react(),
    pdfjsAssets(),
    // PWA 化: ホーム画面への追加と，オフラインで動かすための Service Worker を生成する．
    VitePWA({
      // 新しい版を公開したら，次回の起動時に自動で入れ替える．
      registerType: 'autoUpdate',
      workbox: {
        // オフラインで動かすため，アプリのファイルをすべて端末に保存する．
        // 楽譜表示のライブラリ（OSMD 等）を含むと既定の上限 2 MiB を超えるため，上限を上げる．
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
        // PDF.js のデータ（cMap・フォント・wasm・色の変換表）も，オフラインで PDF を描けるよう保存する．
        // ピアノ音源（public/audio/piano/*.mp3）も，オフラインで再生できるよう保存する．
        // PDF.js の Web Worker（pdf.worker.min-*.mjs）も保存しないと，オフラインで PDF を開けない．
        globPatterns: ['**/*.{js,mjs,css,html,bcmap,pfb,ttf,wasm,icc,mp3}'],
        // Google ドライブとの同期（accounts.google.com の GIS・www.googleapis.com の Drive API）は，Service Worker を通さず
        // そのまま通信させる．生成される Service Worker は，保存したアプリのファイルと同じオリジンの画面の移動しか扱わない
        // （runtimeCaching を足さない）ため，別のオリジンへの通信には手を出さない（ログインの結果やファイルを保存しない）．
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
  optimizeDeps: {
    // OSMD と Tone.js は練習モードを開いたときに動的 import で読み込むため，開発サーバーが起動時に見つけられず，
    // 初めて開いたときに依存の変換をやり直してページを再読み込みする（e2e のテストが不安定になる）．先に変換しておく．
    include: ['opensheetmusicdisplay', 'tone'],
  },
  test: {
    // テストファイルは対象のファイルの隣に *.test.ts(x) として置く．
    include: ['src/**/*.test.{ts,tsx}'],
  },
})
