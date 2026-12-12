// Google ドライブの API（Drive API v3）を fetch で直接呼ぶ（SPEC_02「Google ドライブとの同期」）．
// 楽譜のフォルダの確認（files.get），フォルダの下の全階層の一覧（files.list），ファイルのダウンロード（files.get?alt=media）．
// 401 が返ったらアクセストークンを取り直して 1 度だけやり直す．失敗は AppError（drive-request-failed）に包み直して投げる．
import { AppError } from '../../domain/app-error.ts'
import {
  DRIVE_FOLDER_MIME_TYPE,
  driveChildrenQuery,
  driveItemKindOf,
  driveRelativePathOf,
  normalizeDriveSha256,
  parseDriveSizeBytes,
} from '../../domain/drive-sync.ts'
import type { DriveFileEntry } from '../../domain/drive-sync.ts'
import type { DriveAccessTokenSource } from './google-identity.ts'

/** Drive API v3 の files の URL（https://developers.google.com/drive/api/reference/rest/v3/files） */
const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files'

/** files.list の 1 ページの件数（上限は 1000） */
const LIST_PAGE_SIZE = 1000

/** files.list で受け取る項目 */
const LIST_FIELDS = 'nextPageToken, files(id, name, mimeType, size, sha256Checksum, modifiedTime)'

/** HTTP の状態コード */
const HTTP_UNAUTHORIZED = 401
const HTTP_FORBIDDEN = 403
const HTTP_NOT_FOUND = 404
const HTTP_TOO_MANY_REQUESTS = 429
const HTTP_SERVER_ERROR_MIN = 500

/** 通信の失敗のメッセージ（利用者に見せる） */
const OFFLINE_MESSAGE =
  'Google ドライブにつながりませんでした．インターネットにつながっているか確かめて，やり直してください．'
const SIGN_IN_AGAIN_MESSAGE =
  'Google へのログインが切れました．もう一度「ドライブと同期」を押してください．'
const API_DISABLED_MESSAGE =
  'Google Cloud のプロジェクトで Google Drive API が有効になっていません．Google Cloud のコンソールで有効にしてから，やり直してください．'
const BUSY_MESSAGE =
  'Google ドライブが混み合っているため，読み出せませんでした．しばらく待ってから，やり直してください．'

/** Drive API の失敗の応答の本文（{ error: { code, message, errors: [{ reason }] } }）から，理由（reason）を取り出す */
async function errorReasonsOf(response: Response): Promise<string[]> {
  try {
    const body: unknown = await response.json()
    if (typeof body !== 'object' || body === null || !('error' in body)) return []
    const error: unknown = body.error
    if (typeof error !== 'object' || error === null || !('errors' in error)) return []
    const errors: unknown = error.errors
    if (!Array.isArray(errors)) return []
    return errors.flatMap((item: unknown) =>
      typeof item === 'object' &&
      item !== null &&
      'reason' in item &&
      typeof item.reason === 'string'
        ? [item.reason]
        : [],
    )
  } catch {
    // 本文が JSON でなければ，理由は分からないものとして状態コードだけで決める
    return []
  }
}

/** API を呼んだ目的（失敗のメッセージを変える） */
type DriveRequestTarget = { kind: 'folder' } | { kind: 'list' } | { kind: 'file'; path: string }

/** 403・404 のときの，目的ごとのメッセージ */
function notAccessibleMessageOf(target: DriveRequestTarget): string {
  if (target.kind === 'file') {
    return `「${target.path}」を読み出す権限が無いか，ドライブから消えています．ドライブで確かめてください．`
  }
  return (
    '楽譜のフォルダが見つからないか，読み出す権限がありません．「ドライブの設定」のフォルダの URL と，' +
    'ログインした Google アカウントがそのフォルダを開けるかを確かめてください．'
  )
}

/** 失敗の応答を AppError にする */
async function responseErrorOf(response: Response, target: DriveRequestTarget): Promise<AppError> {
  const reasons = await errorReasonsOf(response)
  const cause = new Error(`Drive API ${response.status}: ${reasons.join(', ')}`)
  if (response.status === HTTP_UNAUTHORIZED) {
    return new AppError('drive-sign-in-failed', SIGN_IN_AGAIN_MESSAGE, { cause })
  }
  const isRateLimited =
    response.status === HTTP_TOO_MANY_REQUESTS ||
    response.status >= HTTP_SERVER_ERROR_MIN ||
    reasons.some((reason) => reason.toLowerCase().includes('ratelimitexceeded'))
  if (isRateLimited) return new AppError('drive-request-failed', BUSY_MESSAGE, { cause })
  if (reasons.includes('accessNotConfigured')) {
    return new AppError('drive-request-failed', API_DISABLED_MESSAGE, { cause })
  }
  if (response.status === HTTP_FORBIDDEN || response.status === HTTP_NOT_FOUND) {
    return new AppError('drive-request-failed', notAccessibleMessageOf(target), { cause })
  }
  return new AppError(
    'drive-request-failed',
    `Google ドライブから読み出せませんでした（状態 ${response.status}）．しばらく待ってから，やり直してください．`,
    { cause },
  )
}

/**
 * アクセストークンを付けて GET する．401 なら取り直して 1 度だけやり直す．通信できない・失敗の応答なら AppError
 */
async function driveGet(
  url: URL,
  tokens: DriveAccessTokenSource,
  target: DriveRequestTarget,
): Promise<Response> {
  const send = async (accessToken: string) => {
    try {
      return await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } })
    } catch (error: unknown) {
      throw new AppError('drive-request-failed', OFFLINE_MESSAGE, { cause: error })
    }
  }
  let response = await send(await tokens.current())
  if (response.status === HTTP_UNAUTHORIZED) {
    // 期限切れ等で受け付けられなかったため，取り直してもう 1 度だけ送る
    response = await send(await tokens.renew())
  }
  if (!response.ok) throw await responseErrorOf(response, target)
  return response
}

/** 応答の本文を JSON として読む（読めなければ AppError） */
async function jsonOf(response: Response): Promise<unknown> {
  try {
    const body: unknown = await response.json()
    return body
  } catch (error: unknown) {
    throw new AppError('drive-request-failed', OFFLINE_MESSAGE, { cause: error })
  }
}

/** 値から文字列の項目を取り出す（無ければ null） */
function stringField(value: unknown, key: string): string | null {
  if (typeof value !== 'object' || value === null || !(key in value)) return null
  const field: unknown = Reflect.get(value, key)
  return typeof field === 'string' ? field : null
}

/** 楽譜のフォルダ */
export interface DriveFolder {
  id: string
  name: string
}

/** 楽譜のフォルダがあり，フォルダであることを確かめて，その名前を返す（無い・権限が無い・フォルダでなければ AppError） */
export async function fetchDriveFolder(
  folderId: string,
  tokens: DriveAccessTokenSource,
): Promise<DriveFolder> {
  const url = new URL(`${DRIVE_FILES_URL}/${encodeURIComponent(folderId)}`)
  url.searchParams.set('fields', 'id, name, mimeType')
  url.searchParams.set('supportsAllDrives', 'true')
  const body = await jsonOf(await driveGet(url, tokens, { kind: 'folder' }))
  const name = stringField(body, 'name')
  if (name === null || stringField(body, 'mimeType') !== DRIVE_FOLDER_MIME_TYPE) {
    throw new AppError(
      'drive-request-failed',
      '「ドライブの設定」の楽譜のフォルダが，フォルダではありませんでした．フォルダの URL を入れ直してください．',
    )
  }
  return { id: folderId, name }
}

/** 一覧の取得の進み具合 */
export interface DriveListProgress {
  /** 中を見終えたフォルダの数 */
  folderCount: number
  /** 見つけたファイルの数 */
  fileCount: number
}

/** フォルダの直下の一覧の 1 件 */
interface DriveListItem {
  id: string
  name: string
  mimeType: string
  size: unknown
  sha256Checksum: unknown
}

/** files.list の応答の files の 1 件を検査する（形が違えば null） */
function listItemOf(value: unknown): DriveListItem | null {
  if (typeof value !== 'object' || value === null) return null
  const id = stringField(value, 'id')
  const name = stringField(value, 'name')
  const mimeType = stringField(value, 'mimeType')
  if (id === null || name === null || mimeType === null) return null
  // 大きさ・ハッシュは unknown のまま読み，使う側（parseDriveSizeBytes・normalizeDriveSha256）で確かめる
  return {
    id,
    name,
    mimeType,
    size: Reflect.get(value, 'size'),
    sha256Checksum: Reflect.get(value, 'sha256Checksum'),
  }
}

/** フォルダの直下の一覧（ページ送りをたどって全部） */
async function listChildren(
  folderId: string,
  tokens: DriveAccessTokenSource,
): Promise<DriveListItem[]> {
  const items: DriveListItem[] = []
  let pageToken: string | null = null
  do {
    const url = new URL(DRIVE_FILES_URL)
    url.searchParams.set('q', driveChildrenQuery(folderId))
    url.searchParams.set('fields', LIST_FIELDS)
    url.searchParams.set('pageSize', String(LIST_PAGE_SIZE))
    url.searchParams.set('supportsAllDrives', 'true')
    url.searchParams.set('includeItemsFromAllDrives', 'true')
    if (pageToken !== null) url.searchParams.set('pageToken', pageToken)
    const body = await jsonOf(await driveGet(url, tokens, { kind: 'list' }))
    const files: unknown =
      typeof body === 'object' && body !== null && 'files' in body ? body.files : []
    if (Array.isArray(files)) {
      for (const file of files) {
        const item = listItemOf(file)
        if (item !== null) items.push(item)
      }
    }
    pageToken = stringField(body, 'nextPageToken')
  } while (pageToken !== null && pageToken.length > 0)
  return items
}

/**
 * 楽譜のフォルダの下を全階層たどり，ファイルの一覧を返す（ショートカット・Google ドキュメント等は除く．
 * 名前が「.」で始まるフォルダの中はたどらない）．相対パスの先頭は楽譜のフォルダの名前
 * @param onProgress フォルダを 1 つ見終えるたびに呼ばれる
 */
export async function listDriveFolderFiles(
  folder: DriveFolder,
  tokens: DriveAccessTokenSource,
  onProgress: (progress: DriveListProgress) => void,
): Promise<DriveFileEntry[]> {
  const entries: DriveFileEntry[] = []
  /** これから中を見るフォルダ（ID と，楽譜のフォルダからの名前の並び） */
  const pending: { id: string; names: string[] }[] = [{ id: folder.id, names: [folder.name] }]
  /** 見たフォルダ（同じフォルダが複数の親を持つときに，2 度たどらない） */
  const visited = new Set<string>()
  let folderCount = 0
  for (let next = pending.shift(); next !== undefined; next = pending.shift()) {
    if (visited.has(next.id)) continue
    visited.add(next.id)
    for (const item of await listChildren(next.id, tokens)) {
      const names = [...next.names, item.name]
      const kind = driveItemKindOf(item.mimeType)
      if (kind === 'folder') {
        // 隠しのフォルダの中は取り込まないため，たどらない
        if (!item.name.startsWith('.')) pending.push({ id: item.id, names })
        continue
      }
      if (kind === 'ignored') continue
      const sizeBytes = parseDriveSizeBytes(item.size)
      // 中身をそのまま持つファイルには必ず大きさがある．無いものはダウンロードできないため除く
      if (sizeBytes === null) continue
      entries.push({
        id: item.id,
        name: item.name,
        relativePath: driveRelativePathOf(names),
        mimeType: item.mimeType,
        sizeBytes,
        sha256: normalizeDriveSha256(item.sha256Checksum),
      })
    }
    folderCount += 1
    onProgress({ folderCount, fileCount: entries.length })
  }
  return entries
}

/** ドライブのファイルの中身をダウンロードし，File にする（名前はドライブのファイル名）．失敗は AppError */
export async function downloadDriveFile(
  entry: DriveFileEntry,
  tokens: DriveAccessTokenSource,
): Promise<File> {
  const url = new URL(`${DRIVE_FILES_URL}/${encodeURIComponent(entry.id)}`)
  url.searchParams.set('alt', 'media')
  url.searchParams.set('supportsAllDrives', 'true')
  const response = await driveGet(url, tokens, { kind: 'file', path: entry.relativePath })
  let blob: Blob
  try {
    blob = await response.blob()
  } catch (error: unknown) {
    throw new AppError('drive-request-failed', OFFLINE_MESSAGE, { cause: error })
  }
  return new File([blob], entry.name, { type: entry.mimeType })
}
