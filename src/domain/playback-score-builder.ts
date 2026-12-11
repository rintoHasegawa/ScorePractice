// 楽譜を再生順にたどった結果（ScoreWalk）から，再生用データ（PlaybackScore）を組み立てる純粋な関数．
// 楽譜をたどる部分（OSMD に触れる部分）は src/features/notation/score-walk.ts にあり，ここでは計算だけを行う．
import { BEAT_EPSILON, isSameBeat, wholeNotesToBeats } from './beats.ts'
import { chordKindOf } from './chords.ts'
import { GLISSANDO_VELOCITY, planGlissando } from './glissando.ts'
import { GRACE_VELOCITY, placeGraceNotes } from './grace-notes.ts'
import { DEFAULT_BPM } from './playback-score.ts'
import { tempoAt } from './playback-timeline.ts'
import { swingTime } from './swing.ts'
import type { Swing, SwingSegment } from './swing.ts'
import { TREMOLO_REPEAT_VELOCITY, tremoloIntervalBeats, tremoloStrikes } from './tremolo.ts'
import type {
  ChordEvent,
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
  /** トレモロ（1 つの音符の打ち直し）の斜線の本数（1 = 8 分，2 = 16 分，3 = 32 分）．トレモロでなければ省略 */
  tremoloStrokes?: number
  /** この音から始まるグリッサンド．無ければ省略 */
  glissandoStarts?: WalkedGlissandoStart[]
  /** この音で終わるグリッサンドの番号（MusicXML の number）．無ければ省略 */
  glissandoStopNumbers?: number[]
}

/** 音から始まるグリッサンド 1 つ */
export interface WalkedGlissandoStart {
  /** MusicXML の number．同じ番号の終わり（stop）と組にする */
  number: number
  /**
   * 終わりの音が楽譜に無い（線が宙で終わる）ときの終わりの高さ（MIDI ノート番号）．
   * 終わりの音がある（同じ番号の stop で終わる）ときは null
   */
  endMidi: number | null
}

/** 本来の音の前に鳴らす装飾音のまとまり 1 つ（同時に鳴らす音．和音の装飾音なら 2 つ以上） */
export interface WalkedGraceGroup {
  /** 楽譜全体での譜表の番号（0 始まり） */
  staffIndex: number
  /** 音の高さ（MIDI ノート番号） */
  midis: number[]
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
  /** この位置の音の前に鳴らす装飾音（楽譜の順）．無ければ省略 */
  graces?: WalkedGraceGroup[]
  /** この位置で効いているスウィング．省略・null はスウィングしない */
  swing?: Swing | null
}

/** 楽譜をたどって見つけたコード名 1 つ（MusicXML の <harmony>） */
export interface WalkedChord {
  /** 小節の頭からの位置（全音符 = 1） */
  offsetWholeNotes: number
  /** 根音の音名（0〜11．0 = C） */
  rootPitchClass: number
  /** 種類の名前（MusicXML の <kind> の値，または OSMD の種類の名前）．読めなかったときは null */
  kindName: string | null
  /** 分数コードのベース音の音名（0〜11）．分数コードでなければ null */
  bassPitchClass: number | null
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
  /** 小節の中のコード名（前から順）．無ければ省略してよい */
  chords?: WalkedChord[]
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
  return mergeTiedNotesWithIndex(notes).merged
}

/** mergeTiedNotes の結果と，元の音（notes の添字）ごとの，まとめた先の音（merged の添字） */
function mergeTiedNotesWithIndex(notes: readonly TiedNoteEvent[]): {
  merged: NoteEvent[]
  mergedIndexOf: number[]
} {
  const merged: NoteEvent[] = []
  const mergedIndexOf: number[] = []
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
      mergedIndexOf.push(openIndex)
      if (!note.isTiedToNext) openTies.delete(key)
      continue
    }
    merged.push({
      time: note.time,
      duration: note.duration,
      midi: note.midi,
      hand: note.hand,
      ...(note.velocity === undefined ? {} : { velocity: note.velocity }),
    })
    mergedIndexOf.push(merged.length - 1)
    if (note.isTiedToNext) {
      openTies.set(key, merged.length - 1)
    } else {
      openTies.delete(key)
    }
  }
  return { merged, mergedIndexOf }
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

/**
 * 各小節のコード名を，再生順の位置（拍数）に並べる．同じ位置に 2 つ以上あるときは，先のもの（上の段のもの）を使う
 * @param measures 再生順の小節（layOutMeasures の結果と同じ並び）
 */
export function collectChords(
  walked: readonly WalkedMeasure[],
  measures: readonly MeasureInfo[],
): ChordEvent[] {
  const chords: ChordEvent[] = []
  walked.forEach((measure, measureIndex) => {
    const startTime = measures[measureIndex]?.startTime ?? 0
    const inMeasure = [...(measure.chords ?? [])].sort(
      (a, b) => a.offsetWholeNotes - b.offsetWholeNotes,
    )
    for (const chord of inMeasure) {
      const time = startTime + wholeNotesToBeats(chord.offsetWholeNotes)
      const last = chords[chords.length - 1]
      if (last !== undefined && isSameBeat(last.time, time)) continue
      chords.push({
        time,
        rootPitchClass: chord.rootPitchClass,
        kind: chordKindOf(chord.kindName),
        bassPitchClass: chord.bassPitchClass,
      })
    }
  })
  return chords
}

/** 楽譜をたどって見つけた音 1 つの，位置と長さを拍数にしたもの（タイを結ぶ前．スウィングを掛ける前） */
interface SourceNote {
  time: number
  duration: number
  midi: number
  hand: Hand
  walked: WalkedNote
}

/** 装飾音を置く位置 1 つ（スウィングを掛ける前） */
interface GraceSite {
  /** 本来の音の位置（拍数） */
  time: number
  /** その位置の小節の頭（拍数） */
  measureStartTime: number
  groups: WalkedGraceGroup[]
}

/** 2 つのスウィングの指定が同じか */
function isSameSwing(a: Swing | null, b: Swing | null): boolean {
  if (a === null || b === null) return a === b
  return a.first === b.first && a.second === b.second && isSameBeat(a.unitBeats, b.unitBeats)
}

/**
 * 楽譜をたどった結果から，再生用データを組み立てる．
 * 奏法（SPEC_01「奏法の再生」）は，鳴らす音として展開して notes に入れる．カーソルの止まる位置（steps）は増やさない．
 * 1. スウィング: 効いている区間の裏拍の位置（音の頭と終わり・カーソル・テンポ・コード名）を遅らせる
 * 2. トレモロ: 音の長さの間，同じ音を打ち直す（タイの先にもトレモロがあれば続ける）
 * 3. タイを結ぶ
 * 4. グリッサンド: 始まりの音を縮め，途中の白鍵を足す
 * 5. 装飾音: 本来の音の直前に足す（前に置けなければ本来の音を遅らせる）
 */
export function buildPlaybackScore(walk: ScoreWalk): PlaybackScore {
  const measures = layOutMeasures(walk.measures)
  const sourceNotes: SourceNote[] = []
  const graceSites: GraceSite[] = []
  const straightSteps: CursorStep[] = []
  const tempoPoints: { time: number; bpm: number | null }[] = []
  const swingSegments: SwingSegment[] = []
  walk.measures.forEach((measure, measureIndex) => {
    const startTime = measures[measureIndex]?.startTime ?? 0
    for (const position of measure.positions) {
      const time = startTime + wholeNotesToBeats(position.offsetWholeNotes)
      if (position.isCursorStop) straightSteps.push({ time, measureIndex })
      tempoPoints.push({ time, bpm: position.bpm })
      const swing = position.swing ?? null
      const lastSwing = swingSegments[swingSegments.length - 1]
      if (!isSameSwing(lastSwing?.swing ?? null, swing)) swingSegments.push({ time, swing })
      for (const note of position.notes) {
        sourceNotes.push({
          time,
          duration: wholeNotesToBeats(note.lengthWholeNotes),
          midi: note.midi,
          hand: handOfStaff(note.staffIndex),
          walked: note,
        })
      }
      if (position.graces !== undefined && position.graces.length > 0) {
        graceSites.push({ time, measureStartTime: startTime, groups: position.graces })
      }
    }
  })
  const swung = (time: number) => swingTime(time, measures, swingSegments)
  const steps = straightSteps.map((step) => ({ ...step, time: swung(step.time) }))
  const tempos = collectTempoMarks(
    tempoPoints.map((point) => ({ time: swung(point.time), bpm: point.bpm })),
  )

  // トレモロを打ち直しに展開してから，タイを結ぶ
  const tiedNotes: TiedNoteEvent[] = []
  /** sourceNotes の添字ごとの，最初の tiedNotes の添字 */
  const firstTiedIndexOf: number[] = []
  for (const source of sourceNotes) {
    const time = swung(source.time)
    const duration = swung(source.time + source.duration) - time
    firstTiedIndexOf.push(tiedNotes.length)
    tiedNotes.push(...tremoloNotesOf(source, time, duration, tempos))
  }
  const { merged, mergedIndexOf } = mergeTiedNotesWithIndex(tiedNotes)
  const notes = [...merged]
  const added: NoteEvent[] = []
  const mergedIndexOfSource = (sourceIndex: number): number | undefined => {
    const tiedIndex = firstTiedIndexOf[sourceIndex]
    return tiedIndex === undefined ? undefined : mergedIndexOf[tiedIndex]
  }

  addGlissandos(sourceNotes, mergedIndexOfSource, merged, notes, added, tempos)
  for (const site of graceSites) {
    addGraceNotes({ ...site, time: swung(site.time) }, notes, added)
  }

  const chords = collectChords(walk.measures, measures).map((chord) => ({
    ...chord,
    time: swung(chord.time),
  }))
  // 足した音を位置の順に混ぜる（同じ位置では元の順を保つ）
  const allNotes = [...notes, ...added].sort((a, b) =>
    isSameBeat(a.time, b.time) ? 0 : a.time - b.time,
  )
  return {
    notes: allNotes,
    steps,
    measures,
    tempos,
    // コード名の無い楽譜では項目ごと省く（コード名の無い楽譜の再生用データの形を変えない）
    ...(chords.length > 0 ? { chords } : {}),
  }
}

/**
 * 音 1 つを，タイを結ぶ前の音にする．トレモロの音は打ち直しの数だけに分ける．
 * 打ち直しの頭はタイを結ばず（打ち直すため），最後の 1 打だけが次の音へのタイを引き継ぐ
 * （タイの先にトレモロが無ければ，最後の 1 打をそのまま伸ばす）
 */
function tremoloNotesOf(
  source: SourceNote,
  time: number,
  duration: number,
  tempos: readonly TempoMark[],
): TiedNoteEvent[] {
  const base = { midi: source.midi, hand: source.hand }
  const strokes = source.walked.tremoloStrokes ?? 0
  if (strokes < 1 || duration <= BEAT_EPSILON) {
    return [
      {
        ...base,
        time,
        duration,
        isTiedFromPrevious: source.walked.isTiedFromPrevious,
        isTiedToNext: source.walked.isTiedToNext,
      },
    ]
  }
  const interval = tremoloIntervalBeats(strokes, tempoAt(tempos, time))
  const strikes = tremoloStrikes(time, duration, interval)
  return strikes.map((strike, index) => {
    const isRepeat = index > 0 || source.walked.isTiedFromPrevious
    return {
      ...base,
      time: strike.time,
      duration: strike.duration,
      isTiedFromPrevious: false,
      isTiedToNext: index === strikes.length - 1 && source.walked.isTiedToNext,
      ...(isRepeat ? { velocity: TREMOLO_REPEAT_VELOCITY } : {}),
    }
  })
}

/**
 * グリッサンドを組にして，鳴らす音を足す（再生順にたどり，start と同じ番号の次の stop を組にする）．
 * 宙で終わるもの（終わりの高さが書かれた start）は，始まりの音の長さの終わりに終わりの高さへ届かせる．
 * 組にならない start・stop は無視する
 * @param merged タイを結んだ音（グリッサンドの位置と長さを求める元．書き換えない）
 * @param notes 書き換える音（始まりの音を縮める）．merged と同じ並び
 * @param added 足す音を入れる先
 */
function addGlissandos(
  sourceNotes: readonly SourceNote[],
  mergedIndexOfSource: (sourceIndex: number) => number | undefined,
  merged: readonly NoteEvent[],
  notes: NoteEvent[],
  added: NoteEvent[],
  tempos: readonly TempoMark[],
): void {
  /** 終わりを待っているグリッサンド（番号ごと）．merged の添字 */
  const openStarts = new Map<number, number>()
  const play = (startIndex: number, endMidi: number, endTime: number, isEndIncluded: boolean) => {
    const start = merged[startIndex]
    const current = notes[startIndex]
    if (start === undefined || current === undefined) return
    const plan = planGlissando({
      startTime: start.time,
      startMidi: start.midi,
      endMidi,
      endTime,
      isEndIncluded,
      bpm: tempoAt(tempos, start.time),
    })
    if (plan === null) return
    notes[startIndex] = { ...current, duration: Math.min(current.duration, plan.startDuration) }
    const velocity = (start.velocity ?? 1) * GLISSANDO_VELOCITY
    for (const glide of plan.glide) added.push({ ...glide, hand: start.hand, velocity })
  }
  sourceNotes.forEach((source, sourceIndex) => {
    const mergedIndex = mergedIndexOfSource(sourceIndex)
    const note = mergedIndex === undefined ? undefined : merged[mergedIndex]
    if (mergedIndex === undefined || note === undefined) return
    // 1 つの音が前のグリッサンドの終わりと次のグリッサンドの始まりを兼ねることがあるため，終わりを先に見る
    for (const number of source.walked.glissandoStopNumbers ?? []) {
      const startIndex = openStarts.get(number)
      if (startIndex === undefined) continue
      openStarts.delete(number)
      play(startIndex, note.midi, note.time, false)
    }
    for (const start of source.walked.glissandoStarts ?? []) {
      if (start.endMidi === null) {
        openStarts.set(start.number, mergedIndex)
      } else {
        play(mergedIndex, start.endMidi, note.time + note.duration, true)
      }
    }
  })
}

/**
 * 1 つの位置の装飾音を足す．手ごとに，その手の本来の音（同じ位置で鳴り始める音）の前に置く．
 * 置ける場所は，小節の頭と，同じ手の直前の音の鳴り始めより後とする（小節をまたがない．ループ・途中からの再生で
 * 装飾音だけが前の小節に取り残されないため）．置けなければ本来の音を遅らせる（src/domain/grace-notes.ts）
 * @param notes 書き換える音（本来の音を遅らせる）
 * @param added 足す音を入れる先（足した音も「直前の音」に数える）
 */
function addGraceNotes(site: GraceSite, notes: NoteEvent[], added: NoteEvent[]): void {
  const groupsByHand = new Map<Hand, number[][]>()
  for (const group of site.groups) {
    if (group.midis.length === 0) continue
    const hand = handOfStaff(group.staffIndex)
    groupsByHand.set(hand, [...(groupsByHand.get(hand) ?? []), group.midis])
  }
  for (const [hand, groups] of groupsByHand) {
    const mainIndices: number[] = []
    let previousOnset = Number.NEGATIVE_INFINITY
    notes.forEach((note, index) => {
      if (note.hand !== hand) return
      if (isSameBeat(note.time, site.time)) {
        mainIndices.push(index)
      } else if (note.time < site.time) {
        previousOnset = Math.max(previousOnset, note.time)
      }
    })
    for (const note of added) {
      if (note.hand === hand && note.time < site.time - BEAT_EPSILON) {
        previousOnset = Math.max(previousOnset, note.time)
      }
    }
    const mainDurations = mainIndices.map((index) => notes[index]?.duration ?? 0)
    const placement = placeGraceNotes(
      groups.length,
      site.time,
      Math.max(site.measureStartTime, previousOnset),
      mainDurations.length > 0 ? Math.min(...mainDurations) : null,
    )
    if (placement.mainDelayBeats > 0) {
      for (const index of mainIndices) {
        const main = notes[index]
        if (main === undefined) continue
        notes[index] = {
          ...main,
          time: main.time + placement.mainDelayBeats,
          duration: Math.max(main.duration - placement.mainDelayBeats, BEAT_EPSILON),
        }
      }
    }
    groups.forEach((midis, groupIndex) => {
      const time = placement.times[groupIndex]
      if (time === undefined) return
      for (const midi of midis) {
        added.push({
          time,
          duration: placement.durationBeats,
          midi,
          hand,
          velocity: GRACE_VELOCITY,
        })
      }
    })
  }
}
