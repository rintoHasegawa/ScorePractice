// 再生用データの型（SPEC_02「再生用データ」）．練習モードの再生・カーソル・ループはすべてこのデータを基に動く．
// 位置と長さは拍数（4 分音符 = 1）で持ち，すべて再生順（繰り返し記号を展開した後の順）に並べる．

/** どちらの手か．MusicXML の譜表で決める（上の段 = 右手，下の段 = 左手） */
export type Hand = 'right' | 'left'

/** 鳴らす音 1 つ */
export interface NoteEvent {
  /** 鳴り始める位置．再生順での曲頭からの拍数（4 分音符 = 1） */
  time: number
  /** 音の長さ（拍数）．タイでつながった音は 1 つにまとめる */
  duration: number
  /** 音の高さ（MIDI ノート番号．中央のド = 60） */
  midi: number
  hand: Hand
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

/** 1 曲分の再生用データ */
export interface PlaybackScore {
  notes: NoteEvent[]
  steps: CursorStep[]
  measures: MeasureInfo[]
  /** 先頭は必ず time = 0．MusicXML にテンポが無ければ 120 を入れる */
  tempos: TempoMark[]
}

/** MusicXML にテンポが書かれていないときのテンポ（4 分音符 / 分．SPEC_01「テンポ」） */
export const DEFAULT_BPM = 120
