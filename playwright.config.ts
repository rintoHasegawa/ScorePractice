import { availableParallelism } from 'node:os'
import path from 'node:path'
import { defineConfig } from '@playwright/test'

// 画面を実際に動かして確かめるテスト（e2e）の設定．
// ヘッドレスの Chromium で，タブレット相当の画面とタッチ操作を再現する．
// 実行: npm run e2e（開発サーバーは自動で起動・終了する）
// ポートは環境変数 E2E_PORT で変えられる（ワークツリーで別のサーバーと取り合わないため．既定は 5199）
const PORT = Number(process.env.E2E_PORT ?? 5199)

// 開発用の比較ページ（compare.html）の e2e は，楽譜の場所（SCORE_SAMPLES_DIR）を自作の楽譜にした別の開発サーバーで動かす．
// ポートは環境変数 E2E_COMPARE_PORT で変えられる（既定は 5197．scripts/omr/playwright.config.ts の 5198 とも別）
const COMPARE_PORT = Number(process.env.E2E_COMPARE_PORT ?? 5197)

/** 比較ページの e2e のテスト（このファイルだけを比較ページのサーバーで動かす） */
const COMPARE_SPEC = 'compare.spec.ts'

/** 比較ページの e2e で samples/ の代わりに使う，自作の楽譜（samples/ と同じ形） */
const COMPARE_SAMPLES_DIR = path.resolve(import.meta.dirname, 'src/test-fixtures/compare-samples')

const isCI = process.env.CI !== undefined

/**
 * 同時に動かすテストの数．環境変数 E2E_WORKERS で上書きできる（揺れたときに 1 に戻して順に動かすため）．
 * 既定は，CI では 2（GitHub の ubuntu-latest は 4 vCPU．ブラウザと開発サーバーの分を残す），
 * 手元では CPU の数の半分（2〜6）．再生のテストは実時間で進むため，CPU を使い切らないよう半分にとどめる
 */
function workerCount(): number {
  const fromEnv = process.env.E2E_WORKERS
  if (fromEnv !== undefined && fromEnv !== '') {
    const count = Number(fromEnv)
    if (!Number.isInteger(count) || count < 1) {
      throw new Error(`E2E_WORKERS は 1 以上の整数にしてください: ${fromEnv}`)
    }
    return count
  }
  if (isCI) return 2
  return Math.min(6, Math.max(2, Math.floor(availableParallelism() / 2)))
}

/** 開発サーバーの起動の仕方（ポートだけ変えて 2 つ立てる） */
const devServerCommand = (port: number, extraArgs = '') =>
  `npm run dev -- --port ${port} --strictPort${extraArgs}`

export default defineConfig({
  testDir: './e2e',
  // 1 つのテストが止まっても全体が待ち続けないようにする．
  // 楽譜を開く（最大 30 秒）・再生が始まる（最大 40 秒）の待ちの合計より長くする（短いと，機械が重いときに
  // 各段階が上限の内でも，合計で時間切れになる．CPU を 10 倍遅くした実測で，開くのに 21 秒・再生の開始に 21 秒かかった）．
  timeout: 120_000,
  // 画面が変わるのを待つ時間の上限（既定は 5 秒）．機械が混むと，数十秒ほど画面が動かないことがあり，アプリが正しくても
  // 時間切れになるため長くする．条件が満たされればすぐ進むので，成功するテストは遅くならない．
  // 再生が進む中で確かめるテストは，長く待つと意味が変わるため短いまま使う（e2e/helpers/playback.ts の expectWhilePlaying）．
  expect: { timeout: 30_000 },
  // テストはそれぞれ別のブラウザのコンテキスト（IndexedDB も別）で動くため，同時に動かしてよい．
  workers: workerCount(),
  // ファイル単位でなくテスト単位で分ける（同時に動かすときと，CI で複数の台に分けるとき（--shard）に，時間をそろえる）．
  fullyParallel: true,
  // CI の機械は速さが安定せず，実時間で進む再生のテストが揺れることがあるため，1 度だけやり直す（結果には flaky と出る）．
  retries: isCI ? 1 : 0,
  // test.only の消し忘れで，ほかのテストが動かないまま合格するのを防ぐ．
  forbidOnly: isCI,
  reporter: [['list']],
  outputDir: './e2e-results',
  use: {
    // Lenovo Idea Tab Pro を縦向きに置いたときに近い大きさ．
    viewport: { width: 800, height: 1280 },
    hasTouch: true,
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'app',
      testIgnore: COMPARE_SPEC,
      use: { baseURL: `http://localhost:${PORT}/` },
    },
    {
      name: 'compare',
      testMatch: COMPARE_SPEC,
      use: { baseURL: `http://localhost:${COMPARE_PORT}/` },
    },
  ],
  webServer: [
    {
      command: devServerCommand(PORT),
      port: PORT,
      // 手元の .env.local に値があっても，クライアント ID の組み込みなしで動かす（実行時の環境変数は .env のファイルより優先される）
      env: { VITE_GOOGLE_CLIENT_ID: '' },
      reuseExistingServer: true,
    },
    {
      // 同じ作業フォルダの 2 つ目の開発サーバーのため，Vite のプロセスロックを外す（--bypass-lock）．
      // ロックが守る依存の変換結果は，SCORE_VITE_CACHE_DIR で 1 つ目のサーバーと別の場所に置く（vite.config.ts）
      command: devServerCommand(COMPARE_PORT, ' --bypass-lock'),
      port: COMPARE_PORT,
      env: {
        VITE_GOOGLE_CLIENT_ID: '',
        SCORE_SAMPLES_DIR: COMPARE_SAMPLES_DIR,
        SCORE_VITE_CACHE_DIR: path.resolve(import.meta.dirname, 'node_modules/.vite-e2e-compare'),
      },
      // 既に動いているサーバー（別の作業や，samples/ を指す手元のサーバー）を拾うと，自作の楽譜が出ないため使い回さない．
      // ポートが使用中なら起動に失敗する（E2E_COMPARE_PORT で番号を変える）
      reuseExistingServer: false,
    },
  ],
})
