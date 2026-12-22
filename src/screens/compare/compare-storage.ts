// 比較ページの曲ごとの状態（ずらし量・メモ・手で選んだ対応）を localStorage に保存する．
import { parseCompareState } from '../../domain/score-compare.ts'
import type { CompareState } from '../../domain/score-compare.ts'

/** 保存する名前の頭（後ろに楽譜の samples/ からの相対パスを付ける） */
const STORAGE_KEY_PREFIX = 'scorePractice.compare.'

/** 曲の比較の状態を読み出す．無い・壊れているときは既定の値 */
export function loadCompareState(scorePath: string): CompareState {
  try {
    const text = localStorage.getItem(STORAGE_KEY_PREFIX + scorePath)
    return parseCompareState(text === null ? null : JSON.parse(text))
  } catch (error: unknown) {
    // 開発用のページのため，読めなければ何も保存していないものとして続ける
    console.error('保存した比較の状態を読み出せませんでした', error)
    return parseCompareState(null)
  }
}

/** 曲の比較の状態を保存する．保存できなければ false */
export function saveCompareState(scorePath: string, state: CompareState): boolean {
  try {
    localStorage.setItem(STORAGE_KEY_PREFIX + scorePath, JSON.stringify(state))
    return true
  } catch (error: unknown) {
    console.error('比較の状態を保存できませんでした', error)
    return false
  }
}
