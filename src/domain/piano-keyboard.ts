// 落ちる音符の表示の鍵盤の計算（SPEC_01「落ちる音符の表示」）．表示する鍵盤の範囲（最低音〜最高音）と，
// 各鍵の四角形（白鍵・黒鍵の横位置と幅），音符の帯を置く横の位置を求める．位置は描く領域の左上からの px．

/** ピアノの最低音（A0）と最高音（C8）の MIDI ノート番号 */
export const LOWEST_PIANO_MIDI = 21
export const HIGHEST_PIANO_MIDI = 108

/** 曲で使う音域の外に足す余白（半音の数．両側） */
export const KEYBOARD_MARGIN_SEMITONES = 2

/** 表示する鍵盤の最小の幅（半音の数．3 オクターブ） */
export const MIN_KEYBOARD_SPAN_SEMITONES = 36

/** 曲に音が無いときに鍵盤の中心に置く音（中央のド） */
const DEFAULT_CENTER_MIDI = 60

/** 1 オクターブの半音の数 */
const SEMITONES_PER_OCTAVE = 12

/** 黒鍵の音（C を 0 とした，オクターブの中の位置） */
const BLACK_PITCH_CLASSES: ReadonlySet<number> = new Set([1, 3, 6, 8, 10])

/** 黒鍵の幅（白鍵の幅に対する割合）と長さ（白鍵の長さに対する割合） */
export const BLACK_KEY_WIDTH_RATIO = 0.6
export const BLACK_KEY_HEIGHT_RATIO = 0.62

/** 白鍵の長さ（白鍵の幅に対する割合．実物のピアノより短めにして，帯の落ちる領域を広く取る） */
const WHITE_KEY_ASPECT = 4.5
/** 鍵盤の高さの下限（px）と，描く領域の高さに対する上限の割合 */
const MIN_KEYBOARD_HEIGHT_PX = 56
const MAX_KEYBOARD_HEIGHT_RATIO = 0.25

/** 白鍵の帯を鍵の幅より少し細くする割合（両側．隣の白鍵の帯と離して見分けやすくする） */
const WHITE_BAR_INSET_RATIO = 0.08

/** 鍵盤の範囲（両端は白鍵） */
export interface KeyboardRange {
  lowestMidi: number
  highestMidi: number
}

/** 鍵 1 つの四角形（描く領域の左上からの px） */
export interface PianoKeyRect {
  midi: number
  isBlack: boolean
  leftPx: number
  topPx: number
  widthPx: number
  heightPx: number
}

/** 横の範囲（px） */
export interface HorizontalSpan {
  leftPx: number
  widthPx: number
}

/** 黒鍵の音か */
export function isBlackKey(midi: number): boolean {
  const pitchClass = ((midi % SEMITONES_PER_OCTAVE) + SEMITONES_PER_OCTAVE) % SEMITONES_PER_OCTAVE
  return BLACK_PITCH_CLASSES.has(pitchClass)
}

/** C の音か（鍵盤に音名を出す鍵） */
export function isCKey(midi: number): boolean {
  return midi % SEMITONES_PER_OCTAVE === 0
}

/** C の鍵に出す音名（中央のド = 60 = C4） */
export function cKeyLabelOf(midi: number): string {
  return `C${Math.floor(midi / SEMITONES_PER_OCTAVE) - 1}`
}

/**
 * 曲で使う音から，表示する鍵盤の範囲を決める．最低音〜最高音に余白を足し，3 オクターブより狭ければ両側に広げ，
 * ピアノの鍵の範囲（A0〜C8）に収めて，両端を白鍵にそろえる．音が無ければ中央のドのまわりの 3 オクターブ
 * @param midis 曲で使う音（MIDI ノート番号）
 */
export function keyboardRangeOf(midis: readonly number[]): KeyboardRange {
  let lowest = DEFAULT_CENTER_MIDI
  let highest = DEFAULT_CENTER_MIDI
  if (midis.length > 0) {
    lowest = Math.min(...midis)
    highest = Math.max(...midis)
  }
  let low = lowest - KEYBOARD_MARGIN_SEMITONES
  let high = highest + KEYBOARD_MARGIN_SEMITONES
  const lack = MIN_KEYBOARD_SPAN_SEMITONES - (high - low)
  if (lack > 0) {
    low -= Math.floor(lack / 2)
    high += Math.ceil(lack / 2)
  }
  if (low < LOWEST_PIANO_MIDI) {
    high += LOWEST_PIANO_MIDI - low
    low = LOWEST_PIANO_MIDI
  }
  if (high > HIGHEST_PIANO_MIDI) {
    low -= high - HIGHEST_PIANO_MIDI
    high = HIGHEST_PIANO_MIDI
  }
  low = Math.max(LOWEST_PIANO_MIDI, low)
  // ピアノの両端（A0・C8）は白鍵のため，ここで範囲の外に出ることはない
  while (isBlackKey(low)) low -= 1
  while (isBlackKey(high)) high += 1
  return { lowestMidi: low, highestMidi: high }
}

/** 範囲の中の白鍵の数 */
export function whiteKeyCountOf(range: KeyboardRange): number {
  let count = 0
  for (let midi = range.lowestMidi; midi <= range.highestMidi; midi += 1) {
    if (!isBlackKey(midi)) count += 1
  }
  return count
}

/**
 * 鍵盤の高さ（px）．白鍵の幅に合わせた長さにし，描く領域の高さの 4 分の 1 を超えないようにする
 * @param whiteKeyWidthPx 白鍵 1 つの幅
 * @param areaHeightPx 落ちる音符と鍵盤を合わせた，描く領域の高さ
 */
export function keyboardHeightOf(whiteKeyWidthPx: number, areaHeightPx: number): number {
  const preferred = Math.max(whiteKeyWidthPx * WHITE_KEY_ASPECT, MIN_KEYBOARD_HEIGHT_PX)
  return Math.max(0, Math.min(preferred, areaHeightPx * MAX_KEYBOARD_HEIGHT_RATIO))
}

/**
 * 鍵盤の各鍵の四角形．白鍵は同じ幅で左から並べ，黒鍵は両隣の白鍵の境目を中心に置く．
 * 描く順（白鍵 → 黒鍵）に並べる（黒鍵を白鍵の上に重ねるため）
 * @param widthPx 鍵盤の幅（描く領域の幅）
 * @param topPx 鍵盤の上端
 * @param heightPx 白鍵の長さ
 */
export function pianoKeysOf(
  range: KeyboardRange,
  widthPx: number,
  topPx: number,
  heightPx: number,
): PianoKeyRect[] {
  if (range.lowestMidi > range.highestMidi || isBlackKey(range.lowestMidi)) {
    throw new Error(`鍵盤の範囲が不正です: ${range.lowestMidi}〜${range.highestMidi}`)
  }
  const whiteWidthPx = widthPx / whiteKeyCountOf(range)
  const blackWidthPx = whiteWidthPx * BLACK_KEY_WIDTH_RATIO
  const whites: PianoKeyRect[] = []
  const blacks: PianoKeyRect[] = []
  let whiteIndex = 0
  for (let midi = range.lowestMidi; midi <= range.highestMidi; midi += 1) {
    if (isBlackKey(midi)) {
      // 黒鍵は，直前の白鍵の右端（= 次の白鍵の左端）を中心に置く
      blacks.push({
        midi,
        isBlack: true,
        leftPx: whiteIndex * whiteWidthPx - blackWidthPx / 2,
        topPx,
        widthPx: blackWidthPx,
        heightPx: heightPx * BLACK_KEY_HEIGHT_RATIO,
      })
      continue
    }
    whites.push({
      midi,
      isBlack: false,
      leftPx: whiteIndex * whiteWidthPx,
      topPx,
      widthPx: whiteWidthPx,
      heightPx,
    })
    whiteIndex += 1
  }
  return [...whites, ...blacks]
}

/**
 * 音符の帯を置く横の範囲．黒鍵は鍵と同じ幅，白鍵は鍵より少し細くする．鍵盤に無い音は null
 * @param keys pianoKeysOf の結果
 */
export function noteSpanOf(keys: readonly PianoKeyRect[], midi: number): HorizontalSpan | null {
  const key = keys.find((candidate) => candidate.midi === midi)
  if (key === undefined) return null
  if (key.isBlack) return { leftPx: key.leftPx, widthPx: key.widthPx }
  const insetPx = key.widthPx * WHITE_BAR_INSET_RATIO
  return { leftPx: key.leftPx + insetPx, widthPx: key.widthPx - insetPx * 2 }
}
