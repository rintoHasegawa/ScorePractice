import { test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import type { XmlLayoutBreaks } from '../src/domain/score-compare.ts'
import { covers, highlightRectsOf } from './helpers/loop.ts'
import {
  expectPointInside,
  measureBoxesOf,
  measureCenterOf,
  visibleMeasuresOf,
  waitForScrollToSettle,
} from './helpers/practice.ts'
import { expectWhilePlaying as expect } from './helpers/playback.ts'

// 開発用の比較ページ（compare.html．ENV_04「変換した楽譜を人が見比べる」）を確かめる．
// - 曲を選ぶと，左に PDF の段の画像，右に MusicXML の楽譜が出る
// - 左のスクロールで「今の段」が変わり，右の色付けとスクロールが追いかける
// - 右の楽譜は左の段と同じ小節で改行する
// - 再生・停止ができ，再生中は左右が鳴っている所を追いかける
// このテストだけは，楽譜の場所（SCORE_SAMPLES_DIR）を src/test-fixtures/compare-samples/ にした別の開発サーバーで動かす
// （playwright.config.ts の compare）．楽譜は scripts/generate-test-compare-samples.py で生成した自作のもの．

/** 見比べる楽譜（samples/ からの相対パス．作業フォルダ work/compare-systems/ と名前で対応する） */
const SCORE_PATH = 'claude/compare-systems.musicxml'

/** 左の段ごとの小節の数（scripts/generate-test-compare-samples.py の BARS_PER_SYSTEM_PATTERN を 4 回） */
const BARS_PER_SYSTEM = [2, 3, 1, 2, 2, 3, 1, 2, 2, 3, 1, 2, 2, 3, 1, 2]

/** 段ごとの小節の範囲（小節番号は 1 始まり） */
const SYSTEM_RANGES = BARS_PER_SYSTEM.reduce<{ firstBar: number; lastBar: number }[]>(
  (ranges, count) => {
    const firstBar = (ranges.at(-1)?.lastBar ?? 0) + 1
    return [...ranges, { firstBar, lastBar: firstBar + count - 1 }]
  },
  [],
)

/** 今の段に付くクラス */
const CURRENT_SYSTEM_CLASS = /compare-screen__system--current/

/** 「今の段」を決める基準の線（左のペインの見えている高さに対する，上端からの割合．CompareScreen.tsx と同じ） */
const CURRENT_SYSTEM_LINE_RATIO = 0.25

/** 基準の線を，段の上端からこれだけ下に置く（段の境目で揺れないように） */
const LINE_OFFSET_IN_SYSTEM_PX = 20

/** 同じ段とみなす，小節の上端の位置の差（px） */
const SAME_ROW_TOLERANCE_PX = 1

/** 右の楽譜を描き終える（左の段に合わせて小さくし直すことを含む）まで待つ時間（ミリ秒） */
const LAYOUT_TIMEOUT_MS = 30_000

/** 音源を読み込んで再生が始まるまで待つ時間（ミリ秒） */
const PLAYING_TIMEOUT_MS = 40_000

/** 再生中に次の段へ進むまで待つ時間（ミリ秒．テンポ 240 で 1 小節 1 秒） */
const NEXT_SYSTEM_TIMEOUT_MS = 15_000

/** 停止の後，再生位置が動かないことを見届ける時間（ミリ秒） */
const STOPPED_WAIT_MS = 1_500

/** 1 小節の再生位置の数（自作の楽譜は，どの小節も四分音符 4 つ） */
const STEPS_PER_BAR = 4

/** 比較ページの部品 */
interface CompareParts {
  pdfPane: Locator
  systems: Locator
  viewer: Locator
  playButton: Locator
  stopButton: Locator
}

function compareParts(page: Page): CompareParts {
  const pdfPane = page.getByRole('region', { name: 'PDF の段の画像' })
  return {
    pdfPane,
    systems: pdfPane.getByRole('button'),
    viewer: page.getByRole('region', { name: 'MusicXML の楽譜' }).getByTestId('notation-viewer'),
    playButton: page.getByRole('button', { name: '再生', exact: true }),
    stopButton: page.getByRole('button', { name: '停止', exact: true }),
  }
}

/** 右の楽譜の段（行）ごとの，最初の小節の通し番号（0 始まり） */
async function rowStartsOf(page: Page): Promise<number[]> {
  const boxes = (await measureBoxesOf(page)).sort((a, b) => a.sourceIndex - b.sourceIndex)
  const starts: number[] = []
  let previousTopPx: number | null = null
  for (const box of boxes) {
    if (previousTopPx === null || Math.abs(box.topPx - previousTopPx) > SAME_ROW_TOLERANCE_PX) {
      starts.push(box.sourceIndex)
    }
    previousTopPx = box.topPx
  }
  return starts
}

/** 左の段の最初の小節の通し番号（0 始まり） */
function firstSourceIndexOf(systemIndex: number): number {
  const range = SYSTEM_RANGES[systemIndex]
  if (range === undefined) throw new Error(`段 ${systemIndex} はありません`)
  return range.firstBar - 1
}

/** 比較ページを開いて曲を選び，右の楽譜が左の段に合わせて描き終わるまで待つ */
async function openCompare(page: Page): Promise<CompareParts> {
  await page.goto('compare.html')
  await page.getByLabel('MusicXML').selectOption(SCORE_PATH)
  const parts = compareParts(page)
  await expect(parts.systems).toHaveCount(SYSTEM_RANGES.length)
  await expect(parts.playButton).toBeEnabled({ timeout: LAYOUT_TIMEOUT_MS })
  await expect
    .poll(() => rowStartsOf(page), { timeout: LAYOUT_TIMEOUT_MS })
    .toEqual(SYSTEM_RANGES.map((range) => range.firstBar - 1))
  return parts
}

/** 左のペインをスクロールし，段 systemIndex が基準の線にかかるようにする */
async function scrollPdfPaneToSystem(parts: CompareParts, systemIndex: number): Promise<void> {
  await parts.pdfPane.evaluate(
    (pane, { systemIndex, lineRatio, offsetPx }) => {
      const system = pane.querySelectorAll<HTMLElement>('button')[systemIndex]
      if (system === undefined) throw new Error(`段 ${systemIndex} がありません`)
      const targetPx = system.offsetTop - pane.clientHeight * lineRatio + offsetPx
      pane.scrollTop = targetPx
      // ペインの下端で止まり，段が基準の線まで来ないときは，テストのデータの作り方の誤り
      if (Math.abs(pane.scrollTop - targetPx) > 1) {
        throw new Error(`段 ${systemIndex} を基準の線までスクロールできません`)
      }
    },
    { systemIndex, lineRatio: CURRENT_SYSTEM_LINE_RATIO, offsetPx: LINE_OFFSET_IN_SYSTEM_PX },
  )
}

/** 右の楽譜の色付けが 1 つで，段 systemIndex の小節をすべて覆っているか */
async function isHighlightingSystem(page: Page, systemIndex: number): Promise<boolean> {
  const range = SYSTEM_RANGES[systemIndex]
  if (range === undefined) throw new Error(`段 ${systemIndex} はありません`)
  const rects = await highlightRectsOf(page)
  const boxes = (await measureBoxesOf(page)).filter(
    (box) => box.sourceIndex >= range.firstBar - 1 && box.sourceIndex <= range.lastBar - 1,
  )
  const [rect] = rects
  return (
    rects.length === 1 &&
    rect !== undefined &&
    boxes.length === range.lastBar - range.firstBar + 1 &&
    boxes.every((box) => covers(rect, box))
  )
}

/** 右の楽譜の再生位置（data-cursor-step） */
async function cursorStepOf(viewer: Locator): Promise<number> {
  return Number(await viewer.getAttribute('data-cursor-step'))
}

/** 右の楽譜を端（先頭か末尾）まで送り，小節 sourceIndex をクリックする */
async function clickMeasureAtEdge(
  page: Page,
  viewer: Locator,
  edge: 'top' | 'bottom',
  sourceIndex: number,
): Promise<void> {
  await viewer.evaluate((element, edge) => {
    element.scrollTop = edge === 'top' ? 0 : element.scrollHeight
  }, edge)
  await waitForScrollToSettle(page, viewer)
  const point = await measureCenterOf(page, sourceIndex)
  await expectPointInside(viewer, point)
  await page.mouse.click(point.x, point.y)
}

test.describe('比較ページ', () => {
  test('曲を選ぶと，左に段の画像，右に楽譜が出る', async ({ page }) => {
    const parts = await openCompare(page)
    const images = parts.pdfPane.getByRole('img')
    await expect(images).toHaveCount(SYSTEM_RANGES.length)
    // 画像が読み込めている（幅が 0 でない）
    await expect
      .poll(() =>
        images.evaluateAll((elements) =>
          elements.every((element) => (element as HTMLImageElement).naturalWidth > 0),
        ),
      )
      .toBe(true)
    await expect(parts.systems.first()).toContainText('小節 1〜2（推定）')
    await expect(parts.viewer.locator('svg').first()).toBeVisible()
  })

  test('右の楽譜は，左の段と同じ数の段に，同じ最初の小節で改行する', async ({ page }) => {
    // 段の数と最初の小節がそろうまで openCompare の中で待つ
    await openCompare(page)
    expect(await rowStartsOf(page)).toEqual(SYSTEM_RANGES.map((range) => range.firstBar - 1))
  })

  test('開いた直後は，左の最初の段が今の段になり，右はその段の小節に色が付く', async ({ page }) => {
    const parts = await openCompare(page)
    await expect(parts.systems.first()).toHaveClass(CURRENT_SYSTEM_CLASS)
    await expect.poll(() => isHighlightingSystem(page, 0)).toBe(true)
  })

  test('左をスクロールすると，右の今の段の色付けとスクロールが追いかける', async ({ page }) => {
    const parts = await openCompare(page)
    const targetIndex = 12
    const targetSourceIndex = firstSourceIndexOf(targetIndex)
    // 右の楽譜は表示部品より長く，目的の段は初めは見えていない
    expect(await visibleMeasuresOf(page, parts.viewer)).not.toContain(targetSourceIndex)

    await scrollPdfPaneToSystem(parts, targetIndex)

    await expect(parts.systems.nth(targetIndex)).toHaveClass(CURRENT_SYSTEM_CLASS)
    await expect(parts.systems.first()).not.toHaveClass(CURRENT_SYSTEM_CLASS)
    await expect.poll(() => isHighlightingSystem(page, targetIndex)).toBe(true)
    await expect.poll(() => visibleMeasuresOf(page, parts.viewer)).toContain(targetSourceIndex)
  })

  for (const { name, systemIndex, scrolledFrom, edge } of [
    { name: '最後', systemIndex: SYSTEM_RANGES.length - 1, scrolledFrom: 4, edge: 'bottom' },
    { name: '最初', systemIndex: 0, scrolledFrom: 12, edge: 'top' },
  ] as const) {
    test(`停止中に${name}の段の小節をクリックすると，左が基準の線まで送れなくても，その小節が再生位置のまま残る`, async ({
      page,
    }) => {
      const parts = await openCompare(page)
      await scrollPdfPaneToSystem(parts, scrolledFrom)
      await expect(parts.systems.nth(scrolledFrom)).toHaveClass(CURRENT_SYSTEM_CLASS)
      await waitForScrollToSettle(page, parts.viewer)
      const paneScrollBefore = await parts.pdfPane.evaluate((pane) => pane.scrollTop)

      // 段の最初に戻されたことも見分けられるよう，段の 2 つ目の小節をクリックする（1 小節は四分音符 4 つ）
      const sourceIndex = firstSourceIndexOf(systemIndex) + 1
      await clickMeasureAtEdge(page, parts.viewer, edge, sourceIndex)

      // 左のスクロールの知らせが届いた後まで見届ける
      await expect
        .poll(() => parts.pdfPane.evaluate((pane) => pane.scrollTop))
        .not.toBe(paneScrollBefore)
      await waitForScrollToSettle(page, parts.pdfPane)
      expect(await cursorStepOf(parts.viewer)).toBe(sourceIndex * STEPS_PER_BAR)
      await expect(parts.systems.nth(systemIndex)).toHaveClass(CURRENT_SYSTEM_CLASS)

      // その後に人が左をスクロールすれば，これまでどおり今の段が追いかける
      await scrollPdfPaneToSystem(parts, scrolledFrom)
      await expect(parts.systems.nth(scrolledFrom)).toHaveClass(CURRENT_SYSTEM_CLASS)
      await expect.poll(() => isHighlightingSystem(page, scrolledFrom)).toBe(true)
    })
  }

  test('再生すると，右のカーソルと左の今の段が鳴っている所を追いかけ，停止で止まる', async ({
    page,
  }) => {
    const parts = await openCompare(page)
    const startIndex = 4
    await scrollPdfPaneToSystem(parts, startIndex)
    await expect(parts.systems.nth(startIndex)).toHaveClass(CURRENT_SYSTEM_CLASS)
    const startStep = await cursorStepOf(parts.viewer)
    const paneScrollBefore = await parts.pdfPane.evaluate((pane) => pane.scrollTop)

    await parts.playButton.click()
    await expect(parts.stopButton).toBeVisible({ timeout: PLAYING_TIMEOUT_MS })

    // 次の段に進むと，左はその段を今の段にしてスクロールし，右はカーソルを進めてその段を見せる
    const nextIndex = startIndex + 1
    await expect(parts.systems.nth(nextIndex)).toHaveClass(CURRENT_SYSTEM_CLASS, {
      timeout: NEXT_SYSTEM_TIMEOUT_MS,
    })
    await expect
      .poll(() => parts.pdfPane.evaluate((pane) => pane.scrollTop))
      .toBeGreaterThan(paneScrollBefore)
    await expect.poll(() => cursorStepOf(parts.viewer)).toBeGreaterThan(startStep)
    await expect
      .poll(() => visibleMeasuresOf(page, parts.viewer))
      .toContain(firstSourceIndexOf(nextIndex))

    await parts.stopButton.click()
    await expect(parts.playButton).toBeVisible()
    const stoppedStep = await cursorStepOf(parts.viewer)
    await page.waitForTimeout(STOPPED_WAIT_MS)
    expect(await cursorStepOf(parts.viewer)).toBe(stoppedStep)
  })
})

/**
 * MusicXML の文字列から段・ページの改行を取り出す（layout-breaks.ts）．DOMParser を使うため，ブラウザの中で動かす．
 * 比較ページの自作の楽譜には <print> が無いので，画面を通さず，開発サーバーが配信するソースを直接読み込んで確かめる．
 */
async function layoutBreaksOf(page: Page, xml: string): Promise<XmlLayoutBreaks | null> {
  await page.goto('compare.html')
  return page.evaluate(async (xml) => {
    const modulePath = '/src/features/notation/layout-breaks.ts'
    const layoutBreaks = (await import(
      /* @vite-ignore */ modulePath
    )) as typeof import('../src/features/notation/layout-breaks.ts')
    return layoutBreaks.readLayoutBreaks(xml)
  }, xml)
}

test.describe('MusicXML に書かれた改行の取り出し（readLayoutBreaks）', () => {
  test('最初のパートの小節ごとに，段の改行とページの改行を取り出す', async ({ page }) => {
    const breaks = await layoutBreaksOf(
      page,
      `<score-partwise version="4.0">
        <part-list/>
        <part id="P1">
          <measure number="1"/>
          <measure number="2"><print new-system="yes"/></measure>
          <measure number="3"><print new-page="yes"/></measure>
          <measure number="4"><print new-system="no" new-page="no"/></measure>
          <measure number="5"><print/><note/><print new-system="yes" new-page="yes"/></measure>
        </part>
        <part id="P2">
          <measure number="1"><print new-system="yes" new-page="yes"/></measure>
        </part>
      </score-partwise>`,
    )
    expect(breaks).toEqual({
      newSystem: [false, true, false, false, true],
      newPage: [false, false, true, false, true],
    })
  })

  test('小節の無いパートでは，空の一覧を返す', async ({ page }) => {
    const breaks = await layoutBreaksOf(page, '<score-partwise><part id="P1"/></score-partwise>')
    expect(breaks).toEqual({ newSystem: [], newPage: [] })
  })

  for (const { name, xml } of [
    {
      name: 'XML として読めない',
      xml: '<score-partwise><part id="P1"><measure number="1"></part></score-partwise>',
    },
    {
      name: 'score-partwise でない',
      xml: '<score-timewise><part id="P1"><measure number="1"/></part></score-timewise>',
    },
    { name: 'パートが無い', xml: '<score-partwise><part-list/></score-partwise>' },
  ]) {
    test(`${name}ときは null を返す`, async ({ page }) => {
      expect(await layoutBreaksOf(page, xml)).toBeNull()
    })
  }
})
