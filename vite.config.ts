import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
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

/** 比較ページ（compare.html）が samples/ を読むためのパス（base からの相対．src/screens/compare/samples-client.ts と合わせる） */
const SAMPLES_API_PATH = '__samples/'

/** samples/ から返してよいファイルの拡張子と，その Content-Type */
const SAMPLE_CONTENT_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.mxl': 'application/vnd.recordare.musicxml',
  '.musicxml': 'application/vnd.recordare.musicxml+xml',
  '.xml': 'application/xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
}

/** 変換した MusicXML の拡張子 */
const SCORE_EXTENSIONS = ['.mxl', '.musicxml', '.xml']

/**
 * 開発用の比較ページ（compare.html．PDF から切り出した段の画像と MusicXML を見比べる）に，samples/ の一覧とファイルを返す．
 * 開発サーバーだけで動き，ビルドには何も出さない（楽譜は市販のものを含むため，成果物に入れない）．
 * samples のフォルダは環境変数 SCORE_SAMPLES_DIR で差し替えられる（ワークツリーから元のリポジトリの samples/ を指すため）．
 */
function samplesServer(): Plugin {
  const samplesDir = path.resolve(
    process.env.SCORE_SAMPLES_DIR ?? path.resolve(import.meta.dirname, 'samples'),
  )
  /** フォルダの中の名前の一覧（フォルダが無ければ空） */
  const listDir = (dir: string) => (existsSync(dir) ? readdirSync(dir) : [])
  const isDirectory = (target: string) => existsSync(target) && statSync(target).isDirectory()
  const buildIndex = () => {
    const pdfs = listDir(samplesDir)
      .filter((name) => name.toLowerCase().endsWith('.pdf'))
      .sort()
    const scores = listDir(path.join(samplesDir, 'claude'))
      .filter((name) => SCORE_EXTENSIONS.includes(path.extname(name).toLowerCase()))
      .sort()
      .map((name) => `claude/${name}`)
    const workDir = path.join(samplesDir, 'work')
    const works = listDir(workDir)
      .filter((name) => isDirectory(path.join(workDir, name)))
      .sort()
      .map((name) => ({
        name,
        hasCropIndex: existsSync(path.join(workDir, name, 'crops', 'index.txt')),
      }))
    return { pdfs, scores, works }
  }
  /** samples/ からの相対パスを，samples/ の中の実在するファイルの絶対パスにする．外に出る・無い・対象外の拡張子なら null */
  const resolveSampleFile = (relativePath: string): string | null => {
    if (!existsSync(samplesDir)) return null
    const root = realpathSync(samplesDir)
    const target = path.resolve(root, relativePath)
    if (!existsSync(target)) return null
    // シンボリックリンクも含めて，実体が samples/ の中にあるものだけを返す（../ 等で外を読ませない）
    const real = realpathSync(target)
    if (!real.startsWith(root + path.sep)) return null
    if (!statSync(real).isFile()) return null
    if (!(path.extname(real).toLowerCase() in SAMPLE_CONTENT_TYPES)) return null
    return real
  }
  return {
    name: 'samples-server',
    // 開発サーバーだけで使う（ビルド・プレビューには何も足さない）
    apply: 'serve',
    configureServer(server) {
      const prefix = `${base}${SAMPLES_API_PATH}`
      server.middlewares.use((req, res, next) => {
        const urlPath = req.url?.split('?')[0] ?? ''
        if (!urlPath.startsWith(prefix) || req.method !== 'GET') {
          next()
          return
        }
        const rest = urlPath.slice(prefix.length)
        if (rest === 'index.json') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify(buildIndex()))
          return
        }
        let relativePath: string
        try {
          relativePath = rest.startsWith('file/')
            ? decodeURIComponent(rest.slice('file/'.length))
            : ''
        } catch {
          // 壊れた %-エスコープは，見つからないものとして扱う
          relativePath = ''
        }
        const file = relativePath === '' ? null : resolveSampleFile(relativePath)
        if (file === null) {
          res.statusCode = 404
          res.end()
          return
        }
        res.setHeader('Content-Type', SAMPLE_CONTENT_TYPES[path.extname(file).toLowerCase()])
        res.setHeader('Cache-Control', 'no-store')
        res.end(readFileSync(file))
      })
    },
  }
}

export default defineConfig({
  base,
  // 依存の変換結果を置く場所．比較ページの e2e のサーバー（playwright.config.ts）は，同時に動く e2e のサーバーと
  // 書き込み先を取り合わないよう，環境変数 SCORE_VITE_CACHE_DIR で別にする（無ければ Vite の既定の node_modules/.vite）
  cacheDir: process.env.SCORE_VITE_CACHE_DIR,
  plugins: [
    react(),
    pdfjsAssets(),
    samplesServer(),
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
    // 依存を探す入口は，このアプリの HTML だけにする（既定ではリポジトリの中の HTML をすべて探し，
    // .claude/worktrees/ の別の作業の HTML まで拾う）
    entries: ['index.html', 'compare.html'],
  },
  server: {
    watch: {
      // .claude/worktrees/ の別の作業（別のセッション）の変更を監視しない．tsconfig.json の変更を拾うと，
      // 開発サーバーが依存の変換をやり直し，開いている画面で OSMD 等の動的 import が失敗する．
      // この作業フォルダの直下のものだけを外す（`**/.claude/worktrees/**` と書くと，ワークツリーで動かすときに
      // 自分自身のファイルまで外れ，変更が反映されなくなる）
      ignored: [`${path.resolve(import.meta.dirname, '.claude/worktrees')}/**`],
    },
  },
  test: {
    // テストファイルは対象のファイルの隣に *.test.ts(x) として置く．
    include: ['src/**/*.test.{ts,tsx}', 'scripts/test-scope/*.test.ts'],
  },
})
