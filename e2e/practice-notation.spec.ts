import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { chooseMusicXml, fixturePath } from './helpers/notation.ts'
import type { InlineFile } from './helpers/notation.ts'
import { renderCountOf, settingsParts } from './helpers/practice.ts'

// 練習モードの楽譜の表示（SPEC_01「練習モード > 楽譜の表示」「繰り返し記号」，
// SPEC_02「楽譜表示（練習モード）」「エラーの扱い」）を確かめる．
// 宙で終わるグリッサンドの波線（SPEC_01「楽譜の表示」のグリッサンドの線）もここで確かめる．
// 再生パネルとカーソル（ステップ 5）や，画面の細かい配置には依存しない．
// 楽譜は src/test-fixtures/ の自作のもの（scripts/generate-test-musicxml.py で生成）を使う．

/** 練習モードの各部品 */
function practice(page: Page): { mode: Locator; viewer: Locator } {
  const mode = page.getByTestId('practice-mode')
  return { mode, viewer: page.getByTestId('notation-viewer') }
}

/** テスト用の楽譜を開き，読み込み終わるまで待つ */
async function openAndWaitLoaded(page: Page, fileName: string): Promise<void> {
  await chooseMusicXml(page, fixturePath(fileName))
  await expect(practice(page).mode).toHaveAttribute('data-status', 'loaded')
}

/** 楽譜画面（戻るボタンと曲名のある画面）にいることを確かめる */
async function expectScoreScreen(page: Page, title: string): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '戻る' })).toBeVisible()
}

/** 楽譜の表示部品の大きさとスクロールの量 */
async function scrollMetrics(viewer: Locator): Promise<{
  scrollHeight: number
  clientHeight: number
  scrollWidth: number
  clientWidth: number
}> {
  return viewer.evaluate((element) => ({
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }))
}

/** 楽譜の SVG の横幅（CSS ピクセル） */
async function svgWidthOf(viewer: Locator): Promise<number> {
  const box = await viewer.locator('svg').first().boundingBox()
  if (box === null) throw new Error('楽譜の SVG が表示されていません')
  return box.width
}

/** 壊れた MusicXML（閉じていないタグ） */
const BROKEN_XML: InlineFile = {
  name: 'broken-score.musicxml',
  content:
    '<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0"><part-list><score-part id="P1"',
}

/** 形は正しいが小節が 1 つも無い MusicXML */
const NO_MEASURES_XML: InlineFile = {
  name: 'no-measures.musicxml',
  content:
    '<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0">' +
    '<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>' +
    '<part id="P1"></part></score-partwise>\n',
}

test.beforeEach(async ({ page }) => {
  await page.goto('./')
})

test.describe('楽譜を開く', () => {
  test('MusicXML を開くと，練習モードに SVG の楽譜が描かれる', async ({ page }) => {
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    await expect(practice(page).viewer.locator('svg').first()).toBeVisible()
  })

  test('描かれた楽譜には，楽譜の音符の数（17）だけ符頭がある', async ({ page }) => {
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    await expect(practice(page).viewer.locator('.vf-notehead')).toHaveCount(17)
  })

  test('読み込み終わると，読み込み中の文言は消える', async ({ page }) => {
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    await expect(page.getByText('楽譜を読み込んでいます…')).toHaveCount(0)
  })

  test('読み込み終わると，再生順の小節・カーソルの位置・音の数が出る', async ({ page }) => {
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    const { mode } = practice(page)
    await expect(mode).toHaveAttribute('data-measure-order', '0,1,2,3')
    await expect(mode).toHaveAttribute('data-measure-count', '4')
    await expect(mode).toHaveAttribute('data-step-count', '11')
    await expect(mode).toHaveAttribute('data-note-count', '17')
  })

  test('圧縮形式（.mxl）も開け，同じ内容の .musicxml と同じ楽譜が描かれる', async ({ page }) => {
    await openAndWaitLoaded(page, 'basic-two-hands.mxl')
    const { mode, viewer } = practice(page)
    await expect(viewer.locator('.vf-notehead')).toHaveCount(17)
    await expect(mode).toHaveAttribute('data-measure-order', '0,1,2,3')
    await expect(mode).toHaveAttribute('data-note-count', '17')
  })

  test('開いた楽譜画面の曲名は，拡張子を除いたファイル名になる', async ({ page }) => {
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    await expectScoreScreen(page, 'basic-two-hands')
  })
})

test.describe('繰り返し記号', () => {
  test('リピートと 1 番・2 番かっこのある楽譜は，繰り返しを展開した順の小節になる', async ({
    page,
  }) => {
    await openAndWaitLoaded(page, 'repeat-with-volta.musicxml')
    const { mode } = practice(page)
    await expect(mode).toHaveAttribute('data-measure-order', '0,1,2,3,1,2,4,5')
    await expect(mode).toHaveAttribute('data-measure-count', '8')
    await expect(mode).toHaveAttribute('data-step-count', '10')
    await expect(mode).toHaveAttribute('data-note-count', '18')
  })

  test('繰り返しのある楽譜でも，楽譜は楽譜上の小節の数だけ描かれる（符頭は 2 度描かれない）', async ({
    page,
  }) => {
    await openAndWaitLoaded(page, 'repeat-with-volta.musicxml')
    // 右手 7 個（m1 だけ 2 個）＋ 左手 6 個
    await expect(practice(page).viewer.locator('.vf-notehead')).toHaveCount(13)
  })
})

test.describe('長い楽譜', () => {
  test('長い楽譜は縦に長く描かれ，縦にスクロールできる', async ({ page }) => {
    await openAndWaitLoaded(page, 'long-score.musicxml')
    const { viewer } = practice(page)
    const metrics = await scrollMetrics(viewer)
    expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight * 2)
    await viewer.evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    expect(await viewer.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  })

  test('長い楽譜でも，横にははみ出さない', async ({ page }) => {
    await openAndWaitLoaded(page, 'long-score.musicxml')
    const metrics = await scrollMetrics(practice(page).viewer)
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
  })

  test('長い楽譜でも，ページの区切りなく 1 枚の SVG に描かれる', async ({ page }) => {
    await openAndWaitLoaded(page, 'long-score.musicxml')
    await expect(practice(page).viewer.locator('svg')).toHaveCount(1)
  })

  test('長い楽譜の再生用データも取り出され，120 小節が楽譜の順に並ぶ', async ({ page }) => {
    await openAndWaitLoaded(page, 'long-score.musicxml')
    const order = Array.from({ length: 120 }, (_, index) => index).join(',')
    await expect(practice(page).mode).toHaveAttribute('data-measure-order', order)
  })
})

test.describe('画面の幅・向きの変化', () => {
  test('楽譜の横幅は，表示部品の幅に収まる', async ({ page }) => {
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    const { viewer } = practice(page)
    const metrics = await scrollMetrics(viewer)
    expect(await svgWidthOf(viewer)).toBeLessThanOrEqual(metrics.clientWidth + 1)
  })

  test('端末を横向きにすると，楽譜が描き直される', async ({ page }) => {
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    const { viewer } = practice(page)
    const before = await renderCountOf(viewer)
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect.poll(() => renderCountOf(viewer)).toBeGreaterThan(before)
  })

  test('端末を横向きにすると，楽譜の横幅が新しい幅に合わせて広がる', async ({ page }) => {
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    const { viewer } = practice(page)
    const before = await svgWidthOf(viewer)
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect.poll(() => svgWidthOf(viewer)).toBeGreaterThan(before + 200)
    const metrics = await scrollMetrics(viewer)
    expect(await svgWidthOf(viewer)).toBeLessThanOrEqual(metrics.clientWidth + 1)
  })

  test('横向きから縦向きに戻すと，楽譜が描き直されて横にはみ出さない', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    const { viewer } = practice(page)
    const before = await renderCountOf(viewer)
    await page.setViewportSize({ width: 800, height: 1280 })
    await expect.poll(() => renderCountOf(viewer)).toBeGreaterThan(before)
    await expect
      .poll(async () => {
        const metrics = await scrollMetrics(viewer)
        return metrics.scrollWidth <= metrics.clientWidth
      })
      .toBe(true)
  })

  test('描き直した後も，読み込んだ状態と再生用データの概要は変わらない', async ({ page }) => {
    await openAndWaitLoaded(page, 'repeat-with-volta.musicxml')
    const { mode, viewer } = practice(page)
    const before = await renderCountOf(viewer)
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect.poll(() => renderCountOf(viewer)).toBeGreaterThan(before)
    await expect(mode).toHaveAttribute('data-status', 'loaded')
    await expect(mode).toHaveAttribute('data-measure-order', '0,1,2,3,1,2,4,5')
  })
})

/** 宙で終わるグリッサンドの波線（OSMD の SVG に描き足した path） */
const FLOATING_GLISSANDO = 'svg path.notation-floating-glissando'

/** 画面上の点（CSS ピクセル） */
interface ScreenPoint {
  x: number
  y: number
}

/** 波線の両端（画面上の点．描き始めと描き終わり） */
interface LineEnds {
  start: ScreenPoint
  end: ScreenPoint
}

/** 符頭（休符を含む）の画面上の位置 */
interface HeadBox {
  left: number
  right: number
  centerY: number
}

/** 描かれた宙で終わるグリッサンドの波線の両端（描かれた順） */
async function floatingLinesOf(viewer: Locator): Promise<LineEnds[]> {
  return viewer.locator(FLOATING_GLISSANDO).evaluateAll((paths) =>
    paths.map((element) => {
      // path の座標は SVG の座標なので，画面上の点に直す
      const path = element as SVGPathElement
      const matrix = path.getScreenCTM()
      if (matrix === null) throw new Error('波線が画面に置かれていません')
      const toScreen = (length: number) => {
        const point = path.getPointAtLength(length).matrixTransform(matrix)
        return { x: point.x, y: point.y }
      }
      return { start: toScreen(0), end: toScreen(path.getTotalLength()) }
    }),
  )
}

/** 上の段（右手）の符頭（休符を含む）の位置．OSMD は上の段から，小節の順に描く */
async function upperHeadsOf(viewer: Locator, count: number): Promise<HeadBox[]> {
  const heads = await viewer.locator('.vf-notehead').evaluateAll((elements) =>
    elements.map((element) => {
      const box = element.getBoundingClientRect()
      return { left: box.left, right: box.right, centerY: box.top + box.height / 2 }
    }),
  )
  return heads.slice(0, count)
}

test.describe('宙で終わるグリッサンドの線', () => {
  /**
   * glissando-octave-shift.musicxml の上の段の符頭の並び:
   * 1 小節目 E7（15ma．書かれた E5）・休符，2 小節目 C6（8va．書かれた C5）・休符，3 小節目 G4，4 小節目 C5
   */
  const HEAD = { m1Note: 0, m1Rest: 1, m2Note: 2, m2Rest: 3, m3Note: 4, m4Note: 5 } as const

  /** 高さを比べる許容の幅（五線の間隔に対する割合） */
  const HEIGHT_TOLERANCE_SPACES = 0.2

  /** オクターブ記号の楽譜を開き，波線と上の段の符頭と五線の間隔（px）を取り出す */
  async function octaveShiftLines(page: Page): Promise<{
    lines: LineEnds[]
    heads: HeadBox[]
    staffSpacePx: number
  }> {
    await openAndWaitLoaded(page, 'glissando-octave-shift.musicxml')
    const { viewer } = practice(page)
    await expect(viewer.locator(FLOATING_GLISSANDO)).toHaveCount(3)
    const heads = await upperHeadsOf(viewer, 6)
    const g4 = heads[HEAD.m3Note]
    const c5 = heads[HEAD.m4Note]
    if (g4 === undefined || c5 === undefined) throw new Error('符頭が足りません')
    // G4 と C5 は記号の無い所の音で，3 段（五線の間隔の 1.5 倍）離れて描かれる
    const staffSpacePx = (g4.centerY - c5.centerY) / 1.5
    return { lines: await floatingLinesOf(viewer), heads, staffSpacePx }
  }

  /** 線 index の両端 */
  function lineAt(lines: readonly LineEnds[], index: number): LineEnds {
    const line = lines[index]
    if (line === undefined) throw new Error(`${index} 本目の波線がありません`)
    return line
  }

  /** 符頭 index */
  function headAt(heads: readonly HeadBox[], index: number): HeadBox {
    const head = heads[index]
    if (head === undefined) throw new Error(`${index} 個目の符頭がありません`)
    return head
  }

  test('宙で終わるグリッサンドの数だけ波線が描かれる（終わりの音があるものには描き足さない）', async ({
    page,
  }) => {
    // glissando.musicxml は，宙で終わるもの 1 つ（2 小節目）と，終わりの音があるもの・組にならない start を含む
    await openAndWaitLoaded(page, 'glissando.musicxml')
    await expect(practice(page).viewer.locator(FLOATING_GLISSANDO)).toHaveCount(1)
  })

  test('宙で終わる下行（C6 → C5）の波線は，始まりの音符の右から下へ向かう', async ({ page }) => {
    await openAndWaitLoaded(page, 'glissando.musicxml')
    const [line] = await floatingLinesOf(practice(page).viewer)
    expect(line === undefined ? null : line.end.y > line.start.y && line.end.x > line.start.x).toBe(
      true,
    )
  })

  test('波線は，始まりの音符の右から，音符と同じ高さで描き始める', async ({ page }) => {
    const { lines, heads, staffSpacePx } = await octaveShiftLines(page)
    const pairs = [
      [0, HEAD.m1Note],
      [1, HEAD.m2Note],
      [2, HEAD.m3Note],
    ] as const
    for (const [lineIndex, headIndex] of pairs) {
      const { start } = lineAt(lines, lineIndex)
      const head = headAt(heads, headIndex)
      expect(start.x).toBeGreaterThan(head.right - 1)
      expect(Math.abs(start.y - head.centerY)).toBeLessThan(staffSpacePx * HEIGHT_TOLERANCE_SPACES)
    }
  })

  test('15ma の中の始まりの音符は，書かれた高さ（E7 は E5．G4 の 2.5 間上）に描かれる', async ({
    page,
  }) => {
    // 下の「終わりの高さ」のテストの前提（OSMD が 15ma の区間をずらして描いていること）を確かめる
    const { heads, staffSpacePx } = await octaveShiftLines(page)
    const offset = headAt(heads, HEAD.m3Note).centerY - headAt(heads, HEAD.m1Note).centerY
    expect(offset / staffSpacePx).toBeCloseTo(2.5, 0)
  })

  test('15ma の中の E7 → D6 は，書かれた E5 から D4（G4 の 1.5 間下）へ向かって描く', async ({
    page,
  }) => {
    const { lines, heads, staffSpacePx } = await octaveShiftLines(page)
    const d4 = headAt(heads, HEAD.m3Note).centerY + 1.5 * staffSpacePx
    expect(Math.abs(lineAt(lines, 0).end.y - d4)).toBeLessThan(
      staffSpacePx * HEIGHT_TOLERANCE_SPACES,
    )
  })

  test('8va の中の C6 → Bb6 は，書かれた C5 から B5（変化記号は位置を変えない．C5 の 3 段上）へ向かって描く', async ({
    page,
  }) => {
    const { lines, heads, staffSpacePx } = await octaveShiftLines(page)
    const b5 = headAt(heads, HEAD.m4Note).centerY - 3 * staffSpacePx
    expect(Math.abs(lineAt(lines, 1).end.y - b5)).toBeLessThan(
      staffSpacePx * HEIGHT_TOLERANCE_SPACES,
    )
  })

  test('記号の無い所の G4 → C4 は，C4（G4 の 2 間下）へ向かって描く', async ({ page }) => {
    const { lines, heads, staffSpacePx } = await octaveShiftLines(page)
    const c4 = headAt(heads, HEAD.m3Note).centerY + 2 * staffSpacePx
    expect(Math.abs(lineAt(lines, 2).end.y - c4)).toBeLessThan(
      staffSpacePx * HEIGHT_TOLERANCE_SPACES,
    )
  })

  test('線の右端は，同じ段で次に置かれた休符の手前', async ({ page }) => {
    const { lines, heads } = await octaveShiftLines(page)
    expect([
      lineAt(lines, 0).end.x < headAt(heads, HEAD.m1Rest).left,
      lineAt(lines, 1).end.x < headAt(heads, HEAD.m2Rest).left,
    ]).toEqual([true, true])
  })

  test('線の右端は，次の音符に付いた臨時記号（♯・♭・♮）の左の端より手前', async ({ page }) => {
    // glissando-accidental.musicxml の上の段の臨時記号の並び（描かれた順）:
    // 1 小節目 F#5 の ♯，2 小節目 Bb4 の ♭，3 小節目 F#5 の ♯・F5 の ♮．
    // 波線は 1〜3 小節目に 1 本ずつで，次の音符はそれぞれ F#5・Bb4・F5
    await openAndWaitLoaded(page, 'glissando-accidental.musicxml')
    const { viewer } = practice(page)
    await expect(viewer.locator(FLOATING_GLISSANDO)).toHaveCount(3)
    const lines = await floatingLinesOf(viewer)
    const accidentalLefts = await viewer
      .locator('.vf-stavenote .vf-modifiers')
      .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().left))
    const nextAccidentalLefts = [accidentalLefts[0], accidentalLefts[1], accidentalLefts[3]]
    expect(
      lines.map((line, index) => {
        const accidentalLeft = nextAccidentalLefts[index]
        return accidentalLeft !== undefined && line.end.x < accidentalLeft
      }),
    ).toEqual([true, true, true])
  })

  test('小節の最後の音符からの線の右端は，次の小節の音符より手前', async ({ page }) => {
    const { lines, heads } = await octaveShiftLines(page)
    expect(lineAt(lines, 2).end.x).toBeLessThan(headAt(heads, HEAD.m4Note).left)
  })

  test('線は，少なくとも五線の間隔の 1.5 倍の長さがある', async ({ page }) => {
    const { lines, staffSpacePx } = await octaveShiftLines(page)
    const widths = lines.map((line) => line.end.x - line.start.x)
    expect(widths.every((width) => width >= staffSpacePx * 1.5 - 1)).toBe(true)
  })

  test('画面の幅が変わって描き直しても，波線は消えず，重ねて増えもしない', async ({ page }) => {
    await openAndWaitLoaded(page, 'glissando-octave-shift.musicxml')
    const { viewer } = practice(page)
    await expect(viewer.locator(FLOATING_GLISSANDO)).toHaveCount(3)
    const before = await renderCountOf(viewer)
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect.poll(() => renderCountOf(viewer)).toBeGreaterThan(before)
    await expect(viewer.locator(FLOATING_GLISSANDO)).toHaveCount(3)
  })

  test('楽譜の大きさを「大」に変えても波線が描かれ，大きさに合わせて長くなる', async ({ page }) => {
    await openAndWaitLoaded(page, 'glissando-octave-shift.musicxml')
    const { viewer } = practice(page)
    const [beforeLine] = await floatingLinesOf(viewer)
    const before = await renderCountOf(viewer)
    const s = settingsParts(page)
    await s.openSettingsButton.click()
    const button = s.dialog.getByRole('button', { name: '楽譜の大きさ 大', exact: true })
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await s.closeButton.click()
    await expect.poll(() => renderCountOf(viewer)).toBeGreaterThan(before)
    await expect(viewer.locator(FLOATING_GLISSANDO)).toHaveCount(3)
    const [afterLine] = await floatingLinesOf(viewer)
    const heightOf = (line: LineEnds | undefined) =>
      line === undefined ? Number.NaN : line.end.y - line.start.y
    // 1 小節目の線の上下の幅（E5 → D4 の 4 間分）が，「中」の 1.25 倍になる
    expect(heightOf(afterLine) / heightOf(beforeLine)).toBeCloseTo(1.25, 1)
  })
})

test.describe('読み込めない MusicXML', () => {
  test('壊れた XML を開くと，ファイル名を含むメッセージが出る', async ({ page }) => {
    await chooseMusicXml(page, BROKEN_XML)
    await expect(page.getByRole('alert')).toContainText('broken-score.musicxml')
  })

  test('壊れた XML を開くと，読み込みの状態が失敗になる', async ({ page }) => {
    await chooseMusicXml(page, BROKEN_XML)
    await expect(practice(page).mode).toHaveAttribute('data-status', 'failed')
  })

  test('壊れた XML を開いても，楽譜画面にとどまり戻るボタンでホーム画面へ戻れる', async ({
    page,
  }) => {
    await chooseMusicXml(page, BROKEN_XML)
    await expect(page.getByRole('alert')).toBeVisible()
    await expectScoreScreen(page, 'broken-score')
    await page.getByRole('button', { name: '戻る' }).click()
    await expect(page.getByTestId('home-screen')).toBeVisible()
    await expect(page.getByRole('button', { name: '楽譜を追加', exact: true })).toBeVisible()
  })

  test('壊れた XML のメッセージには，英語の例外の文面をそのまま出さない', async ({ page }) => {
    await chooseMusicXml(page, BROKEN_XML)
    const alert = page.getByRole('alert')
    await expect(alert).toBeVisible()
    await expect(alert).not.toContainText(/Error|exception|undefined|null/i)
  })

  test('小節の無い MusicXML を開くと，ファイル名を含むメッセージが出て楽譜画面にとどまる', async ({
    page,
  }) => {
    await chooseMusicXml(page, NO_MEASURES_XML)
    await expect(page.getByRole('alert')).toContainText('no-measures.musicxml')
    await expect(practice(page).mode).toHaveAttribute('data-status', 'failed')
    await expectScoreScreen(page, 'no-measures')
  })

  test('読み込めなかった後に戻って正しい楽譜を開くと，楽譜が描かれる', async ({ page }) => {
    await chooseMusicXml(page, BROKEN_XML)
    await expect(page.getByRole('alert')).toBeVisible()
    await page.getByRole('button', { name: '戻る' }).click()
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(practice(page).viewer.locator('.vf-notehead')).toHaveCount(17)
  })
})

test.describe('通信', () => {
  test('楽譜を開いて描き直している間に，localhost 以外への通信が起きない', async ({ page }) => {
    const externalRequests: string[] = []
    page.on('request', (request) => {
      const url = new URL(request.url())
      const isNetwork = ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)
      const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      if (isNetwork && !isLocal) externalRequests.push(request.url())
    })
    await openAndWaitLoaded(page, 'basic-two-hands.musicxml')
    const viewer = practice(page).viewer
    const before = await renderCountOf(viewer)
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect.poll(() => renderCountOf(viewer)).toBeGreaterThan(before)
    expect(externalRequests).toEqual([])
  })
})
