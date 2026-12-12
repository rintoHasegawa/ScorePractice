// 練習モードの再生の設定（鳴らす手・テンポの割合・基準テンポ・メトロノーム・ループの範囲）．
// SPEC_02「保存」の ScoreSettings のうち，再生に関わる部分．カウントのオン・オフはアプリ全体の設定（appSettings）のため別に持つ．
// ステップ 12 で保存・復元する（それまでは画面を開いている間だけ覚える）．
import type { LoopRange } from './loop-range.ts'
import type { Hand } from './playback-score.ts'
import type { PracticeView } from './practice-view.ts'

/** 手の切り替え（SPEC_01「再生パネル」）．none は音符を鳴らさずにカーソルだけを進める */
export type HandSelection = 'both' | 'right' | 'left' | 'none'

/** 手の切り替えの並び順（再生パネルに並べる順） */
export const HAND_SELECTIONS: readonly HandSelection[] = ['both', 'right', 'left', 'none']

/** 練習モードの再生の設定（ScoreSettings の hands・tempoRate・baseBpmOverride・metronome・loop と同じ形） */
export interface PracticeSettings {
  hands: HandSelection
  /** テンポの割合（0.5〜1.0．1 = 基準テンポ） */
  tempoRate: number
  /** 基準テンポを変更した場合の値（4 分音符 / 分）．null なら MusicXML のテンポを使う */
  baseBpmOverride: number | null
  /** メトロノームを鳴らすか */
  metronome: boolean
  /**
   * コード名のコード（和音）を鳴らすか．省略ならオフ（DEFAULT_IS_CHORDS_ENABLED）．
   * 後から足した項目のため，保存済みのデータと既定値では省略されている
   */
  chords?: boolean
  /**
   * メロディ（ピアノ以外のパートの音．歌の段等）を鳴らすか．省略ならオン（DEFAULT_IS_MELODY_ENABLED）．
   * 後から足した項目のため，保存済みのデータと既定値では省略されている
   */
  melody?: boolean
  /** ループの範囲（楽譜上の小節の通し番号）．null ならループなし */
  loop: LoopRange | null
  /** 練習モードの表示（楽譜／落ちる音符／半々）．省略なら楽譜（practice-view.ts の practiceViewOf で読む） */
  view?: PracticeView
}

/** 設定を変えていないときの値（両手・100%・楽譜のとおりのテンポ・メトロノームなし・ループなし） */
export const DEFAULT_PRACTICE_SETTINGS: PracticeSettings = {
  hands: 'both',
  tempoRate: 1,
  baseBpmOverride: null,
  metronome: false,
  loop: null,
}

/** コードを鳴らすかの既定値（PracticeSettings.chords を省略したときの値．SPEC_01「コード」） */
export const DEFAULT_IS_CHORDS_ENABLED = false

/** コードを鳴らすか（省略されていれば既定値） */
export function isChordsEnabledIn(settings: Pick<PracticeSettings, 'chords'>): boolean {
  return settings.chords ?? DEFAULT_IS_CHORDS_ENABLED
}

/** メロディを鳴らすかの既定値（PracticeSettings.melody を省略したときの値．SPEC_01「メロディ」．楽譜に書かれた音を鳴らす） */
export const DEFAULT_IS_MELODY_ENABLED = true

/** メロディを鳴らすか（省略されていれば既定値） */
export function isMelodyEnabledIn(settings: Pick<PracticeSettings, 'melody'>): boolean {
  return settings.melody ?? DEFAULT_IS_MELODY_ENABLED
}

/** カウント（再生を始める前の 1 小節分のクリック音）を鳴らすかの初期値（アプリ全体の設定．SPEC_01「メトロノームとカウント」） */
export const DEFAULT_IS_COUNT_IN_ENABLED = true

/** 手の切り替えで鳴らす手の一覧（ピアノの右手・左手だけ．メロディは含まない） */
export function audibleHandsOf(selection: HandSelection): Hand[] {
  switch (selection) {
    case 'both':
      return ['right', 'left']
    case 'right':
      return ['right']
    case 'left':
      return ['left']
    case 'none':
      return []
  }
}

/**
 * 再生で鳴らす受け持ちの一覧（手の切り替えで選んだ手と，メロディがオンならメロディ）．
 * 手の切り替えはピアノの音（右手・左手）だけに効き，メロディには効かない（SPEC_01「メロディ」）
 */
export function audiblePartsOf(selection: HandSelection, isMelodyEnabled: boolean): Hand[] {
  const hands = audibleHandsOf(selection)
  return isMelodyEnabled ? [...hands, 'melody'] : hands
}
