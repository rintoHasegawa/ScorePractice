// e2e で「ドライブと同期」（SPEC_01「ホーム画面 > ライブラリ」，SPEC_02「e2e のテストのための口（ドライブとの同期）」）を
// 確かめるための，Google への通信の偽物．実際の Google にはつながない．
// - GIS（https://accounts.google.com/gsi/client）: window.google.accounts.oauth2 を置く JavaScript を返す
// - Drive API（https://www.googleapis.com/drive/v3/files**）: テストの中に持つ「ドライブ」の状態から応答を返す
// ID・クライアント ID・トークンはすべて明らかな仮の値．中身は src/test-fixtures/ の自作のファイル．
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect } from '@playwright/test'
import type { Locator, Page, Route } from '@playwright/test'
import { homeScreen, importCountOf, waitUntilIdle } from './library.ts'
import { fixturePath } from './notation.ts'

/** 仮の OAuth クライアント ID */
export const FAKE_CLIENT_ID = '000000000000-fake-for-e2e.apps.googleusercontent.com'

/** アプリに組み込まれていることにする，仮の OAuth クライアント ID（FAKE_CLIENT_ID とは別の値） */
export const FAKE_EMBEDDED_CLIENT_ID =
  '111111111111-fake-embedded-for-e2e.apps.googleusercontent.com'

/** 仮の楽譜のフォルダの ID */
export const FAKE_ROOT_ID = 'fakeRootFolder_e2e_0001'

/** ドライブのフォルダの MIME タイプ */
const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder'

/** 求められるはずの権限（ドライブの読み取りだけ） */
export const DRIVE_READONLY_SCOPE = 'https://www.googleapis.com/auth/drive.readonly'

/** files.list の 1 ページに返す件数（ページ送りを試すため小さくする） */
const FAKE_PAGE_SIZE = 3

/** 偽物の GIS の振る舞い（ok: トークンを渡す，popup_closed: ログインの画面を閉じた，denied: 許可しなかった） */
export type FakeGisMode = 'ok' | 'popup_closed' | 'denied'

/**
 * 偽物の GIS．requestAccessToken が呼ばれると，window.__fakeGisMode に従って callback か error_callback を呼ぶ．
 * 渡すトークンは呼ばれるたびに番号が増える（fake-token-1，fake-token-2…）．呼ばれた数・求められた権限・
 * 渡されたクライアント ID を window.__fakeGisRequests・window.__fakeGisScope・window.__fakeGisClientId に残す
 */
const FAKE_GIS_SCRIPT = `
window.google = { accounts: { oauth2: {
  initTokenClient(config) {
    window.__fakeGisScope = config.scope
    window.__fakeGisClientId = config.client_id
    return {
      requestAccessToken() {
        window.__fakeGisRequests = (window.__fakeGisRequests || 0) + 1
        const mode = window.__fakeGisMode || 'ok'
        const count = window.__fakeGisRequests
        setTimeout(() => {
          if (mode === 'popup_closed') config.error_callback({ type: 'popup_closed' })
          else if (mode === 'denied') config.callback({ error: 'access_denied' })
          else config.callback({ access_token: 'fake-token-' + count, expires_in: 3599, scope: config.scope })
        }, 10)
      },
    }
  },
  hasGrantedAllScopes(response, scope) {
    return typeof response.scope === 'string' && response.scope.split(' ').includes(scope)
  },
} } }
`

/** 偽物のドライブの中のファイル・フォルダ 1 つ */
interface FakeItem {
  id: string
  name: string
  parentId: string
  mimeType: string
  /** ファイルの中身（フォルダ・ショートカット・Google ドキュメントは null） */
  content: Buffer | null
  /** sha256Checksum を返すか */
  hasSha256: boolean
}

/** ファイルを置くときの指定 */
export interface FakeFileOptions {
  mimeType?: string
  /** ドライブが SHA-256 を返さないファイルにするか */
  withoutSha256?: boolean
}

/** テストの中に持つ偽物の Google ドライブ */
export class FakeDrive {
  private readonly items = new Map<string, FakeItem>()
  private nextId = 1
  /** 楽譜のフォルダの files.get が返す状態（200 以外で失敗の応答） */
  folderStatus: 200 | 403 | 404 = 200
  /** すべての通信を「つながらない」にするか */
  isOffline = false
  /** ダウンロードに失敗する（500 を返す）ファイルの ID */
  readonly failingDownloads = new Set<string>()
  /** 受け付けない（401 を返す）アクセストークン */
  readonly rejectedTokens = new Set<string>()
  /** すべてのアクセストークンを受け付けない（401 を返す）か */
  rejectsAllTokens = false
  /** ダウンロード（alt=media）を求められたファイルの ID（順に） */
  readonly downloads: string[] = []
  /** files.list の要求の数 */
  listRequestCount = 0
  /** files.list の要求のうち，ページ送り（pageToken 付き）のものの数 */
  pagedListRequestCount = 0
  /** 届いたアクセストークン（順に） */
  readonly usedTokens: string[] = []
  /** これが解決するまで files.list に答えない（進み具合の表示を確かめるため） */
  listGate: Promise<void> | null = null

  /** 楽譜のフォルダの名前（相対パスの先頭になる） */
  readonly rootName = '楽譜'

  /** フォルダを作る（parentId を省けば楽譜のフォルダの直下）．作ったフォルダの ID を返す */
  folder(name: string, parentId: string = FAKE_ROOT_ID): string {
    const id = `fakeFolder${this.nextId++}`
    this.items.set(id, {
      id,
      name,
      parentId,
      mimeType: FOLDER_MIME_TYPE,
      content: null,
      hasSha256: false,
    })
    return id
  }

  /** ファイルを置く（中身は src/test-fixtures/ のファイル）．作ったファイルの ID を返す */
  async fixtureFile(
    name: string,
    fixture: string,
    parentId: string = FAKE_ROOT_ID,
    options: FakeFileOptions = {},
  ): Promise<string> {
    return this.file(name, await readFile(fixturePath(fixture)), parentId, options)
  }

  /** ファイルを置く（中身をそのまま渡す）．作ったファイルの ID を返す */
  file(
    name: string,
    content: Buffer,
    parentId: string = FAKE_ROOT_ID,
    options: FakeFileOptions = {},
  ): string {
    const id = `fakeFile${this.nextId++}`
    this.items.set(id, {
      id,
      name,
      parentId,
      mimeType: options.mimeType ?? 'application/octet-stream',
      content,
      hasSha256: options.withoutSha256 !== true,
    })
    return id
  }

  /** 目印のファイル（ScorePractice.txt）を楽譜のフォルダの直下に置く．作ったファイルの ID を返す */
  marker(name = 'ScorePractice.txt'): string {
    return this.file(name, Buffer.from(''), FAKE_ROOT_ID, { mimeType: 'text/plain' })
  }

  /** ショートカット・Google ドキュメント等（中身をそのままダウンロードできないもの）を置く */
  googleAppsItem(name: string, mimeType: string, parentId: string = FAKE_ROOT_ID): string {
    const id = `fakeApps${this.nextId++}`
    this.items.set(id, { id, name, parentId, mimeType, content: null, hasSha256: false })
    return id
  }

  /** ファイルの中身を src/test-fixtures/ の別のファイルに変える */
  async replaceContent(id: string, fixture: string): Promise<void> {
    const item = this.items.get(id)
    if (item === undefined) throw new Error(`偽物のドライブに無いファイルです: ${id}`)
    item.content = await readFile(fixturePath(fixture))
  }

  /** ファイル・フォルダを消す */
  remove(id: string): void {
    this.items.delete(id)
  }

  /** page に，GIS と Drive API の偽物をつなぐ（page.goto の前に呼ぶ） */
  async install(page: Page): Promise<void> {
    await page.route('https://accounts.google.com/gsi/client', (route) =>
      route.fulfill({ status: 200, contentType: 'text/javascript', body: FAKE_GIS_SCRIPT }),
    )
    await page.route('https://www.googleapis.com/drive/v3/files**', (route) => this.handle(route))
  }

  private async handle(route: Route): Promise<void> {
    if (this.isOffline) {
      await route.abort('internetdisconnected')
      return
    }
    const request = route.request()
    const url = new URL(request.url())
    const token = (request.headers()['authorization'] ?? '').replace(/^Bearer /, '')
    this.usedTokens.push(token)
    if (
      !token.startsWith('fake-token-') ||
      this.rejectsAllTokens ||
      this.rejectedTokens.has(token)
    ) {
      await errorResponse(route, 401, 'authError')
      return
    }
    const idMatch = /\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname)
    if (idMatch === null) {
      await this.handleList(route, url)
      return
    }
    const id = decodeURIComponent(idMatch[1] ?? '')
    if (url.searchParams.get('alt') === 'media') {
      await this.handleDownload(route, id)
      return
    }
    if (id === FAKE_ROOT_ID) {
      if (this.folderStatus !== 200) {
        await errorResponse(
          route,
          this.folderStatus,
          this.folderStatus === 403 ? 'insufficientPermissions' : 'notFound',
        )
        return
      }
      await jsonResponse(route, 200, { id, name: this.rootName, mimeType: FOLDER_MIME_TYPE })
      return
    }
    await errorResponse(route, 404, 'notFound')
  }

  private async handleDownload(route: Route, id: string): Promise<void> {
    this.downloads.push(id)
    const item = this.items.get(id)
    if (this.failingDownloads.has(id)) {
      await errorResponse(route, 500, 'backendError')
      return
    }
    if (item === undefined || item.content === null) {
      await errorResponse(route, 404, 'notFound')
      return
    }
    await route.fulfill({ status: 200, contentType: item.mimeType, body: item.content })
  }

  private async handleList(route: Route, url: URL): Promise<void> {
    this.listRequestCount += 1
    if (this.listGate !== null) await this.listGate
    const query = url.searchParams.get('q') ?? ''
    const parentMatch = /^'(.+)' in parents and trashed = false$/.exec(query)
    if (parentMatch === null) {
      await errorResponse(route, 400, 'invalidQuery')
      return
    }
    const parentId = parentMatch[1] ?? ''
    const children = [...this.items.values()].filter((item) => item.parentId === parentId)
    const pageToken = url.searchParams.get('pageToken')
    if (pageToken !== null) this.pagedListRequestCount += 1
    const start = pageToken === null ? 0 : Number(pageToken)
    const page = children.slice(start, start + FAKE_PAGE_SIZE)
    const hasMore = start + FAKE_PAGE_SIZE < children.length
    await jsonResponse(route, 200, {
      files: page.map((item) => ({
        id: item.id,
        name: item.name,
        mimeType: item.mimeType,
        ...(item.content !== null ? { size: String(item.content.length) } : {}),
        ...(item.content !== null && item.hasSha256
          ? { sha256Checksum: createHash('sha256').update(item.content).digest('hex') }
          : {}),
        modifiedTime: '2026-01-01T00:00:00.000Z',
      })),
      ...(hasMore ? { nextPageToken: String(start + FAKE_PAGE_SIZE) } : {}),
    })
  }
}

/** JSON の応答を返す */
function jsonResponse(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
}

/** Drive API の失敗の応答（{ error: { code, errors: [{ reason }] } }）を返す */
function errorResponse(route: Route, status: number, reason: string): Promise<void> {
  return jsonResponse(route, status, {
    error: { code: status, message: reason, errors: [{ reason }] },
  })
}

/** 偽物の GIS の振る舞いを変える */
export async function setFakeGisMode(page: Page, mode: FakeGisMode): Promise<void> {
  await page.evaluate((value) => {
    Reflect.set(window, '__fakeGisMode', value)
  }, mode)
}

/** 偽物の GIS でアクセストークンが求められた数 */
export async function fakeGisRequestCount(page: Page): Promise<number> {
  return page.evaluate(() => Number(Reflect.get(window, '__fakeGisRequests') ?? 0))
}

/** 偽物の GIS に渡された権限 */
export async function fakeGisScope(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const scope: unknown = Reflect.get(window, '__fakeGisScope')
    return typeof scope === 'string' ? scope : null
  })
}

/** 偽物の GIS に渡されたクライアント ID */
export async function fakeGisClientId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const clientId: unknown = Reflect.get(window, '__fakeGisClientId')
    return typeof clientId === 'string' ? clientId : null
  })
}

/** ホーム画面のモジュール（開発サーバーが配信するもの．更新の時刻等の付いたアドレスも含む） */
const HOME_SCREEN_MODULE = /\/src\/screens\/home\/HomeScreen\.tsx(\?.*)?$/

/** ホーム画面のモジュールの中で，組み込みのクライアント ID を読んでいるところ */
const EMBEDDED_CLIENT_ID_EXPRESSION = 'import.meta.env.VITE_GOOGLE_CLIENT_ID'

/**
 * クライアント ID がアプリに組み込まれている状態にする（この後に読み込む画面から効く．page.goto か reload の前に呼ぶ）．
 * e2e 用のサーバーは組み込みなしで動くため，配信されたホーム画面のモジュールの，環境変数を読むところだけを
 * 仮の ID に差し替える（組み込みありのサーバーを別に立てなくて済むように）
 */
export async function embedFakeClientId(page: Page): Promise<void> {
  await page.route(HOME_SCREEN_MODULE, async (route) => {
    const source = await (await route.fetch()).text()
    if (!source.includes(EMBEDDED_CLIENT_ID_EXPRESSION)) {
      throw new Error(`HomeScreen.tsx に ${EMBEDDED_CLIENT_ID_EXPRESSION} がありません`)
    }
    await route.fulfill({
      status: 200,
      contentType: 'text/javascript',
      body: source.replaceAll(
        EMBEDDED_CLIENT_ID_EXPRESSION,
        JSON.stringify(FAKE_EMBEDDED_CLIENT_ID),
      ),
    })
  })
}

/** embedFakeClientId をやめ，組み込みなしに戻す（この後に読み込む画面から効く） */
export async function removeEmbeddedClientId(page: Page): Promise<void> {
  await page.unroute(HOME_SCREEN_MODULE)
}

/** 「ドライブと同期」ボタン */
export function driveSyncButton(page: Page): Locator {
  return page.getByTestId('drive-sync-button')
}

/** 「ドライブの設定」ボタン */
export function driveSettingsButton(page: Page): Locator {
  return page.getByTestId('drive-settings-button')
}

/** ドライブの設定のダイアログ */
export function driveSettingsDialog(page: Page): Locator {
  return page.getByTestId('drive-settings-dialog')
}

/** 設定のダイアログに入力して，保存のボタンを押す（検査を通らなければダイアログが残る） */
export async function fillDriveSettings(
  page: Page,
  clientId: string,
  folder: string,
): Promise<void> {
  const dialog = driveSettingsDialog(page)
  await expect(dialog).toBeVisible()
  await dialog.getByTestId('drive-settings-client-id').fill(clientId)
  await dialog.getByTestId('drive-settings-folder').fill(folder)
  await dialog.getByTestId('drive-settings-save').click()
}

/** 「ドライブと同期」と「ドライブの設定」が押せる（設定を読み出し終えた）まで待つ */
export async function waitForDriveButtons(page: Page): Promise<void> {
  await expect(homeScreen(page)).toHaveAttribute('data-list-status', 'loaded')
  await expect(driveSyncButton(page)).toBeEnabled()
}

/**
 * 設定が端末（IndexedDB の appSettings の driveSync．SPEC_02「保存」）に書き込まれるまで待つ．
 * アプリは「ドライブの設定を保存しました」と出した後に書き込みを終えるため（ログインの画面をブロックさせないよう
 * 保存を待たない），書き込みの前に再読み込みすると設定が残らない．再読み込みの前に呼ぶ
 */
export async function waitForDriveSettingsStored(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            const request = indexedDB.open('score-practice')
            request.onerror = () => resolve(false)
            request.onsuccess = () => {
              const db = request.result
              const getting = db
                .transaction('appSettings', 'readonly')
                .objectStore('appSettings')
                .get('driveSync')
              getting.onsuccess = () => {
                db.close()
                resolve(getting.result !== undefined)
              }
              getting.onerror = () => {
                db.close()
                resolve(false)
              }
            }
          }),
      ),
    )
    .toBe(true)
}

/** 「ドライブの設定」から仮の設定を保存する（同期は始めない） */
export async function saveFakeDriveSettings(page: Page): Promise<void> {
  await waitForDriveButtons(page)
  await driveSettingsButton(page).click()
  await fillDriveSettings(page, FAKE_CLIENT_ID, FAKE_ROOT_ID)
  await expect(driveSettingsDialog(page)).toBeHidden()
  await expect(page.getByTestId('home-notice')).toContainText('ドライブの設定を保存しました')
  await waitForDriveSettingsStored(page)
}

/**
 * 「ドライブと同期」を押し，処理が終わる（data-import-count が増える）まで待つ．
 * 確認の一覧が出たときは，答えずにそのまま返す
 */
export async function syncDrive(page: Page): Promise<void> {
  await waitForDriveButtons(page)
  await waitUntilIdle(page)
  const countBefore = await importCountOf(page)
  await driveSyncButton(page).click()
  await expect.poll(() => importCountOf(page)).toBeGreaterThan(countBefore)
  await waitUntilIdle(page)
}
