// OSMD が読み込んだ楽譜を，カーソルと同じ順（繰り返し記号を展開した再生順）に頭から終わりまでたどり，
// 再生用データの材料（ScoreWalk）を取り出す．拍数への変換やタイの結合は src/domain/ で行う．
import type {
  ChordSymbolEnum,
  MusicSheet,
  Note,
  SourceMeasure,
  Staff,
  VoiceEntry,
} from 'opensheetmusicdisplay'
import { pitchClassOf } from '../../domain/chords.ts'
import type {
  ScoreWalk,
  WalkedChord,
  WalkedGraceGroup,
  WalkedMeasure,
  WalkedNote,
  WalkedPosition,
} from '../../domain/playback-score-builder.ts'
import type { Swing } from '../../domain/swing.ts'
import type { ScoreMarks, XmlGlissandoMark } from './score-marks.ts'

/** OSMD の音の高さ（halfTone）と MIDI ノート番号の差．OSMD では中央のド（C4）の halfTone が 48 */
export const HALF_TONE_TO_MIDI_OFFSET = 12

/** 楽譜の中の位置（小節の中の位置・展開後の小節の頭の位置）を同じとみなす幅（全音符を 1 とする長さ．最も短い音符よりずっと小さい） */
export const POSITION_EPSILON = 1e-6

/**
 * 楽譜を再生順にたどる．
 * カーソル（Cursor.next()）と同じ反復子を使い，同じ順で止まる．カーソルが止まらない位置
 * （表示されない音符しか無い位置）も音を拾うためにたどり，isCursorStop で区別する．
 * @param skipInvisibleNotes カーソルの SkipInvisibleNotes と同じ値（カーソルが止まる位置を合わせるため）
 * 装飾音・トレモロは OSMD が読んだものを使い，スウィング・グリッサンドは MusicXML から直接読んだもの（marks）を
 * 小節の添字・段・小節の中の位置（・高さ）で対応づける（OSMD はスウィングを読まず，グリッサンドは宙で終わるものを捨て，
 * 1 つの音符が終わりと始まりを兼ねると片方しか持てないため）．
 * @param chordKindName OSMD のコードの種類（数）から名前（'minorseventh' 等）を引く関数．
 *   OSMD の ChordSymbolEnum を渡す（OSMD は動的 import のため，値はこのファイルから読み込めない）．省略するとコード名を拾わない
 * @param scoreMarks MusicXML から直接読んだ記号．省略・null，または小節の数が OSMD と違うときは使わない
 */
export function walkScore(
  sheet: MusicSheet,
  skipInvisibleNotes: boolean,
  chordKindName?: (kind: ChordSymbolEnum) => string | undefined,
  scoreMarks?: ScoreMarks | null,
): ScoreWalk {
  const staves = sheet.Staves
  const marks =
    scoreMarks !== undefined &&
    scoreMarks !== null &&
    scoreMarks.measureCount === sheet.SourceMeasures.length
      ? scoreMarks
      : null
  const hasSwing = marks !== null && marks.swingChanges.some((changes) => changes.length > 0)
  /** 今効いているスウィング（再生順にたどりながら切り替える） */
  let swing: Swing | null = null
  /** 今の小節のスウィングの切り替えのうち，まだ効かせていないものの添字 */
  let swingChangeIndex = 0
  const hasTempo = sheet.HasBPMInfo
  const iterator = sheet.MusicPartManager.getIterator()
  iterator.SkipInvisibleNotes = skipInvisibleNotes
  const measures: WalkedMeasure[] = []
  let current: WalkedMeasure | null = null
  /** 今の小節の頭の位置（繰り返しを展開した時間軸．全音符 = 1） */
  let currentMeasureStart = Number.NaN
  let isFirstPosition = true
  while (!iterator.EndReached) {
    const sourceMeasure = iterator.CurrentMeasure
    const offset = iterator.CurrentRelativeInMeasureTimestamp.RealValue
    const measureStart = iterator.CurrentEnrolledTimestamp.RealValue - offset
    // 同じ小節を続けて 2 度通る（1 小節だけの繰り返し）場合も区別できるよう，展開後の小節の頭の位置で見分ける
    // 位置は小数の引き算で求まるので，3 連符等の誤差で同じ小節を別の小節と見誤らないよう，幅を持たせて比べる
    if (current === null || Math.abs(measureStart - currentMeasureStart) > POSITION_EPSILON) {
      // 前の小節の終わりに置かれた（後に音符の無い）切り替えも，次の小節から効かせる
      if (current !== null) {
        for (const change of marks?.swingChanges[current.sourceIndex]?.slice(swingChangeIndex) ??
          []) {
          swing = change.swing
        }
      }
      swingChangeIndex = 0
      const timeSignature = sourceMeasure.ActiveTimeSignature
      current = {
        sourceIndex: sourceMeasure.measureListIndex,
        lengthWholeNotes: sourceMeasure.Duration.RealValue,
        beatsPerMeasure: timeSignature.Numerator,
        beatUnit: timeSignature.Denominator,
        positions: [],
      }
      if (chordKindName !== undefined) {
        const chords = chordsOf(sourceMeasure, chordKindName)
        if (chords.length > 0) current.chords = chords
      }
      measures.push(current)
      currentMeasureStart = measureStart
    }
    const position: WalkedPosition = {
      offsetWholeNotes: offset,
      // カーソルは最初の位置には必ず置かれ，以降は表示される音符か休符のある位置にだけ止まる（Cursor.next()）
      isCursorStop: isFirstPosition || iterator.CurrentVisibleVoiceEntries().length > 0,
      bpm: hasTempo ? iterator.CurrentBpm : null,
      notes: [],
    }
    const graces: WalkedGraceGroup[] = []
    for (const voiceEntry of iterator.CurrentVoiceEntries) {
      if (voiceEntry.IsGrace) {
        const group = toGraceGroup(voiceEntry, staves)
        if (group !== null) graces.push(group)
        continue
      }
      for (const note of voiceEntry.Notes) {
        const walked = toWalkedNote(note, staves)
        if (walked !== null) position.notes.push(walked)
      }
    }
    if (graces.length > 0) position.graces = graces
    if (marks !== null) {
      const changes = marks.swingChanges[current.sourceIndex] ?? []
      while (swingChangeIndex < changes.length) {
        const change = changes[swingChangeIndex]
        if (change === undefined || change.offsetWholeNotes > offset + POSITION_EPSILON) break
        swing = change.swing
        swingChangeIndex += 1
      }
      if (hasSwing) position.swing = swing
      const glissandos = (marks.glissandos[current.sourceIndex] ?? []).filter(
        (mark) => Math.abs(mark.offsetWholeNotes - offset) <= POSITION_EPSILON,
      )
      if (glissandos.length > 0) position.notes = withGlissandos(position.notes, glissandos)
    }
    current.positions.push(position)
    isFirstPosition = false
    iterator.moveToNext()
  }
  // パートごとの譜表の数（sheet.Staves はパートの順に各パートの譜表を並べたもの．staffIndex と同じ数え方）．
  // 数が合わないとき（数え方の前提が崩れたとき）は渡さず，譜表の番号だけで手を決める
  const partStaffCounts = sheet.Instruments.map((instrument) => instrument.Staves.length)
  const isSameStaffCount = partStaffCounts.reduce((sum, count) => sum + count, 0) === staves.length
  return isSameStaffCount ? { measures, partStaffCounts } : { measures }
}

/**
 * 小節の中のコード名（MusicXML の <harmony>）．
 * OSMD は <harmony> を，読んだ時点の小節の中の位置（直後の音符の位置．<offset> は読まない）の，その段の
 * SourceStaffEntry の ChordContainers に入れる（その位置に音符が無い段でも，音符の無い SourceStaffEntry を作って入れる）．
 * カーソルの反復子は音符の無い位置には止まらないため，反復子ではなく小節の SourceStaffEntry を直接見る．
 * 根音の無いもの（ローマ数字の <numeral> で書かれたもの等）は拾わない
 */
function chordsOf(
  measure: SourceMeasure,
  chordKindName: (kind: ChordSymbolEnum) => string | undefined,
): WalkedChord[] {
  const chords: WalkedChord[] = []
  for (const container of measure.VerticalSourceStaffEntryContainers) {
    // 段ごとの並び．その段に何も無い位置は欠ける（型は必ずあるものとしているが，実際には undefined になる）
    for (const staffEntry of container.StaffEntries as (
      (typeof container.StaffEntries)[number] | undefined
    )[]) {
      if (staffEntry === undefined) continue
      // 読めなかった <harmony> は undefined として入っている
      for (const chord of staffEntry.ChordContainers as (
        (typeof staffEntry.ChordContainers)[number] | undefined
      )[]) {
        const root = chord?.RootPitch
        if (chord === undefined || root === undefined) continue
        const bass = chord.BassPitch
        // ChordKind は，知らない <kind> の値のとき undefined になる（型には表れない）
        const kind = chord.ChordKind as ChordSymbolEnum | undefined
        chords.push({
          offsetWholeNotes: container.Timestamp.RealValue,
          rootPitchClass: pitchClassOf(root.FundamentalNote, root.AccidentalHalfTones),
          kindName: kind === undefined ? null : (chordKindName(kind) ?? null),
          bassPitchClass:
            bass === undefined
              ? null
              : pitchClassOf(bass.FundamentalNote, bass.AccidentalHalfTones),
        })
      }
    }
  }
  return chords
}

/** 鳴らす音 1 つの材料．休符・小さく書かれた音（キュー）・装飾音は null */
function toWalkedNote(note: Note, staves: readonly Staff[]): WalkedNote | null {
  if (note.isRest() || note.Pitch === undefined || note.IsCueNote || note.IsGraceNote) return null
  const tie = note.NoteTie
  const indexInTie = tie === undefined ? -1 : tie.Notes.indexOf(note)
  const tremoloStrokes = singleTremoloStrokesOf(note)
  return {
    lengthWholeNotes: note.Length.RealValue,
    midi: note.halfTone + HALF_TONE_TO_MIDI_OFFSET,
    staffIndex: Math.max(0, staves.indexOf(note.ParentStaff)),
    isTiedFromPrevious: indexInTie > 0,
    isTiedToNext: tie !== undefined && indexInTie >= 0 && indexInTie < tie.Notes.length - 1,
    ...(tremoloStrokes > 0 ? { tremoloStrokes } : {}),
  }
}

/**
 * 1 つの音符のトレモロ（<tremolo type="single">）の斜線の本数．トレモロでなければ 0．
 * 2 音の間のトレモロ（type="start"・"stop"）と，本数の無いトレモロ（unmeasured）は扱わない（0 にする）
 */
function singleTremoloStrokesOf(note: Note): number {
  // TremoloInfo は，トレモロの無い音符では undefined になる（型には表れない）
  const info = note.TremoloInfo as Note['TremoloInfo'] | undefined
  if (info === undefined || info.tremoloUnmeasured) return 0
  if (info.tremoloBetweenNotes !== undefined) return 0
  if (info.tremoloBetweenNotesStart === true || info.tremoloBetweenNotesStop === true) return 0
  const strokes = info.tremoloStrokes
  return Number.isInteger(strokes) && strokes > 0 ? strokes : 0
}

/**
 * 装飾音のまとまり 1 つ（同時に鳴らす音）．休符・小さく書かれた音だけのときは null．
 * 本来の音の後に付く装飾音（小節の終わりの装飾音を前の音に付けたもの）は，鳴らす位置が決められないため鳴らさない（null）
 */
function toGraceGroup(voiceEntry: VoiceEntry, staves: readonly Staff[]): WalkedGraceGroup | null {
  if (voiceEntry.GraceAfterMainNote) return null
  const notes = voiceEntry.Notes.filter(
    (note) => !note.isRest() && note.Pitch !== undefined && !note.IsCueNote,
  )
  const first = notes[0]
  if (first === undefined) return null
  return {
    staffIndex: Math.max(0, staves.indexOf(first.ParentStaff)),
    midis: notes.map((note) => note.halfTone + HALF_TONE_TO_MIDI_OFFSET),
  }
}

/**
 * MusicXML から読んだグリッサンドを，同じ位置の音に付ける．
 * 同じ段の音のうち，書かれた高さに最も近い音に付ける（和音の中の 1 音に付いたグリッサンドを見分けるため）
 * @param notes 同じ位置で鳴り始める音
 * @param marks 同じ小節・同じ位置のグリッサンド
 */
function withGlissandos(
  notes: readonly WalkedNote[],
  marks: readonly XmlGlissandoMark[],
): WalkedNote[] {
  const result = [...notes]
  for (const mark of marks) {
    let bestIndex = -1
    for (const [index, note] of result.entries()) {
      if (note.staffIndex !== mark.staffIndex) continue
      const best = result[bestIndex]
      if (best === undefined || Math.abs(note.midi - mark.midi) < Math.abs(best.midi - mark.midi)) {
        bestIndex = index
      }
    }
    const target = result[bestIndex]
    if (target === undefined) continue
    result[bestIndex] = {
      ...target,
      glissandoStarts: [...(target.glissandoStarts ?? []), ...mark.starts],
      glissandoStopNumbers: [...(target.glissandoStopNumbers ?? []), ...mark.stopNumbers],
    }
  }
  return result
}
