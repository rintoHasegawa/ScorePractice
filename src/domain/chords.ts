// コード名（MusicXML の <harmony>）を鳴らすための計算（SPEC_01「コード」，SPEC_02「コードの再生」）．
// コードの種類から鳴らす音（MIDI ノート番号）を決め，鳴らし直す位置と長さ，途中から始めるときに鳴らすコードを求める純粋な関数．
import { BEAT_EPSILON, isSameBeat } from './beats.ts'
import type { ChordEvent, ChordKind, PlaybackScore } from './playback-score.ts'
import { scoreEndTime } from './playback-timeline.ts'

/** 1 オクターブの半音の数 */
const SEMITONES_PER_OCTAVE = 12

/** ベース音（根音，分数コードならベース音）を置く音域の一番下（C2）．C2〜B2 のどこかに 1 つ置く */
export const CHORD_BASS_LOWEST_MIDI = 36

/** 構成音を置く音域の一番下（C3）．構成音は C3〜B3 にまとめて置く */
export const CHORD_UPPER_LOWEST_MIDI = 48

/**
 * コードの種類ごとの構成音（根音からの半音の数）．
 * 11th・13th は，響きが濁らないよう 3 度や 5 度を省いた，ピアノでよく使う押さえ方にする
 */
const CHORD_INTERVALS: Readonly<Record<ChordKind, readonly number[]>> = {
  major: [0, 4, 7],
  minor: [0, 3, 7],
  augmented: [0, 4, 8],
  diminished: [0, 3, 6],
  dominant: [0, 4, 7, 10],
  'major-seventh': [0, 4, 7, 11],
  'minor-seventh': [0, 3, 7, 10],
  'diminished-seventh': [0, 3, 6, 9],
  'augmented-seventh': [0, 4, 8, 10],
  'half-diminished': [0, 3, 6, 10],
  'major-minor': [0, 3, 7, 11],
  'major-sixth': [0, 4, 7, 9],
  'minor-sixth': [0, 3, 7, 9],
  'dominant-ninth': [0, 4, 7, 10, 14],
  'major-ninth': [0, 4, 7, 11, 14],
  'minor-ninth': [0, 3, 7, 10, 14],
  'dominant-11th': [0, 7, 10, 14, 17],
  'major-11th': [0, 7, 11, 14, 17],
  'minor-11th': [0, 3, 7, 10, 14, 17],
  'dominant-13th': [0, 4, 10, 14, 21],
  'major-13th': [0, 4, 11, 14, 21],
  'minor-13th': [0, 3, 10, 14, 21],
  'suspended-second': [0, 2, 7],
  'suspended-fourth': [0, 5, 7],
  power: [0, 7],
  pedal: [0],
  none: [],
}

/** 種類の名前を比べるときの形（ハイフンを除いて小文字にする．OSMD は 'minorseventh' のように持つため） */
function kindKeyOf(name: string): string {
  return name.replaceAll('-', '').trim().toLowerCase()
}

/** 比べるときの形 → コードの種類 */
const CHORD_KIND_BY_KEY: ReadonlyMap<string, ChordKind> = new Map(
  // Object.keys は string[] を返すが，CHORD_INTERVALS のキーはすべての ChordKind そのもの
  (Object.keys(CHORD_INTERVALS) as ChordKind[]).map((kind) => [kindKeyOf(kind), kind]),
)

/**
 * 種類の名前（MusicXML の <kind> の値，または OSMD の種類の名前）を，コードの種類にする．
 * 知らない名前と，読めなかった種類（null）は major（長三和音）とする
 */
export function chordKindOf(name: string | null): ChordKind {
  if (name === null) return 'major'
  return CHORD_KIND_BY_KEY.get(kindKeyOf(name)) ?? 'major'
}

/**
 * 音名（0〜11．0 = C）．幹音（C = 0，D = 2 … B = 11）に変化記号の半音の数を足して，0〜11 に収める．
 * 4 分音の変化記号（半音の数が小数）は，近い半音に丸める
 * @param naturalPitchClass 幹音の音名（0〜11）
 * @param alterSemitones 変化記号の半音の数（♯ = 1，♭ = -1）
 */
export function pitchClassOf(naturalPitchClass: number, alterSemitones: number): number {
  const value = Math.round(naturalPitchClass + alterSemitones)
  return ((value % SEMITONES_PER_OCTAVE) + SEMITONES_PER_OCTAVE) % SEMITONES_PER_OCTAVE
}

/**
 * コードを鳴らす音（MIDI ノート番号．低い順）．
 * ベース音（分数コードならベース音，それ以外は根音）を C2〜B2 に 1 つ置き，構成音を C3〜B3 にまとめて置く（同じ音名は 1 つにする）．
 * N.C.（kind が none）は鳴らさない（空の配列）
 */
export function chordVoicing(
  chord: Pick<ChordEvent, 'rootPitchClass' | 'kind' | 'bassPitchClass'>,
): number[] {
  const intervals = CHORD_INTERVALS[chord.kind]
  if (intervals.length === 0) return []
  const root = pitchClassOf(chord.rootPitchClass, 0)
  const bass = pitchClassOf(chord.bassPitchClass ?? root, 0)
  const upperPitchClasses = new Set(intervals.map((interval) => pitchClassOf(root, interval)))
  const upper = [...upperPitchClasses].map((pitchClass) => CHORD_UPPER_LOWEST_MIDI + pitchClass)
  upper.sort((a, b) => a - b)
  return [CHORD_BASS_LOWEST_MIDI + bass, ...upper]
}

/** 鳴らすコードのコード名があるか（N.C. だけの楽譜は持たないものとする） */
export function hasPlayableChords(score: PlaybackScore): boolean {
  return (score.chords ?? []).some((chord) => chord.kind !== 'none')
}

/**
 * 指定の位置で効いているコード（その位置かそれより前で，最後に指定されたコード）の添字．
 * 最初のコードより前なら null
 * @param chords 位置の順に並べたコード名
 * @param time 位置（拍数）
 */
export function chordIndexAt(chords: readonly ChordEvent[], time: number): number | null {
  let found: number | null = null
  for (const [index, chord] of chords.entries()) {
    if (chord.time > time + BEAT_EPSILON) break
    found = index
  }
  return found
}

/** コードを鳴らす 1 回（鳴らし直しも 1 回と数える） */
export interface ChordStrike {
  /** 鳴らし始める位置（拍数） */
  time: number
  /** 鳴らす長さ（拍数）．次に鳴らす位置（コードの変わり目・小節の頭），N.C.，曲の終わりのどれか早いところまで */
  duration: number
  /** 鳴らすコード（PlaybackScore.chords の添字） */
  chordIndex: number
  /** 鳴らす音（MIDI ノート番号．低い順） */
  midis: number[]
}

/** 小節の頭での鳴らし直しを省く，直前のコードの変わり目までの長さ（拍数） */
const ANTICIPATION_BEATS = 1

/**
 * コードを鳴らす位置と長さの並び（位置の順）．
 * コードが変わる位置で鳴らし，同じコードが続く間は小節の頭ごとに鳴らし直す（ピアノの音は減衰するため）．
 * 曲頭から最初のコードまでと，N.C. から次のコードまでは鳴らさない
 */
export function chordStrikes(score: PlaybackScore): ChordStrike[] {
  const chords = score.chords ?? []
  const first = chords[0]
  if (first === undefined) return []
  const end = scoreEndTime(score)
  // 小節の頭の直前（1 拍以内）にコードが変わっているときは，小節の頭では鳴らし直さない
  // （次の小節を先取りして書かれたコードが，裏拍と小節の頭で 2 度続けて鳴るのを防ぐ）
  const isJustAfterChange = (time: number): boolean =>
    chords.some(
      (chord) =>
        chord.time < time - BEAT_EPSILON && chord.time > time - ANTICIPATION_BEATS - BEAT_EPSILON,
    )
  const candidates = [
    ...chords.map((chord) => chord.time),
    ...score.measures
      .map((measure) => measure.startTime)
      .filter((time) => !isJustAfterChange(time)),
  ]
    .filter((time) => time >= first.time - BEAT_EPSILON && time < end - BEAT_EPSILON)
    .sort((a, b) => a - b)
  const points: number[] = []
  for (const time of candidates) {
    const last = points[points.length - 1]
    if (last === undefined || !isSameBeat(last, time)) points.push(time)
  }
  const strikes: ChordStrike[] = []
  for (const [index, time] of points.entries()) {
    const chordIndex = chordIndexAt(chords, time)
    const chord = chordIndex === null ? undefined : chords[chordIndex]
    if (chordIndex === null || chord === undefined) continue
    const midis = chordVoicing(chord)
    if (midis.length === 0) continue
    const next = points[index + 1] ?? end
    strikes.push({ time, duration: next - time, chordIndex, midis })
  }
  return strikes
}

/**
 * 途中の位置から再生を始めるときに，始める位置で鳴らし始めるコード（chordStrikes の添字）．
 * 始める位置が鳴らしている途中（鳴らし始めより後で，鳴り終わりより前）にある 1 回の添字を返す．
 * 始める位置がちょうど鳴らし始める位置か，どのコードも鳴っていない位置なら null（ふだんの予約どおりに鳴る）
 * @param strikes chordStrikes の結果
 * @param time 再生を始める位置（拍数）
 */
export function chordStrikeIndexToResume(
  strikes: readonly ChordStrike[],
  time: number,
): number | null {
  for (const [index, strike] of strikes.entries()) {
    if (strike.time > time + BEAT_EPSILON) break
    if (isSameBeat(strike.time, time)) return null
    if (time < strike.time + strike.duration - BEAT_EPSILON) return index
  }
  return null
}
