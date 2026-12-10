// 楽譜のスクロールのうち，利用者が手で動かしたものを見分けるフック．
// アプリが自動スクロールで動かしたスクロールを，手で動かしたものと取り違えないようにする．
import { useEffect, useEffectEvent, useRef } from 'react'
import type { RefObject } from 'react'

/** 指や操作の後，この時間（ミリ秒）の中に起きたスクロールを手で動かしたものとみなす（指を離した後の慣性を含める） */
const USER_INPUT_WINDOW_MS = 1000

/** 手で動かすときに起きる操作（スクロールバーのドラッグ・キー操作を含む） */
const USER_INPUT_EVENTS = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const

/** 自動スクロールの指定 */
interface AutoScrollTarget {
  topPx: number
  /** 指定した時刻（performance.now()） */
  startedAt: number
}

/** useUserScroll の戻り値 */
export interface UserScrollControls {
  /** 自動スクロールで，スクロール位置を topPx にする（なめらかに動かす） */
  autoScrollTo: (topPx: number) => void
}

/**
 * スクロールする要素を見張り，利用者が手でスクロールしたら onUserScroll を呼ぶ．
 * スクロールの直前に指・マウス・キーの操作があったときだけ手で動かしたとみなし，
 * autoScrollTo による（操作の無い）スクロールでは呼ばない．
 */
export function useUserScroll(
  elementRef: RefObject<HTMLElement | null>,
  onUserScroll: () => void,
): UserScrollControls {
  const lastUserInputAtRef = useRef(Number.NEGATIVE_INFINITY)
  const isTouchingRef = useRef(false)
  const autoScrollRef = useRef<AutoScrollTarget | null>(null)
  const handleUserScroll = useEffectEvent(() => onUserScroll())

  useEffect(() => {
    const element = elementRef.current
    if (element === null) return
    const handleInput = () => {
      lastUserInputAtRef.current = performance.now()
    }
    const handleTouchStart = () => {
      isTouchingRef.current = true
      handleInput()
    }
    const handleTouchEnd = () => {
      isTouchingRef.current = false
      handleInput()
    }
    const handleScroll = () => {
      const now = performance.now()
      const autoScroll = autoScrollRef.current
      if (autoScroll !== null && Math.abs(element.scrollTop - autoScroll.topPx) < 1) {
        autoScrollRef.current = null
      }
      const isUserInputActive =
        isTouchingRef.current || now - lastUserInputAtRef.current < USER_INPUT_WINDOW_MS
      // 自動スクロールの途中でも，その後に手の操作があれば手で動かしたものとみなす（ブラウザは自動スクロールを打ち切る）
      const isAutoScrolling =
        autoScroll !== null && lastUserInputAtRef.current < autoScroll.startedAt
      if (isUserInputActive && !isAutoScrolling) handleUserScroll()
    }
    const handleScrollEnd = () => {
      autoScrollRef.current = null
    }
    for (const type of USER_INPUT_EVENTS) {
      element.addEventListener(type, handleInput, { passive: true })
    }
    element.addEventListener('touchstart', handleTouchStart, { passive: true })
    element.addEventListener('touchend', handleTouchEnd, { passive: true })
    element.addEventListener('touchcancel', handleTouchEnd, { passive: true })
    element.addEventListener('scroll', handleScroll, { passive: true })
    element.addEventListener('scrollend', handleScrollEnd)
    return () => {
      for (const type of USER_INPUT_EVENTS) element.removeEventListener(type, handleInput)
      element.removeEventListener('touchstart', handleTouchStart)
      element.removeEventListener('touchend', handleTouchEnd)
      element.removeEventListener('touchcancel', handleTouchEnd)
      element.removeEventListener('scroll', handleScroll)
      element.removeEventListener('scrollend', handleScrollEnd)
    }
  }, [elementRef])

  const autoScrollTo = (topPx: number) => {
    const element = elementRef.current
    if (element === null) return
    // スクロールが起きない（今の位置と同じ）ときは，終わりの知らせが来ないため記録しない
    if (Math.abs(element.scrollTop - topPx) < 1) return
    autoScrollRef.current = { topPx, startedAt: performance.now() }
    element.scrollTo({ top: topPx, behavior: 'smooth' })
  }

  return { autoScrollTo }
}
