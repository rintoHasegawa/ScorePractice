// e2e で練習モードの再生（再生パネル・再生位置・鳴らした音の記録）を確かめるための補助関数．
// 鳴らした音の記録は，開発サーバーでだけ置かれる window.__scorePracticePlayback を読むだけにする（アプリの動きは変えない）．
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import type { Hand, PlaybackScore, TempoMark } from '../../src/domain/playback-score.ts'
import { chooseMusicXml, fixturePath, waitForNotation } from './notation.ts'

/**
 * 再生が進む中で確かめるテストの expect（待つ時間の上限は 5 秒）．
 * 再生は時間とともに進むため，既定（playwright.config.ts の 30 秒）まで待つと，操作が効いていなくても，自然に進んだ位置や
 * 曲の終わりで条件が満たされて通ってしまう．再生するテストのファイルは，これを expect として読み込む
 */
export const expectWhilePlaying = expect.configure({ timeout: 5_000 })

/** 開発時だけ置かれる，鳴らした音の記録（src/features/playback/tone-player.ts の PlaybackDebugLog）のうち，読み出せる値 */
export interface PlaybackRecord {
  score: PlaybackScore | null
  starts: { audioTime: number; startBeat: number; stepIndex: number }[]
  notes: { noteIndex: number; midi: number; hand: Hand; audioTime: number }[]
  steps: { stepIndex: number; audioTime: number; drawnAt: number }[]
  /**
   * 鳴らしたコード．midis は鳴らした音（低い順），chordIndex は score.chords の添字，
   * beat は鳴らし始めた位置（拍数．途中から始めたときは始めた位置）
   */
  chords: ChordRecord[]
}

/** 鳴らしたコード 1 回の記録（src/features/playback/tone-player.ts の PlaybackDebugLog の chords と同じ形） */
export interface ChordRecord {
  audioTime: number
  midis: number[]
  chordIndex: number
  beat: number
}

// tone-player.ts は import.meta.env（Vite の型）を使うため e2e の型チェックに読み込めず，ここで同じ形を宣言する
declare global {
  interface Window {
    __scorePracticePlayback?: PlaybackRecord & { outputLevel: () => number; clear: () => void }
  }
}

/** 練習モードの再生に関わる部品 */
export interface PracticeParts {
  mode: Locator
  viewer: Locator
  panel: Locator
  /** 再生／一時停止のボタン（再生できる状態のとき．名前は「再生」） */
  playButton: Locator
  /** 再生中の再生／一時停止のボタン（名前は「一時停止」） */
  pauseButton: Locator
  /** 読み込み中の再生ボタン（名前は「読み込み中」） */
  loadingButton: Locator
  stopButton: Locator
  followButton: Locator
}

/** 練習モードの部品を取り出す．「停止」は「一時停止」に，「再生」は「再生位置へ」に部分一致するため exact で探す */
export function practiceParts(page: Page): PracticeParts {
  const panel = page.getByTestId('playback-panel')
  return {
    mode: page.getByTestId('practice-mode'),
    viewer: page.getByTestId('notation-viewer'),
    panel,
    playButton: panel.getByRole('button', { name: '再生', exact: true }),
    pauseButton: panel.getByRole('button', { name: '一時停止', exact: true }),
    loadingButton: panel.getByRole('button', { name: '読み込み中', exact: true }),
    stopButton: panel.getByRole('button', { name: '停止', exact: true }),
    followButton: page.getByRole('button', { name: '再生位置へ', exact: true }),
  }
}

/** アプリを開き，テスト用の楽譜を練習モードで開いて，読み込み終わるまで待つ */
export async function openPractice(page: Page, fileName: string): Promise<PracticeParts> {
  await page.goto('./')
  await chooseMusicXml(page, fixturePath(fileName))
  const parts = practiceParts(page)
  await waitForNotation(parts.mode)
  await expect(parts.playButton).toBeEnabled()
  return parts
}

/** 再生を押し，音源を読み込んで再生が始まるまで待つ */
export async function startPlayback(parts: PracticeParts): Promise<void> {
  await parts.playButton.click()
  await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing', { timeout: 30_000 })
}

/** 今の再生位置（steps の添字） */
export async function stepIndexOf(parts: PracticeParts): Promise<number> {
  return Number(await parts.mode.getAttribute('data-step-index'))
}

/** 鳴らした音の記録を読み出す（関数を除いた値の写し）．まだ作られていなければ null */
export async function readRecord(page: Page): Promise<PlaybackRecord | null> {
  return page.evaluate(() => {
    const log = window.__scorePracticePlayback
    if (log === undefined) return null
    return {
      score: log.score,
      starts: [...log.starts],
      notes: [...log.notes],
      steps: [...log.steps],
      chords: log.chords.map((chord) => ({ ...chord, midis: [...chord.midis] })),
    }
  })
}

/** 鳴らした音の記録を読み出す．無ければテストを失敗させる */
export async function requireRecord(page: Page): Promise<PlaybackRecord> {
  const record = await readRecord(page)
  if (record === null)
    throw new Error('鳴らした音の記録（window.__scorePracticePlayback）がありません')
  return record
}

/**
 * 音が鳴る時刻から，カーソルが動くまでに描いてよい画面のコマ数（60 fps なら 3 コマで約 50 ms）．
 * 時間でなくコマ数で見る（負荷が高いと 1 コマが 50 ms を超え，次のコマで動かしていても時間では遅れて見えるため）．
 */
export const CURSOR_DRAW_MAX_FRAMES = 3

/**
 * 画面を描くコマごとの AudioContext の時刻（秒）を記録し始める．アプリを開く前に呼ぶ．
 * 戻り値の関数で，それまでの記録を読み出す
 */
export async function recordFrameTimes(page: Page): Promise<() => Promise<number[]>> {
  await page.addInitScript(() => {
    const frameTimes: number[] = []
    ;(window as unknown as { __frameAudioTimes: number[] }).__frameAudioTimes = frameTimes
    const contexts: AudioContext[] = []
    window.AudioContext = class extends AudioContext {
      constructor(options?: AudioContextOptions) {
        super(options)
        contexts.push(this)
      }
    }
    const recordFrame = () => {
      const running = contexts.find((context) => context.state === 'running')
      if (running !== undefined) frameTimes.push(running.currentTime)
      requestAnimationFrame(recordFrame)
    }
    requestAnimationFrame(recordFrame)
  })
  return () =>
    page.evaluate(() => [
      ...(window as unknown as { __frameAudioTimes: number[] }).__frameAudioTimes,
    ])
}

/** ピアノの出力の今の大きさ（0〜1） */
export async function outputLevelOf(page: Page): Promise<number> {
  return page.evaluate(() => window.__scorePracticePlayback?.outputLevel() ?? 0)
}

/** 楽譜の表示部品（スクロールする要素）と，その中のカーソルの位置（表示部品の上端から見た px） */
export interface ViewerScroll {
  scrollTop: number
  clientHeight: number
  scrollHeight: number
  /** カーソルの上端（表示部品の上端から）．カーソルが無ければ null */
  cursorTop: number | null
  cursorHeight: number | null
}

/** 楽譜のスクロールの様子とカーソルの位置を読む（OSMD のカーソルは id が cursorImg で始まる img） */
export async function viewerScrollOf(viewer: Locator): Promise<ViewerScroll> {
  return viewer.evaluate((element) => {
    const cursor = element.querySelector<HTMLElement>('img[id^="cursorImg"]')
    const viewerRect = element.getBoundingClientRect()
    const cursorRect =
      cursor !== null && cursor.style.display !== 'none' ? cursor.getBoundingClientRect() : null
    return {
      scrollTop: element.scrollTop,
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      cursorTop: cursorRect === null ? null : cursorRect.top - viewerRect.top,
      cursorHeight: cursorRect === null ? null : cursorRect.height,
    }
  })
}

/**
 * 曲の拍 fromBeat から toBeat までにかかる秒数を，曲に書かれたテンポ（tempos）から求める．
 * テンポの割合は 100%（ステップ 5 時点では変えられない）とする．
 */
export function secondsBetween(
  tempos: readonly TempoMark[],
  fromBeat: number,
  toBeat: number,
): number {
  let seconds = 0
  for (const [index, tempo] of tempos.entries()) {
    const next = tempos[index + 1]
    const segmentStart = Math.max(fromBeat, tempo.time)
    const segmentEnd = Math.min(toBeat, next?.time ?? Number.POSITIVE_INFINITY)
    if (segmentEnd > segmentStart) seconds += ((segmentEnd - segmentStart) * 60) / tempo.bpm
  }
  return seconds
}

/** 練習モードで楽譜を読み終えるまで待ち，小節の再生順（data-measure-order）を返す */
export async function loadedMeasureOrder(page: Page): Promise<string> {
  const mode = practiceParts(page).mode
  await waitForNotation(mode)
  return (await mode.getAttribute('data-measure-order')) ?? ''
}
