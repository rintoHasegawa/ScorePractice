// ファイルの中身の SHA-256 を計算する（取り込むファイルが保存済みのものと同じかを比べるため．SPEC_02「保存」）．
// ブラウザの crypto.subtle.digest を使い，失敗は AppError に包み直して投げる．
import { AppError } from '../../domain/app-error.ts'

/** 計算中・計算済みのハッシュ（同じファイルを比べた後に保存するときに，計算し直さないため） */
const hashCache = new WeakMap<Blob, Promise<string>>()

/** バイト列を 16 進の小文字にする */
function hexOf(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function digestOf(blob: Blob, fileName: string): Promise<string> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
    return hexOf(digest)
  } catch (error: unknown) {
    throw new AppError(
      'file-unreadable',
      `「${fileName}」の中身を読み出せませんでした．ファイルを確かめて，選び直してください．`,
      { cause: error },
    )
  }
}

/**
 * ファイルの中身の SHA-256（16 進の小文字 64 文字）を計算する．読み出せないときは AppError（file-unreadable）
 * @param fileName 失敗のメッセージに出すファイル名
 */
export function sha256Of(blob: Blob, fileName: string): Promise<string> {
  const cached = hashCache.get(blob)
  if (cached !== undefined) return cached
  const computing = digestOf(blob, fileName)
  hashCache.set(blob, computing)
  // 失敗したものは覚えておかない（次に呼ばれたとき計算し直す）
  computing.catch(() => hashCache.delete(blob))
  return computing
}
