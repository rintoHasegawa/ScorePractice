import { afterEach, describe, expect, test, vi } from 'vitest'
import { AppError } from '../../domain/app-error.ts'
import { driveAccessTokenSource, forgetDriveAccessToken } from './google-identity.ts'

// ログインに失敗したときの AppError の cause に，アクセストークンを含めないこと（error-handling.md「ログ」：
// cause は console.error に出るため，外部の応答は秘密を含まない項目だけを抜き出す）を確かめる．
// GIS は，callback に決まった TokenResponse を返す偽物を window.google に置いて差し替える（実際の Google にはつながない）．
// 呼ばれた回数などは確かめず，できた AppError の中身だけを見る．

/** 偽物の GIS が返すアクセストークン（cause に出てはいけない値．明らかな仮の値） */
const SECRET_TOKEN = 'ya29.fake-secret-token-for-test'

/** 仮の OAuth クライアント ID */
const FAKE_CLIENT_ID = '000000000000-fake-for-test.apps.googleusercontent.com'

/** 求められる権限 */
const DRIVE_READONLY_SCOPE = 'https://www.googleapis.com/auth/drive.readonly'

/** callback に response を返し，hasGrantedAllScopes は hasGranted を返す偽物の GIS を置く */
function stubGis(response: Record<string, unknown>, hasGranted: boolean): void {
  vi.stubGlobal('window', {
    google: {
      accounts: {
        oauth2: {
          initTokenClient(config: { callback: (r: Record<string, unknown>) => void }) {
            return {
              requestAccessToken() {
                config.callback(response)
              },
            }
          },
          hasGrantedAllScopes() {
            return hasGranted
          },
        },
      },
    },
  })
}

/** ログインを試み，投げられた AppError を返す（成功したら null） */
async function signInError(): Promise<AppError | null> {
  try {
    await driveAccessTokenSource(FAKE_CLIENT_ID).current()
    return null
  } catch (error: unknown) {
    if (error instanceof AppError) return error
    throw error
  }
}

/** cause を JSON にした文字列 */
function causeJson(error: AppError | null): string {
  return JSON.stringify(error?.cause ?? null)
}

afterEach(() => {
  forgetDriveAccessToken()
  vi.unstubAllGlobals()
})

describe('driveAccessTokenSource: ログインの失敗の cause', () => {
  describe('TokenResponse に error がある（アクセストークンも付いている）とき', () => {
    function stubErrorResponse(): void {
      stubGis(
        {
          access_token: SECRET_TOKEN,
          expires_in: 3599,
          scope: DRIVE_READONLY_SCOPE,
          error: 'invalid_request',
          error_description: 'テスト用の説明',
          error_uri: 'https://example.com/error',
        },
        true,
      )
    }

    test('drive-sign-in-failed の AppError になる', async () => {
      stubErrorResponse()
      expect((await signInError())?.kind).toBe('drive-sign-in-failed')
    })

    test('cause にアクセストークンが含まれない', async () => {
      stubErrorResponse()
      expect(causeJson(await signInError())).not.toContain(SECRET_TOKEN)
    })

    test('cause に error・error_description・scope が残る', async () => {
      stubErrorResponse()
      expect(JSON.parse(causeJson(await signInError()))).toMatchObject({
        error: 'invalid_request',
        error_description: 'テスト用の説明',
        scope: DRIVE_READONLY_SCOPE,
      })
    })
  })

  describe('アクセストークンが文字列でないとき', () => {
    function stubBrokenTokenResponse(): void {
      // 文字列でないアクセストークン（中に秘密の値を持つ）
      stubGis(
        { access_token: { value: SECRET_TOKEN }, expires_in: 3599, scope: DRIVE_READONLY_SCOPE },
        true,
      )
    }

    test('drive-sign-in-failed の AppError になる', async () => {
      stubBrokenTokenResponse()
      expect((await signInError())?.kind).toBe('drive-sign-in-failed')
    })

    test('cause にアクセストークンが含まれない', async () => {
      stubBrokenTokenResponse()
      expect(causeJson(await signInError())).not.toContain(SECRET_TOKEN)
    })

    test('cause に scope が残る', async () => {
      stubBrokenTokenResponse()
      expect(JSON.parse(causeJson(await signInError()))).toMatchObject({
        scope: DRIVE_READONLY_SCOPE,
      })
    })
  })

  describe('アクセストークンは返ったが，ドライブの読み取りの権限が付いていないとき', () => {
    function stubScopeMissingResponse(): void {
      stubGis({ access_token: SECRET_TOKEN, expires_in: 3599, scope: 'openid email' }, false)
    }

    test('drive-sign-in-failed の AppError になる', async () => {
      stubScopeMissingResponse()
      expect((await signInError())?.kind).toBe('drive-sign-in-failed')
    })

    test('cause にアクセストークンが含まれない', async () => {
      stubScopeMissingResponse()
      expect(causeJson(await signInError())).not.toContain(SECRET_TOKEN)
    })

    test('cause に付いていた scope が残る', async () => {
      stubScopeMissingResponse()
      expect(JSON.parse(causeJson(await signInError()))).toMatchObject({ scope: 'openid email' })
    })
  })
})
