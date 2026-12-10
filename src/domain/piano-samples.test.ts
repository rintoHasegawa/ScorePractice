import { describe, expect, test } from 'vitest'
import { pianoSampleFileName, pianoSamples } from './piano-samples.ts'

// 同梱するピアノ音源の一覧（SPEC_02「ピアノ音源」）を確かめる．
// Salamander Grand Piano を短 3 度おき（ラ・ド・レ♯・ファ♯）に間引いて，public/audio/piano/ に置く．
// MIDI ノート番号は中央のド（C4）= 60．ファイル名の ♯ は s と書く（例: D#4 → Ds4）．

/** ピアノの最低音 A0 と最高音 C8 の MIDI ノート番号 */
const A0 = 21
const C8 = 108

/** 音名（ファイル名の書き方）の 1 オクターブ分 */
const SAMPLE_PITCH_CLASSES = ['A', 'C', 'Ds', 'Fs']

describe('pianoSampleFileName', () => {
  test('ピアノの最低音 A0（21）は A0.mp3 になる', () => {
    expect(pianoSampleFileName(A0)).toBe('A0.mp3')
  })

  test('中央のド（60）は C4.mp3 になる', () => {
    expect(pianoSampleFileName(60)).toBe('C4.mp3')
  })

  test('レ♯（63）は ♯ を s と書いて Ds4.mp3 になる', () => {
    expect(pianoSampleFileName(63)).toBe('Ds4.mp3')
  })

  test('ファ♯（66）は Fs4.mp3 になる', () => {
    expect(pianoSampleFileName(66)).toBe('Fs4.mp3')
  })

  test('ラ（69）は A4.mp3 になる', () => {
    expect(pianoSampleFileName(69)).toBe('A4.mp3')
  })

  test('オクターブの境目（シ 59 → ド 60）でオクターブ番号が上がる', () => {
    expect(pianoSampleFileName(59)).toBe('B3.mp3')
  })

  test('ピアノの最高音 C8（108）は C8.mp3 になる', () => {
    expect(pianoSampleFileName(C8)).toBe('C8.mp3')
  })

  test('負の MIDI ノート番号は誤りとして投げる', () => {
    expect(() => pianoSampleFileName(-1)).toThrow()
  })

  test('整数でない MIDI ノート番号は誤りとして投げる', () => {
    expect(() => pianoSampleFileName(60.5)).toThrow()
  })
})

describe('pianoSamples', () => {
  test('A0 から C8 まで，短 3 度おきの 30 個になる', () => {
    expect(pianoSamples()).toHaveLength(30)
  })

  test('最も低いサンプルはピアノの最低音 A0', () => {
    expect(pianoSamples()[0]).toEqual({ midi: A0, fileName: 'A0.mp3' })
  })

  test('最も高いサンプルはピアノの最高音 C8', () => {
    expect(pianoSamples().at(-1)).toEqual({ midi: C8, fileName: 'C8.mp3' })
  })

  test('低い音から順に，3 半音（短 3 度）ずつ並ぶ', () => {
    const midis = pianoSamples().map((sample) => sample.midi)
    const gaps = midis.slice(1).map((midi, index) => midi - (midis[index] ?? 0))
    expect(gaps.every((gap) => gap === 3)).toBe(true)
  })

  test('音名はラ・ド・レ♯・ファ♯だけになる', () => {
    const pitchClasses = new Set(
      pianoSamples().map((sample) => sample.fileName.replace(/-?\d+\.mp3$/, '')),
    )
    expect([...pitchClasses].sort()).toEqual([...SAMPLE_PITCH_CLASSES].sort())
  })

  test('各サンプルのファイル名は，その MIDI ノート番号から作ったものと一致する', () => {
    for (const sample of pianoSamples()) {
      expect(sample.fileName).toBe(pianoSampleFileName(sample.midi))
    }
  })

  test('ファイル名に重複が無い', () => {
    const names = pianoSamples().map((sample) => sample.fileName)
    expect(new Set(names).size).toBe(names.length)
  })
})
