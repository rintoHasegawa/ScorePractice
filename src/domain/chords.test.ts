import { describe, expect, test } from 'vitest'
import {
  CHORD_BASS_LOWEST_MIDI,
  CHORD_UPPER_LOWEST_MIDI,
  chordIndexAt,
  chordKindOf,
  chordStrikeIndexToResume,
  chordStrikes,
  chordVoicing,
  hasPlayableChords,
  pitchClassOf,
} from './chords.ts'
import type { ChordEvent, ChordKind, MeasureInfo, PlaybackScore } from './playback-score.ts'

// コード名のコード（和音）の再生（SPEC_01「コード」，SPEC_02「コードの再生」）を確かめる．
// - 押さえ方: ベース音（分数コードならベース音）を C2〜B2 に 1 つ，構成音を C3〜B3 にまとめて置く
// - 鳴らす位置: コードの変わり目と小節の頭．N.C. と最初のコードより前は鳴らさない．
//   小節の頭の直前 1 拍以内にコードが変わっていれば，小節の頭では鳴らし直さない（先取りのコード）

/** 1 小節の長さ（4/4 拍子） */
const MEASURE_BEATS = 4

/** 1 オクターブの半音の数 */
const OCTAVE = 12

/** コードの種類の一覧（N.C. を除く） */
const PLAYABLE_KINDS: readonly ChordKind[] = [
  'major',
  'minor',
  'augmented',
  'diminished',
  'dominant',
  'major-seventh',
  'minor-seventh',
  'diminished-seventh',
  'augmented-seventh',
  'half-diminished',
  'major-minor',
  'major-sixth',
  'minor-sixth',
  'dominant-ninth',
  'major-ninth',
  'minor-ninth',
  'dominant-11th',
  'major-11th',
  'minor-11th',
  'dominant-13th',
  'major-13th',
  'minor-13th',
  'suspended-second',
  'suspended-fourth',
  'power',
  'pedal',
]

/** コード名を作る */
function chord(
  time: number,
  rootPitchClass: number,
  kind: ChordKind = 'major',
  bassPitchClass: number | null = null,
): ChordEvent {
  return { time, rootPitchClass, kind, bassPitchClass }
}

/** 4/4 拍子の小節を measureCount 個並べ，コード名を付けた再生用データ（音は無い） */
function scoreWithChords(measureCount: number, chords: ChordEvent[] | undefined): PlaybackScore {
  const measures: MeasureInfo[] = Array.from({ length: measureCount }, (_, i) => ({
    sourceIndex: i,
    startTime: i * MEASURE_BEATS,
    duration: MEASURE_BEATS,
    beatsPerMeasure: 4,
    beatUnit: 4,
  }))
  return {
    notes: [],
    steps: [],
    measures,
    tempos: [{ time: 0, bpm: 120 }],
    ...(chords === undefined ? {} : { chords }),
  }
}

/** 音名（0〜11）を，ベース音の音域（C2〜B2）の MIDI ノート番号にする */
function bassMidi(pitchClass: number): number {
  return CHORD_BASS_LOWEST_MIDI + pitchClass
}

/** 音名（0〜11）を，構成音の音域（C3〜B3）の MIDI ノート番号にする */
function upperMidi(pitchClass: number): number {
  return CHORD_UPPER_LOWEST_MIDI + pitchClass
}

describe('音域の定数', () => {
  test('ベース音の音域の一番下は C2（MIDI 36）', () => {
    expect(CHORD_BASS_LOWEST_MIDI).toBe(36)
  })

  test('構成音の音域の一番下は C3（MIDI 48）', () => {
    expect(CHORD_UPPER_LOWEST_MIDI).toBe(48)
  })
})

describe('chordKindOf', () => {
  test.each(PLAYABLE_KINDS)('MusicXML の <kind> の値 %s は，その種類になる', (kind) => {
    expect(chordKindOf(kind)).toBe(kind)
  })

  test('none は N.C. になる', () => {
    expect(chordKindOf('none')).toBe<ChordKind>('none')
  })

  test.each([
    ['minorseventh', 'minor-seventh'],
    ['majorseventh', 'major-seventh'],
    ['halfdiminished', 'half-diminished'],
    ['dominant13th', 'dominant-13th'],
    ['suspendedfourth', 'suspended-fourth'],
  ] as const)('OSMD の種類の名前 %s は，MusicXML の %s にそろう', (name, kind) => {
    expect(chordKindOf(name)).toBe(kind)
  })

  test('大文字と前後の空白は区別しない', () => {
    expect(chordKindOf(' Minor ')).toBe<ChordKind>('minor')
  })

  test('知らない種類（Neapolitan）は長三和音になる', () => {
    expect(chordKindOf('Neapolitan')).toBe<ChordKind>('major')
  })

  test('空の名前は長三和音になる', () => {
    expect(chordKindOf('')).toBe<ChordKind>('major')
  })

  test('読めなかった種類（null）は長三和音になる', () => {
    expect(chordKindOf(null)).toBe<ChordKind>('major')
  })
})

describe('pitchClassOf', () => {
  test('変化記号の無い C は 0', () => {
    expect(pitchClassOf(0, 0)).toBe(0)
  })

  test('F♯ は 6', () => {
    expect(pitchClassOf(5, 1)).toBe(6)
  })

  test('B♯ は 1 オクターブを回って 0（C）になる', () => {
    expect(pitchClassOf(11, 1)).toBe(0)
  })

  test('C♭ は 1 オクターブを回って 11（B）になる', () => {
    expect(pitchClassOf(0, -1)).toBe(11)
  })

  test('重嬰（＋2）・重変（−2）も 0〜11 に収まる', () => {
    expect([pitchClassOf(11, 2), pitchClassOf(0, -2)]).toEqual([1, 10])
  })

  test('4 分音の変化記号（小数）は，近い半音に丸める', () => {
    expect(pitchClassOf(2, 0.25)).toBe(2)
  })
})

describe('chordVoicing', () => {
  test('C（長三和音）はベース音 C2 と，構成音 C3・E3・G3 になる', () => {
    expect(chordVoicing(chord(0, 0))).toEqual([
      bassMidi(0),
      upperMidi(0),
      upperMidi(4),
      upperMidi(7),
    ])
  })

  test('Em（短三和音）はベース音 E2 と，構成音 E3・G3・B3 になる', () => {
    expect(chordVoicing(chord(0, 4, 'minor'))).toEqual([
      bassMidi(4),
      upperMidi(4),
      upperMidi(7),
      upperMidi(11),
    ])
  })

  test('根音が高い Am では，構成音は C3〜B3 の中で低い順に並べ直す（C3・E3・A3）', () => {
    expect(chordVoicing(chord(0, 9, 'minor'))).toEqual([
      bassMidi(9),
      upperMidi(0),
      upperMidi(4),
      upperMidi(9),
    ])
  })

  test('分数コード D/F# は，ベース音が F#2 で，構成音は D の長三和音になる', () => {
    expect(chordVoicing(chord(0, 2, 'major', 6))).toEqual([
      bassMidi(6),
      upperMidi(2),
      upperMidi(6),
      upperMidi(9),
    ])
  })

  test('分数コードのベース音が構成音に無い音（C/B♭）でも，ベース音に置く', () => {
    expect(chordVoicing(chord(0, 0, 'major', 10))).toEqual([
      bassMidi(10),
      upperMidi(0),
      upperMidi(4),
      upperMidi(7),
    ])
  })

  test('B7（属 7 の和音）は，ベース音 B2 と構成音 B・D♯・F♯・A の 4 音になる', () => {
    expect(chordVoicing(chord(0, 11, 'dominant'))).toEqual([
      bassMidi(11),
      upperMidi(3),
      upperMidi(6),
      upperMidi(9),
      upperMidi(11),
    ])
  })

  test('Cmaj7 は構成音 C・E・G・B になる', () => {
    expect(chordVoicing(chord(0, 0, 'major-seventh'))).toEqual([
      bassMidi(0),
      upperMidi(0),
      upperMidi(4),
      upperMidi(7),
      upperMidi(11),
    ])
  })

  test('9th の和音（C9）は，9 度（D）を同じ音域にまとめて置く', () => {
    expect(chordVoicing(chord(0, 0, 'dominant-ninth'))).toEqual([
      bassMidi(0),
      upperMidi(0),
      upperMidi(2),
      upperMidi(4),
      upperMidi(7),
      upperMidi(10),
    ])
  })

  test.each(['dominant-11th', 'major-11th', 'minor-11th'] as const)(
    '11th の和音（%s）は 11 度（F）を含む',
    (kind) => {
      expect(chordVoicing(chord(0, 0, kind))).toContain(upperMidi(5))
    },
  )

  test.each(['dominant-13th', 'major-13th', 'minor-13th'] as const)(
    '13th の和音（%s）は 13 度（A）を含む',
    (kind) => {
      expect(chordVoicing(chord(0, 0, kind))).toContain(upperMidi(9))
    },
  )

  test('power（5 度だけ）は，ベース音と根音・5 度の 3 音になる', () => {
    expect(chordVoicing(chord(0, 0, 'power'))).toEqual([bassMidi(0), upperMidi(0), upperMidi(7)])
  })

  test('pedal（根音だけ）は，ベース音と根音の 2 音になる', () => {
    expect(chordVoicing(chord(0, 7, 'pedal'))).toEqual([bassMidi(7), upperMidi(7)])
  })

  test('N.C. は鳴らさない（空になる）', () => {
    expect(chordVoicing(chord(0, 0, 'none'))).toEqual([])
  })

  test.each(PLAYABLE_KINDS)(
    '%s では，ベース音が C2〜B2 に 1 つ，残りが C3〜B3 に低い順で重なりなく並ぶ',
    (kind) => {
      for (let root = 0; root < OCTAVE; root += 1) {
        const [bass, ...upper] = chordVoicing(chord(0, root, kind))
        expect(bass).toBeGreaterThanOrEqual(CHORD_BASS_LOWEST_MIDI)
        expect(bass).toBeLessThan(CHORD_BASS_LOWEST_MIDI + OCTAVE)
        expect(upper.length).toBeGreaterThan(0)
        for (const midi of upper) {
          expect(midi).toBeGreaterThanOrEqual(CHORD_UPPER_LOWEST_MIDI)
          expect(midi).toBeLessThan(CHORD_UPPER_LOWEST_MIDI + OCTAVE)
        }
        expect(upper).toEqual([...new Set(upper)].sort((a, b) => a - b))
      }
    },
  )
})

describe('hasPlayableChords', () => {
  test('コード名の無い楽譜（chords を省略）は持たない', () => {
    expect(hasPlayableChords(scoreWithChords(1, undefined))).toBe(false)
  })

  test('コード名が空の楽譜は持たない', () => {
    expect(hasPlayableChords(scoreWithChords(1, []))).toBe(false)
  })

  test('N.C. だけの楽譜は持たない', () => {
    expect(hasPlayableChords(scoreWithChords(2, [chord(0, 0, 'none'), chord(4, 0, 'none')]))).toBe(
      false,
    )
  })

  test('鳴らすコードが 1 つでもあれば持つ', () => {
    expect(hasPlayableChords(scoreWithChords(2, [chord(0, 0, 'none'), chord(4, 7)]))).toBe(true)
  })
})

describe('chordIndexAt', () => {
  const chords = [chord(2, 0), chord(6, 7), chord(8, 0, 'none')]

  test('最初のコードより前なら null', () => {
    expect(chordIndexAt(chords, 1)).toBeNull()
  })

  test('コードの変わる位置ちょうどでは，そのコードになる', () => {
    expect(chordIndexAt(chords, 6)).toBe(1)
  })

  test('コードの間では，その位置より前で最後に指定されたコードになる', () => {
    expect(chordIndexAt(chords, 7.5)).toBe(1)
  })

  test('小数の誤差で変わる位置よりわずかに手前でも，新しいコードになる', () => {
    expect(chordIndexAt(chords, 6 - 1e-9)).toBe(1)
  })

  test('N.C. の後は N.C. の添字になる', () => {
    expect(chordIndexAt(chords, 100)).toBe(2)
  })

  test('コード名が無ければ null', () => {
    expect(chordIndexAt([], 0)).toBeNull()
  })
})

describe('chordStrikes', () => {
  test('コード名の無い楽譜では鳴らさない', () => {
    expect(chordStrikes(scoreWithChords(2, undefined))).toEqual([])
  })

  test('同じコードが続く間は，小節の頭ごとに鳴らし直す', () => {
    const strikes = chordStrikes(scoreWithChords(3, [chord(0, 0)]))
    expect(strikes.map((s) => [s.time, s.duration, s.chordIndex])).toEqual([
      [0, 4, 0],
      [4, 4, 0],
      [8, 4, 0],
    ])
  })

  test('小節の途中でコードが変わると，その位置で鳴らし，前のコードはその位置までの長さになる', () => {
    const strikes = chordStrikes(scoreWithChords(2, [chord(0, 0), chord(6, 7)]))
    expect(strikes.map((s) => [s.time, s.duration, s.chordIndex])).toEqual([
      [0, 4, 0],
      [4, 2, 0],
      [6, 2, 1],
    ])
  })

  test('鳴らす音は，そのコードの押さえ方（chordVoicing）になる', () => {
    const chords = [chord(0, 4, 'minor'), chord(4, 2, 'major', 6)]
    const strikes = chordStrikes(scoreWithChords(2, chords))
    expect(strikes.map((s) => s.midis)).toEqual(chords.map((c) => chordVoicing(c)))
  })

  test('曲頭から最初のコードまでは鳴らさない', () => {
    const strikes = chordStrikes(scoreWithChords(3, [chord(6, 0)]))
    expect(strikes.map((s) => s.time)).toEqual([6, 8])
  })

  test('N.C. から次のコードまでは鳴らさず，その前のコードは N.C. の位置で鳴り終わる', () => {
    const strikes = chordStrikes(
      scoreWithChords(4, [chord(0, 0), chord(2, 0, 'none'), chord(10, 7)]),
    )
    expect(strikes.map((s) => [s.time, s.duration, s.chordIndex])).toEqual([
      [0, 2, 0],
      [10, 2, 2],
      [12, 4, 2],
    ])
  })

  test('最後の 1 回は曲の終わりまで鳴らす', () => {
    const strikes = chordStrikes(scoreWithChords(2, [chord(0, 0), chord(7, 5)]))
    const last = strikes[strikes.length - 1]
    expect(last === undefined ? null : last.time + last.duration).toBeCloseTo(8)
  })

  test('曲の終わりちょうどに書かれたコードは鳴らさない', () => {
    const strikes = chordStrikes(scoreWithChords(1, [chord(0, 0), chord(4, 7)]))
    expect(strikes.map((s) => s.chordIndex)).toEqual([0])
  })

  test('小節の頭ちょうどでコードが変わると，その位置で 1 回だけ鳴らす', () => {
    const strikes = chordStrikes(scoreWithChords(2, [chord(0, 0), chord(4, 7)]))
    expect(strikes.map((s) => [s.time, s.chordIndex])).toEqual([
      [0, 0],
      [4, 1],
    ])
  })

  describe('先取りのコード（小節の頭の直前 1 拍以内に変わったコード）', () => {
    test('小節の頭の半拍前に変わったコードは，小節の頭で鳴らし直さず次の小節の頭まで伸ばす', () => {
      const strikes = chordStrikes(scoreWithChords(3, [chord(0, 0), chord(3.5, 7)]))
      expect(strikes.map((s) => [s.time, s.duration, s.chordIndex])).toEqual([
        [0, 3.5, 0],
        [3.5, 4.5, 1],
        [8, 4, 1],
      ])
    })

    test('小節の頭のちょうど 1 拍前に変わったコードも，小節の頭で鳴らし直さない', () => {
      const strikes = chordStrikes(scoreWithChords(2, [chord(0, 0), chord(3, 7)]))
      expect(strikes.map((s) => s.time)).toEqual([0, 3])
    })

    test('小節の頭の 1 拍より前に変わったコードは，小節の頭で鳴らし直す', () => {
      const strikes = chordStrikes(scoreWithChords(2, [chord(0, 0), chord(2.5, 7)]))
      expect(strikes.map((s) => [s.time, s.chordIndex])).toEqual([
        [0, 0],
        [2.5, 1],
        [4, 1],
      ])
    })

    test('直前のコードが N.C. でも，小節の頭では鳴らさない', () => {
      const strikes = chordStrikes(scoreWithChords(2, [chord(0, 0), chord(3.5, 0, 'none')]))
      expect(strikes.map((s) => s.time)).toEqual([0])
    })

    test('先取りした直後の小節の頭でまたコードが変わると，そのコードを鳴らす', () => {
      const strikes = chordStrikes(scoreWithChords(2, [chord(0, 0), chord(3.5, 7), chord(4, 9)]))
      expect(strikes.map((s) => [s.time, s.chordIndex])).toEqual([
        [0, 0],
        [3.5, 1],
        [4, 2],
      ])
    })
  })

  test('弱起の曲では，短い最初の小節の後の小節の頭で鳴らし直す', () => {
    const score: PlaybackScore = {
      ...scoreWithChords(0, [chord(0, 0)]),
      measures: [
        { sourceIndex: 0, startTime: 0, duration: 1, beatsPerMeasure: 3, beatUnit: 4 },
        { sourceIndex: 1, startTime: 1, duration: 3, beatsPerMeasure: 3, beatUnit: 4 },
      ],
    }
    // 弱起の 1 拍の小節の頭（0）に書かれたコードは，1 拍後の小節の頭で鳴らし直さない（先取りと同じ扱い）
    expect(chordStrikes(score).map((s) => [s.time, s.duration])).toEqual([[0, 4]])
  })
})

describe('chordStrikeIndexToResume', () => {
  // 0〜4: C，4〜6: C（小節の頭の鳴らし直し），6〜8: G，8〜12: N.C.
  const strikes = chordStrikes(scoreWithChords(3, [chord(0, 0), chord(6, 7), chord(8, 0, 'none')]))

  test('鳴らしている途中から始めると，その 1 回の添字になる', () => {
    expect(chordStrikeIndexToResume(strikes, 7)).toBe(2)
  })

  test('小節の頭の鳴らし直しの途中から始めると，その 1 回の添字になる', () => {
    expect(chordStrikeIndexToResume(strikes, 5)).toBe(1)
  })

  test('ちょうど鳴らし始める位置から始めると null（ふだんの予約どおりに鳴る）', () => {
    expect(chordStrikeIndexToResume(strikes, 6)).toBeNull()
  })

  test('曲の頭から始めると null', () => {
    expect(chordStrikeIndexToResume(strikes, 0)).toBeNull()
  })

  test('N.C. の間から始めると null（どのコードも鳴っていない）', () => {
    expect(chordStrikeIndexToResume(strikes, 9)).toBeNull()
  })

  test('最初のコードより前から始めると null', () => {
    const later = chordStrikes(scoreWithChords(2, [chord(6, 0)]))
    expect(chordStrikeIndexToResume(later, 3)).toBeNull()
  })

  test('鳴らす回が無ければ null', () => {
    expect(chordStrikeIndexToResume([], 3)).toBeNull()
  })
})
