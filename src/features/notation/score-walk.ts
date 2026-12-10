// OSMD が読み込んだ楽譜を，カーソルと同じ順（繰り返し記号を展開した再生順）に頭から終わりまでたどり，
// 再生用データの材料（ScoreWalk）を取り出す．拍数への変換やタイの結合は src/domain/ で行う．
import type { MusicSheet, Note, Staff } from 'opensheetmusicdisplay'
import type {
  ScoreWalk,
  WalkedMeasure,
  WalkedNote,
  WalkedPosition,
} from '../../domain/playback-score-builder.ts'

/** OSMD の音の高さ（halfTone）と MIDI ノート番号の差．OSMD では中央のド（C4）の halfTone が 48 */
const HALF_TONE_TO_MIDI_OFFSET = 12

/**
 * 楽譜を再生順にたどる．
 * カーソル（Cursor.next()）と同じ反復子を使い，同じ順で止まる．カーソルが止まらない位置
 * （表示されない音符しか無い位置）も音を拾うためにたどり，isCursorStop で区別する．
 * @param skipInvisibleNotes カーソルの SkipInvisibleNotes と同じ値（カーソルが止まる位置を合わせるため）
 */
export function walkScore(sheet: MusicSheet, skipInvisibleNotes: boolean): ScoreWalk {
  const staves = sheet.Staves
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
    if (current === null || measureStart !== currentMeasureStart) {
      const timeSignature = sourceMeasure.ActiveTimeSignature
      current = {
        sourceIndex: sourceMeasure.measureListIndex,
        lengthWholeNotes: sourceMeasure.Duration.RealValue,
        beatsPerMeasure: timeSignature.Numerator,
        beatUnit: timeSignature.Denominator,
        positions: [],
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
    for (const voiceEntry of iterator.CurrentVoiceEntries) {
      // 装飾音は再生しない（SPEC_01「再生の対象にしないもの」）
      if (voiceEntry.IsGrace) continue
      for (const note of voiceEntry.Notes) {
        const walked = toWalkedNote(note, staves)
        if (walked !== null) position.notes.push(walked)
      }
    }
    current.positions.push(position)
    isFirstPosition = false
    iterator.moveToNext()
  }
  return { measures }
}

/** 鳴らす音 1 つの材料．休符・小さく書かれた音（キュー）・装飾音は null */
function toWalkedNote(note: Note, staves: readonly Staff[]): WalkedNote | null {
  if (note.isRest() || note.Pitch === undefined || note.IsCueNote || note.IsGraceNote) return null
  const tie = note.NoteTie
  const indexInTie = tie === undefined ? -1 : tie.Notes.indexOf(note)
  return {
    lengthWholeNotes: note.Length.RealValue,
    midi: note.halfTone + HALF_TONE_TO_MIDI_OFFSET,
    staffIndex: Math.max(0, staves.indexOf(note.ParentStaff)),
    isTiedFromPrevious: indexInTie > 0,
    isTiedToNext: tie !== undefined && indexInTie >= 0 && indexInTie < tie.Notes.length - 1,
  }
}
