// 区間ループ用の再生用データの組み立て（SPEC_02「再生用データ > 区間ループの扱い」）．
// 範囲内では繰り返し記号を無視して楽譜の並び順どおりに 1 回ずつ再生するため，範囲内の小節を楽譜の順に並べ直した
// 再生用データを別に作る．各小節は，元の再生順でその小節を最初に通ったときの音・カーソルの位置・テンポを使う．
import { isSameBeat } from './beats.ts'
import { chordIndexAt } from './chords.ts'
import type { LoopRange } from './loop-range.ts'
import { collectTempoMarks } from './playback-score-builder.ts'
import type {
  ChordEvent,
  CursorStep,
  MeasureInfo,
  NoteEvent,
  PlaybackScore,
} from './playback-score.ts'
import { tempoAt } from './playback-timeline.ts'

/** ループ用の再生用データと，元の再生用データとの対応 */
export interface LoopPlayback {
  /** 範囲内の小節を楽譜の順に並べ直した再生用データ（範囲の頭 = 0 拍．範囲の終わりが曲の終わり） */
  score: PlaybackScore
  /** ループ用の steps の添字 → 元の steps の添字（OSMD のカーソルを動かす位置）．ループ用の steps と同じ長さ */
  sourceStepIndices: number[]
}

/** 並べ直した小節 1 つ */
interface PickedMeasure {
  /** 元の再生順の小節（PlaybackScore.measures の添字） */
  measureIndex: number
  /** 元の小節 */
  measure: MeasureInfo
  /** ループ用の再生用データでの小節の頭の位置（拍数） */
  loopStartTime: number
  /** 元の位置にこの値を足すと，ループ用の位置になる（拍数） */
  shift: number
}

/** 位置（拍数）を含む，元の再生順の小節の添字．どの小節にも入らなければ -1 */
function measureIndexAt(measures: readonly MeasureInfo[], time: number): number {
  let found = -1
  for (const [index, measure] of measures.entries()) {
    if (measure.startTime > time && !isSameBeat(measure.startTime, time)) break
    if (measure.duration > 0) found = index
  }
  return found
}

/**
 * 区間ループ用の再生用データを作る．
 * - 範囲内の楽譜上の小節を，番号の順に 1 回ずつ並べる．各小節は元の再生順で最初に通ったときのものを使う
 *   （1 番かっこ・2 番かっこが両方範囲に入る場合は，どちらも楽譜の順に 1 回ずつ鳴る）
 * - 音は鳴り始める位置の小節に属する．範囲の外（または並べ直しで前に来ない小節）からタイで続いてくる音は鳴らさない
 * - 次の小節へ続く音は，ループ用の並びでも元の再生順でも次に同じ小節が続く間だけ伸ばし，そうでなければ小節の終わりで切る
 *   （範囲の外へ続く音は，範囲の終わりで切る）
 * - テンポは，各小節の頭で効いているテンポと，小節の中のテンポの変化を引き継ぐ
 * - コード名は，小節の中のものを引き継ぐ．範囲の頭と，ループ用の並びで元の再生順の次の小節が続かないところでは，
 *   小節の頭に，元の再生順でその位置に効いているコード（それより前で最後に指定されたコード）を置く
 * 範囲内の小節が再生順に 1 つも無いときは，空の再生用データ（steps が空）を返す．
 */
export function buildLoopPlayback(score: PlaybackScore, range: LoopRange): LoopPlayback {
  if (range.start > range.end) {
    throw new Error(`ループの範囲が不正です: ${range.start}〜${range.end}`)
  }
  const picked: PickedMeasure[] = []
  let loopTime = 0
  for (let sourceIndex = range.start; sourceIndex <= range.end; sourceIndex += 1) {
    const measureIndex = score.measures.findIndex((m) => m.sourceIndex === sourceIndex)
    const measure = score.measures[measureIndex]
    if (measure === undefined) continue
    picked.push({
      measureIndex,
      measure,
      loopStartTime: loopTime,
      shift: loopTime - measure.startTime,
    })
    loopTime += measure.duration
  }

  // 音を伸ばしてよい終わり（元の再生順の拍数）．ループ用の並びでも元の再生順でも次の小節が続く間はつなげる
  const continuousEnds: number[] = new Array<number>(picked.length).fill(0)
  for (let index = picked.length - 1; index >= 0; index -= 1) {
    const current = picked[index]
    if (current === undefined) continue
    const next = picked[index + 1]
    const nextEnd = continuousEnds[index + 1]
    continuousEnds[index] =
      next !== undefined && nextEnd !== undefined && next.measureIndex === current.measureIndex + 1
        ? nextEnd
        : current.measure.startTime + current.measure.duration
  }

  const pickedIndexByMeasure = new Map<number, number>()
  for (const [index, entry] of picked.entries()) pickedIndexByMeasure.set(entry.measureIndex, index)

  const notesByPicked: NoteEvent[][] = picked.map(() => [])
  for (const note of score.notes) {
    const pickedIndex = pickedIndexByMeasure.get(measureIndexAt(score.measures, note.time))
    if (pickedIndex === undefined) continue
    const entry = picked[pickedIndex]
    const limit = continuousEnds[pickedIndex]
    if (entry === undefined || limit === undefined) continue
    const end = Math.min(note.time + note.duration, limit)
    if (end <= note.time) continue
    notesByPicked[pickedIndex]?.push({
      time: note.time + entry.shift,
      duration: end - note.time,
      midi: note.midi,
      hand: note.hand,
      ...(note.velocity === undefined ? {} : { velocity: note.velocity }),
      ...(note.isSoft === true ? { isSoft: true } : {}),
    })
  }

  const steps: CursorStep[] = []
  const sourceStepIndices: number[] = []
  for (const [pickedIndex, entry] of picked.entries()) {
    for (const [stepIndex, step] of score.steps.entries()) {
      if (step.measureIndex !== entry.measureIndex) continue
      steps.push({ time: step.time + entry.shift, measureIndex: pickedIndex })
      sourceStepIndices.push(stepIndex)
    }
  }

  const tempoPoints: { time: number; bpm: number }[] = []
  for (const entry of picked) {
    const { startTime, duration } = entry.measure
    tempoPoints.push({ time: entry.loopStartTime, bpm: tempoAt(score.tempos, startTime) })
    for (const tempo of score.tempos) {
      if (tempo.time <= startTime || isSameBeat(tempo.time, startTime)) continue
      if (tempo.time >= startTime + duration || isSameBeat(tempo.time, startTime + duration)) {
        continue
      }
      tempoPoints.push({ time: tempo.time + entry.shift, bpm: tempo.bpm })
    }
  }

  const chords = score.chords === undefined ? null : loopChordsOf(score, score.chords, picked)

  return {
    score: {
      notes: notesByPicked.flat(),
      steps,
      measures: picked.map((entry) => ({ ...entry.measure, startTime: entry.loopStartTime })),
      tempos:
        tempoPoints.length > 0
          ? collectTempoMarks(tempoPoints)
          : [{ time: 0, bpm: tempoAt(score.tempos, 0) }],
      ...(chords === null ? {} : { chords }),
    },
    sourceStepIndices,
  }
}

/** ループ用の並びのコード名（buildLoopPlayback の説明を参照） */
function loopChordsOf(
  score: PlaybackScore,
  chords: readonly ChordEvent[],
  picked: readonly PickedMeasure[],
): ChordEvent[] {
  const result: ChordEvent[] = []
  for (const [index, entry] of picked.entries()) {
    const previous = picked[index - 1]
    const isContinued = previous !== undefined && entry.measureIndex === previous.measureIndex + 1
    const startTime = entry.measure.startTime
    if (!isContinued) {
      const activeIndex = chordIndexAt(chords, startTime)
      const active = activeIndex === null ? undefined : chords[activeIndex]
      // 小節の頭ちょうどにあるコードは，下で小節の中のものとして入る
      if (active !== undefined && !isSameBeat(active.time, startTime)) {
        result.push({ ...active, time: entry.loopStartTime })
      }
    }
    for (const chord of chords) {
      if (measureIndexAt(score.measures, chord.time) !== entry.measureIndex) continue
      result.push({ ...chord, time: chord.time + entry.shift })
    }
  }
  return result
}

/**
 * 元の再生位置（steps の添字）にあたる，ループ用の再生位置（ループ用の steps の添字）．
 * 範囲内の小節を最初に通る位置ならそのまま対応させ，2 度目以降に通る位置なら，同じ小節の同じ位置に対応させる．
 * 範囲の外の位置なら null（範囲の頭から始める）．範囲外の添字はプログラムの誤りとして投げる．
 */
export function loopStepIndexOf(
  loop: LoopPlayback,
  score: PlaybackScore,
  sourceStepIndex: number,
): number | null {
  const step = score.steps[sourceStepIndex]
  if (step === undefined) {
    throw new Error(`再生位置が範囲外です: ${sourceStepIndex}（全 ${score.steps.length} 個）`)
  }
  const direct = loop.sourceStepIndices.indexOf(sourceStepIndex)
  if (direct >= 0) return direct
  const measure = score.measures[step.measureIndex]
  if (measure === undefined) return null
  const offset = step.time - measure.startTime
  const found = loop.score.steps.findIndex((loopStep) => {
    const loopMeasure = loop.score.measures[loopStep.measureIndex]
    return (
      loopMeasure !== undefined &&
      loopMeasure.sourceIndex === measure.sourceIndex &&
      isSameBeat(loopStep.time - loopMeasure.startTime, offset)
    )
  })
  return found < 0 ? null : found
}
