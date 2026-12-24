// グリッサンドの計算．始まりの音を伸ばした後，終わりの直前に途中の白鍵を素早く滑らせる（ピアノのグリッサンド．SPEC_01「奏法の再生」）．
import { BEAT_EPSILON, SECONDS_PER_MINUTE } from './beats.ts'
import { JITTER_SALT_PER_BEAT, applyDeterministicJitter, deterministicJitter } from './tremolo.ts'

/** 白鍵 1 つあたりの滑らせる時間の目安（秒） */
export const GLISSANDO_KEY_SEC = 0.022

/** 滑らせる時間の下限・上限（秒） */
export const GLISSANDO_MIN_GLIDE_SEC = 0.2
export const GLISSANDO_MAX_GLIDE_SEC = 0.7

/** 滑らせる時間の，使える時間（始まりから滑らせ終える位置まで）に対する割合の上限 */
export const GLISSANDO_MAX_GLIDE_RATIO = 0.9

/**
 * 滑らせる途中の音 1 つの間隔の下限（秒）．これより短くなるときだけ途中の音を間引く．
 * 鍵を飛ばすと音階の切れ端のように聞こえるので，ふつうは全部の白鍵が鳴る小ささにしてある
 */
export const GLISSANDO_MIN_NOTE_SEC = 0.01

/**
 * 加速の強さ．最初の間隔は平均の (1 + この値) 倍，最後の間隔は (1 − この値) 倍にし，その間を直線で変える
 */
export const GLISSANDO_ACCELERATION = 0.15

/**
 * 行き先のあるグリッサンドで，途中の音と始まりの音を，滑らせ終える位置の後も鳴らし続ける長さ（秒）．
 * ペダルを踏んで滑らせたように，途中の音が全部重なって響き，行き先の音の下で消えていく
 */
export const GLISSANDO_RING_SEC = 0.12

/** 間隔の揺らぎの幅（±．間隔に対する割合）と，強さの揺らぎの幅（±．強さに対する割合）．指が鍵を均等には押さないことを表す */
export const GLISSANDO_INTERVAL_JITTER = 0.15
export const GLISSANDO_VELOCITY_JITTER = 0.12

/** 間隔の揺らぎと強さの揺らぎを別の値にするための，揺らぎの種のずらし */
const VELOCITY_JITTER_SALT = 104729

/** 宙で終わる下行（消えていくもの）の，途中の音を鳴らし続ける長さ（後の何音目が鳴り始めるまでか．伸ばしすぎない） */
export const GLISSANDO_FADE_SUSTAIN_NOTES = 4

/**
 * 途中の音の強さ（本来の音に対する割合）．最初の音 → 最後の音へ直線で変える．
 * 最後でも行き先の音（本来の強さ）より必ず弱くし，行き先の音を埋もれさせない
 */
export const GLISSANDO_FIRST_VELOCITY = 0.3
export const GLISSANDO_LAST_VELOCITY = 0.55

/** 宙で終わる下行（消えていくもの）の，最初の音と最後の音の強さ */
export const GLISSANDO_FADE_FIRST_VELOCITY = 0.5
export const GLISSANDO_FADE_LAST_VELOCITY = 0.15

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

/** 音名の文字を，C から五線の段の順に並べたもの（添字が C からの段の数） */
const STEP_LETTERS = 'CDEFGAB'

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

/**
 * 音名の文字とオクターブから，五線上の段の位置（線と間を 1 つずつ数える．白鍵の数え方）を求める．
 * C0 = 0 で，1 段上がるごとに 1 増える（C4 = 28・D4 = 29・C5 = 35）．変化記号は位置を変えない．
 * 2 つの高さの段の差が，楽譜に書いたときの上下の隔たり（1 段 = 五線の間隔の半分）になる
 * @param step 音名の文字（C〜B）
 * @param octave オクターブ（中央のド = 4）
 * @returns 段の位置．読めない値なら null
 */
export function staffStepOf(step: string, octave: number): number | null {
  const stepIndex = STEP_LETTERS.indexOf(step)
  if (step.length !== 1 || stepIndex < 0 || !Number.isInteger(octave)) return null
  return octave * STEP_LETTERS.length + stepIndex
}

/**
 * 音名（G3・Bb6・F#5 の形．中央のド = C4）の，五線上の段の位置（staffStepOf）．変化記号は位置を変えない（Bb6 は B6 と同じ）．
 * @returns 段の位置．読めない書き方なら null（parsePitchName が読めないものと同じ）
 */
export function staffStepOfPitchName(name: string): number | null {
  const match = PITCH_NAME_PATTERN.exec(name.trim())
  if (match === null || ACCIDENTAL_SEMITONES[match[2] ?? ''] === undefined) return null
  return staffStepOf(match[1] ?? '', Number(match[3]))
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
  /** 強さ（本来の音に対する割合．0〜1） */
  velocity: number
}

/** グリッサンドの鳴らし方 */
export interface GlissandoPlan {
  /**
   * 始まりの音の長さ（拍数）．途中の音と同じく，滑らせ終える位置の GLISSANDO_RING_SEC 後まで
   * （宙で終わるものと，終わりの音の前に休符があるものは，始まりの音の長さの終わりまでに限る）．宙で終わる下行では滑らせ始めの数音後まで
   */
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
  /**
   * 使える時間の終わり（拍数）．終わりの音があればその頭（ここで滑らせ終える．間に休符があれば始まりの音の終わり），
   * 宙で終わるなら始まりの音の終わり（ここまでに滑らせ終え，終わりの高さの音をここまで鳴らす）
   */
  endTime: number
  /**
   * 終わりの高さの音もグリッサンドとして鳴らすか．
   * 宙で終わる（終わりの音が楽譜に無い）ときは true，終わりの音がある（その音が別に鳴る）ときは false
   */
  isEndIncluded: boolean
  /** 滑らせ終えた後，終わりの音の前に休符があるか．true なら余韻を休符にはみ出させず，endTime で離す．省略は false */
  isRestAfter?: boolean
  /** 始まりの位置の楽譜のテンポ（4 分音符 / 分．実時間を見積もるため） */
  bpm: number
}

/**
 * 滑らせる時間（秒）．白鍵 1 つあたり GLISSANDO_KEY_SEC × 鍵の数を，GLISSANDO_MIN_GLIDE_SEC〜GLISSANDO_MAX_GLIDE_SEC に収め，
 * 使える時間の GLISSANDO_MAX_GLIDE_RATIO 以下にする
 * @param keyCount 滑らせる音の数（途中の白鍵．宙で終わるときは終わりの高さを含む）
 * @param windowSec 使える時間（秒）
 */
export function glideDurationSec(keyCount: number, windowSec: number): number {
  const wanted = Math.min(
    GLISSANDO_MAX_GLIDE_SEC,
    Math.max(GLISSANDO_MIN_GLIDE_SEC, keyCount * GLISSANDO_KEY_SEC),
  )
  return Math.min(wanted, windowSec * GLISSANDO_MAX_GLIDE_RATIO)
}

/**
 * 滑らせる音の間隔の割合（合計 1）．後ろほど詰まる（加速する）
 * @param count 音の数（1 以上）
 */
export function glideIntervalRatios(count: number): number[] {
  if (count <= 1) return [1]
  const weights = Array.from(
    { length: count },
    (_, index) => 1 + GLISSANDO_ACCELERATION * (1 - (2 * index) / (count - 1)),
  )
  return weights.map((weight) => weight / count)
}

/**
 * グリッサンドの鳴らし方を決める．
 * glideDurationSec の間に，途中の白鍵（宙で終わるときは終わりの高さも）を後ろほど詰めて並べる．
 * 終わりの音があるときは，始まりの音を伸ばし，終わりの音の頭の直前に滑らせる（最後の音の次の間隔の終わりが
 * 終わりの音の頭になり，途中の音どうしと同じ流れの間隔で終わりの音につながる）．
 * 宙で終わるときは，始まりの音を打ったらすぐ滑らせる（始まりの音の次の間隔の終わりに最初の途中の音を鳴らし，
 * 最後に終わりの高さの音を鳴らして滑らせ終える）．終わりの高さの音は始まりの音の長さの終わりまで鳴らし，残りは響きが消えるに任せる．
 * 一番短い間隔が実時間で GLISSANDO_MIN_NOTE_SEC より短くなるときだけ，途中の白鍵を等間隔に間引く．
 * 間隔と強さには，音ごとに決定的な揺らぎを付ける（均等に並ぶと機械的に聞こえるため）．
 * 宙で終わる下行のほかは，各音（始まりの音も）を滑らせ終える位置の GLISSANDO_RING_SEC 後まで鳴らし続け，
 * 全部の音を重ねて響かせる（終わりの音の前に休符があるときは，滑らせ終える位置で離す）．強さは行き先に向かって強くする．
 * 宙で終わる下行は逆にだんだん弱くし，途中の音を GLISSANDO_FADE_SUSTAIN_NOTES 音後までしか伸ばさない（余韻で自然に消える）
 * @returns 鳴らし方．滑らせる幅が無い（終わりが始まり以前・同じ高さ）ときは null
 */
export function planGlissando(spec: GlissandoSpec): GlissandoPlan | null {
  const windowBeats = spec.endTime - spec.startTime
  if (windowBeats <= BEAT_EPSILON || spec.startMidi === spec.endMidi) return null
  if (!(spec.bpm > 0)) throw new Error(`テンポが不正です: ${spec.bpm}`)
  const secPerBeat = SECONDS_PER_MINUTE / spec.bpm
  const isFloating = spec.isEndIncluded
  const isFading = isFloating && spec.endMidi < spec.startMidi
  const between = whiteKeysBetween(spec.startMidi, spec.endMidi)
  const endCount = isFloating ? 1 : 0
  const glideSec = glideDurationSec(between.length + endCount, windowBeats * secPerBeat)
  // 一番短い間隔（最後）が下限を下回らない数まで減らす
  const maxCount = Math.floor(
    (glideSec * (1 - GLISSANDO_ACCELERATION)) / GLISSANDO_MIN_NOTE_SEC + BEAT_EPSILON,
  )
  const middle = thinEvenly(between, Math.max(0, maxCount - endCount))
  const midis = isFloating ? [...middle, spec.endMidi] : middle
  if (midis.length === 0) return { startDuration: windowBeats, glide: [] }
  const glideBeats = glideSec / secPerBeat
  // 滑らせ終える位置．宙で終わるものは打ってすぐ滑らせるため，始まりから滑らせる時間の後
  const arrivalTime = isFloating ? spec.startTime + glideBeats : spec.endTime
  const salt = Math.round(spec.startTime * JITTER_SALT_PER_BEAT) + spec.startMidi
  const jittered = applyDeterministicJitter(
    glideIntervalRatios(midis.length),
    GLISSANDO_INTERVAL_JITTER,
    salt,
  )
  const ratioSum = jittered.reduce((sum, ratio) => sum + ratio, 0)
  const onsets: number[] = []
  let time = arrivalTime - glideBeats
  for (const ratio of jittered) {
    // 宙で終わるものは間隔の後に鳴らし（最後の音が滑らせ終える位置に来る），終わりの音があるものは間隔の前に鳴らす
    // （最後の間隔の終わりが終わりの音の頭に来る）
    if (isFloating) time += (ratio / ratioSum) * glideBeats
    onsets.push(time)
    if (!isFloating) time += (ratio / ratioSum) * glideBeats
  }
  // 途中の音を全部重ねたまま，行き先の音（宙で終わるものは終わりの高さの音）の少し後まで響かせる．
  // 宙で終わる下行は，数音後までで離して余韻で消す．宙で終わるものの終わりの高さの音は，始まりの音の終わりまで鳴らす
  const ringEnd = arrivalTime + GLISSANDO_RING_SEC / secPerBeat
  const lastIndex = midis.length - 1
  const releaseOf = (index: number): number => {
    if (isFloating && index === lastIndex) return spec.endTime
    if (isFading) {
      return Math.min(arrivalTime, onsets[index + GLISSANDO_FADE_SUSTAIN_NOTES] ?? arrivalTime)
    }
    return isFloating || spec.isRestAfter === true ? Math.min(ringEnd, spec.endTime) : ringEnd
  }
  const firstVelocity = isFading ? GLISSANDO_FADE_FIRST_VELOCITY : GLISSANDO_FIRST_VELOCITY
  const lastVelocity = isFading ? GLISSANDO_FADE_LAST_VELOCITY : GLISSANDO_LAST_VELOCITY
  const firstOnset = onsets[0] ?? arrivalTime
  return {
    startDuration: releaseOf(-1) - spec.startTime,
    glide: midis.map((midi, index) => {
      const progress = midis.length > 1 ? index / (midis.length - 1) : 1
      const onset = onsets[index] ?? firstOnset
      return {
        time: onset,
        duration: releaseOf(index) - onset,
        midi,
        velocity:
          (firstVelocity + (lastVelocity - firstVelocity) * progress) *
          (1 + GLISSANDO_VELOCITY_JITTER * deterministicJitter(index, salt + VELOCITY_JITTER_SALT)),
      }
    }),
  }
}
