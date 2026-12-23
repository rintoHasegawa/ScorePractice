// MusicXML の速度の数字（<metronome> の ♩=60 等）のうち，再生用のテンポ（<sound tempo>）が添えられていないものに，
// 数字から求めた <sound tempo> を書き足す．OSMD に読ませる前の文字列に対して行う．
// OSMD は，数字と速度標語（Adagio 等）が同じ位置にあると標語の既定の速さを使い，書かれた数字を捨てる．
// <sound tempo> があればそれを優先し，続く「a tempo」等の戻り先にも使うため，書き足すだけで数字どおりになる．
import { isSameBeat, wholeNotesToBeats } from '../../domain/beats.ts'
import { quarterBpmOf } from '../../domain/tempo.ts'
import { QUARTERS_PER_WHOLE_NOTE, childElements, numberOf } from './score-marks.ts'

/** <direction> に書かれた速度の数字 */
interface WrittenNumber {
  /** 4 分音符 / 分に直したテンポ */
  bpm: number
  /** 書かれた位置からのずれ（<offset>）．無ければ null */
  offset: Element | null
}

/** 数字だけがあり，再生用のテンポの無い <direction> */
interface NumberOnlyDirection extends WrittenNumber {
  element: Element
  measureIndex: number
  /** 小節の頭からの位置（拍数） */
  beat: number
}

/**
 * 速度の数字に <sound tempo> を書き足した MusicXML を返す．
 * 同じ位置に <sound tempo> が既にあるときは，楽譜が指定した再生の速さなので，そちらに任せて書き足さない．
 * @param xml MusicXML の文字列
 * @returns 書き足した文字列．書き足すものが無い・score-partwise として読めないときは，渡された文字列のまま
 */
export function withSoundTempos(xml: string): string {
  const parsed = new DOMParser().parseFromString(xml, 'application/xml')
  const root = parsed.documentElement
  if (root.nodeName !== 'score-partwise' || parsed.getElementsByTagName('parsererror').length > 0) {
    return xml
  }
  const numberOnly: NumberOnlyDirection[] = []
  /** <sound tempo> のある位置 */
  const soundTempos: { measureIndex: number; beat: number }[] = []
  for (const part of childElements(root, 'part')) {
    let divisions = 1
    childElements(part, 'measure').forEach((measure, measureIndex) => {
      /** 小節の頭からの位置（<divisions> の単位） */
      let position = 0
      const toBeats = (value: number) =>
        wholeNotesToBeats(value / divisions / QUARTERS_PER_WHOLE_NOTE)
      for (const element of Array.from(measure.children)) {
        const duration = numberOf(childElements(element, 'duration')[0]) ?? 0
        switch (element.nodeName) {
          case 'attributes':
            divisions = numberOf(childElements(element, 'divisions')[0]) ?? divisions
            break
          case 'backup':
            position -= duration
            break
          case 'forward':
            position += duration
            break
          case 'note':
            // 装飾音には <duration> が無いため，位置は進まない
            if (childElements(element, 'chord').length === 0) position += duration
            break
          case 'direction':
          case 'sound': {
            const sound =
              element.nodeName === 'sound' ? element : childElements(element, 'sound')[0]
            if (sound?.hasAttribute('tempo') === true) {
              const offset = numberOf(soundOffsetOf(element, sound)) ?? 0
              soundTempos.push({ measureIndex, beat: toBeats(position + offset) })
              break
            }
            const written = writtenNumberOf(element)
            if (written === null) break
            const beat = toBeats(position + (numberOf(written.offset ?? undefined) ?? 0))
            numberOnly.push({ ...written, element, measureIndex, beat })
            break
          }
          default:
            break
        }
      }
    })
  }
  let isChanged = false
  for (const direction of numberOnly) {
    const hasSoundTempo = soundTempos.some(
      (sound) =>
        sound.measureIndex === direction.measureIndex && isSameBeat(sound.beat, direction.beat),
    )
    if (hasSoundTempo) continue
    insertSoundTempo(direction)
    isChanged = true
  }
  return isChanged ? new XMLSerializer().serializeToString(parsed) : xml
}

/** 再生用のテンポの位置のずれ．<direction> の <offset> は，sound="yes" のときだけ再生にも効く */
function soundOffsetOf(element: Element, sound: Element): Element | undefined {
  const own = childElements(sound, 'offset')[0]
  if (own !== undefined || element === sound) return own
  const offset = childElements(element, 'offset')[0]
  return offset?.getAttribute('sound') === 'yes' ? offset : undefined
}

/** <direction> に書かれた速度の数字（2 つ以上あれば最後のもの）．無い・0 以下・読めないときは null */
function writtenNumberOf(direction: Element): WrittenNumber | null {
  let written: WrittenNumber | null = null
  const metronomes = childElements(direction, 'direction-type').flatMap((type) =>
    childElements(type, 'metronome'),
  )
  for (const metronome of metronomes) {
    const beatUnit = childElements(metronome, 'beat-unit')[0]?.textContent?.trim()
    const perMinute = childElements(metronome, 'per-minute')[0]?.textContent
    // 「c. 60」「60-72」のような書き方もあるため，OSMD と同じく最初の数を使う
    const number = /\d+\.?\d*/.exec(perMinute ?? '')?.[0]
    if (beatUnit === undefined || number === undefined) continue
    const dotCount = childElements(metronome, 'beat-unit-dot').length
    const bpm = quarterBpmOf(beatUnit, dotCount, Number(number))
    if (bpm === null) continue
    // OSMD は，横の位置（default-x）の書かれた数字では <offset> を無視する
    const offset = metronome.hasAttribute('default-x')
      ? undefined
      : childElements(direction, 'offset')[0]
    written = { bpm, offset: offset ?? null }
  }
  return written
}

/**
 * <direction> のすぐ後に，独立した <sound tempo> を置く．位置が数字と同じになるよう，<offset> も写す．
 * <direction> の中に入れると，OSMD がその中の文字をすべて速度標語として扱い，配置が変わり，D.C. 等の指示も読まなくなる
 */
function insertSoundTempo({ element, bpm, offset }: NumberOnlyDirection): void {
  const document = element.ownerDocument
  const sound = document.createElementNS(element.namespaceURI, 'sound')
  sound.setAttribute('tempo', String(bpm))
  if (offset !== null) {
    const soundOffset = document.createElementNS(element.namespaceURI, 'offset')
    soundOffset.textContent = offset.textContent
    sound.append(soundOffset)
  }
  element.after(sound)
}
