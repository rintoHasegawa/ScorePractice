// 練習モードの表示（楽譜／落ちる音符／半々）の種類と既定値，保存されていた値の検査（SPEC_01「練習モードの表示の切り替え」）．
// 曲ごとの設定（PracticeSettings の view）として保存する．省略されていれば既定値（楽譜）とする．

/**
 * 練習モードの表示．
 * - score: 楽譜だけ（今までの表示）
 * - roll: 落ちる音符と鍵盤だけ
 * - split: 上半分に楽譜，下半分に落ちる音符と鍵盤
 */
export type PracticeView = 'score' | 'roll' | 'split'

/** 表示の並び順（設定画面に並べる順） */
export const PRACTICE_VIEWS: readonly PracticeView[] = ['score', 'roll', 'split']

/** 表示を選んでいないときの値（楽譜） */
export const DEFAULT_PRACTICE_VIEW: PracticeView = 'score'

/** 表示の名前（設定画面のボタン） */
export const PRACTICE_VIEW_LABELS: Readonly<Record<PracticeView, string>> = {
  score: '楽譜',
  roll: '落ちる音符',
  split: '半々',
}

/** 保存されていた値が表示の種類なら，その値．知らない値・形の違う値は null */
export function parsePracticeView(value: unknown): PracticeView | null {
  return PRACTICE_VIEWS.find((view) => view === value) ?? null
}

/** 設定の表示．省略されていれば既定値（楽譜） */
export function practiceViewOf(settings: { readonly view?: PracticeView }): PracticeView {
  return settings.view ?? DEFAULT_PRACTICE_VIEW
}

/** その表示で楽譜（OSMD）が見えているか（ループの範囲の指定は，楽譜が見えている表示でだけ行う） */
export function isNotationVisible(view: PracticeView): boolean {
  return view !== 'roll'
}

/** その表示で落ちる音符が見えているか */
export function isPianoRollVisible(view: PracticeView): boolean {
  return view !== 'score'
}
