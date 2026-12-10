// 楽譜を再生順にたどった結果（ScoreWalk）から，再生用データ（PlaybackScore）を組み立てる純粋な関数．
// 楽譜をたどる部分（OSMD に触れる部分）は src/features/notation/score-walk.ts にあり，ここでは計算だけを行う．
import { isSameBeat, wholeNotesToBeats } from './beats.ts'
import { DEFAULT_BPM } from './playback-score.ts'
import type {
  CursorStep,
  Hand,
  MeasureInfo,
  NoteEvent,
  PlaybackScore,
  TempoMark,
} from './playback-score.ts'

/** 楽譜をたどって見つけた音 1 つ（タイを結ぶ前．長さは全音符 = 1） */
export interface WalkedNote {
  /** 音の長さ（全音符 = 1．タイの先の音は含まない） */
  lengthWholeNotes: number
  /** 音の高さ（MIDI ノート番号．中央のド = 60） */
  midi: number
  /** 楽譜全体での譜表の番号（0 始まり．上の段から数える） */
  staffIndex: number
  /** 前の音からタイでつながっているか */
  isTiedFromPrevious: boolean
  /** 次の音へタイでつながっているか */
  isTiedToNext: boolean
}

/** 楽譜をたどって止まった位置 1 つ（どちらかの譜表に音符か休符が始まる時点） */
export interface WalkedPosition {
  /** 小節の頭からの位置（全音符 = 1） */
  offsetWholeNotes: number
  /** カーソルがこの位置に止まるか（表示されない音符しか無い位置では止まらない） */
  isCursorStop: boolean
  /** この位置で効いているテンポ（4 分音符 / 分）．MusicXML にテンポが書かれていなければ null */
  bpm: number | null
  /** この位置で鳴り始める音（休符は含まない） */
  notes: WalkedNote[]
}

/** 楽譜をたどって通った小節 1 つ．繰り返しで 2 度通る小節は 2 度現れる */
export interface WalkedMeasure {
  /** 楽譜上の小節の通し番号（0 始まり） */
  sourceIndex: number
  /** 小節の長さ（全音符 = 1．弱起の小節は拍子より短い） */
  lengthWholeNotes: number
  /** 拍子の分子（4/4 の 4） */
  beatsPerMeasure: number
  /** 拍子の分母（4/4 の下の 4） */
  beatUnit: number
  /** 小節の中の位置（前から順） */
  positions: WalkedPosition[]
}

/** 楽譜を頭から終わりまで再生順にたどった結果 */
export interface ScoreWalk {
  /** 再生順の小節 */
  measures: WalkedMeasure[]
}

/** タイを結ぶ前の音（位置と長さは拍数） */
export interface TiedNoteEvent extends NoteEvent {
  isTiedFromPrevious: boolean
  isTiedToNext: boolean
}

/**
 * 譜表の番号から手を決める（SPEC_02「再生用データ」）．
 * 1 段目は右手，2 段目以降は左手．譜表が 1 段だけならすべて右手になる．
 * @param staffIndex 楽譜全体での譜表の番号（0 始まり）
 */
export function handOfStaff(staffIndex: number): Hand {
  if (staffIndex < 0 || !Number.isInteger(staffIndex)) {
    throw new Error(`譜表の番号が不正です: ${staffIndex}`)
  }
  return staffIndex === 0 ? 'right' : 'left'
}

/** 再生順の小節を，頭の位置（拍数）を積み上げて並べる */
export function layOutMeasures(measures: readonly WalkedMeasure[]): MeasureInfo[] {
  const result: MeasureInfo[] = []
  let startTime = 0
  for (const measure of measures) {
    if (measure.lengthWholeNotes < 0) {
      throw new Error(`小節の長さが負です: ${measure.lengthWholeNotes}`)
    }
    const duration = wholeNotesToBeats(measure.lengthWholeNotes)
    result.push({
      sourceIndex: measure.sourceIndex,
      startTime,
      duration,
      beatsPerMeasure: measure.beatsPerMeasure,
      beatUnit: measure.beatUnit,
    })
    startTime += duration
  }
  return result
}

/**
 * タイでつながった音を 1 つにまとめる．
 * 前の音からタイでつながる音は，同じ手・同じ高さで，ちょうどその位置で終わる音に長さを足す．
 * つなぐ先の音が見つからない（繰り返しで飛んだ等）ときは，別の音として鳴らす．
 * @param notes 鳴り始める位置の順に並べた音
 * @returns まとめた音（鳴り始める位置の順）
 */
export function mergeTiedNotes(notes: readonly TiedNoteEvent[]): NoteEvent[] {
  const merged: NoteEvent[] = []
  /** 次の音へタイが続いている音（手と高さごと）．merged の添字 */
  const openTies = new Map<string, number>()
  for (const note of notes) {
    const key = `${note.hand}:${note.midi}`
    const openIndex = openTies.get(key)
    const open = openIndex === undefined ? undefined : merged[openIndex]
    if (
      note.isTiedFromPrevious &&
      openIndex !== undefined &&
      open !== undefined &&
      isSameBeat(open.time + open.duration, note.time)
    ) {
      merged[openIndex] = { ...open, duration: open.duration + note.duration }
      if (!note.isTiedToNext) openTies.delete(key)
      continue
    }
    merged.push({ time: note.time, duration: note.duration, midi: note.midi, hand: note.hand })
    if (note.isTiedToNext) {
      openTies.set(key, merged.length - 1)
    } else {
      openTies.delete(key)
    }
  }
  return merged
}

/**
 * 各位置で効いているテンポから，テンポの指定の並びを作る．
 * 続けて同じテンポのところは 1 つにまとめる．先頭は必ず time = 0 で，
 * テンポが書かれていない（null の）ところは DEFAULT_BPM とする．
 * @param points 位置（拍数）の順に並べた，各位置で効いているテンポ
 */
export function collectTempoMarks(
  points: readonly { time: number; bpm: number | null }[],
): TempoMark[] {
  const marks: TempoMark[] = [{ time: 0, bpm: points[0]?.bpm ?? DEFAULT_BPM }]
  for (const point of points) {
    const bpm = point.bpm ?? DEFAULT_BPM
    const last = marks[marks.length - 1]
    if (last === undefined || last.bpm === bpm) continue
    if (isSameBeat(last.time, point.time)) {
      marks[marks.length - 1] = { time: last.time, bpm }
    } else {
      marks.push({ time: point.time, bpm })
    }
  }
  return marks
}

/** 楽譜をたどった結果から，再生用データを組み立てる */
export function buildPlaybackScore(walk: ScoreWalk): PlaybackScore {
  const measures = layOutMeasures(walk.measures)
  const tiedNotes: TiedNoteEvent[] = []
  const steps: CursorStep[] = []
  const tempoPoints: { time: number; bpm: number | null }[] = []
  walk.measures.forEach((measure, measureIndex) => {
    const startTime = measures[measureIndex]?.startTime ?? 0
    for (const position of measure.positions) {
      const time = startTime + wholeNotesToBeats(position.offsetWholeNotes)
      if (position.isCursorStop) steps.push({ time, measureIndex })
      tempoPoints.push({ time, bpm: position.bpm })
      for (const note of position.notes) {
        tiedNotes.push({
          time,
          duration: wholeNotesToBeats(note.lengthWholeNotes),
          midi: note.midi,
          hand: handOfStaff(note.staffIndex),
          isTiedFromPrevious: note.isTiedFromPrevious,
          isTiedToNext: note.isTiedToNext,
        })
      }
    }
  })
  return {
    notes: mergeTiedNotes(tiedNotes),
    steps,
    measures,
    tempos: collectTempoMarks(tempoPoints),
  }
}
