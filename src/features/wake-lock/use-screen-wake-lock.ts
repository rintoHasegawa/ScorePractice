// 画面の自動消灯を止めるフック（SPEC_01「楽譜画面の共通部分」）．Screen Wake Lock API を包む．
// 使えない・断られた環境では何もせず，アプリはそのまま動く（消灯を止められないだけ）．
import { useEffect, useState } from 'react'

/**
 * 画面の消灯を止めているかの状態．
 * - `active`: 止めている
 * - `released`: 止めていない（取りに行く前・画面が隠れてブラウザが解除した後）
 * - `failed`: ブラウザに断られた（省電力の設定等）
 * - `unsupported`: このブラウザでは使えない
 */
export type WakeLockStatus = 'active' | 'released' | 'failed' | 'unsupported'

/** このブラウザで Screen Wake Lock API が使えるか */
function isWakeLockSupported(): boolean {
  return typeof navigator !== 'undefined' && 'wakeLock' in navigator
}

/**
 * このフックを使う部品を表示している間，画面が自動で消灯しないようにする．
 * 部品を外すと解除する．別のアプリに切り替えて戻ったとき（画面が隠れるとブラウザが自動で解除する）は取り直す．
 * @returns 今の状態（画面に data-* 属性として出し，e2e のテストから確かめる）
 */
export function useScreenWakeLock(): WakeLockStatus {
  const [status, setStatus] = useState<WakeLockStatus>(() =>
    isWakeLockSupported() ? 'released' : 'unsupported',
  )

  useEffect(() => {
    if (!isWakeLockSupported()) return
    let sentinel: WakeLockSentinel | null = null
    let isRequesting = false
    let isMounted = true

    const acquire = async () => {
      // 画面が隠れている間は取れない（取っても，ブラウザがすぐ解除する）
      if (document.visibilityState !== 'visible') return
      if (isRequesting || (sentinel !== null && !sentinel.released)) return
      isRequesting = true
      try {
        const acquired = await navigator.wakeLock.request('screen')
        if (!isMounted) {
          // 取り終える前に画面を離れていたら，すぐ解除する
          await acquired.release()
          return
        }
        sentinel = acquired
        acquired.addEventListener('release', () => {
          if (sentinel === acquired) sentinel = null
          if (isMounted) setStatus('released')
        })
        setStatus('active')
      } catch (error: unknown) {
        // 消灯を止められないだけで，楽譜は使えるため，画面には出さない
        console.warn('画面の消灯を止められませんでした', error)
        if (isMounted) setStatus('failed')
      } finally {
        isRequesting = false
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') void acquire()
    }

    void acquire()
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      isMounted = false
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      sentinel?.release().catch((error: unknown) => {
        // 解除に失敗しても，画面を離れた後なので利用者には影響しない
        console.warn('画面の消灯の止めを解除できませんでした', error)
      })
      sentinel = null
    }
  }, [])

  return status
}
