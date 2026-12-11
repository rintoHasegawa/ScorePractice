// グリッサンドの計算．始まりの音から終わりの高さへ向かう途中の白鍵を，順に短く鳴らす（ピアノのグリッサンド．SPEC_01「奏法の再生」）．
import { BEAT_EPSILON } from './beats.ts'

/** 滑らせる途中の音 1 つの長さの下限（秒）．これより短くなるときは途中の音を間引く */
export const GLISSANDO_MIN_NOTE_SEC = 0.03

/** 滑らせる途中の音の強さ（本来の音に対する割合） */
export const GLISSANDO_VELOCITY = 0.7

/** 1 分の秒数 */
const SECONDS_PER_MINUTE = 60

/** 1 オクターブの半音の数 */
const SEMITONES_PER_OCTAVE = 12

/** 白鍵の音名（0 = C … 11 = B） */
const WHITE_KEY_PITCH_CLASSES: ReadonlySet<number> = new Set([0, 2, 4, 5, 7, 9, 11])

/** 音名の文字ごとの，C からの半音の数 */
const STEP_SEMITONES: Readonly<Record<string, number>> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
}

/** 変化記号ごとの半音の数 */
const ACCIDENTAL_SEMITONES: Readonly<Record<string, number>> = {
  '': 0,
  '#': 1,
  x: 2,
  '##': 2,
  b: -1,
  bb: -2,
}

/** 音名の書き方（例: G3・Bb6・F#5） */
const PITCH_NAME_PATTERN = /^([A-G])(#|##|x|b|bb)?(-?\d+)$/

/**
 * 音名（G3・Bb6・F#5 の形．中央のド = C4）を MIDI ノート番号にする．
 * @returns MIDI ノート番号．読めない書き方なら null
 */
export function parsePitchName(name: string): number | null {
  const match = PITCH_NAME_PATTERN.exec(name.trim())
  if (match === null) return null
  const accidental = ACCIDENTAL_SEMITONES[match[2] ?? '']
  if (accidental === undefined) return null
  return pitchToMidi(match[1] ?? '', accidental, Number(match[3]))
}

/**
 * MusicXML の <pitch> の中身（<step>・<alter>・<octave>）を MIDI ノート番号にする．
 * @param step 音名の文字（C〜B）
 * @param alter 半音の数（♯ = 1，♭ = −1．小数（微分音）は最も近い半音に丸める）
 * @param octave オクターブ（中央のド = 4）
 * @returns MIDI ノート番号．読めない値なら null
 */
export function pitchToMidi(step: string, alter: number, octave: number): number | null {
  const stepSemitones = STEP_SEMITONES[step]
  if (stepSemitones === undefined || !Number.isInteger(octave) || !Number.isFinite(alter)) {
    return null
  }
  return (octave + 1) * SEMITONES_PER_OCTAVE + stepSemitones + Math.round(alter)
}

/** 2 つの高さの間（両端を含まない）にある白鍵を，from から to へ向かう順に並べる */
export function whiteKeysBetween(fromMidi: number, toMidi: number): number[] {
  const keys: number[] = []
  if (!Number.isInteger(fromMidi) || !Number.isInteger(toMidi)) {
    throw new Error(`音の高さが不正です: ${fromMidi}・${toMidi}`)
  }
  if (fromMidi === toMidi) return keys
  const direction = toMidi > fromMidi ? 1 : -1
  for (let midi = fromMidi + direction; midi !== toMidi; midi += direction) {
    const pitchClass = ((midi % SEMITONES_PER_OCTAVE) + SEMITONES_PER_OCTAVE) % SEMITONES_PER_OCTAVE
    if (WHITE_KEY_PITCH_CLASSES.has(pitchClass)) keys.push(midi)
  }
  return keys
}

/**
 * 並びから，等間隔に maxCount 個を選ぶ（順は保つ）．maxCount 以下の数ならそのまま返す
 * @param maxCount 0 以上
 */
export function thinEvenly<T>(items: readonly T[], maxCount: number): T[] {
  if (maxCount >= items.length) return [...items]
  if (maxCount <= 0) return []
  const picked: T[] = []
  for (let index = 0; index < maxCount; index += 1) {
    // 両端に寄らないよう，(n + 1) 等分した点に近い要素を選ぶ
    const position = Math.round(((index + 1) * (items.length + 1)) / (maxCount + 1)) - 1
    const item = items[Math.min(items.length - 1, Math.max(0, position))]
    if (item !== undefined) picked.push(item)
  }
  return picked
}

/** グリッサンドで鳴らす途中の音 1 つ（位置と長さは拍数） */
export interface GlissandoNote {
  time: number
  duration: number
  midi: number
}

/** グリッサンドの鳴らし方 */
export interface GlissandoPlan {
  /** 始まりの音の長さ（拍数．滑らせる途中の音 1 つ分に縮める） */
  startDuration: number
  /** 始まりの音の後に順に鳴らす音（位置の順） */
  glide: GlissandoNote[]
}

/** グリッサンド 1 つの指定 */
export interface GlissandoSpec {
  /** 始まりの音の鳴り始める位置（拍数） */
  startTime: number
  /** 始まりの音の高さ（MIDI ノート番号） */
  startMidi: number
  /** 終わりの高さ（MIDI ノート番号） */
  endMidi: number
  /** 滑らせ終える位置（拍数）．終わりの音があればその頭，宙で終わるなら始まりの音の終わり */
  endTime: number
  /**
   * 終わりの高さの音もグリッサンドとして鳴らすか．
   * 宙で終わる（終わりの音が楽譜に無い）ときは true，終わりの音がある（その音が別に鳴る）ときは false
   */
  isEndIncluded: boolean
  /** 始まりの位置の楽譜のテンポ（4 分音符 / 分．途中の音の実時間の長さを見積もるため） */
  bpm: number
}

/**
 * グリッサンドの鳴らし方を決める．
 * 始まりの音と途中の白鍵（宙で終わるときは終わりの高さも）を，始まりから滑らせ終える位置までに等間隔に並べる．
 * 1 音が実時間で GLISSANDO_MIN_NOTE_SEC より短くなるときは，途中の白鍵を等間隔に間引く．
 * @returns 鳴らし方．滑らせる幅が無い（終わりが始まり以前・同じ高さ）ときは null
 */
export function planGlissando(spec: GlissandoSpec): GlissandoPlan | null {
  const windowBeats = spec.endTime - spec.startTime
  if (windowBeats <= BEAT_EPSILON || spec.startMidi === spec.endMidi) return null
  if (!(spec.bpm > 0)) throw new Error(`テンポが不正です: ${spec.bpm}`)
  const between = whiteKeysBetween(spec.startMidi, spec.endMidi)
  const endCount = spec.isEndIncluded ? 1 : 0
  const windowSec = (windowBeats * SECONDS_PER_MINUTE) / spec.bpm
  // 始まりの音の 1 枠と終わりの高さの 1 枠を除いた，途中の白鍵に使える枠の数
  const maxSlots = Math.floor(windowSec / GLISSANDO_MIN_NOTE_SEC + BEAT_EPSILON)
  const middle = thinEvenly(between, Math.max(0, maxSlots - 1 - endCount))
  const midis = spec.isEndIncluded ? [...middle, spec.endMidi] : middle
  const slotBeats = windowBeats / (midis.length + 1)
  return {
    startDuration: slotBeats,
    glide: midis.map((midi, index) => ({
      time: spec.startTime + (index + 1) * slotBeats,
      duration: slotBeats,
      midi,
    })),
  }
}
