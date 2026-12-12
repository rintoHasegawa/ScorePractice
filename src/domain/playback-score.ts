// 再生用データの型（SPEC_02「再生用データ」）．練習モードの再生・カーソル・ループはすべてこのデータを基に動く．
// 位置と長さは拍数（4 分音符 = 1）で持ち，すべて再生順（繰り返し記号を展開した後の順）に並べる．

/**
 * 音の受け持ち．MusicXML のパートと譜表で決める（SPEC_02「パートの役割の決め方」）．
 * right・left はピアノの右手（上の段）・左手（下の段），melody はピアノ以外のパート（歌の段等）の音．
 * melody は手の切り替えでは絞り込まず，「メロディ」のオン・オフで鳴らすかを決める
 */
export type Hand = 'right' | 'left' | 'melody'

/** 鳴らす音 1 つ */
export interface NoteEvent {
  /** 鳴り始める位置．再生順での曲頭からの拍数（4 分音符 = 1） */
  time: number
  /** 音の長さ（拍数）．タイでつながった音は 1 つにまとめる */
  duration: number
  /** 音の高さ（MIDI ノート番号．中央のド = 60） */
  midi: number
  hand: Hand
  /**
   * 強さ（ふつうの音に対する割合．0〜1）．省略はふつうの強さ（1）．
   * 装飾音・グリッサンドの途中の音・トレモロの 2 打目以降をやや弱めに鳴らすのに使う
   */
  velocity?: number
  /**
   * 柔らかく鳴らすか（立ち上がりをぼかし，高音を落とし，余韻を長くした音色で鳴らす）．省略はふつうの音色．
   * トレモロの打ち直し（各組の最初の 1 打を除く）とグリッサンドの途中の音に付ける
   */
  isSoft?: true
}

/** カーソルが止まる位置 1 つ（どちらかの手に音符か休符がある時点） */
export interface CursorStep {
  time: number
  /** この位置が属する小節（measures の添字） */
  measureIndex: number
}

/** 再生順に並べた小節 1 つ．繰り返しで 2 度通る小節は 2 つ入る */
export interface MeasureInfo {
  /** 楽譜上の小節の通し番号（0 始まり）．タップされた小節との対応に使う */
  sourceIndex: number
  /** 小節の頭の位置（拍数） */
  startTime: number
  /** 小節の長さ（拍数） */
  duration: number
  /** 拍子（メトロノームとカウントに使う） */
  beatsPerMeasure: number
  beatUnit: number
}

/** テンポの指定 1 つ */
export interface TempoMark {
  time: number
  /** 1 分あたりの 4 分音符の数 */
  bpm: number
}

/**
 * コードの種類（MusicXML の <kind> の値）．none は N.C.（コードなし）．
 * ここに無い種類（Neapolitan 等）と読めなかった種類は，major として扱う（src/domain/chords.ts の chordKindOf）
 */
export type ChordKind =
  | 'major'
  | 'minor'
  | 'augmented'
  | 'diminished'
  | 'dominant'
  | 'major-seventh'
  | 'minor-seventh'
  | 'diminished-seventh'
  | 'augmented-seventh'
  | 'half-diminished'
  | 'major-minor'
  | 'major-sixth'
  | 'minor-sixth'
  | 'dominant-ninth'
  | 'major-ninth'
  | 'minor-ninth'
  | 'dominant-11th'
  | 'major-11th'
  | 'minor-11th'
  | 'dominant-13th'
  | 'major-13th'
  | 'minor-13th'
  | 'suspended-second'
  | 'suspended-fourth'
  | 'power'
  | 'pedal'
  | 'none'

/** コード名 1 つ（MusicXML の <harmony>）．テンション（<degree>）は持たない */
export interface ChordEvent {
  /** コードが変わる位置（再生順での曲頭からの拍数）．次のコードまで，このコードが効いている */
  time: number
  /** 根音の音名（0 = C，1 = C♯/D♭ … 11 = B）．N.C.（kind が none）では意味を持たない */
  rootPitchClass: number
  kind: ChordKind
  /** 分数コードのベース音の音名（0〜11）．分数コードでなければ null */
  bassPitchClass: number | null
}

/** 1 曲分の再生用データ */
export interface PlaybackScore {
  notes: NoteEvent[]
  steps: CursorStep[]
  measures: MeasureInfo[]
  /** 先頭は必ず time = 0．MusicXML にテンポが無ければ 120 を入れる */
  tempos: TempoMark[]
  /** コード名（位置の順．同じ位置には 1 つだけ）．楽譜にコード名が 1 つも無ければ省略する */
  chords?: ChordEvent[]
}

/** MusicXML にテンポが書かれていないときのテンポ（4 分音符 / 分．SPEC_01「テンポ」） */
export const DEFAULT_BPM = 120
