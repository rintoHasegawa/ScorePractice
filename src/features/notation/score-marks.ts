// MusicXML の文字列を直接読み，OSMD が読まない（または読み落とす）記号を取り出す．
// スウィング（<sound><swing>）と，グリッサンド（<glissando> と，宙で終わる終わりの高さを書いた <other-notation>）を扱う．
// 取り出した記号は，小節の添字・段・小節の中の位置（・高さ）で OSMD の音符と対応づける（score-walk.ts）．
import {
  parsePitchName,
  pitchToMidi,
  staffStepOf,
  staffStepOfPitchName,
} from '../../domain/glissando.ts'
import type { WalkedGlissandoStart } from '../../domain/playback-score-builder.ts'
import { swingOf } from '../../domain/swing.ts'
import type { Swing } from '../../domain/swing.ts'

/** スウィングの切り替え 1 つ */
export interface XmlSwingChange {
  /** 小節の頭からの位置（全音符 = 1） */
  offsetWholeNotes: number
  /** ここから効くスウィング．null はスウィングしない（<straight/>） */
  swing: Swing | null
}

/** グリッサンドの付いた音符 1 つ */
export interface XmlGlissandoMark {
  /** 楽譜全体での譜表の番号（0 始まり．パートの順に数える） */
  staffIndex: number
  /** 小節の頭からの位置（全音符 = 1） */
  offsetWholeNotes: number
  /** 書かれた高さ（MIDI ノート番号．OSMD の音符との対応づけに使う） */
  midi: number
  /** 書かれた高さの五線上の段の位置（staffStepOf．宙で終わるグリッサンドの波線の終わりの高さを求めるのに使う） */
  staffStep: number
  /** この音符から始まる，宙で終わるグリッサンドの終わりの高さの段の位置（波線を描くのに使う．無ければ空） */
  floatingEndStaffSteps: number[]
  /** この音符から始まるグリッサンド */
  starts: WalkedGlissandoStart[]
  /** この音符で終わるグリッサンドの番号 */
  stopNumbers: number[]
}

/** MusicXML から直接読んだ記号．小節ごとの配列の添字は，楽譜上の小節の通し番号（0 始まり） */
export interface ScoreMarks {
  /** 小節の数（最初のパートの <measure> の数．OSMD の小節の数と違えば対応づけない） */
  measureCount: number
  /** 小節ごとのスウィングの切り替え（位置の順） */
  swingChanges: XmlSwingChange[][]
  /** 小節ごとの，グリッサンドの付いた音符 */
  glissandos: XmlGlissandoMark[][]
}

/** 全音符の拍数（<divisions> は 4 分音符 1 つの分割数） */
export const QUARTERS_PER_WHOLE_NOTE = 4

/** 宙で終わるグリッサンドの終わりの高さを書く <other-notation> の文字の頭（このプロジェクトで決めた書き方） */
const GLISSANDO_END_PREFIX = 'gliss-end:'

/** number 属性が無いときの番号（MusicXML の既定） */
const DEFAULT_NUMBER = 1

/**
 * MusicXML（score-partwise）の文字列から，スウィングとグリッサンドを取り出す．
 * @returns 取り出した記号．XML として読めない・score-partwise でないときは null
 */
export function readScoreMarks(xml: string): ScoreMarks | null {
  const parsed = parseScorePartwise(xml)
  if (parsed === null) return null
  const parts = childElements(parsed.documentElement, 'part')
  const measureCount = parts[0] === undefined ? 0 : childElements(parts[0], 'measure').length
  const swingChanges: XmlSwingChange[][] = Array.from({ length: measureCount }, () => [])
  const glissandos: XmlGlissandoMark[][] = Array.from({ length: measureCount }, () => [])
  let staffOffset = 0
  for (const part of parts) {
    let divisions = 1
    let staffCount = 1
    childElements(part, 'measure').forEach((measure, measureIndex) => {
      /** 小節の頭からの位置（<divisions> の単位） */
      let position = 0
      /** 直前の和音の頭の位置（<chord/> の音符はここから鳴る） */
      let chordStart = 0
      const toWholeNotes = (value: number) => value / divisions / QUARTERS_PER_WHOLE_NOTE
      for (const element of Array.from(measure.children)) {
        switch (element.nodeName) {
          case 'attributes': {
            divisions = numberOf(childElements(element, 'divisions')[0]) ?? divisions
            staffCount = numberOf(childElements(element, 'staves')[0]) ?? staffCount
            break
          }
          case 'backup':
            position -= numberOf(childElements(element, 'duration')[0]) ?? 0
            break
          case 'forward':
            position += numberOf(childElements(element, 'duration')[0]) ?? 0
            break
          case 'direction':
          case 'sound': {
            const swing = swingChangeOf(element)
            if (swing !== undefined && measureIndex < measureCount) {
              swingChanges[measureIndex]?.push({
                offsetWholeNotes: toWholeNotes(position),
                swing,
              })
            }
            break
          }
          case 'note': {
            const isChord = childElements(element, 'chord').length > 0
            const isGrace = childElements(element, 'grace').length > 0
            const start = isChord ? chordStart : position
            const staff = numberOf(childElements(element, 'staff')[0]) ?? 1
            const mark = glissandoMarkOf(element, staffOffset + staff - 1, toWholeNotes(start))
            // 装飾音のグリッサンドは扱わない（装飾音は本来の音の前に別に鳴らすため）
            if (mark !== null && !isGrace && measureIndex < measureCount) {
              glissandos[measureIndex]?.push(mark)
            }
            if (!isChord) {
              chordStart = position
              if (!isGrace) position += numberOf(childElements(element, 'duration')[0]) ?? 0
            }
            break
          }
          default:
            break
        }
      }
    })
    staffOffset += staffCount
  }
  for (const changes of swingChanges)
    changes.sort((a, b) => a.offsetWholeNotes - b.offsetWholeNotes)
  return { measureCount, swingChanges, glissandos }
}

/**
 * <direction> または <sound> の中のスウィングの指定．
 * @returns 指定（スウィングしない指定は null）．スウィングの指定が無ければ undefined
 */
function swingChangeOf(element: Element): Swing | null | undefined {
  const sounds = element.nodeName === 'sound' ? [element] : childElements(element, 'sound')
  for (const sound of sounds) {
    const swing = childElements(sound, 'swing')[0]
    if (swing === undefined) continue
    if (childElements(swing, 'straight').length > 0) return null
    return swingOf(
      numberOf(childElements(swing, 'first')[0]),
      numberOf(childElements(swing, 'second')[0]),
      childElements(swing, 'swing-type')[0]?.textContent?.trim() ?? null,
    )
  }
  return undefined
}

/** 音符に付いたグリッサンド．グリッサンドが無い・休符・高さの読めない音符は null */
function glissandoMarkOf(
  note: Element,
  staffIndex: number,
  offsetWholeNotes: number,
): XmlGlissandoMark | null {
  const notations = childElements(note, 'notations')
  const glissandoElements = notations.flatMap((element) => childElements(element, 'glissando'))
  if (glissandoElements.length === 0) return null
  const pitch = childElements(note, 'pitch')[0]
  if (pitch === undefined) return null
  const step = childElements(pitch, 'step')[0]?.textContent?.trim() ?? ''
  const octave = numberOf(childElements(pitch, 'octave')[0]) ?? Number.NaN
  const midi = pitchToMidi(step, numberOf(childElements(pitch, 'alter')[0]) ?? 0, octave)
  const staffStep = staffStepOf(step, octave)
  if (midi === null || staffStep === null) return null
  /** 宙で終わるグリッサンドの終わりの高さ（番号ごと） */
  const endMidis = new Map<number, number>()
  /** 宙で終わるグリッサンドの終わりの高さの段の位置（番号ごと） */
  const endStaffSteps = new Map<number, number>()
  for (const other of notations.flatMap((element) => childElements(element, 'other-notation'))) {
    const text = other.textContent?.trim() ?? ''
    if (!text.startsWith(GLISSANDO_END_PREFIX)) continue
    const endMidi = parsePitchName(text.slice(GLISSANDO_END_PREFIX.length))
    const endStaffStep = staffStepOfPitchName(text.slice(GLISSANDO_END_PREFIX.length))
    if (endMidi === null || endStaffStep === null) continue
    endMidis.set(numberAttributeOf(other), endMidi)
    endStaffSteps.set(numberAttributeOf(other), endStaffStep)
  }
  const starts: WalkedGlissandoStart[] = []
  const floatingEndStaffSteps: number[] = []
  const stopNumbers: number[] = []
  for (const glissando of glissandoElements) {
    const number = numberAttributeOf(glissando)
    const type = glissando.getAttribute('type')
    if (type === 'start') {
      starts.push({ number, endMidi: endMidis.get(number) ?? null })
      const endStaffStep = endStaffSteps.get(number)
      if (endStaffStep !== undefined) floatingEndStaffSteps.push(endStaffStep)
    }
    if (type === 'stop') stopNumbers.push(number)
  }
  if (starts.length === 0 && stopNumbers.length === 0) return null
  return {
    staffIndex,
    offsetWholeNotes,
    midi,
    staffStep,
    floatingEndStaffSteps,
    starts,
    stopNumbers,
  }
}

/**
 * MusicXML（score-partwise）の文字列を開く．
 * @returns 開いた文書．XML として読めない・score-partwise でないときは null
 */
export function parseScorePartwise(xml: string): Document | null {
  const parsed = new DOMParser().parseFromString(xml, 'application/xml')
  const root = parsed.documentElement
  if (root.nodeName !== 'score-partwise' || parsed.getElementsByTagName('parsererror').length > 0) {
    return null
  }
  return parsed
}

/** 直下の子要素のうち，名前が一致するもの */
export function childElements(parent: Element, name: string): Element[] {
  return Array.from(parent.children).filter((child) => child.nodeName === name)
}

/** 要素の文字を数として読む．要素が無い・数でなければ null */
export function numberOf(element: Element | undefined): number | null {
  const text = element?.textContent?.trim()
  if (text === undefined || text === '') return null
  const value = Number(text)
  return Number.isFinite(value) ? value : null
}

/** number 属性（無い・読めないときは 1） */
function numberAttributeOf(element: Element): number {
  const value = Number(element.getAttribute('number') ?? DEFAULT_NUMBER)
  return Number.isInteger(value) ? value : DEFAULT_NUMBER
}
