// 同梱するピアノ音源（Salamander Grand Piano を短 3 度おきに間引いたもの）のファイルの一覧．
// public/audio/piano/ のファイル名と合わせる（取得は scripts/download-piano-samples.py）．

/** 同梱する最も低い音（ピアノの最低音 A0）の MIDI ノート番号 */
const LOWEST_SAMPLE_MIDI = 21
/** 同梱する最も高い音（ピアノの最高音 C8）の MIDI ノート番号 */
const HIGHEST_SAMPLE_MIDI = 108
/** 同梱する音の間隔（半音の数．短 3 度 = 3） */
const SAMPLE_INTERVAL_SEMITONES = 3
/** 1 オクターブの半音の数 */
const SEMITONES_PER_OCTAVE = 12
/** MIDI ノート番号 0 のオクターブ番号（C4 = 60 となる数え方） */
const MIDI_ZERO_OCTAVE = -1
/** ファイル名での音名（♯ は s と書く．例: D#1 → Ds1） */
const PITCH_CLASS_NAMES = ['C', 'Cs', 'D', 'Ds', 'E', 'F', 'Fs', 'G', 'Gs', 'A', 'As', 'B'] as const

/** 同梱するサンプル 1 つ */
export interface PianoSample {
  /** 音の高さ（MIDI ノート番号） */
  midi: number
  /** public/audio/piano/ の中のファイル名 */
  fileName: string
}

/** MIDI ノート番号から，サンプルのファイル名を作る（例: 21 → A0.mp3，63 → Ds4.mp3） */
export function pianoSampleFileName(midi: number): string {
  if (!Number.isInteger(midi) || midi < 0) throw new Error(`MIDI ノート番号が不正です: ${midi}`)
  const pitchClass = PITCH_CLASS_NAMES[midi % SEMITONES_PER_OCTAVE]
  const octave = Math.floor(midi / SEMITONES_PER_OCTAVE) + MIDI_ZERO_OCTAVE
  return `${pitchClass}${octave}.mp3`
}

/** 同梱するサンプルの一覧（A0 から C8 まで，短 3 度おき．低い音から順） */
export function pianoSamples(): PianoSample[] {
  const samples: PianoSample[] = []
  for (
    let midi = LOWEST_SAMPLE_MIDI;
    midi <= HIGHEST_SAMPLE_MIDI;
    midi += SAMPLE_INTERVAL_SEMITONES
  ) {
    samples.push({ midi, fileName: pianoSampleFileName(midi) })
  }
  return samples
}
