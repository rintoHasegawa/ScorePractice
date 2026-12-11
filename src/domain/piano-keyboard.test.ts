import { describe, expect, test } from 'vitest'
import {
  BLACK_KEY_HEIGHT_RATIO,
  BLACK_KEY_WIDTH_RATIO,
  HIGHEST_PIANO_MIDI,
  KEYBOARD_MARGIN_SEMITONES,
  LOWEST_PIANO_MIDI,
  MIN_KEYBOARD_SPAN_SEMITONES,
  cKeyLabelOf,
  isBlackKey,
  isCKey,
  keyboardHeightOf,
  keyboardRangeOf,
  noteSpanOf,
  pianoKeysOf,
  whiteKeyCountOf,
} from './piano-keyboard.ts'
import type { KeyboardRange, PianoKeyRect } from './piano-keyboard.ts'

// 落ちる音符の表示の鍵盤（SPEC_01「落ちる音符の表示」）を確かめる．
// - 鍵盤の範囲は，曲で使う音域の両側に 2 半音の余白を足し，3 オクターブより狭ければ両側に広げ，両端は白鍵で終える
// - ピアノの鍵の範囲（A0 = 21 〜 C8 = 108）を越えない
// - 帯の横の位置と幅は対応する鍵に合わせる（白鍵の帯は鍵より少し細くする）
// - C の鍵に音名（中央のド = C4）を出す

/** 鍵の高さを探す（無ければテストを失敗させる） */
function keyOf(keys: readonly PianoKeyRect[], midi: number): PianoKeyRect {
  const found = keys.find((key) => key.midi === midi)
  if (found === undefined) throw new Error(`高さ ${midi} の鍵がありません`)
  return found
}

/** 鍵盤の範囲が満たすべき性質（両端が白鍵・3 オクターブ以上・ピアノの鍵の範囲の中） */
function expectValidRange(range: KeyboardRange): void {
  expect(isBlackKey(range.lowestMidi)).toBe(false)
  expect(isBlackKey(range.highestMidi)).toBe(false)
  expect(range.highestMidi - range.lowestMidi).toBeGreaterThanOrEqual(MIN_KEYBOARD_SPAN_SEMITONES)
  expect(range.lowestMidi).toBeGreaterThanOrEqual(LOWEST_PIANO_MIDI)
  expect(range.highestMidi).toBeLessThanOrEqual(HIGHEST_PIANO_MIDI)
}

describe('定数', () => {
  test('ピアノの最低音は A0（21），最高音は C8（108）', () => {
    expect(LOWEST_PIANO_MIDI).toBe(21)
    expect(HIGHEST_PIANO_MIDI).toBe(108)
  })

  test('音域の両側に足す余白は 2 半音', () => {
    expect(KEYBOARD_MARGIN_SEMITONES).toBe(2)
  })

  test('鍵盤の最小の幅は 3 オクターブ（36 半音）', () => {
    expect(MIN_KEYBOARD_SPAN_SEMITONES).toBe(36)
  })
})

describe('isBlackKey', () => {
  test.each([61, 63, 66, 68, 70])('%s（C#・D#・F#・G#・A#）は黒鍵', (midi) => {
    expect(isBlackKey(midi)).toBe(true)
  })

  test.each([60, 62, 64, 65, 67, 69, 71])('%s（C・D・E・F・G・A・B）は白鍵', (midi) => {
    expect(isBlackKey(midi)).toBe(false)
  })

  test('ピアノの両端（A0・C8）は白鍵', () => {
    expect(isBlackKey(21)).toBe(false)
    expect(isBlackKey(108)).toBe(false)
  })

  test('A0 のすぐ上（A#0 = 22）は黒鍵', () => {
    expect(isBlackKey(22)).toBe(true)
  })
})

describe('isCKey', () => {
  test.each([24, 60, 72, 108])('%s は C の鍵', (midi) => {
    expect(isCKey(midi)).toBe(true)
  })

  test.each([59, 61, 62, 71])('%s は C の鍵ではない', (midi) => {
    expect(isCKey(midi)).toBe(false)
  })
})

describe('cKeyLabelOf', () => {
  test('中央のド（60）は C4', () => {
    expect(cKeyLabelOf(60)).toBe('C4')
  })

  test('中央のドの 1 オクターブ上（72）は C5', () => {
    expect(cKeyLabelOf(72)).toBe('C5')
  })

  test('中央のドの 1 オクターブ下（48）は C3', () => {
    expect(cKeyLabelOf(48)).toBe('C3')
  })

  test('ピアノの最高音（108）は C8', () => {
    expect(cKeyLabelOf(108)).toBe('C8')
  })

  test('ピアノの一番下の C（24）は C1', () => {
    expect(cKeyLabelOf(24)).toBe('C1')
  })
})

describe('keyboardRangeOf', () => {
  test('音が無いときは，中央のドのまわりの 3 オクターブ以上で，両端が白鍵', () => {
    const range = keyboardRangeOf([])
    expectValidRange(range)
    expect(range.lowestMidi).toBeLessThanOrEqual(60)
    expect(range.highestMidi).toBeGreaterThanOrEqual(60)
    expect(range).toEqual({ lowestMidi: 41, highestMidi: 79 })
  })

  test('狭い音域（C4〜E4）は，両側に広げて 3 オクターブ以上にする', () => {
    const range = keyboardRangeOf([60, 64])
    expectValidRange(range)
    // 余白込みで 58〜66 → 両側に 14 ずつ広げて 44〜80 → 黒鍵なので外側の白鍵 43・81 にそろえる
    expect(range).toEqual({ lowestMidi: 43, highestMidi: 81 })
  })

  test('音が 1 つだけでも 3 オクターブ以上になり，その音を含む', () => {
    const range = keyboardRangeOf([67])
    expectValidRange(range)
    expect(range.lowestMidi).toBeLessThan(67)
    expect(range.highestMidi).toBeGreaterThan(67)
  })

  test('広い音域は，最低音・最高音の両側に 2 半音の余白を足す', () => {
    // 36 − 2 = 34（A#，黒鍵）→ 33，96 + 2 = 98（D，白鍵）
    expect(keyboardRangeOf([36, 50, 96])).toEqual({ lowestMidi: 33, highestMidi: 98 })
  })

  test('余白を足した端が黒鍵のときは，外側の白鍵まで広げる', () => {
    // 60 − 2 = 58（A#）→ 57（A），97 + 2 = 99（D#）→ 100（E）
    expect(keyboardRangeOf([60, 97])).toEqual({ lowestMidi: 57, highestMidi: 100 })
  })

  test('音の並び順によらず同じ範囲になる', () => {
    expect(keyboardRangeOf([96, 36, 50])).toEqual(keyboardRangeOf([36, 50, 96]))
  })

  test('最低音が A0 付近の狭い音域は，A0 から始め，足りない分を上に広げる', () => {
    const range = keyboardRangeOf([21, 30])
    expectValidRange(range)
    expect(range.lowestMidi).toBe(21)
    expect(range).toEqual({ lowestMidi: 21, highestMidi: 57 })
  })

  test('最高音が C8 付近の狭い音域は，C8 で終え，足りない分を下に広げる', () => {
    const range = keyboardRangeOf([100, 108])
    expectValidRange(range)
    expect(range).toEqual({ lowestMidi: 72, highestMidi: 108 })
  })

  test('ピアノの全部の音を使う曲は，A0〜C8 になる（余白はピアノの鍵の範囲の外に出さない）', () => {
    expect(keyboardRangeOf([21, 108])).toEqual({ lowestMidi: 21, highestMidi: 108 })
  })

  test('結果は常に，曲で使う音をすべて含む', () => {
    const midis = [23, 45, 88, 105]
    const range = keyboardRangeOf(midis)
    expectValidRange(range)
    for (const midi of midis) {
      expect(midi).toBeGreaterThanOrEqual(range.lowestMidi)
      expect(midi).toBeLessThanOrEqual(range.highestMidi)
    }
  })
})

describe('whiteKeyCountOf', () => {
  test('C4〜C5 の白鍵は 8 個', () => {
    expect(whiteKeyCountOf({ lowestMidi: 60, highestMidi: 72 })).toBe(8)
  })

  test('ピアノ全体（A0〜C8）の白鍵は 52 個', () => {
    expect(whiteKeyCountOf({ lowestMidi: 21, highestMidi: 108 })).toBe(52)
  })
})

describe('keyboardHeightOf', () => {
  test('白鍵の幅の 4.5 倍の長さにする', () => {
    expect(keyboardHeightOf(20, 1000)).toBeCloseTo(90)
  })

  test('白鍵が細いときも 56 px より低くしない', () => {
    expect(keyboardHeightOf(10, 1000)).toBeCloseTo(56)
  })

  test('描く領域の高さの 4 分の 1 を超えない', () => {
    expect(keyboardHeightOf(40, 400)).toBeCloseTo(100)
  })

  test('描く領域がとても低いときは，56 px の下限より 4 分の 1 の上限を優先する', () => {
    expect(keyboardHeightOf(10, 100)).toBeCloseTo(25)
  })

  test('描く領域の高さが 0 なら 0', () => {
    expect(keyboardHeightOf(20, 0)).toBe(0)
  })
})

describe('pianoKeysOf', () => {
  const range: KeyboardRange = { lowestMidi: 60, highestMidi: 72 }

  test('範囲の中の鍵がすべて 1 つずつ並ぶ', () => {
    const keys = pianoKeysOf(range, 800, 500, 100)
    expect(keys.map((key) => key.midi).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 13 }, (_, i) => 60 + i),
    )
  })

  test('白鍵を先に，黒鍵を後に並べる（黒鍵を白鍵の上に重ねて描くため）', () => {
    const keys = pianoKeysOf(range, 800, 500, 100)
    expect(keys.map((key) => key.isBlack)).toEqual([
      ...new Array<boolean>(8).fill(false),
      ...new Array<boolean>(5).fill(true),
    ])
  })

  test('白鍵は同じ幅で左から隙間なく並び，鍵盤の幅をちょうど埋める', () => {
    const whites = pianoKeysOf(range, 800, 500, 100).filter((key) => !key.isBlack)
    expect(whites.map((key) => key.midi)).toEqual([60, 62, 64, 65, 67, 69, 71, 72])
    for (const [index, key] of whites.entries()) {
      expect(key.leftPx).toBeCloseTo(index * 100)
      expect(key.widthPx).toBeCloseTo(100)
    }
  })

  test('白鍵は鍵盤の上端から，指定の長さで描く', () => {
    const key = keyOf(pianoKeysOf(range, 800, 500, 100), 60)
    expect(key.topPx).toBeCloseTo(500)
    expect(key.heightPx).toBeCloseTo(100)
  })

  test('黒鍵は両隣の白鍵の境目を中心に置き，白鍵より細く短い', () => {
    const black = keyOf(pianoKeysOf(range, 800, 500, 100), 61)
    // C（0〜100）と D（100〜200）の境目 100 を中心にする
    expect(black.leftPx + black.widthPx / 2).toBeCloseTo(100)
    expect(black.widthPx).toBeCloseTo(100 * BLACK_KEY_WIDTH_RATIO)
    expect(black.heightPx).toBeCloseTo(100 * BLACK_KEY_HEIGHT_RATIO)
    expect(black.topPx).toBeCloseTo(500)
  })

  test('E と F の間には黒鍵が無い（F# は F と G の境目に置く）', () => {
    const black = keyOf(pianoKeysOf(range, 800, 500, 100), 66)
    // F（300〜400）と G（400〜500）の境目
    expect(black.leftPx + black.widthPx / 2).toBeCloseTo(400)
  })

  test('範囲の下端が黒鍵のときは，プログラムの誤りとして投げる', () => {
    expect(() => pianoKeysOf({ lowestMidi: 61, highestMidi: 72 }, 800, 0, 100)).toThrow()
  })

  test('範囲の下端が上端より上のときは，プログラムの誤りとして投げる', () => {
    expect(() => pianoKeysOf({ lowestMidi: 72, highestMidi: 60 }, 800, 0, 100)).toThrow()
  })
})

describe('noteSpanOf', () => {
  const keys = pianoKeysOf({ lowestMidi: 60, highestMidi: 72 }, 800, 500, 100)

  test('白鍵の帯は，鍵の中に収まり，鍵より少し細い', () => {
    const span = noteSpanOf(keys, 62)
    const key = keyOf(keys, 62)
    expect(span).not.toBeNull()
    if (span === null) return
    expect(span.widthPx).toBeLessThan(key.widthPx)
    expect(span.leftPx).toBeGreaterThan(key.leftPx)
    expect(span.leftPx + span.widthPx).toBeLessThan(key.leftPx + key.widthPx)
  })

  test('白鍵の帯は鍵の中央に置く', () => {
    const span = noteSpanOf(keys, 62)
    const key = keyOf(keys, 62)
    if (span === null) throw new Error('帯がありません')
    expect(span.leftPx + span.widthPx / 2).toBeCloseTo(key.leftPx + key.widthPx / 2)
  })

  test('黒鍵の帯は，鍵と同じ横の位置と幅', () => {
    const key = keyOf(keys, 63)
    expect(noteSpanOf(keys, 63)).toEqual({ leftPx: key.leftPx, widthPx: key.widthPx })
  })

  test('鍵盤に無い音は null', () => {
    expect(noteSpanOf(keys, 59)).toBeNull()
    expect(noteSpanOf(keys, 73)).toBeNull()
  })
})
