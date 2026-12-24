// 楽譜を再生順にたどった結果（ScoreWalk）から，再生用データ（PlaybackScore）を組み立てる純粋な関数．
// 楽譜をたどる部分（OSMD に触れる部分）は src/features/notation/score-walk.ts にあり，ここでは計算だけを行う．
import { BEAT_EPSILON, SECONDS_PER_MINUTE, isSameBeat, wholeNotesToBeats } from './beats.ts'
import { chordKindOf } from './chords.ts'
import { planGlissando } from './glissando.ts'
import { GRACE_VELOCITY, placeGraceNotes } from './grace-notes.ts'
import { tempoAt } from './playback-timeline.ts'
import { swingExemptTimes, swingTime } from './swing.ts'
import type { Swing, SwingSegment } from './swing.ts'
import { writtenBpmOrDefault } from './tempo.ts'
import {
  JITTER_SALT_PER_BEAT,
  TREMOLO_OVERLAP_SEC,
  planTremolo,
  tremoloNoteSpans,
  tremoloPartScale,
} from './tremolo.ts'
import type { TremoloNoteSpan, TremoloPart, TremoloStrike } from './tremolo.ts'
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
  /**
   * パートごとの譜表の数（楽譜の上のパートから．合計は楽譜全体の譜表の数）．パートの役割（ピアノ・メロディ）を決めるのに使う．
   * 省略したときは，パートの区別をせずに譜表の番号だけで手を決める（handOfStaff）
   */
  partStaffCounts?: number[]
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

/** ピアノのパートとみなす，パートの譜表の数（上の段 = 右手，下の段 = 左手） */
const PIANO_STAFF_COUNT = 2

/**
 * 譜表ごとの音の受け持ちを決める（SPEC_02「パートの役割の決め方」）．
 * パートが 2 つ以上あり，その中に譜表が 2 段のパートがあれば，最初のそのパートをピアノとし，上の段を右手，下の段を左手，
 * それ以外のパートの譜表をすべてメロディにする．そうでなければ handOfStaff と同じ（1 段目が右手，それ以外が左手．メロディなし）
 * @param partStaffCounts パートごとの譜表の数（楽譜の上のパートから）
 * @returns 楽譜全体の譜表の番号（0 始まり）ごとの受け持ち
 */
export function handsOfStaves(partStaffCounts: readonly number[]): Hand[] {
  for (const count of partStaffCounts) {
    if (count < 0 || !Number.isInteger(count)) {
      throw new Error(`パートの譜表の数が不正です: ${count}`)
    }
  }
  const staffCount = partStaffCounts.reduce((sum, count) => sum + count, 0)
  const pianoPartIndex =
    partStaffCounts.length >= 2 ? partStaffCounts.indexOf(PIANO_STAFF_COUNT) : -1
  if (pianoPartIndex < 0) {
    return Array.from({ length: staffCount }, (_, staffIndex) => handOfStaff(staffIndex))
  }
  const hands: Hand[] = []
  partStaffCounts.forEach((count, partIndex) => {
    for (let staffInPart = 0; staffInPart < count; staffInPart += 1) {
      if (partIndex !== pianoPartIndex) {
        hands.push('melody')
      } else {
        hands.push(staffInPart === 0 ? 'right' : 'left')
      }
    }
  })
  return hands
}

/** 楽譜全体の譜表の番号（0 始まり）ごとの，パートの番号（0 始まり） */
function partsOfStaves(partStaffCounts: readonly number[]): number[] {
  return partStaffCounts.flatMap((count, partIndex) =>
    Array.from({ length: count }, () => partIndex),
  )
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
  /**
   * 次の音へタイが続いている音（手と高さごと）．merged の添字．
   * 2 つの声部が同じ高さの音を持つと同時に 2 つ以上になるため，すべて持っておき，終わりの位置が合うものにつなぐ
   */
  const openTies = new Map<string, number[]>()
  for (const note of notes) {
    const key = `${note.hand}:${note.midi}`
    const openIndices = openTies.get(key) ?? []
    const openIndex = note.isTiedFromPrevious
      ? openIndices.find((index) => {
          const candidate = merged[index]
          return (
            candidate !== undefined && isSameBeat(candidate.time + candidate.duration, note.time)
          )
        })
      : undefined
    const open = openIndex === undefined ? undefined : merged[openIndex]
    if (openIndex !== undefined && open !== undefined) {
      merged[openIndex] = { ...open, duration: open.duration + note.duration }
      mergedIndexOf.push(openIndex)
      if (!note.isTiedToNext) {
        openTies.set(
          key,
          openIndices.filter((index) => index !== openIndex),
        )
      }
      continue
    }
    merged.push({
      time: note.time,
      duration: note.duration,
      midi: note.midi,
      hand: note.hand,
      ...(note.velocity === undefined ? {} : { velocity: note.velocity }),
      ...(note.isSoft === true ? { isSoft: true } : {}),
    })
    mergedIndexOf.push(merged.length - 1)
    if (note.isTiedToNext) openTies.set(key, [...openIndices, merged.length - 1])
  }
  return { merged, mergedIndexOf }
}

/**
 * 各位置で効いているテンポから，テンポの指定の並びを作る．
 * 続けて同じテンポのところは 1 つにまとめる．先頭は必ず time = 0 で，
 * テンポが書かれていない（null の）ところと，0 以下・有限でないところは DEFAULT_BPM とする（writtenBpmOrDefault）．
 * @param points 位置（拍数）の順に並べた，各位置で効いているテンポ
 */
export function collectTempoMarks(
  points: readonly { time: number; bpm: number | null }[],
): TempoMark[] {
  const marks: TempoMark[] = [{ time: 0, bpm: writtenBpmOrDefault(points[0]?.bpm ?? null) }]
  for (const point of points) {
    const bpm = writtenBpmOrDefault(point.bpm)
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
 *    （遅らせると組の中の別の音を追い越す・音の長さが無くなる組は動かさない）
 * 2. トレモロ: 音の長さの間，打ち直す（両手にあれば左手と右手，片手の和音なら低い音と残りの音を交互に．
 *    タイの先にもトレモロがあれば交互の順を続ける）
 * 3. タイを結ぶ
 * 4. グリッサンド: 始まりの音を伸ばした後，終わりの直前に途中の白鍵を素早く滑らせる
 * 5. 装飾音: 本来の音の直前に足す（前に置けなければ本来の音を遅らせる）
 */
export function buildPlaybackScore(walk: ScoreWalk): PlaybackScore {
  const measures = layOutMeasures(walk.measures)
  const staffHands = handsOfStaves(walk.partStaffCounts ?? [])
  // パートの区別が無いとき・譜表の数が合わないときは，譜表の番号だけで決める
  const handOf = (staffIndex: number): Hand => staffHands[staffIndex] ?? handOfStaff(staffIndex)
  const { sourceNotes, graceSites, straightSteps, tempoPoints, swingSegments } = gatherWalk(
    walk.measures,
    measures,
    handOf,
  )
  // 遅らせると同じ組の中の別の音を追い越す・長さが無くなる組は，音・カーソル・テンポ等のどれも動かさない
  const exemptTimes = swingExemptTimes(
    sourceNotes,
    straightSteps.map((step) => step.time),
    measures,
    swingSegments,
  )
  const swung = (time: number) => swingTime(time, measures, swingSegments, exemptTimes)
  const steps = straightSteps.map((step) => ({ ...step, time: swung(step.time) }))
  const tempos = collectTempoMarks(
    tempoPoints.map((point) => ({ time: swung(point.time), bpm: point.bpm })),
  )

  const { merged, mergedIndexOfSource } = expandTremolosAndTies(sourceNotes, swung, tempos)
  const notes = [...merged]
  const added: NoteEvent[] = []

  const staffParts = partsOfStaves(walk.partStaffCounts ?? [])
  // パートの区別が無いときは，すべて同じパートとみなす
  const partOf = (staffIndex: number): number => staffParts[staffIndex] ?? 0
  addGlissandos(sourceNotes, mergedIndexOfSource, merged, notes, added, tempos, partOf, swung)
  for (const site of graceSites) {
    addGraceNotes({ ...site, time: swung(site.time) }, notes, added, handOf)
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

/** 楽譜をたどった結果を集計したもの（どれもスウィングを掛ける前） */
interface GatheredWalk {
  sourceNotes: SourceNote[]
  graceSites: GraceSite[]
  /** カーソルの止まる位置 */
  straightSteps: CursorStep[]
  /** 位置ごとのテンポの指定（指定の無い位置は null） */
  tempoPoints: { time: number; bpm: number | null }[]
  /** スウィングの指定が変わる位置ごとの区間 */
  swingSegments: SwingSegment[]
}

/** 小節を順にたどり，音・装飾音・カーソル・テンポ・スウィングの区間を集める */
function gatherWalk(
  walkedMeasures: readonly WalkedMeasure[],
  measures: readonly MeasureInfo[],
  handOf: (staffIndex: number) => Hand,
): GatheredWalk {
  const sourceNotes: SourceNote[] = []
  const graceSites: GraceSite[] = []
  const straightSteps: CursorStep[] = []
  const tempoPoints: { time: number; bpm: number | null }[] = []
  const swingSegments: SwingSegment[] = []
  walkedMeasures.forEach((measure, measureIndex) => {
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
          hand: handOf(note.staffIndex),
          walked: note,
        })
      }
      if (position.graces !== undefined && position.graces.length > 0) {
        graceSites.push({ time, measureStartTime: startTime, groups: position.graces })
      }
    }
  })
  return { sourceNotes, graceSites, straightSteps, tempoPoints, swingSegments }
}

/**
 * スウィングを掛けた位置で，トレモロを打ち直しに展開してから，タイを結ぶ．
 * mergedIndexOfSource は sourceNotes の添字から，その音（の最初の打ち直し）が入った merged の添字を返す
 */
function expandTremolosAndTies(
  sourceNotes: readonly SourceNote[],
  swung: (time: number) => number,
  tempos: readonly TempoMark[],
): {
  merged: NoteEvent[]
  mergedIndexOfSource: (sourceIndex: number) => number | undefined
} {
  const spans = sourceNotes.map((source) => {
    const time = swung(source.time)
    return { time, duration: swung(source.time + source.duration) - time }
  })
  const tremolos = planTremolos(sourceNotes, spans, tempos)
  const tremoloSpans = tremoloSpansOf(sourceNotes, spans, tremolos)
  const tiedNotes: TiedNoteEvent[] = []
  /** sourceNotes の添字ごとの，最初の tiedNotes の添字 */
  const firstTiedIndexOf: number[] = []
  sourceNotes.forEach((source, sourceIndex) => {
    const span = spans[sourceIndex] ?? { time: source.time, duration: source.duration }
    firstTiedIndexOf.push(tiedNotes.length)
    tiedNotes.push(
      ...tremoloNotesOf(
        source,
        span.time,
        span.duration,
        tremolos.get(sourceIndex) ?? null,
        tremoloSpans.get(sourceIndex) ?? null,
      ),
    )
  })
  const { merged, mergedIndexOf } = mergeTiedNotesWithIndex(tiedNotes)
  const mergedIndexOfSource = (sourceIndex: number): number | undefined => {
    const tiedIndex = firstTiedIndexOf[sourceIndex]
    return tiedIndex === undefined ? undefined : mergedIndexOf[tiedIndex]
  }
  return { merged, mergedIndexOfSource }
}

/** トレモロの音 1 つの打ち方 */
interface TremoloAssignment {
  /** その音の属するまとまり（同じ位置のトレモロの音）の打ち直し */
  strikes: TremoloStrike[]
  /** その音の組 */
  part: TremoloPart
  /** タイで続くトレモロとして打つか（最初の 1 打も打ち直しとして鳴らす） */
  isContinued: boolean
  /** その音の組の強さに掛ける割合（tremoloPartScale） */
  velocityScale: number
  /** 同じ高さの次の打と重ねる長さ（拍数） */
  overlapBeats: number
}

/** トレモロの音 1 打の位置と長さ */
interface TremoloNoteStrike extends TremoloNoteSpan {
  /** タイで続くトレモロの最初の打まで伸ばしたか（伸ばした打は次の音へのタイを引き継がない） */
  isExtended?: true
}

/**
 * トレモロの音を，同じ位置ごとにまとめて打ち方を決める．
 * 両手の音があれば，左手の音を first，右手の音を second として手の間で交互に打つ．
 * 片手だけなら，違う高さが 2 つ以上あるとき一番低い音を first，残りを second として交互に打つ．
 * 前の音からタイで続くまとまりは，同じ手を含む前のまとまりがちょうど終わる位置なら，続きとして最初の打から弱めに打ち，
 * 手の組み合わせも同じなら交互の順を続ける
 * @param spans sourceNotes の添字ごとの，スウィングを掛けた位置と長さ（拍数）
 * @returns sourceNotes の添字ごとの打ち方（トレモロの音だけ）
 */
function planTremolos(
  sourceNotes: readonly SourceNote[],
  spans: readonly { time: number; duration: number }[],
  tempos: readonly TempoMark[],
): Map<number, TremoloAssignment> {
  const groups: { time: number; members: number[] }[] = []
  sourceNotes.forEach((source, sourceIndex) => {
    const span = spans[sourceIndex]
    if ((source.walked.tremoloStrokes ?? 0) < 1 || span === undefined) return
    if (span.duration <= BEAT_EPSILON) return
    const last = groups[groups.length - 1]
    // 同じ位置の音は続けて並んでいるため，最後のまとまりだけを見ればよい
    if (last !== undefined && isSameBeat(last.time, span.time)) {
      last.members.push(sourceIndex)
    } else {
      groups.push({ time: span.time, members: [sourceIndex] })
    }
  })
  const assignments = new Map<number, TremoloAssignment>()
  /** 手ごとの，その手を含む直前のまとまりの終わる位置，手の組み合わせ，最後に打った組 */
  const lastByHand = new Map<Hand, { endTime: number; handsKey: string; part: TremoloPart }>()
  for (const group of groups) {
    const members = group.members.flatMap((sourceIndex) => {
      const source = sourceNotes[sourceIndex]
      const span = spans[sourceIndex]
      return source === undefined || span === undefined ? [] : [{ sourceIndex, source, span }]
    })
    const first = members[0]
    if (first === undefined) continue
    const hasLeft = members.some((member) => member.source.hand === 'left')
    const hasRight = members.some((member) => member.source.hand === 'right')
    const isHandAlternating = hasLeft && hasRight
    const lowMidi = Math.min(...members.map((member) => member.source.midi))
    const partOf = (source: SourceNote): TremoloPart => {
      if (isHandAlternating) return source.hand === 'left' ? 'first' : 'second'
      return source.midi === lowMidi ? 'first' : 'second'
    }
    const isAlternating =
      isHandAlternating || members.some((member) => member.source.midi !== lowMidi)
    const handsKey = isHandAlternating ? 'both' : first.source.hand
    const duration = Math.max(...members.map((member) => member.span.duration))
    // 手の組み合わせが変わっても（両手 → 片手等），タイで続くなら続きとして弱めに打つ．
    // 交互の順は，同じ組み合わせのときだけ引き継ぐ
    const last = members
      .map((member) => lastByHand.get(member.source.hand))
      .find((record) => record !== undefined && isSameBeat(record.endTime, group.time))
    const isContinued =
      members.some((member) => member.source.walked.isTiedFromPrevious) && last !== undefined
    const bpm = tempoAt(tempos, group.time)
    const strikes = planTremolo({
      time: group.time,
      duration,
      strokes: first.source.walked.tremoloStrokes ?? 1,
      bpm,
      isAlternating,
      startsWithSecond: isContinued && last?.handsKey === handsKey && last.part === 'first',
      salt: Math.round(group.time * JITTER_SALT_PER_BEAT),
    })
    const record = {
      endTime: group.time + duration,
      handsKey,
      part: strikes[strikes.length - 1]?.part ?? 'all',
    }
    for (const member of members) lastByHand.set(member.source.hand, record)
    const firstCount = members.filter((member) => partOf(member.source) === 'first').length
    const secondCount = members.length - firstCount
    for (const member of members) {
      const part = isAlternating ? partOf(member.source) : 'all'
      const velocityScale =
        part === 'all' || firstCount === 0 || secondCount === 0
          ? 1
          : part === 'first'
            ? tremoloPartScale(firstCount, secondCount)
            : tremoloPartScale(secondCount, firstCount)
      assignments.set(member.sourceIndex, {
        strikes,
        part,
        isContinued,
        velocityScale,
        overlapBeats: (TREMOLO_OVERLAP_SEC * bpm) / SECONDS_PER_MINUTE,
      })
    }
  }
  return assignments
}

/**
 * トレモロの音ごとの打ち直しの位置と長さ（tremoloNoteSpans）．
 * タイの先の音もトレモロで続くときは，最後の 1 打を，続きの音の最初の打の頭から重ねる長さだけ後まで伸ばす
 * （タイの境目で切れ目が聞こえないようにする）
 * @returns sourceNotes の添字ごとの打ち直し（トレモロの音だけ）
 */
function tremoloSpansOf(
  sourceNotes: readonly SourceNote[],
  spans: readonly { time: number; duration: number }[],
  tremolos: ReadonlyMap<number, TremoloAssignment>,
): Map<number, TremoloNoteStrike[]> {
  const result = new Map<number, TremoloNoteStrike[]>()
  for (const [sourceIndex, tremolo] of tremolos) {
    const span = spans[sourceIndex]
    if (span === undefined) continue
    const endTime = span.time + span.duration
    result.set(
      sourceIndex,
      tremoloNoteSpans(tremolo.strikes, tremolo.part, endTime, tremolo.overlapBeats),
    )
  }
  for (const [sourceIndex, tremolo] of tremolos) {
    const source = sourceNotes[sourceIndex]
    const span = spans[sourceIndex]
    const own = result.get(sourceIndex)
    const lastSpan = own?.[own.length - 1]
    if (source === undefined || span === undefined || own === undefined || lastSpan === undefined) {
      continue
    }
    if (!source.walked.isTiedToNext) continue
    const endTime = span.time + span.duration
    const nextFirst = continuedTremoloFirstSpan(sourceNotes, spans, result, sourceIndex, endTime)
    if (nextFirst === null) continue
    own[own.length - 1] = {
      ...lastSpan,
      duration: nextFirst.time + tremolo.overlapBeats - lastSpan.time,
      isExtended: true,
    }
  }
  return result
}

/**
 * sourceIndex の音からタイで続く，トレモロの音の最初の打（同じ手・同じ高さで，ちょうど endTime に始まり，
 * 前からタイでつながる音）．無ければ null
 */
function continuedTremoloFirstSpan(
  sourceNotes: readonly SourceNote[],
  spans: readonly { time: number; duration: number }[],
  tremoloSpans: ReadonlyMap<number, TremoloNoteSpan[]>,
  sourceIndex: number,
  endTime: number,
): TremoloNoteSpan | null {
  const source = sourceNotes[sourceIndex]
  if (source === undefined) return null
  for (let index = sourceIndex + 1; index < sourceNotes.length; index += 1) {
    const candidate = sourceNotes[index]
    const span = spans[index]
    if (candidate === undefined || span === undefined) continue
    if (span.time > endTime + BEAT_EPSILON) break
    if (
      candidate.hand === source.hand &&
      candidate.midi === source.midi &&
      candidate.walked.isTiedFromPrevious &&
      isSameBeat(span.time, endTime)
    ) {
      return tremoloSpans.get(index)?.[0] ?? null
    }
  }
  return null
}

/**
 * 音 1 つを，タイを結ぶ前の音にする．トレモロの音は，その音の組が打つ打ち直しの数だけに分ける．
 * 各組の最初の 1 打は元の音色・強さで，以降は柔らかい音色で弱めに鳴らす．
 * 打ち直しの頭はタイを結ばず（打ち直すため），最後の 1 打だけが次の音へのタイを引き継ぐ
 * （タイの先にトレモロが無ければ，最後の 1 打をそのまま伸ばす．あれば tremoloSpansOf で伸ばしてあるため引き継がない）
 * @param tremolo トレモロの打ち方．トレモロでなければ null
 * @param noteSpans その音の打ち直し（tremoloSpansOf の結果）．トレモロでなければ null
 */
function tremoloNotesOf(
  source: SourceNote,
  time: number,
  duration: number,
  tremolo: TremoloAssignment | null,
  noteSpans: readonly TremoloNoteStrike[] | null,
): TiedNoteEvent[] {
  const base = { midi: source.midi, hand: source.hand }
  const plain: TiedNoteEvent = {
    ...base,
    time,
    duration,
    isTiedFromPrevious: source.walked.isTiedFromPrevious,
    isTiedToNext: source.walked.isTiedToNext,
  }
  if (tremolo === null || noteSpans === null || noteSpans.length === 0) return [plain]
  if (duration <= BEAT_EPSILON) return [plain]
  return noteSpans.map((span, index) => {
    const strike = tremolo.strikes[span.strikeIndex]
    // 組ごとの最初の 1 打は元の強さ・音色で鳴らす（和音を交互に打つとき，second の組の頭も弱めない）
    const isFirst = index === 0 && !tremolo.isContinued
    const velocity = (isFirst ? 1 : (strike?.velocity ?? 1)) * tremolo.velocityScale
    const isLast = index === noteSpans.length - 1
    return {
      ...base,
      time: span.time,
      duration: span.duration,
      isTiedFromPrevious: false,
      isTiedToNext: isLast && span.isExtended !== true && source.walked.isTiedToNext,
      ...(velocity < 1 ? { velocity } : {}),
      ...(isFirst ? {} : { isSoft: true as const }),
    }
  })
}

/**
 * 音 1 つの書かれた長さの終わり（拍数．スウィングを掛ける前）．タイで続く音（同じ手・同じ高さで，ちょうど終わりの位置に
 * 始まり，前からタイでつながる音）があれば，その終わりまでたどる．
 * トレモロは打ち直しごとに分かれ，タイを結んだ音からは全体の長さが分からないため，展開する前の音から求める
 */
function writtenEndOf(sourceNotes: readonly SourceNote[], sourceIndex: number): number {
  const first = sourceNotes[sourceIndex]
  if (first === undefined) throw new Error(`音の添字が不正です: ${sourceIndex}`)
  let endTime = first.time + first.duration
  let isTiedToNext = first.walked.isTiedToNext
  for (const candidate of sourceNotes.slice(sourceIndex + 1)) {
    if (!isTiedToNext || candidate.time > endTime + BEAT_EPSILON) break
    if (
      candidate.hand === first.hand &&
      candidate.midi === first.midi &&
      candidate.walked.isTiedFromPrevious &&
      isSameBeat(candidate.time, endTime)
    ) {
      endTime = candidate.time + candidate.duration
      isTiedToNext = candidate.walked.isTiedToNext
    }
  }
  return endTime
}

/**
 * グリッサンドを組にして，鳴らす音を足す（再生順にたどり，start と，同じパートの同じ番号の次の stop を組にする）．
 * 番号はパートの中で重なるものを見分けるためのものなので，別のパートとは組にしない（同じパートの中では段をまたいでよい）．
 * 宙で終わるもの（終わりの高さが書かれた start）は，始まりの音の長さの終わりに終わりの高さへ届かせる．
 * 始まりの音の書かれた長さが終わりの音より手前で終わる（間に休符がある）ときは，その長さの中で滑らせ終え，休符は無音にする．
 * 組にならない start・stop は無視する
 * @param merged タイを結んだ音（グリッサンドの位置と長さを求める元．書き換えない）
 * @param notes 書き換える音（始まりの音の長さを変える）．merged と同じ並び
 * @param added 足す音を入れる先
 * @param partOf 譜表の番号からパートの番号を決める関数
 * @param swung 楽譜の位置（拍数）をスウィングを掛けた位置にする関数
 */
function addGlissandos(
  sourceNotes: readonly SourceNote[],
  mergedIndexOfSource: (sourceIndex: number) => number | undefined,
  merged: readonly NoteEvent[],
  notes: NoteEvent[],
  added: NoteEvent[],
  tempos: readonly TempoMark[],
  partOf: (staffIndex: number) => number,
  swung: (time: number) => number,
): void {
  /** 終わりを待っているグリッサンド（パートと番号ごと）．sourceNotes の添字 */
  const openStarts = new Map<string, number>()
  const play = (
    startIndex: number,
    endMidi: number,
    endTime: number,
    isEndIncluded: boolean,
    isRestAfter: boolean,
  ) => {
    const start = merged[startIndex]
    const current = notes[startIndex]
    if (start === undefined || current === undefined) return
    const plan = planGlissando({
      startTime: start.time,
      startMidi: start.midi,
      endMidi,
      endTime,
      isEndIncluded,
      isRestAfter,
      bpm: tempoAt(tempos, start.time),
    })
    if (plan === null) return
    // 滑らせ終える位置まで続く音は，途中の音と同じ位置まで響かせる（終わりの音の頭より後まで伸びることがある）．
    // その手前で終わる音（トレモロの最初の打）は，書かれた長さより伸ばさない
    const isHeldToEnd = current.time + current.duration >= endTime - BEAT_EPSILON
    const duration = isHeldToEnd
      ? plan.startDuration
      : Math.min(current.duration, plan.startDuration)
    notes[startIndex] = { ...current, duration }
    const baseVelocity = start.velocity ?? 1
    for (const glide of plan.glide) {
      // 途中の音は柔らかい音色で鳴らす（硬い打鍵音が粒立って聞こえないようにする）
      added.push({
        ...glide,
        hand: start.hand,
        velocity: baseVelocity * glide.velocity,
        isSoft: true,
      })
    }
  }
  sourceNotes.forEach((source, sourceIndex) => {
    const mergedIndex = mergedIndexOfSource(sourceIndex)
    const note = mergedIndex === undefined ? undefined : merged[mergedIndex]
    if (mergedIndex === undefined || note === undefined) return
    const keyOf = (number: number) => `${partOf(source.walked.staffIndex)}:${number}`
    // 1 つの音が前のグリッサンドの終わりと次のグリッサンドの始まりを兼ねることがあるため，終わりを先に見る
    for (const number of source.walked.glissandoStopNumbers ?? []) {
      const startSourceIndex = openStarts.get(keyOf(number))
      if (startSourceIndex === undefined) continue
      openStarts.delete(keyOf(number))
      const startIndex = mergedIndexOfSource(startSourceIndex)
      if (startIndex === undefined) continue
      const writtenEnd = swung(writtenEndOf(sourceNotes, startSourceIndex))
      // 終わりの音がトレモロだと，交互に打つ順によって最初の打が書かれた位置より遅れる．それを休符と取り違えないよう，
      // 書かれた位置とも比べる
      const isRestAfter = writtenEnd < Math.min(note.time, swung(source.time)) - BEAT_EPSILON
      play(startIndex, note.midi, isRestAfter ? writtenEnd : note.time, false, isRestAfter)
    }
    for (const start of source.walked.glissandoStarts ?? []) {
      if (start.endMidi === null) {
        openStarts.set(keyOf(start.number), sourceIndex)
      } else {
        play(mergedIndex, start.endMidi, note.time + note.duration, true, false)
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
 * @param handOf 譜表の番号から受け持ち（手・メロディ）を決める関数
 */
function addGraceNotes(
  site: GraceSite,
  notes: NoteEvent[],
  added: NoteEvent[],
  handOf: (staffIndex: number) => Hand,
): void {
  const groupsByHand = new Map<Hand, number[][]>()
  for (const group of site.groups) {
    if (group.midis.length === 0) continue
    const hand = handOf(group.staffIndex)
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
