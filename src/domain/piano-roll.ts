// 落ちる音符の表示の計算（SPEC_01「落ちる音符の表示」，SPEC_02「落ちる音符の表示」）．
// 表示する並び（ループ中はループ用の再生用データ），再生位置（拍数），縦の縮尺，画面に出す帯・小節線・拍の線の位置，
// 今鳴っている音，指のドラッグ・ホイールでの位置の移動と小節の頭への吸い付けを求める．位置は描く領域の左上からの px．
import { BEAT_EPSILON, isSameBeat } from './beats.ts'
import { buildLoopPlayback, loopStepIndexOf } from './loop-playback.ts'
import type { LoopPlayback } from './loop-playback.ts'
import type { LoopRange } from './loop-range.ts'
import { isPickupMeasure, measureClicks } from './metronome.ts'
import {
  isBlackKey,
  keyboardHeightOf,
  noteSpanOf,
  pianoKeysOf,
  whiteKeyCountOf,
} from './piano-keyboard.ts'
import type { KeyboardRange, PianoKeyRect } from './piano-keyboard.ts'
import type { Hand, MeasureInfo, NoteEvent, PlaybackScore } from './playback-score.ts'
import { scoreEndTime } from './playback-timeline.ts'

/**
 * 帯の落ちる速さの標準（基準テンポ（100%）で 1 秒あたりの px）．領域の高さに依らず一定にする（半々の表示でも帯の長さを変えない）．
 * 縦向き（800 × 1280）の落ちる音符だけの表示で，帯の落ちる領域（約 890 px）にほぼ 3 秒分が見える値
 */
export const FALL_SPEED_PX_PER_SECOND = 300

/** 落ちる速さの選択（SPEC_01「その他の設定」．アプリ全体の設定として端末ごとに保存する） */
export type RollFallSpeed = 'fast' | 'standard' | 'slow' | 'very-slow'

/** 落ちる速さの並び順（設定画面に並べる順．速い順） */
export const ROLL_FALL_SPEEDS: readonly RollFallSpeed[] = ['fast', 'standard', 'slow', 'very-slow']

/** 落ちる速さの既定値（保存されていない・知らない値のときもこれ） */
export const DEFAULT_ROLL_FALL_SPEED: RollFallSpeed = 'standard'

/**
 * 落ちる速さごとの速さ（基準テンポ（100%）で 1 秒あたりの px）．遅いほど帯が短くなり，先が多く見える
 * （横向きの半々の表示（帯の落ちる領域が約 240 px）で，とてもゆっくりなら約 2 秒先まで見える）
 */
export const ROLL_FALL_SPEED_PX_PER_SECOND: Readonly<Record<RollFallSpeed, number>> = {
  fast: 450,
  standard: FALL_SPEED_PX_PER_SECOND,
  slow: 200,
  'very-slow': 120,
}

/** 落ちる速さの表示名 */
export const ROLL_FALL_SPEED_LABELS: Readonly<Record<RollFallSpeed, string>> = {
  fast: '速い',
  standard: '標準',
  slow: 'ゆっくり',
  'very-slow': 'とてもゆっくり',
}

/** 保存されていた落ちる速さを読む．知っている値でなければ既定値（標準） */
export function parseRollFallSpeed(value: unknown): RollFallSpeed {
  return ROLL_FALL_SPEEDS.find((speed) => speed === value) ?? DEFAULT_ROLL_FALL_SPEED
}

/** 1 分の秒数（テンポ（4 分音符 / 分）を 1 秒あたりの拍数に直す） */
const SECONDS_PER_MINUTE = 60

/** 縦の縮尺の下限・上限（1 拍あたりの px） */
export const MIN_PX_PER_BEAT = 16
export const MAX_PX_PER_BEAT = 240

/** 落ちる速さが「速い」のときの縦の縮尺の上限（標準と同じ上限では，遅い曲で標準との差が無くなるため広げる） */
export const FAST_MAX_PX_PER_BEAT = 360

/** 帯の最小の高さ（px．とても短い音も見えるようにする） */
const MIN_BAR_HEIGHT_PX = 3

/** 帯の上端を縮める量（px．同じ高さの音が続くとき，帯の切れ目を見せる．下端 = 鳴り始めは動かさない） */
const BAR_GAP_PX = 2.5

/** ホイールの 1 行分の移動量（px．行の単位で知らせるブラウザのため．3 行で 1 目盛りの約 100 px になる） */
const WHEEL_LINE_PX = 100 / 3

/** ホイールの移動量の単位（WheelEvent.deltaMode の値） */
const WHEEL_DELTA_MODE_LINE = 1
const WHEEL_DELTA_MODE_PAGE = 2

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

/**
 * 縦の縮尺（1 拍あたりの px）．基準テンポ（100%）で，選んだ落ちる速さ（ROLL_FALL_SPEED_PX_PER_SECOND）で落ちるようにする．
 * 帯の落ちる領域の高さには依らない（低い領域では見える先が短くなる）．
 * 途中でテンポが変わっても縮尺は曲全体で一定（拍あたりの px が変わると帯の位置がずれるため）．
 * テンポの割合には依らない（割合を変えると落ちる速さが変わる）
 * @param baseBpm 基準テンポ（4 分音符 / 分．曲の最初のテンポ．上書きしていればその値）
 * @param fallSpeed 落ちる速さ．省略なら標準
 */
export function pixelsPerBeatOf(
  baseBpm: number,
  fallSpeed: RollFallSpeed = DEFAULT_ROLL_FALL_SPEED,
): number {
  if (!(baseBpm > 0) || !Number.isFinite(baseBpm))
    throw new Error(`基準テンポが不正です: ${baseBpm}`)
  const pxPerBeat = (ROLL_FALL_SPEED_PX_PER_SECOND[fallSpeed] * SECONDS_PER_MINUTE) / baseBpm
  const maxPxPerBeat = fallSpeed === 'fast' ? FAST_MAX_PX_PER_BEAT : MAX_PX_PER_BEAT
  return Math.min(maxPxPerBeat, Math.max(MIN_PX_PER_BEAT, pxPerBeat))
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

/**
 * ホイールの縦の移動量を px に直す（ブラウザによって行・ページの単位で知らせるため）
 * @param deltaMode WheelEvent.deltaMode（0 = px，1 = 行，2 = ページ）
 * @param pageHeightPx 1 ページとみなす高さ（描く領域の高さ）
 */
export function wheelDeltaPxOf(deltaY: number, deltaMode: number, pageHeightPx: number): number {
  if (deltaMode === WHEEL_DELTA_MODE_LINE) return deltaY * WHEEL_LINE_PX
  if (deltaMode === WHEEL_DELTA_MODE_PAGE) return deltaY * pageHeightPx
  return deltaY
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

/** ドラッグ・ホイールで移る先 */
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
  return measureIndex === null ? null : seekTargetOfMeasure(timeline, measureIndex)
}

/**
 * ホイールで動かした位置から，移り先の小節の頭を求める．一番近い小節の頭にするが，それが動かし始めの位置から見て
 * 回した向きに進んでいなければ，その向きの隣の小節の頭にする（1 目盛りの量は 1 小節より小さく，一番近い頭では
 * 元に戻ってしまうため）．その向きに小節の頭がもう無ければ，曲（ループ中は範囲）の端の小節の頭にする．
 * 止まる位置が無ければ null
 * @param startBeats 動かし始めの位置（表示する並びの拍数）
 * @param beats 動かした後の位置（表示する並びの拍数）
 */
export function rollScrollTargetOf(
  timeline: PianoRollTimeline,
  startBeats: number,
  beats: number,
): RollSeekTarget | null {
  const nearestTarget = rollSeekTargetOf(timeline, beats)
  const nearestIndex = nearestMeasureIndex(timeline.score.measures, beats)
  if (nearestIndex === null || isSameBeat(startBeats, beats)) return nearestTarget
  const direction = beats > startBeats ? 1 : -1
  const hasAdvanced = (target: RollSeekTarget | null) =>
    target !== null && (target.positionBeats - startBeats) * direction > BEAT_EPSILON
  let target = nearestTarget
  for (
    let index = nearestIndex + direction;
    !hasAdvanced(target) && index >= 0 && index < timeline.score.measures.length;
    index += direction
  ) {
    target = seekTargetOfMeasure(timeline, index) ?? target
  }
  return target
}

/** 小節（表示する並びの measures の添字）の頭の移り先．その小節以降に止まる位置が無ければ null */
function seekTargetOfMeasure(
  timeline: PianoRollTimeline,
  measureIndex: number,
): RollSeekTarget | null {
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
  /** 黒鍵の音か（白鍵の音より濃い色で描く） */
  isBlack: boolean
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
  /** 描く高さ（音の長さの分から，続く音とのすき間を除いたもの） */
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
   * 縦の縮尺を決める基準テンポ（4 分音符 / 分）．曲全体の最初のテンポ（上書きしていればその値）を渡す
   * （ループ中も，ループ用の再生用データではなく元の曲のもの）
   */
  baseBpm: number
  /** 落ちる速さ（縦の縮尺を決める）．省略なら標準 */
  fallSpeed?: RollFallSpeed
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
  const pxPerBeat = pixelsPerBeatOf(input.baseBpm, input.fallSpeed)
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
        isBlack: isBlackKey(note.midi),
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
