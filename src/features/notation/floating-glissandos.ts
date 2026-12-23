// 宙で終わるグリッサンド（終わりの音が楽譜に無いもの）の波線を，OSMD が描いた楽譜の SVG に描き足す．
// OSMD は stop の無いグリッサンドを捨てて描かないため，MusicXML から直接読んだもの（score-marks.ts）を使う（SPEC_02「楽譜表示（練習モード）」）．
import type {
  GraphicalMeasure,
  GraphicalNote,
  GraphicalStaffEntry,
  OpenSheetMusicDisplay,
} from 'opensheetmusicdisplay'
import { floatingGlissandoEnd, wavyLinePath } from '../../domain/glissando-line.ts'
import type { ScoreMarks, XmlGlissandoMark } from './score-marks.ts'

/** 描き足した線に付ける class（描き直す前に前の線を探して消すため） */
const LINE_CLASS = 'notation-floating-glissando'

/** SVG の要素の名前空間 */
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'

/** 線の色（OSMD が描く音符と同じ黒） */
const LINE_COLOR = '#000000'

/** 線の太さ（五線の間隔に対する割合） */
const LINE_WIDTH_SPACES = 0.12

/**
 * 線の左端の，音符の x からの隔たり（OSMD の長さの単位）．OSMD が組になるグリッサンドの線を始める位置
 * （GraphicalGlissando.calculateLine の「音符の x + 0.5 + GlissandoNoteOffset」）の 0.5 に合わせる
 */
const NOTE_RIGHT_OFFSET = 0.5

/** 線の右端を，次の音符・小節の右端からどれだけ手前で止めるか（OSMD の長さの単位） */
const END_MARGIN = 0.5

/** OSMD の長さの単位での五線の間隔（OSMD は五線の間隔を 1 とする） */
const OSMD_STAFF_SPACE = 1

/** 小節の中の位置を同じとみなす幅（全音符を 1 とする長さ．score-walk.ts と同じ） */
const OFFSET_EPSILON = 1e-6

/** OSMD の音の高さ（halfTone）と MIDI ノート番号の差（score-walk.ts と同じ） */
const HALF_TONE_TO_MIDI_OFFSET = 12

/**
 * 宙で終わるグリッサンドの波線を，container の中の OSMD の SVG に描き足す．前に描き足した線は消してから描く．
 * OSMD が描き終えるたび（描き直しを含む）に呼ぶ．marks の小節の数が OSMD と違うときは描かない
 * @param pxPerUnit OSMD の長さの単位 1 つが，SVG の座標で何か（倍率 1 のときの px．OSMD は倍率を viewBox で掛ける）
 */
export function drawFloatingGlissandos(
  osmd: OpenSheetMusicDisplay,
  container: HTMLElement,
  marks: ScoreMarks,
  pxPerUnit: number,
): void {
  const svg = container.querySelector('svg')
  if (svg === null) return
  for (const line of Array.from(svg.querySelectorAll(`.${LINE_CLASS}`))) line.remove()
  if (marks.measureCount !== osmd.Sheet.SourceMeasures.length) return
  const staves = osmd.Sheet.Staves
  const noteOffset = osmd.EngravingRules.GlissandoNoteOffset
  for (const staffMeasures of osmd.GraphicSheet.MeasureList) {
    for (const measure of staffMeasures) {
      // 型は配列の要素を必ずあるものとしているが，実際には欠けることがある
      if ((measure as typeof measure | undefined) === undefined || !measure.isVisible()) continue
      const staffIndex = staves.indexOf(measure.ParentStaff)
      const measureMarks = (
        marks.glissandos[measure.parentSourceMeasure.measureListIndex] ?? []
      ).filter((mark) => mark.staffIndex === staffIndex && mark.floatingEndStaffSteps.length > 0)
      for (const mark of measureMarks) {
        const note = graphicalNoteOf(measure, mark)
        if (note === null) continue
        const position = note.PositionAndShape.AbsolutePosition
        const start = { x: position.x + NOTE_RIGHT_OFFSET + noteOffset, y: position.y }
        const limitX = lineLimitX(measure, mark.offsetWholeNotes)
        for (const endStaffStep of mark.floatingEndStaffSteps) {
          // 8va・15ma の区間では OSMD が音符をずらして描いているが，終わりの高さも同じだけずれるため，段の差をそのまま使う
          const end = floatingGlissandoEnd({
            start,
            limitX,
            staffSteps: endStaffStep - mark.staffStep,
            staffSpace: OSMD_STAFF_SPACE,
          })
          svg.append(
            linePath(
              wavyLinePath(
                { x: start.x * pxPerUnit, y: start.y * pxPerUnit },
                { x: end.x * pxPerUnit, y: end.y * pxPerUnit },
                OSMD_STAFF_SPACE * pxPerUnit,
              ),
              LINE_WIDTH_SPACES * OSMD_STAFF_SPACE * pxPerUnit,
            ),
          )
        }
      }
    }
  }
}

/**
 * グリッサンドの始まりの音符の描画．同じ小節の中の位置の音符（装飾音・休符・小さく書かれた音を除く）のうち，
 * 書かれた高さに最も近いもの（再生用の対応づけ score-walk.ts の withGlissandos と同じ決め方）．無ければ null
 */
function graphicalNoteOf(measure: GraphicalMeasure, mark: XmlGlissandoMark): GraphicalNote | null {
  let best: GraphicalNote | null = null
  for (const staffEntry of measure.staffEntries) {
    if (!isAtOffset(staffEntry, mark.offsetWholeNotes)) continue
    for (const voiceEntry of staffEntry.graphicalVoiceEntries) {
      if (voiceEntry.parentVoiceEntry.IsGrace) continue
      for (const note of voiceEntry.notes) {
        const source = note.sourceNote
        if (source.isRest() || source.Pitch === undefined || source.IsCueNote) continue
        const distance = Math.abs(source.halfTone + HALF_TONE_TO_MIDI_OFFSET - mark.midi)
        if (
          best === null ||
          distance < Math.abs(best.sourceNote.halfTone + HALF_TONE_TO_MIDI_OFFSET - mark.midi)
        ) {
          best = note
        }
      }
    }
  }
  return best
}

/**
 * 線の右端の x の目安（OSMD の長さの単位）．同じ段の小節で次に置かれた音符・休符の，描かれた記号の左の端の手前．
 * 小節の最後なら，小節の右端の手前
 */
function lineLimitX(measure: GraphicalMeasure, offsetWholeNotes: number): number {
  let nextX: number | null = null
  for (const staffEntry of measure.staffEntries) {
    if (staffEntry.relInMeasureTimestamp.RealValue <= offsetWholeNotes + OFFSET_EPSILON) continue
    // 段の要素の位置（AbsolutePosition）は記号の中ほどにあるため，描かれた記号の左の端（BorderLeft は位置からの相対値）を使う
    const shape = staffEntry.PositionAndShape
    const x = shape.AbsolutePosition.x + shape.BorderLeft
    if (nextX === null || x < nextX) nextX = x
  }
  if (nextX !== null) return nextX - END_MARGIN
  const shape = measure.PositionAndShape
  return shape.AbsolutePosition.x + shape.Size.width - END_MARGIN
}

/** 段の要素が，小節の中の指定の位置にあるか */
function isAtOffset(staffEntry: GraphicalStaffEntry, offsetWholeNotes: number): boolean {
  return Math.abs(staffEntry.relInMeasureTimestamp.RealValue - offsetWholeNotes) <= OFFSET_EPSILON
}

/** 波線 1 本の SVG の要素 */
function linePath(d: string, strokeWidth: number): SVGPathElement {
  const path = document.createElementNS(SVG_NAMESPACE, 'path')
  path.setAttribute('class', LINE_CLASS)
  path.setAttribute('d', d)
  path.setAttribute('fill', 'none')
  path.setAttribute('stroke', LINE_COLOR)
  path.setAttribute('stroke-width', String(strokeWidth))
  path.setAttribute('stroke-linecap', 'round')
  return path
}
