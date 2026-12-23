// Google へのログイン（Google Identity Services のトークン方式）．ライブラリは使う時点で script 要素で読み込み，
// google.accounts.oauth2.initTokenClient → requestAccessToken でアクセストークンを取る（SPEC_02「Google ドライブとの同期」）．
// GIS に触れるのはこのファイルだけにする（e2e のテストは GIS の script の URL を page.route で差し替える）．
// アクセストークンはメモリにだけ持ち，保存しない．失敗は AppError（drive-sign-in-failed）に包み直して投げる．
import { AppError } from '../../domain/app-error.ts'

/** GIS のライブラリの URL */
const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client'

/** 求める権限（ドライブのファイルを読むだけ） */
export const DRIVE_READONLY_SCOPE = 'https://www.googleapis.com/auth/drive.readonly'

/** 期限の何ミリ秒前から，期限切れとみなして取り直すか（同期の途中で切れないよう，余裕を持たせる） */
const TOKEN_EXPIRY_MARGIN_MS = 5 * 60 * 1000

/** GIS の TokenResponse のうち使う項目（https://developers.google.com/identity/oauth2/web/reference/js-reference） */
interface GisTokenResponse {
  access_token?: string
  expires_in?: number | string
  scope?: string
  error?: string
  error_description?: string
  error_uri?: string
}

/** GIS の error_callback に渡る値（type は popup_failed_to_open・popup_closed・unknown） */
interface GisNonOAuthError {
  type?: string
}

interface GisTokenClientConfig {
  client_id: string
  scope: string
  callback: (response: GisTokenResponse) => void
  error_callback?: (error: GisNonOAuthError) => void
  prompt?: string
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void
}

interface GisOAuth2 {
  initTokenClient: (config: GisTokenClientConfig) => GisTokenClient
  hasGrantedAllScopes: (response: GisTokenResponse, firstScope: string) => boolean
}

declare global {
  interface Window {
    /** GIS のライブラリが読み込まれると置かれる */
    google?: { accounts?: { oauth2?: GisOAuth2 } }
  }
}

/** ログインのメッセージ（利用者に見せる） */
const NETWORK_MESSAGE =
  'Google につながりませんでした．インターネットにつながっているか確かめて，もう一度「ドライブと同期」を押してください．'
const POPUP_FAILED_MESSAGE =
  'Google のログインの画面を開けませんでした．ブラウザがポップアップを止めていないか確かめて，もう一度「ドライブと同期」を押してください．'
const POPUP_CLOSED_MESSAGE =
  'Google へのログインが終わる前に，ログインの画面が閉じられました．もう一度「ドライブと同期」を押してください．' +
  'ログインの画面にエラーが出る場合は，Google Cloud の設定（使った Google アカウントがテストユーザーに入っているか，' +
  'OAuth クライアント ID と「承認済みの JavaScript 生成元」が正しいか）を確かめるか，アプリの管理者に知らせてください．'
const ACCESS_DENIED_MESSAGE =
  'Google ドライブを読む許可が得られませんでした．もう一度「ドライブと同期」を押し，ログインの画面で許可してください．'
const SCOPE_MISSING_MESSAGE =
  'Google ドライブのファイルを読む許可が付いていませんでした．もう一度「ドライブと同期」を押し，ログインの画面でドライブの読み取りにチェックを入れて許可してください．'
const CLIENT_ID_MESSAGE =
  'Google へのログインに失敗しました．OAuth クライアント ID が正しいか，' +
  'Google Cloud の「承認済みの JavaScript 生成元」にこのアプリのアドレスが入っているかを確かめるか，アプリの管理者に知らせてください．'

/** 読み込み中・読み込み済みの GIS（失敗したら null に戻し，次に呼ばれたとき読み込み直す） */
let gisLoading: Promise<GisOAuth2> | null = null

/** 読み込まれた GIS を取り出す（無ければ null） */
function loadedGis(): GisOAuth2 | null {
  return window.google?.accounts?.oauth2 ?? null
}

/** GIS のライブラリを読み込む（1 度読み込んだら使い回す）．読み込めなければ AppError */
function loadGis(): Promise<GisOAuth2> {
  const loaded = loadedGis()
  if (loaded !== null) return Promise.resolve(loaded)
  if (gisLoading !== null) return gisLoading
  const loading = new Promise<GisOAuth2>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = GIS_SCRIPT_URL
    script.async = true
    script.onload = () => {
      const gis = loadedGis()
      if (gis !== null) {
        resolve(gis)
        return
      }
      script.remove()
      reject(new AppError('drive-sign-in-failed', NETWORK_MESSAGE))
    }
    script.onerror = (event) => {
      script.remove()
      reject(new AppError('drive-sign-in-failed', NETWORK_MESSAGE, { cause: event }))
    }
    document.head.append(script)
  })
  gisLoading = loading
  loading.catch(() => {
    gisLoading = null
  })
  return loading
}

/** 手元に持つアクセストークン（メモリだけ．保存しない） */
interface HeldToken {
  clientId: string
  accessToken: string
  /** 期限（ミリ秒．Date.now() の値） */
  expiresAtMs: number
}

let heldToken: HeldToken | null = null

/** TokenResponse の expires_in（秒）を数にする．読めなければ 0（すぐに期限切れとみなす） */
function expiresInSecOf(response: GisTokenResponse): number {
  const value = Number(response.expires_in)
  return Number.isFinite(value) && value > 0 ? value : 0
}

/**
 * TokenResponse から，AppError の cause に入れてよい項目（error・error_description・error_uri・scope）だけを抜き出す．
 * cause は console.error に出るため，アクセストークンを含めない（error-handling.md「ログ」）
 */
function tokenResponseForCause(
  response: GisTokenResponse,
): Omit<GisTokenResponse, 'access_token' | 'expires_in'> {
  return {
    error: response.error,
    error_description: response.error_description,
    error_uri: response.error_uri,
    scope: response.scope,
  }
}

/** TokenResponse の error を，利用者に見せるメッセージにする */
function tokenErrorMessageOf(error: string): string {
  if (error === 'access_denied') return ACCESS_DENIED_MESSAGE
  return CLIENT_ID_MESSAGE
}

/** GIS の error_callback の type を，利用者に見せるメッセージにする */
function nonOAuthErrorMessageOf(type: string | undefined): string {
  if (type === 'popup_failed_to_open') return POPUP_FAILED_MESSAGE
  if (type === 'popup_closed') return POPUP_CLOSED_MESSAGE
  return CLIENT_ID_MESSAGE
}

/** GIS でアクセストークンを取る（ログインの画面を出す）．取れなければ AppError */
async function requestToken(clientId: string): Promise<HeldToken> {
  const gis = await loadGis()
  return new Promise<HeldToken>((resolve, reject) => {
    let client: GisTokenClient
    try {
      client = gis.initTokenClient({
        client_id: clientId,
        scope: DRIVE_READONLY_SCOPE,
        callback: (response) => {
          if (typeof response.error === 'string' && response.error.length > 0) {
            reject(
              new AppError('drive-sign-in-failed', tokenErrorMessageOf(response.error), {
                cause: tokenResponseForCause(response),
              }),
            )
            return
          }
          const accessToken = response.access_token
          if (typeof accessToken !== 'string' || accessToken.length === 0) {
            reject(
              new AppError('drive-sign-in-failed', CLIENT_ID_MESSAGE, {
                cause: tokenResponseForCause(response),
              }),
            )
            return
          }
          if (!gis.hasGrantedAllScopes(response, DRIVE_READONLY_SCOPE)) {
            reject(
              new AppError('drive-sign-in-failed', SCOPE_MISSING_MESSAGE, {
                cause: tokenResponseForCause(response),
              }),
            )
            return
          }
          resolve({
            clientId,
            accessToken,
            expiresAtMs: Date.now() + expiresInSecOf(response) * 1000,
          })
        },
        error_callback: (error) => {
          reject(
            new AppError('drive-sign-in-failed', nonOAuthErrorMessageOf(error.type), {
              cause: error,
            }),
          )
        },
      })
      // 前に許可していれば，同意の画面を出さずに済ませる（初回は同意の画面が出る）
      client.requestAccessToken({ prompt: '' })
    } catch (error: unknown) {
      // クライアント ID の形が受け付けられない等で，GIS がその場で投げたとき
      reject(new AppError('drive-sign-in-failed', CLIENT_ID_MESSAGE, { cause: error }))
    }
  })
}

/**
 * ドライブを読むためのアクセストークン（renew で取り直す）．Drive API を呼ぶ側（drive-api.ts）が，
 * 401 が返ったときに renew を呼ぶ
 */
export interface DriveAccessTokenSource {
  /** 使えるアクセストークン（手元のものが期限切れ・別のクライアント ID のものなら取り直す） */
  current: () => Promise<string>
  /** 手元のものを捨てて取り直す */
  renew: () => Promise<string>
}

/**
 * アクセストークンの取り出し口を作る．ログインの画面（ポップアップ）をブロックされないよう，
 * current はボタンを押した操作の中で（待たずに）呼ぶこと
 */
export function driveAccessTokenSource(clientId: string): DriveAccessTokenSource {
  const renew = async () => {
    heldToken = null
    const token = await requestToken(clientId)
    heldToken = token
    return token.accessToken
  }
  return {
    current: async () => {
      const held = heldToken
      if (
        held !== null &&
        held.clientId === clientId &&
        held.expiresAtMs - TOKEN_EXPIRY_MARGIN_MS > Date.now()
      ) {
        return held.accessToken
      }
      return renew()
    },
    renew,
  }
}

/** 手元のアクセストークンを捨てる（設定を変えたとき） */
export function forgetDriveAccessToken(): void {
  heldToken = null
}
