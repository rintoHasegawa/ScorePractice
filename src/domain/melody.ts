// メロディ（ピアノ以外のパートの音．歌の段等）に関わる計算（SPEC_01「メロディ」）．
// どの音がメロディかは，再生用データを作るときにパートと譜表で決める（playback-score-builder.ts の handsOfStaves）．
import { isNoteSoundingAt } from './piano-roll.ts'
import type { NoteEvent, PlaybackScore } from './playback-score.ts'

/** 楽譜のメロディの音の数 */
export function melodyNoteCountOf(score: Pick<PlaybackScore, 'notes'>): number {
  return score.notes.filter((note) => note.hand === 'melody').length
}

/** 楽譜にメロディの音があるか（無ければ「メロディ」のボタンを押せない） */
export function hasMelody(score: Pick<PlaybackScore, 'notes'>): boolean {
  return score.notes.some((note) => note.hand === 'melody')
}

/**
 * 位置（拍数）で鳴っているメロディの音の添字（notes の添字．位置の順）．
 * 再生中にメロディをオンにしたとき，その位置で鳴っている音をすぐ鳴らすのに使う（コードのオンと同じ動き）
 * @param beats 再生用データの頭からの位置（拍数）
 */
export function melodyNoteIndicesSoundingAt(notes: readonly NoteEvent[], beats: number): number[] {
  const indices: number[] = []
  for (const [index, note] of notes.entries()) {
    if (note.hand === 'melody' && isNoteSoundingAt(note, beats)) indices.push(index)
  }
  return indices
}
