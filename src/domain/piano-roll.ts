// 落ちる音符の表示の計算（SPEC_01「落ちる音符の表示」，SPEC_02「落ちる音符の表示」）．
// 表示する並び（ループ中はループ用の再生用データ），再生位置（拍数），縦の縮尺，画面に出す帯・小節線・拍の線の位置，
// 今鳴っている音，指のドラッグでの位置の移動と小節の頭への吸い付けを求める．位置は描く領域の左上からの px．
import { BEAT_EPSILON } from './beats.ts'
import { buildLoopPlayback, loopStepIndexOf } from './loop-playback.ts'
import type { LoopPlayback } from './loop-playback.ts'
import type { LoopRange } from './loop-range.ts'
import { isPickupMeasure, measureClicks } from './metronome.ts'
import { keyboardHeightOf, noteSpanOf, pianoKeysOf, whiteKeyCountOf } from './piano-keyboard.ts'
import type { KeyboardRange, PianoKeyRect } from './piano-keyboard.ts'
import type { Hand, MeasureInfo, NoteEvent, PlaybackScore } from './playback-score.ts'
import { scoreEndTime } from './playback-timeline.ts'

/** 画面に見せる小節の数の目安（縦の縮尺は，よく出る長さの小節がこの数だけ見えるように決める） */
export const VISIBLE_MEASURES = 2.5

/** 縦の縮尺の下限・上限（1 拍あたりの px） */
export const MIN_PX_PER_BEAT = 16
export const MAX_PX_PER_BEAT = 240

/** 小節が無いときに使う小節の長さ（拍数．4/4 拍子） */
const DEFAULT_MEASURE_BEATS = 4

/** 帯の最小の高さ（px．とても短い音も見えるようにする） */
const MIN_BAR_HEIGHT_PX = 3

/** 帯の上端を縮める量（px．同じ高さの音が続くとき，帯の切れ目を見せる） */
const BAR_GAP_PX = 1

/** 表示する並び．ループ中は，ループ用の再生用データ（範囲の頭 = 0 拍）を表示する（鳴る順のとおりに見せるため） */
export interface PianoRollTimeline {
  /** 表示する再生用データ（ループ中はループ用のもの） */
  score: PlaybackScore
  /** ループ用の再生用データと元との対応．ループなしなら null */
  loop: LoopPlayback | null
  /** 並びの終わりの位置（拍数） */
  endBeats: number
  /** 楽譜上の小節の通し番号に足すと，楽譜に書かれる小節番号になる数（弱起があれば 0，無ければ 1） */
  measureNumberOffset: number
}

/**
 * 表示する並びを決める．ループの範囲があれば，再生エンジンと同じくループ用の再生用データを使う
 * （範囲内の小節が再生順に 1 つも無いときは，ループなしとして扱う）
 */
export function pianoRollTimelineOf(
  score: PlaybackScore,
  loopRange: LoopRange | null,
): PianoRollTimeline {
  const measureNumberOffset = measureNumberOffsetOf(score)
  if (loopRange !== null) {
    const loop = buildLoopPlayback(score, loopRange)
    if (loop.score.measures.length > 0) {
      return { score: loop.score, loop, endBeats: scoreEndTime(loop.score), measureNumberOffset }
    }
  }
  return { score, loop: null, endBeats: scoreEndTime(score), measureNumberOffset }
}

/**
 * 楽譜上の小節の通し番号から，楽譜に書かれる小節番号を求めるときに足す数．
 * 弱起（最初の短い小節）は小節番号 0 として数える慣例に合わせ，弱起があれば 0，無ければ 1
 */
export function measureNumberOffsetOf(score: PlaybackScore): number {
  return score.measures.some((measure) => isPickupMeasure(measure)) ? 0 : 1
}

/**
 * 止まっている間（カウント中を含む）の再生位置（表示する並びの拍数）．
 * 再生エンジンの再生位置（元の steps の添字）を，次に再生を始める位置に直す（ループ中に範囲の外なら範囲の頭）
 * @param sourceScore 読み込んだ楽譜の再生用データ
 * @param stepIndex 再生エンジンの再生位置（sourceScore.steps の添字）
 */
export function rollPositionOfStep(
  timeline: PianoRollTimeline,
  sourceScore: PlaybackScore,
  stepIndex: number,
): number {
  if (sourceScore.steps.length === 0) return 0
  const loop = timeline.loop
  if (loop === null) return sourceScore.steps[stepIndex]?.time ?? 0
  const loopStepIndex = loopStepIndexOf(loop, sourceScore, stepIndex) ?? 0
  return loop.score.steps[loopStepIndex]?.time ?? 0
}

/**
 * 再生中に再生の時計から取った位置（拍数）を，表示する並びの中に収める．
 * ループ中は範囲の終わりを越えた分を頭からの位置にし，ループなしなら 0〜終わりに収める
 */
export function wrapLivePosition(timeline: PianoRollTimeline, beats: number): number {
  const end = timeline.endBeats
  if (!(end > 0)) return 0
  if (timeline.loop !== null && beats >= end) return beats % end
  return Math.min(end, Math.max(0, beats))
}

/** よく出る小節の長さ（拍数）．一番多い長さ（同じ数なら長い方）．小節が無ければ 4 */
export function typicalMeasureBeats(measures: readonly MeasureInfo[]): number {
  const counts = new Map<number, number>()
  for (const measure of measures) {
    if (!(measure.duration > 0)) continue
    // 小数の誤差で別の長さとして数えないよう，十分細かい刻みにそろえて数える
    const key = Math.round(measure.duration / BEAT_EPSILON) * BEAT_EPSILON
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  let best = DEFAULT_MEASURE_BEATS
  let bestCount = 0
  for (const [beats, count] of counts) {
    if (count > bestCount || (count === bestCount && beats > best)) {
      best = beats
      bestCount = count
    }
  }
  return best
}

/**
 * 縦の縮尺（1 拍あたりの px）．帯の落ちる領域に，よく出る長さの小節が VISIBLE_MEASURES 個見えるようにする．
 * テンポに依らない（テンポを変えると落ちる速さが変わる）
 * @param rollHeightPx 帯の落ちる領域（鍵盤より上）の高さ
 */
export function pixelsPerBeatOf(measures: readonly MeasureInfo[], rollHeightPx: number): number {
  const visibleBeats = typicalMeasureBeats(measures) * VISIBLE_MEASURES
  const pxPerBeat = rollHeightPx / visibleBeats
  return Math.min(MAX_PX_PER_BEAT, Math.max(MIN_PX_PER_BEAT, pxPerBeat))
}

/**
 * 指のドラッグの後の再生位置（拍数）．帯が指に付いてくるよう，指を下へ動かすと先へ進む（帯が下へ動く）．
 * 0〜endBeats に収める
 * @param startBeats 指を置いたときの再生位置
 * @param deltaYPx 指を置いた位置からの縦の移動量（下が正）
 */
export function positionAfterDrag(
  startBeats: number,
  deltaYPx: number,
  pxPerBeat: number,
  endBeats: number,
): number {
  if (!(pxPerBeat > 0)) throw new Error(`縦の縮尺が不正です: ${pxPerBeat}`)
  return Math.min(Math.max(0, endBeats), Math.max(0, startBeats + deltaYPx / pxPerBeat))
}

/** 位置（拍数）に一番近い小節の頭の，小節の添字．同じ近さなら前の小節．小節が無ければ null */
export function nearestMeasureIndex(
  measures: readonly MeasureInfo[],
  beats: number,
): number | null {
  let found: number | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const [index, measure] of measures.entries()) {
    const distance = Math.abs(measure.startTime - beats)
    if (distance < bestDistance - BEAT_EPSILON) {
      found = index
      bestDistance = distance
    }
  }
  return found
}

/** ドラッグを終えたときに移る先 */
export interface RollSeekTarget {
  /** 再生エンジンに渡す再生位置（読み込んだ楽譜の steps の添字） */
  stepIndex: number
  /** 移った先の位置（表示する並びの拍数） */
  positionBeats: number
}

/**
 * ドラッグを終えた位置から，一番近い小節の頭に吸い付けた移り先を求める（楽譜で小節をタップしたときと同じく，小節の頭に移す）．
 * ループ中は範囲の中の小節だけから選ぶ．その小節にカーソルの止まる位置が無ければ，その後で最初に止まる位置にする．
 * 止まる位置が無ければ null
 */
export function rollSeekTargetOf(
  timeline: PianoRollTimeline,
  beats: number,
): RollSeekTarget | null {
  const measureIndex = nearestMeasureIndex(timeline.score.measures, beats)
  if (measureIndex === null) return null
  const steps = timeline.score.steps
  const index = steps.findIndex((step) => step.measureIndex >= measureIndex)
  const step = steps[index]
  if (step === undefined) return null
  const stepIndex = timeline.loop === null ? index : timeline.loop.sourceStepIndices[index]
  if (stepIndex === undefined) return null
  return { stepIndex, positionBeats: step.time }
}

/** 位置（拍数）で鳴っている音か（鳴り始めちょうどを含み，鳴り終わりちょうどは含まない） */
export function isNoteSoundingAt(note: NoteEvent, beats: number): boolean {
  return note.time <= beats + BEAT_EPSILON && beats < note.time + note.duration - BEAT_EPSILON
}

/** 音符の帯 1 つ（描く領域の左上からの px） */
export interface NoteBar {
  /** 表示する並びの notes の添字 */
  noteIndex: number
  midi: number
  hand: Hand
  /** 再生で鳴らす側か（false なら自分が弾く側．手の切り替えで鳴らさない側） */
  isAudible: boolean
  /** 今鳴っているか（帯が鍵盤に届いている） */
  isSounding: boolean
  /** 鳴り始める位置（拍数．表示する並びの．ループの次の周回の帯は，周回の分だけ足した位置） */
  time: number
  /** ループの何周先の帯か（0 = 今の周回．ループなしなら常に 0） */
  cycle: number
  leftPx: number
  topPx: number
  widthPx: number
  heightPx: number
}

/** 鍵 1 つの表示 */
export interface PianoRollKey extends PianoKeyRect {
  /**
   * 今鳴っている音の受け持ち（光らせる色）．鳴っていなければ null．
   * 同じ鍵を 2 つ以上の受け持ちが鳴らしていれば，右手 → 左手 → メロディの順に先のもの
   */
  activeHand: Hand | null
}

/** 同じ鍵を 2 つ以上の受け持ちが鳴らしているときに，鍵の色にする順（小さいほど先） */
const ACTIVE_HAND_PRIORITY: Readonly<Record<Hand, number>> = { right: 0, left: 1, melody: 2 }

/** 横線 1 本（小節線・拍の線・ループの範囲の頭と終わりの線） */
export interface RollLine {
  /** 線の位置（拍数．表示する並びの．ループの次の周回の線は，周回の分だけ足した位置） */
  time: number
  yPx: number
}

/** 小節線 1 本 */
export interface MeasureLine extends RollLine {
  /** 表示する並びの measures の添字．曲の終わりの線は null */
  measureIndex: number | null
  /** 出す小節番号（楽譜に書かれる番号．弱起は 0）．曲の終わりの線は null */
  number: number | null
}

/** 落ちる音符の表示 1 枚分の内容（描く内容．開発時の入口からも読む） */
export interface PianoRollFrame {
  /** 再生位置（表示する並びの拍数） */
  positionBeats: number
  /** 描く領域の大きさ（px） */
  widthPx: number
  heightPx: number
  /** 縦の縮尺（1 拍あたりの px） */
  pxPerBeat: number
  /** 鍵盤の上端（帯の下端がここに届いた瞬間が鳴り始め） */
  keyboardTopPx: number
  lowestMidi: number
  highestMidi: number
  /** 鍵（描く順: 白鍵 → 黒鍵） */
  keys: PianoRollKey[]
  /** 画面に入る帯（描く順: 弾く側 → 鳴らす側） */
  bars: NoteBar[]
  measureLines: MeasureLine[]
  beatLines: RollLine[]
  /** ループの範囲の頭（= 前の周回の終わり）の線．画面に入るものだけ．ループなしなら空 */
  loopLines: RollLine[]
  /** ループの今の周回の頭と終わりの線の位置（画面の外の位置もそのまま返す）．ループなしなら null */
  loopBounds: { startYPx: number; endYPx: number } | null
  /** 今鳴っている音（MIDI ノート番号．小さい順．重複なし） */
  activeMidis: number[]
}

/** 落ちる音符の表示 1 枚分を作るための材料 */
export interface PianoRollFrameInput {
  timeline: PianoRollTimeline
  keyboardRange: KeyboardRange
  /** 再生位置（表示する並びの拍数） */
  positionBeats: number
  widthPx: number
  heightPx: number
  /**
   * 再生で鳴らす受け持ち（ほかの手の帯は，自分が弾く側として表示する）．
   * melody を含まないときは，メロディの音の帯を出さず，鍵も光らせない（SPEC_01「落ちる音符の表示」）
   */
  audibleHands: readonly Hand[]
}

/**
 * 画面に入る周回の数（ループ中は，範囲の終わりの先に次の周回（範囲の頭から）を続けて見せる．ループなしなら 1）
 * @param visibleUntil 画面の上端にあたる位置（拍数）
 */
function cycleCountOf(timeline: PianoRollTimeline, visibleUntil: number): number {
  if (timeline.loop === null || !(timeline.endBeats > 0)) return 1
  return Math.max(1, Math.ceil(visibleUntil / timeline.endBeats))
}

/**
 * 落ちる音符の表示 1 枚分を求める．下に鍵盤，その上に帯を置き，帯の下端が鍵盤の上端に届いた瞬間を鳴り始めとする．
 * 位置 t の音の帯の下端は，鍵盤の上端から (t − 再生位置) × 縮尺 だけ上．帯の長さは音の長さ × 縮尺．
 * ループ中は範囲の終わりの先に，次の周回（範囲の頭から鳴る音）を続けて置く（範囲の外の音は出さない）
 */
export function pianoRollFrameOf(input: PianoRollFrameInput): PianoRollFrame {
  const { timeline, keyboardRange, positionBeats, widthPx, heightPx } = input
  const whiteWidthPx = widthPx / whiteKeyCountOf(keyboardRange)
  const keyboardHeightPx = keyboardHeightOf(whiteWidthPx, heightPx)
  const keyboardTopPx = heightPx - keyboardHeightPx
  const pxPerBeat = pixelsPerBeatOf(timeline.score.measures, keyboardTopPx)
  const yOf = (time: number) => keyboardTopPx - (time - positionBeats) * pxPerBeat
  // 帯の落ちる領域に入る位置の範囲（拍数）
  const visibleUntil = positionBeats + keyboardTopPx / pxPerBeat
  const isVisibleTime = (time: number) =>
    time >= positionBeats - BEAT_EPSILON && time <= visibleUntil + BEAT_EPSILON
  const keyRects = pianoKeysOf(keyboardRange, widthPx, keyboardTopPx, keyboardHeightPx)
  const audible = new Set(input.audibleHands)
  const cycleCount = cycleCountOf(timeline, visibleUntil)

  // メロディはオフなら表示しない（ピアノの手は，鳴らさない側も自分が弾く側として表示する）
  const isShown = (hand: Hand) => hand !== 'melody' || audible.has('melody')

  const activeHands = new Map<number, Hand>()
  for (const note of timeline.score.notes) {
    if (!isShown(note.hand) || !isNoteSoundingAt(note, positionBeats)) continue
    const current = activeHands.get(note.midi)
    if (current === undefined || ACTIVE_HAND_PRIORITY[note.hand] < ACTIVE_HAND_PRIORITY[current]) {
      activeHands.set(note.midi, note.hand)
    }
  }

  const audibleBars: NoteBar[] = []
  const playerBars: NoteBar[] = []
  const measureLines: MeasureLine[] = []
  const beatLines: RollLine[] = []
  const loopLines: RollLine[] = []
  for (let cycle = 0; cycle < cycleCount; cycle += 1) {
    const offset = cycle * timeline.endBeats
    for (const [noteIndex, note] of timeline.score.notes.entries()) {
      if (!isShown(note.hand)) continue
      const time = note.time + offset
      if (time + note.duration <= positionBeats + BEAT_EPSILON || time > visibleUntil) continue
      const span = noteSpanOf(keyRects, note.midi)
      if (span === null) continue
      const barHeightPx = Math.max(MIN_BAR_HEIGHT_PX, note.duration * pxPerBeat - BAR_GAP_PX)
      const isAudible = audible.has(note.hand)
      const bar: NoteBar = {
        noteIndex,
        midi: note.midi,
        hand: note.hand,
        isAudible,
        isSounding: cycle === 0 && isNoteSoundingAt(note, positionBeats),
        time,
        cycle,
        leftPx: span.leftPx,
        topPx: yOf(time) - barHeightPx,
        widthPx: span.widthPx,
        heightPx: barHeightPx,
      }
      if (isAudible) audibleBars.push(bar)
      else playerBars.push(bar)
    }
    for (const [measureIndex, measure] of timeline.score.measures.entries()) {
      const start = measure.startTime + offset
      const end = start + measure.duration
      if (end < positionBeats - BEAT_EPSILON || start > visibleUntil) continue
      if (isVisibleTime(start)) {
        measureLines.push({
          measureIndex,
          number: measure.sourceIndex + timeline.measureNumberOffset,
          time: start,
          yPx: yOf(start),
        })
      }
      // 拍の位置はメトロノームのクリックと同じにする（弱起の小節は小節の終わりから数える）．小節の頭は小節線があるので除く
      for (const click of measureClicks(measure)) {
        const time = click.time + offset
        if (time > start + BEAT_EPSILON && isVisibleTime(time)) {
          beatLines.push({ time, yPx: yOf(time) })
        }
      }
    }
    // ループ中は範囲の頭（= 前の周回の終わり）に線を引く．ループなしなら曲の終わりに小節線を引く
    const boundary = offset + timeline.endBeats
    if (timeline.loop !== null) {
      if (isVisibleTime(offset)) loopLines.push({ time: offset, yPx: yOf(offset) })
      if (cycle === cycleCount - 1 && isVisibleTime(boundary)) {
        loopLines.push({ time: boundary, yPx: yOf(boundary) })
      }
    } else if (isVisibleTime(boundary)) {
      measureLines.push({ measureIndex: null, number: null, time: boundary, yPx: yOf(boundary) })
    }
  }

  return {
    positionBeats,
    widthPx,
    heightPx,
    pxPerBeat,
    keyboardTopPx,
    lowestMidi: keyboardRange.lowestMidi,
    highestMidi: keyboardRange.highestMidi,
    keys: keyRects.map((key) => ({ ...key, activeHand: activeHands.get(key.midi) ?? null })),
    bars: [...playerBars, ...audibleBars],
    measureLines,
    beatLines,
    loopLines,
    loopBounds:
      timeline.loop === null ? null : { startYPx: yOf(0), endYPx: yOf(timeline.endBeats) },
    activeMidis: [...activeHands.keys()].sort((a, b) => a - b),
  }
}
