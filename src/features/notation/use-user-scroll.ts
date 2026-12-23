// 楽譜のスクロールのうち，利用者が手で動かしたものを見分けるフック．
// アプリが自動スクロールで動かしたスクロールを，手で動かしたものと取り違えないようにする．
import { useEffect, useEffectEvent, useRef } from 'react'
import type { RefObject } from 'react'

/** 指や操作の後，この時間（ミリ秒）の中に起きたスクロールを手で動かしたものとみなす（指を離した後の慣性を含める） */
const USER_INPUT_WINDOW_MS = 1000

/** 手で動かすときに起きる操作（スクロールバーのドラッグ・キー操作を含む） */
const USER_INPUT_EVENTS = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const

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
  /** 最後に指を離した時刻．離した後の慣性を見分けるためだけに使い，手で動かす操作には数えない */
  const lastTouchEndAtRef = useRef(Number.NEGATIVE_INFINITY)
  const isTouchingRef = useRef(false)
  /** 最後に自動スクロールを始めた時刻 */
  const lastAutoScrollAtRef = useRef(Number.NEGATIVE_INFINITY)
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
    // 小節のタップは pointerup で自動スクロールを始め，その直後に touchend が届く．
    // これを自動スクロールの後の手の操作に数えると，タップで再開した自動スクロールがすぐ止まってしまう
    const handleTouchEnd = () => {
      isTouchingRef.current = false
      lastTouchEndAtRef.current = performance.now()
    }
    const handleTouchCancel = () => {
      isTouchingRef.current = false
      handleInput()
    }
    const handleScroll = () => {
      const now = performance.now()
      const lastActiveAt = Math.max(lastUserInputAtRef.current, lastTouchEndAtRef.current)
      const isUserInputActive = isTouchingRef.current || now - lastActiveAt < USER_INPUT_WINDOW_MS
      // 自動スクロールの途中でも，その後に手の操作があれば手で動かしたものとみなす（ブラウザは自動スクロールを打ち切る）．
      // 目標の位置に着いたかでは見分けない（目標の手前 1 px 未満に来た後にも，残りの端数のスクロールが届く）
      const isAutoScrolling = lastUserInputAtRef.current < lastAutoScrollAtRef.current
      if (isUserInputActive && !isAutoScrolling) handleUserScroll()
    }
    for (const type of USER_INPUT_EVENTS) {
      element.addEventListener(type, handleInput, { passive: true })
    }
    element.addEventListener('touchstart', handleTouchStart, { passive: true })
    element.addEventListener('touchend', handleTouchEnd, { passive: true })
    element.addEventListener('touchcancel', handleTouchCancel, { passive: true })
    element.addEventListener('scroll', handleScroll, { passive: true })
    return () => {
      for (const type of USER_INPUT_EVENTS) element.removeEventListener(type, handleInput)
      element.removeEventListener('touchstart', handleTouchStart)
      element.removeEventListener('touchend', handleTouchEnd)
      element.removeEventListener('touchcancel', handleTouchCancel)
      element.removeEventListener('scroll', handleScroll)
    }
  }, [elementRef])

  const autoScrollTo = (topPx: number) => {
    const element = elementRef.current
    if (element === null) return
    // 今の位置と同じときは，スクロールが起きないため何もしない
    if (Math.abs(element.scrollTop - topPx) < 1) return
    lastAutoScrollAtRef.current = performance.now()
    element.scrollTo({ top: topPx, behavior: 'smooth' })
  }

  return { autoScrollTo }
}
