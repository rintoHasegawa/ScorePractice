// 再生エンジンの今の様子（再生状態・再生位置）を React の画面から読むフック．
import { useSyncExternalStore } from 'react'
import { playbackEngine } from './playback-engine.ts'
import type { PlaybackSnapshot } from './playback-engine.ts'

/** 再生エンジンの今の様子．再生状態か再生位置が変わると描き直す */
export function usePlayback(): PlaybackSnapshot {
  return useSyncExternalStore(playbackEngine.subscribe, playbackEngine.getSnapshot)
}
