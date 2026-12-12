// 変換した楽譜（.mxl／.musicxml）を，アプリと同じ読み込み（OSMD → 再生用データ）にかけて確かめる．
// 読み込めること，小節の長さが拍子と合うこと，右手・左手の両方に音があることを確かめ，
// 再生順・テンポ・コードの数・メロディ（ピアノ以外のパート）の音の数を表示する（表示された再生順は，楽譜の繰り返しと見比べて人または Claude が確かめる）．
// 実行: OMR_FILE=<パス> npx playwright test -c scripts/omr/playwright.config.ts
// OMR_SHOT=<画像のパス> を足すと，描いた楽譜の画像（全ページ）を保存する
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { PlaybackScore } from '../../src/domain/playback-score.ts'

/** 拍数を比べるときに許す誤差 */
const BEAT_EPSILON = 1e-6

/** 連続する小節番号を「1-16」のようにまとめる（再生順を短く表示するため） */
function compressRanges(sourceIndices: readonly number[]): string {
  const ranges: string[] = []
  let start: number | null = null
  let previous: number | null = null
  for (const index of sourceIndices) {
    if (start === null || previous === null) {
      start = index
    } else if (index !== previous + 1) {
      ranges.push(start === previous ? `${start + 1}` : `${start + 1}-${previous + 1}`)
      start = index
    }
    previous = index
  }
  if (start !== null && previous !== null) {
    ranges.push(start === previous ? `${start + 1}` : `${start + 1}-${previous + 1}`)
  }
  return ranges.join(' → ')
}

test('変換した楽譜がアプリで読み込めて，小節の長さと手の分かれ方が正しい', async ({ page }) => {
  const filePath = process.env.OMR_FILE
  if (filePath === undefined) throw new Error('OMR_FILE に楽譜のパスを指定してください')
  const bytes = Array.from(await readFile(filePath))
  const screenshotPath = process.env.OMR_SHOT
  await page.goto('/')

  const score: PlaybackScore = await page.evaluate(
    async ({ bytes, fileName, keepScore }) => {
      // 開発サーバーが配信するソースを直接読み込む（Vite が TypeScript を変換する）
      const modulePath = '/src/features/notation/notation-document.ts'
      const notation = (await import(
        /* @vite-ignore */ modulePath
      )) as typeof import('../../src/features/notation/notation-document.ts')
      const container = document.createElement('div')
      container.style.width = '800px'
      document.body.append(container)
      const file = new File([new Uint8Array(bytes)], fileName)
      const opened = await notation.openNotation(container, file, { scale: 1, onRender: () => {} })
        .promise
      const result = opened.playbackScore
      if (keepScore) return result
      opened.destroy()
      container.remove()
      return result
    },
    { bytes, fileName: path.basename(filePath), keepScore: screenshotPath !== undefined },
  )
  // OMR_SHOT を指定したときは，描いた楽譜の画像を保存する（連桁や記号の見え方を目で確かめるため）
  if (screenshotPath !== undefined) await page.screenshot({ path: screenshotPath, fullPage: true })

  const badMeasures = score.measures
    .map((measure, order) => ({ measure, order }))
    .filter(({ measure, order }) => {
      const nominal = (measure.beatsPerMeasure * 4) / measure.beatUnit
      // 曲の最初の小節は弱起でありうる
      const isPickup = order === 0 && measure.duration < nominal
      return !isPickup && Math.abs(measure.duration - nominal) > BEAT_EPSILON
    })
    .map(
      ({ measure }) =>
        `小節 ${measure.sourceIndex + 1}: ${measure.duration} 拍（${measure.beatsPerMeasure}/${measure.beatUnit}）`,
    )
  const rightCount = score.notes.filter((note) => note.hand === 'right').length
  const leftCount = score.notes.filter((note) => note.hand === 'left').length
  const melodyCount = score.notes.filter((note) => note.hand === 'melody').length
  const lastMeasure = score.measures.at(-1)

  console.log(
    [
      `小節（再生順）: ${score.measures.length}`,
      `再生順（楽譜の小節の通し番号．1 始まり）: ${compressRanges(score.measures.map((m) => m.sourceIndex))}`,
      `長さ: ${lastMeasure === undefined ? 0 : lastMeasure.startTime + lastMeasure.duration} 拍`,
      `音の数: 右手 ${rightCount}，左手 ${leftCount}，メロディ ${melodyCount}`,
      `テンポ: ${score.tempos.map((tempo) => `♩=${tempo.bpm}@${tempo.time}拍`).join(', ')}`,
      `コード: ${score.chords?.length ?? 0}`,
      `拍子と長さが合わない小節: ${badMeasures.length === 0 ? 'なし' : badMeasures.join(' / ')}`,
    ].join('\n'),
  )

  expect(score.measures.length).toBeGreaterThan(0)
  expect(badMeasures).toEqual([])
  expect(rightCount).toBeGreaterThan(0)
  expect(leftCount).toBeGreaterThan(0)
})
