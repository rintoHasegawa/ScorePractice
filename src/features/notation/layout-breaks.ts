// MusicXML の文字列を直接読み，楽譜に書かれた段・ページの改行（<print new-system="yes"/>・<print new-page="yes"/>）を取り出す．
// OSMD も読み込み時に同じ印を持つが，繰り返しの記号の処理で自分でも段の改行の印を付けるため，元の MusicXML から読む．
// 開発用の比較ページで，PDF の段と MusicXML の小節を対応づけるために使う（本番のアプリでは使わない）．
import type { XmlLayoutBreaks } from '../../domain/score-compare.ts'
import { childElements, parseScorePartwise } from './score-marks.ts'

/** <print> の改行の属性が「改行する」の値 */
const YES = 'yes'

/**
 * MusicXML（score-partwise）の文字列から，最初のパートの小節ごとの段・ページの改行を取り出す．
 * @returns 取り出した改行．XML として読めない・score-partwise でない・パートが無いときは null
 */
export function readLayoutBreaks(xml: string): XmlLayoutBreaks | null {
  const parsed = parseScorePartwise(xml)
  if (parsed === null) return null
  const part = childElements(parsed.documentElement, 'part')[0]
  if (part === undefined) return null
  const newSystem: boolean[] = []
  const newPage: boolean[] = []
  for (const measure of childElements(part, 'measure')) {
    const prints = childElements(measure, 'print')
    newSystem.push(prints.some((print) => print.getAttribute('new-system') === YES))
    newPage.push(prints.some((print) => print.getAttribute('new-page') === YES))
  }
  return { newSystem, newPage }
}
