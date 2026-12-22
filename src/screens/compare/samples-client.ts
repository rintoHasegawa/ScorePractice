// 比較ページが，開発サーバー（vite.config.ts の samplesServer）から samples/ の一覧とファイルを読む．
import { AppError } from '../../domain/app-error.ts'
import { parseSamplesIndex } from '../../domain/score-compare.ts'
import type { SamplesIndex } from '../../domain/score-compare.ts'

/** 開発サーバーが samples/ を返すパス（vite.config.ts の SAMPLES_API_PATH と合わせる） */
const SAMPLES_API_URL = `${import.meta.env.BASE_URL}__samples/`

/** HTTP の「見つからない」 */
const HTTP_NOT_FOUND = 404

/** samples/ からの相対パスのファイルの URL（img の src にも使う） */
export function sampleFileUrl(relativePath: string): string {
  return `${SAMPLES_API_URL}file/${relativePath.split('/').map(encodeURIComponent).join('/')}`
}

/** 開発サーバーへの求めを送る．届かないときは AppError */
async function send(url: string, label: string): Promise<Response> {
  try {
    return await fetch(url)
  } catch (error: unknown) {
    throw new AppError(
      'file-unreadable',
      `「${label}」を読めませんでした．npm run dev で開発サーバーを動かしているか確かめてください．`,
      { cause: error },
    )
  }
}

/** 見つからなかったときの AppError */
function notFoundError(label: string, status: number): AppError {
  return new AppError(
    'file-unreadable',
    `「${label}」を読めませんでした（${status}）．samples/ にあるか確かめてください．`,
  )
}

/** samples/ の一覧を読む */
export async function fetchSamplesIndex(): Promise<SamplesIndex> {
  const label = 'samples/ の一覧'
  const response = await send(`${SAMPLES_API_URL}index.json`, label)
  if (!response.ok) throw notFoundError(label, response.status)
  let body: unknown
  try {
    body = await response.json()
  } catch (error: unknown) {
    throw new AppError('file-unreadable', 'samples/ の一覧を読めませんでした．', { cause: error })
  }
  const index = parseSamplesIndex(body)
  if (index === null) {
    throw new AppError(
      'file-unreadable',
      'samples/ の一覧の形が違います．開発サーバーを起動し直してください．',
    )
  }
  return index
}

/** samples/ のファイルを File として読む（NotationViewer に渡すため） */
export async function fetchSampleFile(relativePath: string): Promise<File> {
  const label = `samples/${relativePath}`
  const response = await send(sampleFileUrl(relativePath), label)
  if (!response.ok) throw notFoundError(label, response.status)
  const blob = await response.blob()
  return new File([blob], relativePath.slice(relativePath.lastIndexOf('/') + 1))
}

/** samples/ の文字のファイルを読む．無ければ null */
export async function fetchSampleTextOrNull(relativePath: string): Promise<string | null> {
  const label = `samples/${relativePath}`
  const response = await send(sampleFileUrl(relativePath), label)
  if (response.status === HTTP_NOT_FOUND) return null
  if (!response.ok) throw notFoundError(label, response.status)
  return response.text()
}
