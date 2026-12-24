// e2e で区間ループ・メトロノーム・カウント（SPEC_01「区間ループ」「メトロノームとカウント」）を確かめるための補助関数．
// 鳴らした音・クリック音・範囲の頭に戻った時刻は，開発サーバーでだけ置かれる window.__scorePracticePlayback を読むだけにする．
import { expect } from '@playwright/test'
import type { CDPSession, Locator, Page } from '@playwright/test'
import type { MeasureBox } from '../../src/domain/measure-hit.ts'
import type { TempoMark } from '../../src/domain/playback-score.ts'
import { openPractice, requireRecord } from './playback.ts'
import type { PlaybackRecord, PracticeParts } from './playback.ts'
import { settingsParts, tapMeasure } from './practice.ts'
import { openTouchSession } from './touch.ts'

/** クリック音 1 つの記録 */
export interface ClickRecord {
  audioTime: number
  isDownbeat: boolean
  /** カウント（再生前の 1 小節分）か．false ならメトロノーム */
  isCountIn: boolean
}

/** ループ・メトロノーム・カウントの記録を加えた，鳴らした音の記録 */
export interface LoopPlaybackRecord extends PlaybackRecord {
  clicks: ClickRecord[]
  /** 範囲の頭に戻った時刻 */
  loopWraps: { audioTime: number }[]
  /** ループ中のループ用の steps の添字 → 元の steps の添字．ループしていなければ null */
  loopSourceStepIndices: number[] | null
}

/** ループ・メトロノームの部品 */
export interface LoopParts {
  loopButton: Locator
  metronomeButton: Locator
  guide: Locator
  highlights: Locator
}

/** ループ・メトロノームの部品を取り出す */
export function loopParts(page: Page): LoopParts {
  const panel = page.getByTestId('playback-panel')
  return {
    loopButton: panel.getByRole('button', { name: 'ループ', exact: true }),
    metronomeButton: panel.getByRole('button', { name: 'メトロノーム', exact: true }),
    guide: page.getByTestId('loop-guide'),
    highlights: page.getByTestId('loop-highlight'),
  }
}

/**
 * ループを押し，小節 first・second をタップして範囲を決める．途中の選び方の段階（data-loop-phase）も確かめる．
 * @param session タッチ操作に使うセッション．省くとここで開く
 */
export async function setLoop(
  page: Page,
  parts: PracticeParts,
  first: number,
  second: number,
  session?: CDPSession,
): Promise<void> {
  const touch = session ?? (await openTouchSession(page))
  await loopParts(page).loopButton.click()
  await expect(parts.mode).toHaveAttribute('data-loop-phase', 'selecting-start')
  await tapMeasure(page, touch, parts.viewer, first)
  await expect(parts.mode).toHaveAttribute('data-loop-phase', 'selecting-end')
  await tapMeasure(page, touch, parts.viewer, second)
  await expect(parts.mode).toHaveAttribute('data-loop-phase', 'idle')
}

/** 鳴らした音・クリック音・範囲の頭に戻った時刻の記録を読み出す．無ければテストを失敗させる */
export async function requireLoopRecord(page: Page): Promise<LoopPlaybackRecord> {
  const base = await requireRecord(page)
  const extra = await page.evaluate(() => {
    const log = window.__scorePracticePlayback as unknown as {
      clicks?: ClickRecord[]
      loopWraps?: { audioTime: number }[]
      loopSourceStepIndices?: number[] | null
    }
    return {
      clicks: [...(log.clicks ?? [])],
      loopWraps: [...(log.loopWraps ?? [])],
      loopSourceStepIndices:
        log.loopSourceStepIndices === undefined || log.loopSourceStepIndices === null
          ? null
          : [...log.loopSourceStepIndices],
    }
  })
  return { ...base, ...extra }
}

/** ループで範囲の頭に戻るのを待つ時間（ミリ秒．音源の読み込みを含む） */
const LOOP_WRAP_TIMEOUT_MS = 40_000

/**
 * 範囲の頭に戻った回数が count 以上になるまで待つ．
 * @param timeoutMs 待つ時間の上限（ミリ秒）
 */
export async function waitForLoopWraps(
  page: Page,
  count: number,
  timeoutMs = LOOP_WRAP_TIMEOUT_MS,
): Promise<void> {
  await expect
    .poll(async () => (await requireLoopRecord(page)).loopWraps.length, { timeout: timeoutMs })
    .toBeGreaterThanOrEqual(count)
}

/** 記録を消す（score は残る） */
export async function clearRecord(page: Page): Promise<void> {
  await page.evaluate(() => window.__scorePracticePlayback?.clear())
}

/**
 * その他の設定で，基準テンポと再生前のカウントを変える．
 * @param baseBpm 基準テンポ（10 の位で変える．上限 300）．null なら変えない
 * @param isCountInEnabled カウントを鳴らすか．null なら変えない
 */
export async function configure(
  page: Page,
  options: { baseBpm?: number | null; isCountInEnabled?: boolean | null },
): Promise<void> {
  const s = settingsParts(page)
  await s.openSettingsButton.click()
  await expect(s.dialog).toBeVisible()
  if (options.baseBpm !== undefined && options.baseBpm !== null) {
    const target = options.baseBpm
    for (let i = 0; i < 40; i++) {
      const current = Number(await s.baseBpmSetting.getAttribute('data-base-bpm'))
      if (current === target) break
      const difference = target - current
      const size = Math.abs(difference) >= 10 ? 10 : 1
      const step = difference > 0 ? size : size === 10 ? -10 : -1
      await s.baseBpmButton(step).click()
      await expect(s.baseBpmSetting).not.toHaveAttribute('data-base-bpm', String(current))
    }
    await expect(s.baseBpmSetting).toHaveAttribute('data-base-bpm', String(target))
  }
  if (options.isCountInEnabled !== undefined && options.isCountInEnabled !== null) {
    const toggle = countInSwitch(page)
    const wanted = String(options.isCountInEnabled)
    if ((await toggle.getAttribute('aria-checked')) !== wanted) await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', wanted)
  }
  await s.closeButton.click()
  await expect(s.dialog).toBeHidden()
}

/** 時間を短くするための基準テンポ（上限） */
export const FAST_BASE_BPM = 300

/** 楽譜を練習モードで開き，基準テンポを上げてカウントを切る（時間を短くする） */
export async function openFast(page: Page, fileName: string): Promise<PracticeParts> {
  const parts = await openPractice(page, fileName)
  await configure(page, { baseBpm: FAST_BASE_BPM, isCountInEnabled: false })
  return parts
}

/**
 * 楽譜を練習モードで開き，カウントだけを切る（基準テンポは楽譜のとおり）．
 * 楽譜のテンポそのものを確かめるテストで，カウントの 1 小節分を待たずに済ませる
 */
export async function openWithoutCountIn(page: Page, fileName: string): Promise<PracticeParts> {
  const parts = await openPractice(page, fileName)
  await configure(page, { isCountInEnabled: false })
  return parts
}

/** 設定画面の「再生前のカウント」のスイッチ */
export function countInSwitch(page: Page): Locator {
  return page.getByRole('dialog').getByRole('switch', { name: '再生前のカウント' })
}

/** 練習モードの再生状態（data-playback-state）の移り変わりを，ページの中で記録し始める */
export async function recordPlaybackStates(page: Page): Promise<void> {
  await page.evaluate(() => {
    const mode = document.querySelector('[data-testid="practice-mode"]')
    if (mode === null) throw new Error('練習モードがありません')
    const states: string[] = [mode.getAttribute('data-playback-state') ?? '']
    const measures: string[] = [mode.getAttribute('data-source-measure') ?? '']
    new MutationObserver(() => {
      const state = mode.getAttribute('data-playback-state') ?? ''
      if (states.at(-1) !== state) states.push(state)
      const measure = mode.getAttribute('data-source-measure') ?? ''
      if (measures.at(-1) !== measure) measures.push(measure)
    }).observe(mode, { attributes: true })
    ;(
      window as unknown as { __practiceHistory: { states: string[]; measures: string[] } }
    ).__practiceHistory = { states, measures }
  })
}

/** recordPlaybackStates で記録した再生状態と，再生位置の小節（楽譜上の番号）の移り変わり */
export async function playbackHistory(
  page: Page,
): Promise<{ states: string[]; measures: string[] }> {
  return page.evaluate(() => {
    const history = (
      window as unknown as { __practiceHistory: { states: string[]; measures: string[] } }
    ).__practiceHistory
    return { states: [...history.states], measures: [...history.measures] }
  })
}

/**
 * 曲の拍 fromBeat から toBeat までにかかる秒数（テンポの倍率 factor で割る）．
 * 倍率は テンポの割合 × 基準テンポの比（基準テンポ ÷ 楽譜の最初のテンポ）．
 */
export function secondsAt(
  tempos: readonly TempoMark[],
  fromBeat: number,
  toBeat: number,
  factor: number,
): number {
  let seconds = 0
  for (const [index, tempo] of tempos.entries()) {
    const next = tempos[index + 1]
    const segmentStart = Math.max(fromBeat, tempo.time)
    const segmentEnd = Math.min(toBeat, next?.time ?? Number.POSITIVE_INFINITY)
    if (segmentEnd > segmentStart) seconds += ((segmentEnd - segmentStart) * 60) / tempo.bpm
  }
  return seconds / factor
}

/** クリック音の並びを，1 拍目を X・それ以外を x とした文字列にする */
export function clickPatternOf(clicks: readonly ClickRecord[]): string {
  return clicks.map((c) => (c.isDownbeat ? 'X' : 'x')).join('')
}

/** メトロノームのクリック音（カウントを除く）を時刻の順に */
export function metronomeClicksOf(record: LoopPlaybackRecord): ClickRecord[] {
  return record.clicks.filter((c) => !c.isCountIn).sort((a, b) => a.audioTime - b.audioTime)
}

/** カウントのクリック音を時刻の順に */
export function countInClicksOf(record: LoopPlaybackRecord): ClickRecord[] {
  return record.clicks.filter((c) => c.isCountIn).sort((a, b) => a.audioTime - b.audioTime)
}

/** ループの範囲の色（loop-highlight）の四角形（楽譜の左上からの px） */
export async function highlightRectsOf(page: Page): Promise<MeasureBox[]> {
  return page.getByTestId('loop-highlight').evaluateAll((elements) =>
    elements.map((element) => {
      const style = (element as HTMLElement).style
      return {
        sourceIndex: -1,
        leftPx: parseFloat(style.left),
        topPx: parseFloat(style.top),
        widthPx: parseFloat(style.width),
        heightPx: parseFloat(style.height),
      }
    }),
  )
}

/** 四角形 outer が四角形 inner を覆っているか（1 px の誤差を許す） */
export function covers(outer: MeasureBox, inner: MeasureBox): boolean {
  return (
    outer.leftPx <= inner.leftPx + 1 &&
    outer.topPx <= inner.topPx + 1 &&
    outer.leftPx + outer.widthPx >= inner.leftPx + inner.widthPx - 1 &&
    outer.topPx + outer.heightPx >= inner.topPx + inner.heightPx - 1
  )
}
