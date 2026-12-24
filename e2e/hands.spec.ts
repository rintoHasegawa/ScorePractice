import { test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { openFast, openWithoutCountIn } from './helpers/loop.ts'
import { expectWhilePlaying as expect, openPractice, requireRecord } from './helpers/playback.ts'
import type { PlaybackRecord } from './helpers/playback.ts'
import { play, scoreOf, settingsParts, waitForStep, waitUntilStopped } from './helpers/practice.ts'

// 手の切り替え（SPEC_01「練習モード > 再生パネル」の手の切り替え，SPEC_02「再生の仕組み」の片手再生）を確かめる．
// - 「両手／右手／左手／なし」から選び，選んだ側だけが鳴る．再生中でもすぐ切り替わる
// - 「なし」は音符を鳴らさずにカーソルだけを進める
// - 鳴らした音は，開発サーバーでだけ置かれる window.__scorePracticePlayback の記録で確かめる
// - 再生は実時間で進むため，短い楽譜（no-tempo: 2 小節・♩= 120・右 3 音・左 2 音）を主に使う．
//   最後まで再生して鳴った音の組を見るテストは，基準テンポを上げてカウントを切る（openFast．鳴る時刻は見ない）．
//   再生中に切り替えるテストは，切り替える位置を外さないよう楽譜のテンポのまま，カウントだけを切る

/** 最後まで再生して止まるのを待つ時間（ミリ秒．音源の読み込みを含む） */
const END_TIMEOUT_MS = 40_000

/** 手の切り替えが再生エンジンに届くまで待つ時間（ミリ秒） */
const SETTINGS_APPLY_WAIT_MS = 300

/** 鳴らした音の手の一覧（重複なし） */
function handsOf(notes: PlaybackRecord['notes']): string[] {
  return [...new Set(notes.map((n) => n.hand))].sort()
}

/** 楽譜の中の，その手の音の数 */
function noteCountOf(record: PlaybackRecord, hand: 'right' | 'left'): number {
  return scoreOf(record).notes.filter((note) => note.hand === hand).length
}

/** 鳴らした音の数 */
async function playedCountOf(page: Page): Promise<number> {
  return (await requireRecord(page)).notes.length
}

test.describe('手の切り替えの表示', () => {
  test('開いたときは「両手」が選ばれていて，他は選ばれていない', async ({ page }) => {
    const parts = await openPractice(page, 'no-tempo.musicxml')
    const s = settingsParts(page)
    await expect(parts.mode).toHaveAttribute('data-hands', 'both')
    await expect(s.handButton('両手')).toHaveAttribute('aria-pressed', 'true')
    for (const name of ['右手', '左手', 'なし'] as const) {
      await expect(s.handButton(name)).toHaveAttribute('aria-pressed', 'false')
    }
  })

  test('ボタンを押すと，押したものだけが選ばれた状態になる', async ({ page }) => {
    const parts = await openPractice(page, 'no-tempo.musicxml')
    const s = settingsParts(page)
    const all = ['両手', '右手', '左手', 'なし'] as const
    const values = { 両手: 'both', 右手: 'right', 左手: 'left', なし: 'none' } as const
    for (const chosen of ['左手', 'なし', '右手', '両手'] as const) {
      await s.handButton(chosen).click()
      await expect(parts.mode).toHaveAttribute('data-hands', values[chosen])
      for (const name of all) {
        await expect(s.handButton(name)).toHaveAttribute(
          'aria-pressed',
          name === chosen ? 'true' : 'false',
        )
      }
    }
  })
})

test.describe('選んだ側だけが鳴る', () => {
  test('「右手」を選んで再生すると，右手の音だけがすべて鳴る', async ({ page }) => {
    const parts = await openFast(page, 'no-tempo.musicxml')
    await settingsParts(page).handButton('右手').click()
    await expect(parts.mode).toHaveAttribute('data-hands', 'right')
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const record = await requireRecord(page)
    expect(handsOf(record.notes)).toEqual(['right'])
    expect(record.notes).toHaveLength(noteCountOf(record, 'right'))
  })

  test('「左手」を選んで再生すると，左手の音だけがすべて鳴る', async ({ page }) => {
    const parts = await openFast(page, 'no-tempo.musicxml')
    await settingsParts(page).handButton('左手').click()
    await expect(parts.mode).toHaveAttribute('data-hands', 'left')
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const record = await requireRecord(page)
    expect(handsOf(record.notes)).toEqual(['left'])
    expect(record.notes).toHaveLength(noteCountOf(record, 'left'))
  })

  test('再生中に「両手」から「左手」に切り替えると，それ以後は左手の音だけが鳴る', async ({
    page,
  }) => {
    // 右手 11 音・左手 6 音の 4 小節（♩= 100）．小節 1〜3 にも右手の音がある
    const parts = await openWithoutCountIn(page, 'basic-two-hands.musicxml')
    const s = settingsParts(page)
    await play(parts)
    await waitForStep(parts, 2)
    await s.handButton('左手').click()
    await expect(parts.mode).toHaveAttribute('data-hands', 'left')
    await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing')
    await page.waitForTimeout(SETTINGS_APPLY_WAIT_MS)
    const switchedAt = await playedCountOf(page)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const record = await requireRecord(page)
    const before = record.notes.slice(0, switchedAt)
    const after = record.notes.slice(switchedAt)
    // 切り替える前は両手が鳴っていた
    expect(handsOf(before)).toEqual(['left', 'right'])
    // 切り替えた後は左手だけが鳴った（その後にも右手の音が楽譜にある）
    expect(after.length).toBeGreaterThan(0)
    expect(handsOf(after)).toEqual(['left'])
    const score = scoreOf(record)
    const lastBeforeTime = Math.max(...before.map((n) => score.notes[n.noteIndex]?.time ?? 0))
    expect(score.notes.some((note) => note.hand === 'right' && note.time > lastBeforeTime)).toBe(
      true,
    )
    // 左手の音は，切り替えた後も最後まで鳴った
    const laterLeft = score.notes
      .map((note, index) => ({ note, index }))
      .filter(({ note }) => note.hand === 'left' && note.time > lastBeforeTime)
      .map(({ index }) => index)
    expect(after.map((n) => n.noteIndex).sort((a, b) => a - b)).toEqual(laterLeft)
  })
})

test.describe('「なし」', () => {
  test('「なし」で再生すると，音は鳴らずにカーソルが最後まで進み，止まって先頭に戻る', async ({
    page,
  }) => {
    const parts = await openFast(page, 'no-tempo.musicxml')
    await settingsParts(page).handButton('なし').click()
    await expect(parts.mode).toHaveAttribute('data-hands', 'none')
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)
    await expect(parts.mode).toHaveAttribute('data-step-index', '0')

    const record = await requireRecord(page)
    expect(record.notes).toHaveLength(0)
    // カーソルは楽譜のすべての止まる位置を順に通った
    expect(record.steps.map((step) => step.stepIndex)).toEqual(
      scoreOf(record).steps.map((_, index) => index),
    )
  })
})
