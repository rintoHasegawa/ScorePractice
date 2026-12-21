// 再生用データ（PlaybackScore）の拍数と，再生の時計（Transport）の位置（tick）の対応を計算する純粋な関数．
// 再生の時計には拍数を tick（1 拍を TICKS_PER_BEAT 等分した整数）に直して予約し，秒には直さない（SPEC_02「再生の仕組み」）．
import { BEAT_EPSILON, lastIndexAtOrBefore } from './beats.ts'
import type { CursorStep, Hand, PlaybackScore, TempoMark } from './playback-score.ts'

/**
 * 1 拍（4 分音符）の tick 数．再生の時計はこの細かさで位置を数える．
 * 2・3・5 のどれでも割り切れる 480 にし，3 連符・5 連符や 64 分音符の位置もずれずに表せるようにする．
 */
export const TICKS_PER_BEAT = 480

/** 鳴らす音 1 つの予約（位置は tick） */
export interface TimelineNote {
  /** 元の音（PlaybackScore.notes の添字） */
  noteIndex: number
  /** 鳴り始める位置（tick） */
  startTicks: number
  /** 鳴り終わる位置（tick）．必ず startTicks より後 */
  endTicks: number
  /** 音の高さ（MIDI ノート番号） */
  midi: number
  hand: Hand
  /** 強さ（ふつうの音に対する割合．0〜1）．省略はふつうの強さ（NoteEvent.velocity と同じ） */
  velocity?: number
  /** 柔らかく鳴らすか（NoteEvent.isSoft と同じ）．省略はふつうの音色 */
  isSoft?: true
}

/** カーソルを動かす予約 1 つ（位置は tick） */
export interface TimelineStep {
  /** 元の位置（PlaybackScore.steps の添字） */
  stepIndex: number
  ticks: number
}

/** テンポを切り替える予約 1 つ（位置は tick） */
export interface TimelineTempo {
  ticks: number
  /** 1 分あたりの 4 分音符の数（曲に書かれたテンポ．テンポの割合は掛けていない） */
  bpm: number
}

/** 1 曲分の，再生の時計に入れる予約の一覧 */
export interface PlaybackTimeline {
  notes: TimelineNote[]
  steps: TimelineStep[]
  tempos: TimelineTempo[]
  /** 曲の終わり（最後の小節の終わり）の位置（tick） */
  endTicks: number
}

/** 拍数を tick に直す（整数に丸める）．負の拍数はプログラムの誤りとして投げる */
export function beatsToTicks(beats: number): number {
  if (!Number.isFinite(beats) || beats < -BEAT_EPSILON) {
    throw new Error(`拍数が不正です: ${beats}`)
  }
  return Math.max(0, Math.round(beats * TICKS_PER_BEAT))
}

/** tick を拍数に直す */
export function ticksToBeats(ticks: number): number {
  return ticks / TICKS_PER_BEAT
}

/** 曲の終わりの位置（拍数）．最後の小節の終わりとし，それより後まで鳴る音があればその終わりとする */
export function scoreEndTime(score: PlaybackScore): number {
  let end = 0
  for (const measure of score.measures) {
    end = Math.max(end, measure.startTime + measure.duration)
  }
  for (const note of score.notes) {
    end = Math.max(end, note.time + note.duration)
  }
  return end
}

/**
 * 指定の位置で効いているテンポ（4 分音符 / 分）．
 * @param tempos 位置の順に並べたテンポの指定（先頭は time = 0）
 * @param time 位置（拍数）
 */
export function tempoAt(tempos: readonly TempoMark[], time: number): number {
  const first = tempos[0]
  if (first === undefined) throw new Error('テンポの指定がありません')
  const index = lastIndexAtOrBefore(tempos, time, (tempo) => tempo.time)
  return (index === null ? undefined : tempos[index])?.bpm ?? first.bpm
}

/**
 * 指定の steps の添字から再生するときの，再生を始める位置（拍数）．
 * 一時停止した位置からの再開も，カーソルの位置（steps の添字）から始める．
 * 範囲外の添字はプログラムの誤りとして投げる．
 */
export function startTimeOfStep(steps: readonly CursorStep[], stepIndex: number): number {
  const step = steps[stepIndex]
  if (step === undefined || !Number.isInteger(stepIndex)) {
    throw new Error(`再生位置が範囲外です: ${stepIndex}（全 ${steps.length} 個）`)
  }
  return step.time
}

/**
 * 再生用データから，再生の時計に入れる予約の一覧を作る．
 * 音の長さが tick に丸めて 0 になる場合は，1 tick だけ鳴らす（鳴り始めと鳴り終わりの順を保つため）．
 */
export function buildPlaybackTimeline(score: PlaybackScore): PlaybackTimeline {
  const notes = score.notes.map((note, noteIndex): TimelineNote => {
    const startTicks = beatsToTicks(note.time)
    const endTicks = Math.max(startTicks + 1, beatsToTicks(note.time + note.duration))
    return {
      noteIndex,
      startTicks,
      endTicks,
      midi: note.midi,
      hand: note.hand,
      ...(note.velocity === undefined ? {} : { velocity: note.velocity }),
      ...(note.isSoft === true ? { isSoft: true } : {}),
    }
  })
  const steps = score.steps.map((step, stepIndex): TimelineStep => ({
    stepIndex,
    ticks: beatsToTicks(step.time),
  }))
  const tempos = score.tempos.map((tempo): TimelineTempo => ({
    ticks: beatsToTicks(tempo.time),
    bpm: tempo.bpm,
  }))
  return { notes, steps, tempos, endTicks: beatsToTicks(scoreEndTime(score)) }
}
