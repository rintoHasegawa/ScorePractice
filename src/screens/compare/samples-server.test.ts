import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createServer } from 'vite'
import type { ViteDevServer } from 'vite'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// 比較ページのために開発サーバーが samples/ を返す仕組み（vite.config.ts の samplesServer．Issue #20）を確かめる．
// - samples/ の中のファイルだけを返す（../ 等で外に出さない）
// - 返すのは拡張子 pdf・mxl・musicxml・xml・png・txt のファイルに限る
// samples の代わりに自作のファイルを置いた一時フォルダを SCORE_SAMPLES_DIR で指し，本物の開発サーバーを起動して確かめる．

/** リポジトリの直下（vite.config.ts のある場所） */
const ROOT = path.resolve(import.meta.dirname, '../../..')
/** 一時フォルダを作る場所（リポジトリの中の git の対象外．開発サーバーの監視の対象外でもある） */
const TEMP_PARENT = path.join(ROOT, 'node_modules', '.cache')

let tempDir = ''
let server: ViteDevServer | null = null
let baseUrl = ''

beforeAll(async () => {
  mkdirSync(TEMP_PARENT, { recursive: true })
  tempDir = mkdtempSync(path.join(TEMP_PARENT, 'samples-server-'))
  const samples = path.join(tempDir, 'samples')
  mkdirSync(path.join(samples, 'claude'), { recursive: true })
  mkdirSync(path.join(samples, 'work', 'Song', 'crops', 'bars'), { recursive: true })
  mkdirSync(path.join(samples, 'work', 'NoCrops'), { recursive: true })
  writeFileSync(path.join(samples, 'Song.pdf'), '%PDF-dummy')
  writeFileSync(path.join(samples, 'notes.js'), 'secret-js')
  writeFileSync(path.join(samples, 'claude', 'Song.mxl'), 'mxl-dummy')
  writeFileSync(path.join(samples, 'claude', 'Song.musicxml'), '<score/>')
  writeFileSync(path.join(samples, 'claude', 'readme.md'), 'not a score')
  writeFileSync(path.join(samples, 'work', 'Song', 'crops', 'index.txt'), 'index')
  writeFileSync(path.join(samples, 'work', 'Song', 'crops', 'bars', 'n001-p1-s1-b1.png'), 'png')
  // samples の外のファイル（返してはいけない）
  writeFileSync(path.join(tempDir, 'outside.txt'), 'outside-secret')
  // 名前の頭が samples と同じ，隣のフォルダ
  mkdirSync(path.join(tempDir, 'samples-evil'))
  writeFileSync(path.join(tempDir, 'samples-evil', 'evil.txt'), 'evil-secret')
  // samples の中から外を指すシンボリックリンク
  symlinkSync(path.join(tempDir, 'outside.txt'), path.join(samples, 'link.txt'))

  process.env.SCORE_SAMPLES_DIR = samples
  server = await createServer({
    configFile: path.join(ROOT, 'vite.config.ts'),
    root: ROOT,
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
  })
  await server.listen()
  const address = server.httpServer?.address()
  if (address === null || address === undefined || typeof address === 'string') {
    throw new Error('開発サーバーのポートが分かりません')
  }
  baseUrl = `http://127.0.0.1:${address.port}${server.config.base}__samples/`
}, 60_000)

afterAll(async () => {
  await server?.close()
  delete process.env.SCORE_SAMPLES_DIR
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true })
})

/** samples/ からの相対パス（エスケープ済み）のファイルを求める */
async function getFile(escapedPath: string): Promise<Response> {
  return fetch(`${baseUrl}file/${escapedPath}`)
}

describe('samplesServer の一覧', () => {
  test('samples/ 直下の PDF，claude/ の MusicXML，work/ の作業フォルダを返す', async () => {
    const response = await fetch(`${baseUrl}index.json`)
    expect(await response.json()).toEqual({
      pdfs: ['Song.pdf'],
      scores: ['claude/Song.musicxml', 'claude/Song.mxl'],
      works: [
        { name: 'NoCrops', hasCropIndex: false, barImages: [] },
        { name: 'Song', hasCropIndex: true, barImages: ['n001-p1-s1-b1.png'] },
      ],
    })
  })
})

describe('samplesServer のファイル', () => {
  test('samples/ の中の小節の画像を返す', async () => {
    const response = await getFile('work/Song/crops/bars/n001-p1-s1-b1.png')
    expect([response.status, response.headers.get('content-type'), await response.text()]).toEqual([
      200,
      'image/png',
      'png',
    ])
  })

  test('samples/ の中の MusicXML を返す', async () => {
    const response = await getFile('claude/Song.mxl')
    expect(response.status).toBe(200)
  })

  test('無いファイルは 404', async () => {
    const response = await getFile('claude/Missing.mxl')
    expect(response.status).toBe(404)
  })

  test('対象外の拡張子のファイルは，samples/ の中でも返さない', async () => {
    expect((await getFile('notes.js')).status).toBe(404)
    expect((await getFile('claude/readme.md')).status).toBe(404)
  })

  test('フォルダは返さない', async () => {
    expect((await getFile('claude')).status).toBe(404)
  })

  test('../ で samples/ の外のファイルは返さない', async () => {
    const response = await getFile('..%2Foutside.txt')
    expect([response.status, await response.text()]).toEqual([404, ''])
  })

  test('途中に ../ を挟んで外に出るパスも返さない', async () => {
    expect((await getFile('claude%2F..%2F..%2Foutside.txt')).status).toBe(404)
  })

  test('名前の頭が samples と同じ隣のフォルダのファイルは返さない', async () => {
    expect((await getFile('..%2Fsamples-evil%2Fevil.txt')).status).toBe(404)
  })

  test('絶対パスで外のファイルは返さない', async () => {
    const escaped = encodeURIComponent(path.join(tempDir, 'outside.txt'))
    expect((await getFile(escaped)).status).toBe(404)
  })

  test('samples/ の中から外を指すシンボリックリンクは返さない', async () => {
    expect((await getFile('link.txt')).status).toBe(404)
  })

  test('壊れた %-エスケープは 404', async () => {
    expect((await getFile('%E0%A4%A')).status).toBe(404)
  })
})
