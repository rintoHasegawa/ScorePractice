import { test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { openWithoutCountIn } from './helpers/loop.ts'
import { expectWhilePlaying as expect, openPractice, requireRecord } from './helpers/playback.ts'
import type { PlaybackRecord, PracticeParts } from './helpers/playback.ts'
import {
  noteTimeErrorsAt,
  play,
  scoreOf,
  settingsParts,
  tempoText,
  waitForStep,
  waitUntilStopped,
} from './helpers/practice.ts'
import type { SettingsParts } from './helpers/practice.ts'

// テンポの変更（SPEC_01「練習モード > 再生パネル」のテンポ・その他の設定，「テンポ」，SPEC_02「再生の仕組み」のテンポ変更）を確かめる．
// - 「−」「＋」で 5% ずつ，50%〜100%．表示は `80%（♩= 96）` の形（再生位置のテンポ × 基準テンポの比 × 割合を整数に丸める）
// - 再生中に変えてもすぐ反映される．途中でテンポが変わる楽譜では各部分に同じ割合を掛ける
// - 基準テンポは設定画面の −10・−1・＋1・＋10 で ♩= 20〜300 に変え，「楽譜のとおりに戻す」で戻す
// - 鳴った時刻は，開発サーバーでだけ置かれる window.__scorePracticePlayback の記録で確かめる．
//   再生の前にカウントが入ることがあるため，時刻は記録された starts[]（始めた位置が鳴る時刻）を起点に見る
// - 再生するテストは，テンポの値そのものを確かめるため基準テンポは変えず（変えるテストは確かめる値として変える），
//   カウントだけを切って待つ時間を縮める（openWithoutCountIn）

/**
 * 鳴る時刻の許容の幅（秒）．playback.spec.ts と同じく，tick への丸めで生じうる差（♩= 60 で 1 tick ≈ 2 ms）に余裕を見て 5 ms とする．
 * テンポの割合を 50% にすると 1 tick は倍になるため，割合で割った幅を使う．
 */
const NOTE_TIME_TOLERANCE_SEC = 0.005

/** 最後まで再生して止まるのを待つ時間（ミリ秒．音源の読み込みを含む） */
const END_TIMEOUT_MS = 50_000

/** テンポの変更が再生エンジンに届くまで待つ時間（ミリ秒） */
const SETTINGS_APPLY_WAIT_MS = 300

/**
 * 再生中に割合を変えた後，変える前に予約されていた可能性のある音を除く数．
 * Tone.js の Transport は少し先（既定 0.1 秒）まで先読みして予約するため，変えた直後の数音は前の割合で鳴りうる．
 */
const PRESCHEDULED_NOTE_MARGIN = 2

/** 「−」を n 回押す */
async function slowDown(s: SettingsParts, times: number): Promise<void> {
  for (let i = 0; i < times; i++) await s.slowerButton.click()
}

/** 時刻の差がすべて許容の幅に収まっていることを確かめる */
function expectWithin(errors: number[], toleranceSec: number): void {
  for (const error of errors) expect(Math.abs(error)).toBeLessThanOrEqual(toleranceSec)
}

/** 鳴った時刻の順に並べた，異なる位置（拍）の音の [位置（拍）, 鳴った時刻] の一覧 */
function distinctOnsets(
  record: PlaybackRecord,
  notes: PlaybackRecord['notes'],
): [number, number][] {
  const score = scoreOf(record)
  const onsets: [number, number][] = []
  for (const n of [...notes].sort((a, b) => a.audioTime - b.audioTime)) {
    const beat = score.notes[n.noteIndex]?.time ?? Number.NaN
    if (onsets.length > 0 && Math.abs((onsets.at(-1)?.[0] ?? Number.NaN) - beat) < 1e-6) continue
    onsets.push([beat, n.audioTime])
  }
  return onsets
}

/** 練習モードの data-displayed-bpm の移り変わりを，ページの中で記録し始める */
async function recordDisplayedBpm(page: Page): Promise<void> {
  await page.evaluate(() => {
    const mode = document.querySelector('[data-testid="practice-mode"]')
    if (mode === null) throw new Error('練習モードがありません')
    const values: string[] = [mode.getAttribute('data-displayed-bpm') ?? '']
    const rates: string[] = [mode.getAttribute('data-tempo-rate') ?? '']
    new MutationObserver(() => {
      const value = mode.getAttribute('data-displayed-bpm') ?? ''
      if (values.at(-1) !== value) values.push(value)
      const rate = mode.getAttribute('data-tempo-rate') ?? ''
      if (rates.at(-1) !== rate) rates.push(rate)
    }).observe(mode, { attributes: true })
    ;(
      window as unknown as { __displayedBpm: { values: string[]; rates: string[] } }
    ).__displayedBpm = { values, rates }
  })
}

/** recordDisplayedBpm で記録した表示のテンポと割合の移り変わり */
async function displayedBpmHistory(page: Page): Promise<{ values: string[]; rates: string[] }> {
  return page.evaluate(
    () =>
      (window as unknown as { __displayedBpm: { values: string[]; rates: string[] } })
        .__displayedBpm,
  )
}

/** 再生中であることを確かめる */
async function expectPlaying(parts: PracticeParts): Promise<void> {
  await expect(parts.mode).toHaveAttribute('data-playback-state', 'playing')
}

test.describe('テンポの割合の表示と範囲', () => {
  test('開いたときは 100% で，表示のテンポは楽譜のテンポ．「＋」は押せない', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const s = settingsParts(page)
    await expect(parts.mode).toHaveAttribute('data-tempo-rate', '1')
    await expect(parts.mode).toHaveAttribute('data-displayed-bpm', '100')
    await expect(s.tempoDisplay).toHaveText(tempoText(100, 100))
    await expect(s.fasterButton).toBeDisabled()
    await expect(s.slowerButton).toBeEnabled()
  })

  test('テンポが書かれていない楽譜では，♩= 120 を 100% として表示する', async ({ page }) => {
    const parts = await openPractice(page, 'no-tempo.musicxml')
    await expect(parts.mode).toHaveAttribute('data-score-base-bpm', '120')
    await expect(settingsParts(page).tempoDisplay).toHaveText(tempoText(100, 120))
  })

  test('「−」で 5% ずつ下がり，50% で「−」が押せなくなる', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const s = settingsParts(page)
    for (let percent = 95; percent >= 50; percent -= 5) {
      await s.slowerButton.click()
      await expect(s.tempoDisplay).toHaveText(tempoText(percent, percent))
      await expect(parts.mode).toHaveAttribute('data-tempo-rate', String(percent / 100))
    }
    await expect(s.slowerButton).toBeDisabled()
    await expect(s.fasterButton).toBeEnabled()
  })

  test('50% から「＋」で 5% ずつ上がり，100% で「＋」が押せなくなる', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const s = settingsParts(page)
    await slowDown(s, 10)
    await expect(s.tempoDisplay).toHaveText(tempoText(50, 50))
    for (let percent = 55; percent <= 100; percent += 5) {
      await s.fasterButton.click()
      await expect(s.tempoDisplay).toHaveText(tempoText(percent, percent))
    }
    await expect(parts.mode).toHaveAttribute('data-tempo-rate', '1')
    await expect(s.fasterButton).toBeDisabled()
    await expect(s.slowerButton).toBeEnabled()
  })

  test('♩= 120 の楽譜を 80% にすると，表示は「80%（♩= 96）」になる', async ({ page }) => {
    const parts = await openPractice(page, 'no-tempo.musicxml')
    const s = settingsParts(page)
    await slowDown(s, 4)
    await expect(s.tempoDisplay).toHaveText('80%（♩= 96）')
    await expect(parts.mode).toHaveAttribute('data-displayed-bpm', '96')
  })
})

test.describe('テンポの割合と鳴る時刻', () => {
  test('50% にして再生すると，すべての音の間隔が楽譜のテンポの 2 倍に延びる', async ({ page }) => {
    const parts = await openWithoutCountIn(page, 'no-tempo.musicxml')
    const s = settingsParts(page)
    await slowDown(s, 10)
    await expect(parts.mode).toHaveAttribute('data-tempo-rate', '0.5')
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const record = await requireRecord(page)
    const errors = noteTimeErrorsAt(record, 0.5)
    expect(errors).toHaveLength(scoreOf(record).notes.length)
    expectWithin(errors, NOTE_TIME_TOLERANCE_SEC / 0.5)
  })

  test('再生中に 80% に変えると，それ以後の音の間隔が楽譜のテンポの 1.25 倍になる', async ({
    page,
  }) => {
    // ♩= 100・4 小節．右手は 4 分音符・2 分音符が続く
    const parts = await openWithoutCountIn(page, 'basic-two-hands.musicxml')
    const s = settingsParts(page)
    await play(parts)
    await waitForStep(parts, 1)
    await slowDown(s, 4)
    await expect(parts.mode).toHaveAttribute('data-tempo-rate', '0.8')
    await expectPlaying(parts)
    // 表示もすぐ変わる
    await expect(s.tempoDisplay).toHaveText(tempoText(80, 80))
    await page.waitForTimeout(SETTINGS_APPLY_WAIT_MS)
    const changedAt = (await requireRecord(page)).notes.length
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const record = await requireRecord(page)
    const score = scoreOf(record)
    const bpm = score.tempos[0]?.bpm ?? Number.NaN
    expect(score.tempos).toHaveLength(1)
    const onsets = distinctOnsets(record, record.notes.slice(changedAt + PRESCHEDULED_NOTE_MARGIN))
    // 最後の小節まで鳴り，比べられる間隔が 3 つ以上ある
    expect(onsets.length).toBeGreaterThanOrEqual(4)
    for (let i = 1; i < onsets.length; i++) {
      const [prevBeat, prevTime] = onsets[i - 1] ?? [Number.NaN, Number.NaN]
      const [beat, time] = onsets[i] ?? [Number.NaN, Number.NaN]
      const expected = ((beat - prevBeat) * 60) / (bpm * 0.8)
      expect(Math.abs(time - prevTime - expected)).toBeLessThanOrEqual(
        NOTE_TIME_TOLERANCE_SEC / 0.8,
      )
    }
  })

  test('途中でテンポが変わる楽譜を 80% で再生すると，表示が 96 → 80 → 64 → 48 と変わり，割合は 80% のまま', async ({
    page,
  }) => {
    // 楽譜のテンポは 120 → 100 → 80 → 60
    const parts = await openWithoutCountIn(page, 'time-and-tempo-change.musicxml')
    const s = settingsParts(page)
    await slowDown(s, 4)
    await expect(s.tempoDisplay).toHaveText(tempoText(80, 96))
    await recordDisplayedBpm(page)
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const history = await displayedBpmHistory(page)
    // 止まって先頭に戻ると，最初の表示に戻る
    expect(history.values).toEqual(['96', '80', '64', '48', '96'])
    expect(history.rates).toEqual(['0.8'])
    await expect(s.tempoDisplay).toHaveText(tempoText(80, 96))

    // 各部分のテンポに同じ割合を掛けた時刻に鳴る
    const record = await requireRecord(page)
    const errors = noteTimeErrorsAt(record, 0.8)
    expect(errors).toHaveLength(scoreOf(record).notes.length)
    expectWithin(errors, NOTE_TIME_TOLERANCE_SEC / 0.8)
  })
})

test.describe('設定画面（基準テンポ）', () => {
  test('「その他の設定」で設定画面が開き，楽譜の基準テンポが表示される', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const s = settingsParts(page)
    await expect(s.dialog).toBeHidden()
    await s.openSettingsButton.click()
    await expect(s.dialog).toBeVisible()
    await expect(s.dialog.getByRole('heading', { name: '設定', exact: true })).toBeVisible()
    await expect(s.baseBpmValue).toHaveText(/\b100\b/)
    await expect(s.baseBpmSetting).toHaveAttribute('data-base-bpm', '100')
    await expect(s.baseBpmSetting).not.toHaveAttribute('data-base-bpm-override', /.*/)
    await expect(parts.mode).not.toHaveAttribute('data-base-bpm-override', /.*/)
  })

  test('−10・−1・＋1・＋10 で基準テンポが変わり，再生パネルの表示に反映される', async ({
    page,
  }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const s = settingsParts(page)
    await s.openSettingsButton.click()
    const steps: [-10 | -1 | 1 | 10, number][] = [
      [10, 110],
      [-1, 109],
      [1, 110],
      [-10, 100],
      [-10, 90],
    ]
    for (const [step, expected] of steps) {
      await s.baseBpmButton(step).click()
      await expect(s.baseBpmSetting).toHaveAttribute('data-base-bpm', String(expected))
      await expect(s.baseBpmValue).toHaveText(new RegExp(`\\b${expected}\\b`))
    }
    await expect(parts.mode).toHaveAttribute('data-base-bpm-override', '90')
    await expect(s.tempoDisplay).toHaveText(tempoText(100, 90))
    // 割合と組み合わせると，基準テンポ × 割合になる（90 × 50% = 45）
    await s.closeButton.click()
    await slowDown(s, 10)
    await expect(s.tempoDisplay).toHaveText(tempoText(50, 45))
  })

  test('基準テンポは ♩= 20 より下げられず，♩= 300 より上げられない', async ({ page }) => {
    await openPractice(page, 'basic-two-hands.musicxml')
    const s = settingsParts(page)
    await s.openSettingsButton.click()
    // 100 → 20（−10 を 8 回）．それ以上押しても 20 のまま
    for (let i = 0; i < 9; i++) {
      if (await s.baseBpmButton(-10).isDisabled()) break
      await s.baseBpmButton(-10).click()
    }
    await expect(s.baseBpmSetting).toHaveAttribute('data-base-bpm', '20')
    if (await s.baseBpmButton(-1).isEnabled()) await s.baseBpmButton(-1).click()
    await expect(s.baseBpmSetting).toHaveAttribute('data-base-bpm', '20')
    // 20 → 300（＋10 を 28 回）．それ以上押しても 300 のまま
    for (let i = 0; i < 29; i++) {
      if (await s.baseBpmButton(10).isDisabled()) break
      await s.baseBpmButton(10).click()
    }
    await expect(s.baseBpmSetting).toHaveAttribute('data-base-bpm', '300')
    if (await s.baseBpmButton(1).isEnabled()) await s.baseBpmButton(1).click()
    await expect(s.baseBpmSetting).toHaveAttribute('data-base-bpm', '300')
  })

  test('「楽譜のとおりに戻す」で，基準テンポが楽譜のテンポに戻る', async ({ page }) => {
    const parts = await openPractice(page, 'basic-two-hands.musicxml')
    const s = settingsParts(page)
    await s.openSettingsButton.click()
    await s.baseBpmButton(10).click()
    await expect(parts.mode).toHaveAttribute('data-base-bpm-override', '110')

    await s.resetBaseBpmButton.click()
    await expect(s.baseBpmSetting).toHaveAttribute('data-base-bpm', '100')
    await expect(s.baseBpmSetting).not.toHaveAttribute('data-base-bpm-override', /.*/)
    await expect(parts.mode).not.toHaveAttribute('data-base-bpm-override', /.*/)
    await expect(s.tempoDisplay).toHaveText(tempoText(100, 100))
  })

  test('基準テンポを楽譜の 2 倍にして再生すると，音の間隔が半分になる', async ({ page }) => {
    // テンポの書かれていない楽譜（♩= 120）を ♩= 240 にする
    const parts = await openWithoutCountIn(page, 'no-tempo.musicxml')
    const s = settingsParts(page)
    await s.openSettingsButton.click()
    for (let i = 0; i < 12; i++) await s.baseBpmButton(10).click()
    await expect(parts.mode).toHaveAttribute('data-base-bpm-override', '240')
    await s.closeButton.click()
    await expect(s.tempoDisplay).toHaveText(tempoText(100, 240))
    await play(parts)
    await waitUntilStopped(parts, END_TIMEOUT_MS)

    const record = await requireRecord(page)
    const errors = noteTimeErrorsAt(record, 2)
    expect(errors).toHaveLength(scoreOf(record).notes.length)
    expectWithin(errors, NOTE_TIME_TOLERANCE_SEC)
  })

  test('基準テンポを変えると，途中のテンポの変化にも同じ比が掛かる', async ({ page }) => {
    // 120 → 100 → 80 → 60 の楽譜で基準テンポを 60 にすると，60 → 50 → 40 → 30
    const parts = await openWithoutCountIn(page, 'time-and-tempo-change.musicxml')
    const s = settingsParts(page)
    await s.openSettingsButton.click()
    for (let i = 0; i < 6; i++) await s.baseBpmButton(-10).click()
    await expect(parts.mode).toHaveAttribute('data-base-bpm-override', '60')
    await s.closeButton.click()
    await expect(s.tempoDisplay).toHaveText(tempoText(100, 60))
    await play(parts)
    // 1 小節目（4 拍・♩= 60）と 2 小節目の前半を過ぎたら，表示は 100 × 0.5 = 50
    await expect(parts.mode).toHaveAttribute('data-displayed-bpm', '50', { timeout: 30_000 })
    await parts.stopButton.click()

    const record = await requireRecord(page)
    const errors = noteTimeErrorsAt(record, 0.5)
    expect(errors.length).toBeGreaterThan(0)
    expectWithin(errors, NOTE_TIME_TOLERANCE_SEC / 0.5)
  })

  test('設定画面は「閉じる」で閉じる', async ({ page }) => {
    await openPractice(page, 'no-tempo.musicxml')
    const s = settingsParts(page)
    await s.openSettingsButton.click()
    await expect(s.dialog).toBeVisible()
    await s.closeButton.click()
    await expect(s.dialog).toBeHidden()
  })

  test('設定画面は Esc で閉じる', async ({ page }) => {
    await openPractice(page, 'no-tempo.musicxml')
    const s = settingsParts(page)
    await s.openSettingsButton.click()
    await expect(s.dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(s.dialog).toBeHidden()
  })
})
