import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { chooseMusicXml, fixturePath, waitForNotation } from './helpers/notation.ts'
import type { InlineFile } from './helpers/notation.ts'
import { measureBoxesOf, renderCountOf, settingsParts, waitForRedraw } from './helpers/practice.ts'
import { boxOf } from './helpers/touch.ts'

// 練習モードの楽譜の表示（SPEC_01「練習モード > 楽譜の表示」「繰り返し記号」，
// SPEC_02「楽譜表示（練習モード）」「エラーの扱い」）を確かめる．
// グリッサンドの波線（SPEC_01「楽譜の表示」のグリッサンドの線．宙で終わるものと，終わりの音がある line-type="wavy" のもの）もここで確かめる．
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
  await waitForNotation(practice(page).mode)
}

/** 読み込めない楽譜を開き，読み込みに失敗するまで待つ */
async function openAndWaitFailed(page: Page, file: InlineFile): Promise<void> {
  await chooseMusicXml(page, file)
  await waitForNotation(practice(page).mode, 'failed')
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

/**
 * 楽譜の SVG の横幅（CSS ピクセル）．
 * 描き直しの途中は SVG が一瞬無くなるので，測り直しをする boxOf で測る（expect.poll は，中で投げた例外をやり直さない）
 */
async function svgWidthOf(viewer: Locator): Promise<number> {
  return (await boxOf(viewer.locator('svg').first())).width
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

// OSMD が自動でまとめる場合（<multiple-rest> なし）と，楽譜の指定でまとめる場合（あり）は OSMD の別の設定で決まるため，両方を確かめる
test.describe('全部の段が休みの小節が続く楽譜', () => {
  for (const fileName of [
    'consecutive-rests.musicxml',
    'consecutive-rests-multiple-rest.musicxml',
  ]) {
    test(`${fileName}: 長休符にまとめず，すべての小節が 1 つずつ描かれる`, async ({ page }) => {
      await openAndWaitLoaded(page, fileName)
      await expect(practice(page).mode).toHaveAttribute('data-measure-count', '5')
      const boxes = await measureBoxesOf(page)
      expect(boxes.map((b) => b.sourceIndex)).toEqual([0, 1, 2, 3, 4])
      for (const box of boxes) {
        expect(box.widthPx, `小節 ${box.sourceIndex} の幅`).toBeGreaterThan(0)
      }
    })

    test(`${fileName}: 休みの小節（3 つ）の両方の段に，全休符が 1 つずつ描かれる`, async ({
      page,
    }) => {
      await openAndWaitLoaded(page, fileName)
      // 音符 6 つ（右手 2 + 2，左手 1 + 1）と，全休符 6 つ（3 小節 × 2 段）
      await expect(practice(page).viewer.locator('.vf-stavenote')).toHaveCount(12)
    })
  }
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
    await waitForRedraw(viewer, before)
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
    await waitForRedraw(viewer, before)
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
    await waitForRedraw(viewer, before)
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
    await waitForRedraw(viewer, before)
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
    await waitForRedraw(viewer, before)
    await expect(viewer.locator(FLOATING_GLISSANDO)).toHaveCount(3)
    const [afterLine] = await floatingLinesOf(viewer)
    const heightOf = (line: LineEnds | undefined) =>
      line === undefined ? Number.NaN : line.end.y - line.start.y
    // 1 小節目の線の上下の幅（E5 → D4 の 4 間分）が，「中」の 1.25 倍になる
    expect(heightOf(afterLine) / heightOf(beforeLine)).toBeCloseTo(1.25, 1)
  })
})

/** 終わりの音がある波線のグリッサンド（OSMD の直線から描き替えた path） */
const WAVY_GLISSANDO = 'svg path.notation-wavy-glissando'

/** OSMD が描いたグリッサンドの直線 */
const STRAIGHT_GLISSANDO = 'svg g.vf-glissando g.vf-line'

/** 描き替えた波線の両端と，両端を結ぶ直線からの最も大きな離れ（CSS ピクセル）．描かれた順 */
async function wavyLinesOf(viewer: Locator): Promise<(LineEnds & { maxOffset: number })[]> {
  return viewer.locator(WAVY_GLISSANDO).evaluateAll((paths) =>
    paths.map((element) => {
      const path = element as SVGPathElement
      const matrix = path.getScreenCTM()
      if (matrix === null) throw new Error('波線が画面に置かれていません')
      const toScreen = (length: number) => {
        const point = path.getPointAtLength(length).matrixTransform(matrix)
        return { x: point.x, y: point.y }
      }
      const total = path.getTotalLength()
      const start = toScreen(0)
      const end = toScreen(total)
      const chord = Math.hypot(end.x - start.x, end.y - start.y)
      let maxOffset = 0
      for (let index = 1; index < 50; index += 1) {
        const point = toScreen((total * index) / 50)
        // 両端を結ぶ直線からの距離
        const offset =
          chord === 0
            ? 0
            : Math.abs(
                (end.x - start.x) * (start.y - point.y) - (start.x - point.x) * (end.y - start.y),
              ) / chord
        maxOffset = Math.max(maxOffset, offset)
      }
      return { start, end, maxOffset }
    }),
  )
}

/** OSMD が描いたグリッサンドの直線の左右の端（画面上の x．描かれた順） */
async function straightLinesOf(viewer: Locator): Promise<{ left: number; right: number }[]> {
  return viewer.locator(STRAIGHT_GLISSANDO).evaluateAll((elements) =>
    elements.map((element) => {
      const box = element.getBoundingClientRect()
      return { left: box.left, right: box.right }
    }),
  )
}

test.describe('終わりの音がある波線のグリッサンドの線', () => {
  /** 波線と見なす，両端を結ぶ直線からの離れの下限（CSS ピクセル） */
  const MIN_WAVE_OFFSET_PX = 1

  /** 高さを比べる許容の幅（CSS ピクセル） */
  const HEIGHT_TOLERANCE_PX = 3

  /** 線 index の両端 */
  function lineAt<T>(lines: readonly T[], index: number): T {
    const line = lines[index]
    if (line === undefined) throw new Error(`${index} 本目の線がありません`)
    return line
  }

  /** 符頭 index */
  function headAt(heads: readonly HeadBox[], index: number): HeadBox {
    const head = heads[index]
    if (head === undefined) throw new Error(`${index} 個目の符頭がありません`)
    return head
  }

  test.describe('同じ段の中のもの（glissando.musicxml．すべて line-type="wavy"）', () => {
    /**
     * glissando.musicxml の上の段の符頭（休符を含む）の並び:
     * 1 小節目 C4・C5（C4 → C5），2 小節目 C6・休符（宙で終わる），
     * 3 小節目 C4・G4・C4（C4 → G4 → C4．G4 が終わりと始まりを兼ねる），4 小節目 G4・A4（組にならない start）
     */
    const HEAD = { m1C4: 0, m1C5: 1, m3C4: 4, m3G4: 5, m3LastC4: 6 } as const

    /** 楽譜を開き，波線（左端の x の順）と上の段の符頭を取り出す */
    async function glissandoLines(page: Page): Promise<{
      lines: (LineEnds & { maxOffset: number })[]
      heads: HeadBox[]
    }> {
      await openAndWaitLoaded(page, 'glissando.musicxml')
      const { viewer } = practice(page)
      await expect(viewer.locator(WAVY_GLISSANDO)).toHaveCount(3)
      const lines = (await wavyLinesOf(viewer)).sort((a, b) => a.start.x - b.start.x)
      return { lines, heads: await upperHeadsOf(viewer, 9) }
    }

    test('組になる波線のグリッサンドの数（終わりと始まりを兼ねる音符の前後を 2 本と数えて 3 本）だけ波線が描かれる', async ({
      page,
    }) => {
      await openAndWaitLoaded(page, 'glissando.musicxml')
      await expect(practice(page).viewer.locator(WAVY_GLISSANDO)).toHaveCount(3)
    })

    test('OSMD の直線は残らない（二重に描かない）', async ({ page }) => {
      await openAndWaitLoaded(page, 'glissando.musicxml')
      const { viewer } = practice(page)
      await expect(viewer.locator(WAVY_GLISSANDO)).toHaveCount(3)
      await expect(viewer.locator(STRAIGHT_GLISSANDO)).toHaveCount(0)
    })

    test('線は直線ではなく，両端を結ぶ直線から左右に振れる波線になる', async ({ page }) => {
      const { lines } = await glissandoLines(page)
      expect(lines.map((line) => line.maxOffset > MIN_WAVE_OFFSET_PX)).toEqual([true, true, true])
    })

    test('C4 → C5 の線は，始まりの符頭の右から終わりの符頭の左までに収まる', async ({ page }) => {
      const { lines, heads } = await glissandoLines(page)
      const line = lineAt(lines, 0)
      expect([
        line.start.x >= headAt(heads, HEAD.m1C4).right - 1,
        line.end.x <= headAt(heads, HEAD.m1C5).left + 1,
      ]).toEqual([true, true])
    })

    test('C4 → C5 の線は，始まりの符頭の高さから終わりの符頭の高さへ向かう', async ({ page }) => {
      const { lines, heads } = await glissandoLines(page)
      const line = lineAt(lines, 0)
      expect([
        Math.abs(line.start.y - headAt(heads, HEAD.m1C4).centerY) < HEIGHT_TOLERANCE_PX,
        Math.abs(line.end.y - headAt(heads, HEAD.m1C5).centerY) < HEIGHT_TOLERANCE_PX,
      ]).toEqual([true, true])
    })

    test('終わりと始まりを兼ねる G4 は，前の線の終わり（左）と次の線の始まり（右）になる', async ({
      page,
    }) => {
      const { lines, heads } = await glissandoLines(page)
      const g4 = headAt(heads, HEAD.m3G4)
      const before = lineAt(lines, 1)
      const after = lineAt(lines, 2)
      expect([
        before.start.x >= headAt(heads, HEAD.m3C4).right - 1,
        before.end.x <= g4.left + 1,
        after.start.x >= g4.right - 1,
        after.end.x <= headAt(heads, HEAD.m3LastC4).left + 1,
      ]).toEqual([true, true, true, true])
    })

    test('画面の幅が変わって描き直しても，波線の数は変わらず，直線も戻らない', async ({ page }) => {
      await openAndWaitLoaded(page, 'glissando.musicxml')
      const { viewer } = practice(page)
      await expect(viewer.locator(WAVY_GLISSANDO)).toHaveCount(3)
      const before = await renderCountOf(viewer)
      await page.setViewportSize({ width: 1280, height: 800 })
      await waitForRedraw(viewer, before)
      await expect(viewer.locator(WAVY_GLISSANDO)).toHaveCount(3)
      await expect(viewer.locator(STRAIGHT_GLISSANDO)).toHaveCount(0)
    })

    test('楽譜の大きさを「大」に変えても，波線の数は変わらず，直線も戻らない', async ({ page }) => {
      await openAndWaitLoaded(page, 'glissando.musicxml')
      const { viewer } = practice(page)
      await expect(viewer.locator(WAVY_GLISSANDO)).toHaveCount(3)
      const before = await renderCountOf(viewer)
      const s = settingsParts(page)
      await s.openSettingsButton.click()
      const button = s.dialog.getByRole('button', { name: '楽譜の大きさ 大', exact: true })
      await button.click()
      await expect(button).toHaveAttribute('aria-pressed', 'true')
      await s.closeButton.click()
      await waitForRedraw(viewer, before)
      await expect(viewer.locator(WAVY_GLISSANDO)).toHaveCount(3)
      await expect(viewer.locator(STRAIGHT_GLISSANDO)).toHaveCount(0)
    })

    test('楽譜の大きさを「大」に変えた後も，波線は始まりの符頭の右から終わりの符頭の左までに収まる', async ({
      page,
    }) => {
      await openAndWaitLoaded(page, 'glissando.musicxml')
      const { viewer } = practice(page)
      const before = await renderCountOf(viewer)
      const s = settingsParts(page)
      await s.openSettingsButton.click()
      const button = s.dialog.getByRole('button', { name: '楽譜の大きさ 大', exact: true })
      await button.click()
      await expect(button).toHaveAttribute('aria-pressed', 'true')
      await s.closeButton.click()
      await waitForRedraw(viewer, before)
      await expect(viewer.locator(WAVY_GLISSANDO)).toHaveCount(3)
      const lines = (await wavyLinesOf(viewer)).sort((a, b) => a.start.x - b.start.x)
      const heads = await upperHeadsOf(viewer, 9)
      const line = lineAt(lines, 0)
      expect([
        line.start.x >= headAt(heads, HEAD.m1C4).right - 1,
        line.end.x <= headAt(heads, HEAD.m1C5).left + 1,
      ]).toEqual([true, true])
    })
  })

  test.describe('line-type ごとの線の種類（glissando-line-types.musicxml）', () => {
    /**
     * glissando-line-types.musicxml の上の段の符頭の並び（各小節 2 つ．1 つ目 → 2 つ目のグリッサンド）:
     * 1 小節目 line-type 無し，2 小節目 solid，3 小節目 wavy，4 小節目 start に無く stop が wavy，
     * 5 小節目 start が solid で stop が wavy
     */
    const HEAD_COUNT = 10

    /** 小節 measure（0 始まり）の 1 つ目・2 つ目の符頭 */
    function headsOfMeasure(heads: readonly HeadBox[], measure: number): [HeadBox, HeadBox] {
      return [headAt(heads, measure * 2), headAt(heads, measure * 2 + 1)]
    }

    /** x が小節 measure の 2 つの符頭の間にあるか */
    function isBetweenHeads(heads: readonly HeadBox[], measure: number, x: number): boolean {
      const [first, second] = headsOfMeasure(heads, measure)
      return x >= first.right - 1 && x <= second.left + 1
    }

    test('wavy のもの（3 小節目と，stop だけが wavy の 4 小節目）の 2 本だけが波線になる', async ({
      page,
    }) => {
      await openAndWaitLoaded(page, 'glissando-line-types.musicxml')
      await expect(practice(page).viewer.locator(WAVY_GLISSANDO)).toHaveCount(2)
    })

    test('line-type が無い・solid のもの（start が solid で stop が wavy のものを含む）の 3 本は直線のまま', async ({
      page,
    }) => {
      await openAndWaitLoaded(page, 'glissando-line-types.musicxml')
      await expect(practice(page).viewer.locator(STRAIGHT_GLISSANDO)).toHaveCount(3)
    })

    test('波線は 3 小節目と 4 小節目の，始まりと終わりの符頭の間に描かれる', async ({ page }) => {
      await openAndWaitLoaded(page, 'glissando-line-types.musicxml')
      const { viewer } = practice(page)
      await expect(viewer.locator(WAVY_GLISSANDO)).toHaveCount(2)
      const lines = (await wavyLinesOf(viewer)).sort((a, b) => a.start.x - b.start.x)
      const heads = await upperHeadsOf(viewer, HEAD_COUNT)
      expect(
        lines.map(
          (line, index) =>
            isBetweenHeads(heads, 2 + index, line.start.x) &&
            isBetweenHeads(heads, 2 + index, line.end.x),
        ),
      ).toEqual([true, true])
    })

    test('直線は 1・2・5 小節目の，始まりと終わりの符頭の間に残る', async ({ page }) => {
      await openAndWaitLoaded(page, 'glissando-line-types.musicxml')
      const { viewer } = practice(page)
      await expect(viewer.locator(STRAIGHT_GLISSANDO)).toHaveCount(3)
      const lines = (await straightLinesOf(viewer)).sort((a, b) => a.left - b.left)
      const heads = await upperHeadsOf(viewer, HEAD_COUNT)
      expect(
        [0, 1, 4].map((measure, index) => {
          const line = lineAt(lines, index)
          return (
            isBetweenHeads(heads, measure, line.left) && isBetweenHeads(heads, measure, line.right)
          )
        }),
      ).toEqual([true, true, true])
    })
  })

  test.describe('段をまたぐもの（glissando-across-systems.musicxml）', () => {
    /**
     * glissando-across-systems.musicxml は 16 小節で，4 小節目の最後の C5 から 5 小節目の最初の C4 へ波線のグリッサンドがある．
     * 画面の幅 800px・楽譜の大きさ「中」では，4 小節目が 1 段目の最後になる
     */
    const START_MEASURE = 3
    const END_MEASURE = 4

    /** 楽譜を開き，波線（上の段から）と始まり・終わりの符頭，4 小節目の右端（画面上の x）を取り出す */
    async function acrossLines(page: Page): Promise<{
      lines: (LineEnds & { maxOffset: number })[]
      startHead: HeadBox
      endHead: HeadBox
      startMeasureRight: number
    }> {
      await openAndWaitLoaded(page, 'glissando-across-systems.musicxml')
      const { viewer } = practice(page)
      await expect(viewer.locator(WAVY_GLISSANDO)).toHaveCount(2)
      const lines = (await wavyLinesOf(viewer)).sort((a, b) => a.start.y - b.start.y)
      // 上の段の符頭: 1 段目は 1〜4 小節目に 4 つずつ（その後に下の段の全音符 4 つ），2 段目は 5 小節目から
      const heads = await upperHeadsOf(viewer, 21)
      const boxes = await measureBoxesOf(page)
      const box = boxes.find((b) => b.sourceIndex === START_MEASURE)
      const svgBox = await viewer.locator('svg').first().boundingBox()
      if (box === undefined || svgBox === null) throw new Error('小節の位置が取れません')
      return {
        lines,
        startHead: headAt(heads, 15),
        endHead: headAt(heads, 20),
        startMeasureRight: svgBox.x + box.leftPx + box.widthPx,
      }
    }

    test('前提: 4 小節目が 1 段目の最後で，5 小節目は次の段にある', async ({ page }) => {
      await openAndWaitLoaded(page, 'glissando-across-systems.musicxml')
      const boxes = await measureBoxesOf(page)
      const start = boxes.find((b) => b.sourceIndex === START_MEASURE)
      const end = boxes.find((b) => b.sourceIndex === END_MEASURE)
      expect(start !== undefined && end !== undefined && end.topPx > start.topPx).toBe(true)
    })

    test('段ごとに 1 本ずつ，2 本の波線が描かれ，直線は残らない', async ({ page }) => {
      await openAndWaitLoaded(page, 'glissando-across-systems.musicxml')
      const { viewer } = practice(page)
      await expect(viewer.locator(WAVY_GLISSANDO)).toHaveCount(2)
      await expect(viewer.locator(STRAIGHT_GLISSANDO)).toHaveCount(0)
    })

    test('前の段の線は，始まりの符頭の右から段の右端へ向かう', async ({ page }) => {
      const { lines, startHead, startMeasureRight } = await acrossLines(page)
      const line = lineAt(lines, 0)
      expect([
        line.start.x >= startHead.right - 1,
        Math.abs(line.start.y - startHead.centerY) < HEIGHT_TOLERANCE_PX,
        Math.abs(line.end.x - startMeasureRight) < HEIGHT_TOLERANCE_PX,
      ]).toEqual([true, true, true])
    })

    test('次の段の線は，段の左端の側から終わりの符頭の左へ向かう', async ({ page }) => {
      const { lines, endHead } = await acrossLines(page)
      const line = lineAt(lines, 1)
      expect([
        line.start.x < endHead.left,
        line.end.x <= endHead.left + 1,
        Math.abs(line.end.y - endHead.centerY) < HEIGHT_TOLERANCE_PX,
      ]).toEqual([true, true, true])
    })

    test('次の段の線は，次の段の高さに描かれる', async ({ page }) => {
      const { lines, startHead, endHead } = await acrossLines(page)
      const line = lineAt(lines, 1)
      // 1 段目と 2 段目の間（五線の間隔の数倍）より，終わりの符頭に近い
      expect(Math.abs(line.start.y - endHead.centerY)).toBeLessThan(
        Math.abs(line.start.y - startHead.centerY),
      )
    })

    test('段ごとの線は，どちらも波線になる', async ({ page }) => {
      const { lines } = await acrossLines(page)
      expect(lines.map((line) => line.maxOffset > MIN_WAVE_OFFSET_PX)).toEqual([true, true])
    })
  })
})

test.describe('読み込めない MusicXML', () => {
  test('壊れた XML を開くと，ファイル名を含むメッセージが出る', async ({ page }) => {
    await openAndWaitFailed(page, BROKEN_XML)
    await expect(page.getByRole('alert')).toContainText('broken-score.musicxml')
  })

  test('壊れた XML を開くと，読み込みの状態が失敗になる', async ({ page }) => {
    await openAndWaitFailed(page, BROKEN_XML)
    await expect(practice(page).mode).toHaveAttribute('data-status', 'failed')
  })

  test('壊れた XML を開いても，楽譜画面にとどまり戻るボタンでホーム画面へ戻れる', async ({
    page,
  }) => {
    await openAndWaitFailed(page, BROKEN_XML)
    await expect(page.getByRole('alert')).toBeVisible()
    await expectScoreScreen(page, 'broken-score')
    await page.getByRole('button', { name: '戻る' }).click()
    await expect(page.getByTestId('home-screen')).toBeVisible()
    await expect(page.getByRole('button', { name: '楽譜を追加', exact: true })).toBeVisible()
  })

  test('壊れた XML のメッセージには，英語の例外の文面をそのまま出さない', async ({ page }) => {
    await openAndWaitFailed(page, BROKEN_XML)
    const alert = page.getByRole('alert')
    await expect(alert).toBeVisible()
    await expect(alert).not.toContainText(/Error|exception|undefined|null/i)
  })

  test('小節の無い MusicXML を開くと，ファイル名を含むメッセージが出て楽譜画面にとどまる', async ({
    page,
  }) => {
    await openAndWaitFailed(page, NO_MEASURES_XML)
    await expect(page.getByRole('alert')).toContainText('no-measures.musicxml')
    await expect(practice(page).mode).toHaveAttribute('data-status', 'failed')
    await expectScoreScreen(page, 'no-measures')
  })

  test('読み込めなかった後に戻って正しい楽譜を開くと，楽譜が描かれる', async ({ page }) => {
    await openAndWaitFailed(page, BROKEN_XML)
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
    await waitForRedraw(viewer, before)
    expect(externalRequests).toEqual([])
  })
})
