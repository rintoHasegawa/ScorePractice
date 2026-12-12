import { describe, expect, test } from 'vitest'
import { hasMelody, melodyNoteCountOf, melodyNoteIndicesSoundingAt } from './melody.ts'
import type { Hand, NoteEvent } from './playback-score.ts'

// メロディ（ピアノ以外のパートの音．SPEC_01「メロディ」，SPEC_02「パートの役割の決め方」「再生の仕組み」）の計算を確かめる．
// - メロディの音は hand が melody の音
// - 再生中にメロディをオンにしたときは，その位置で鳴っているメロディの音を鳴らす（鳴り始めちょうどは含み，鳴り終わりちょうどは含まない）

/** 音を作る */
function note(time: number, duration: number, midi: number, hand: Hand): NoteEvent {
  return { time, duration, midi, hand }
}

/** ピアノの音だけの楽譜の音 */
function pianoOnlyNotes(): NoteEvent[] {
  return [note(0, 1, 60, 'right'), note(0, 2, 48, 'left'), note(1, 1, 62, 'right')]
}

/** 歌＋ピアノの楽譜の音（メロディは 0・1・2 拍に 1 拍ずつ，3 拍目は 2 拍のばす） */
function voiceAndPianoNotes(): NoteEvent[] {
  return [
    note(0, 1, 72, 'melody'),
    note(0, 4, 48, 'left'),
    note(0, 2, 64, 'right'),
    note(1, 1, 74, 'melody'),
    note(2, 1, 76, 'melody'),
    note(2, 2, 65, 'right'),
    note(3, 2, 77, 'melody'),
  ]
}

describe('hasMelody', () => {
  test('メロディの音がある楽譜では true', () => {
    expect(hasMelody({ notes: voiceAndPianoNotes() })).toBe(true)
  })

  test('ピアノの音だけの楽譜では false', () => {
    expect(hasMelody({ notes: pianoOnlyNotes() })).toBe(false)
  })

  test('音の無い楽譜では false', () => {
    expect(hasMelody({ notes: [] })).toBe(false)
  })

  test('メロディの音だけの楽譜では true', () => {
    expect(hasMelody({ notes: [note(0, 1, 72, 'melody')] })).toBe(true)
  })
})

describe('melodyNoteCountOf', () => {
  test('メロディの音だけを数える', () => {
    expect(melodyNoteCountOf({ notes: voiceAndPianoNotes() })).toBe(4)
  })

  test('ピアノの音だけの楽譜では 0', () => {
    expect(melodyNoteCountOf({ notes: pianoOnlyNotes() })).toBe(0)
  })

  test('音の無い楽譜では 0', () => {
    expect(melodyNoteCountOf({ notes: [] })).toBe(0)
  })

  test('同じ時刻に重なるメロディの音（和音）も 1 つずつ数える', () => {
    expect(melodyNoteCountOf({ notes: [note(0, 1, 72, 'melody'), note(0, 1, 76, 'melody')] })).toBe(
      2,
    )
  })
})

describe('melodyNoteIndicesSoundingAt', () => {
  test('鳴っているメロディの音の添字を返し，ピアノの音は含めない', () => {
    // 0.5 拍: メロディ 72（添字 0）・左手・右手が鳴っている
    expect(melodyNoteIndicesSoundingAt(voiceAndPianoNotes(), 0.5)).toEqual([0])
  })

  test('鳴り始めちょうどの位置の音は含める', () => {
    expect(melodyNoteIndicesSoundingAt(voiceAndPianoNotes(), 2)).toEqual([4])
  })

  test('鳴り終わりちょうどの位置の音は含めない（次の音だけになる）', () => {
    // 1 拍: 72（0〜1）は鳴り終わり，74（1〜2）が鳴り始める
    expect(melodyNoteIndicesSoundingAt(voiceAndPianoNotes(), 1)).toEqual([3])
  })

  test('曲の頭（0 拍）で鳴り始める音を含める', () => {
    expect(melodyNoteIndicesSoundingAt(voiceAndPianoNotes(), 0)).toEqual([0])
  })

  test('最後の音の鳴り終わりちょうどでは，何も返さない', () => {
    expect(melodyNoteIndicesSoundingAt(voiceAndPianoNotes(), 5)).toEqual([])
  })

  test('長い音の途中でも含める', () => {
    expect(melodyNoteIndicesSoundingAt(voiceAndPianoNotes(), 4.5)).toEqual([6])
  })

  test('ピアノの音だけが鳴っている位置では，空', () => {
    expect(
      melodyNoteIndicesSoundingAt(
        [note(0, 1, 72, 'melody'), note(0, 4, 48, 'left'), note(3, 1, 76, 'melody')],
        2,
      ),
    ).toEqual([])
  })

  test('メロディの無い楽譜では，空', () => {
    expect(melodyNoteIndicesSoundingAt(pianoOnlyNotes(), 0)).toEqual([])
  })

  test('同時に鳴っているメロディの音は，すべて並びの順に返す', () => {
    const notes = [note(0, 2, 72, 'melody'), note(0, 1, 60, 'right'), note(1, 1, 76, 'melody')]
    expect(melodyNoteIndicesSoundingAt(notes, 1)).toEqual([0, 2])
  })

  test('拍数の小数の誤差（鳴り終わりのわずか手前）は，鳴り終わりとみなす', () => {
    const notes = [note(0, 1 / 3, 72, 'melody'), note(1 / 3, 1 / 3, 74, 'melody')]
    expect(melodyNoteIndicesSoundingAt(notes, 1 / 3 - 1e-9)).toEqual([1])
  })
})
