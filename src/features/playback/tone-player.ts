// Tone.js の薄い包み．ピアノ音源を読み込み，再生用データの音とカーソルの移動を再生の時計（Transport）に予約して鳴らす．
// メトロノームとカウントのクリック音（合成音）とコード名のコード（両手の音とは別のピアノの音源）も鳴らし，
// 区間ループでは再生の時計のループ機能で範囲を繰り返す．
// Tone.js は大きいため，練習モードで初めて必要になったときに読み込む（playback-engine.ts から動的 import する）．
import {
  Filter,
  Meter,
  Sampler,
  Synth,
  ToneAudioBuffers,
  getDraw,
  getTransport,
  immediate,
  mtof,
  now,
  start,
} from 'tone'
import type { ToneAudioNode } from 'tone'
import { AppError } from '../../domain/app-error.ts'
import { chordStrikeIndexToResume, chordStrikes } from '../../domain/chords.ts'
import type { ChordStrike } from '../../domain/chords.ts'
import { melodyNoteIndicesSoundingAt } from '../../domain/melody.ts'
import { metronomeClicks } from '../../domain/metronome.ts'
import type { CountInPattern } from '../../domain/metronome.ts'
import { pianoSamples } from '../../domain/piano-samples.ts'
import {
  TICKS_PER_BEAT,
  beatsToTicks,
  buildPlaybackTimeline,
  tempoAt,
  ticksToBeats,
} from '../../domain/playback-timeline.ts'
import type { Hand, PlaybackScore } from '../../domain/playback-score.ts'

/** ピアノ音源を配信している場所（public/audio/piano/．配信パスが /ScorePractice/ でも読めるよう BASE_URL から作る） */
const PIANO_SAMPLE_BASE_URL = `${import.meta.env.BASE_URL}audio/piano/`

/** 鍵盤から指を離した後，音が消えるまでの時間（秒） */
const PIANO_RELEASE_SEC = 0.3

/**
 * 柔らかい音色（NoteEvent.isSoft）の立ち上がりの時間（秒）．硬い打鍵音をぼかす
 */
const SOFT_ATTACK_SEC = 0.02

/** 柔らかい音色の，指を離した後の余韻（秒）．ペダルを踏んだように前の音が残り，切れ目が聞こえないようにする */
const SOFT_RELEASE_SEC = 1

/** 柔らかい音色の高音を落とすローパスフィルタの周波数（Hz）．弱い打鍵の丸い音色に近づける */
const SOFT_LOWPASS_HZ = 4500

/**
 * 柔らかい音色を鳴らす Sampler の数．同じ高さの音を少し重ねて打ち直す（トレモロ）ため，高さごとに順に使い回す
 * （Sampler は同じ高さの音をまとめて止めるので，1 つだと前の音の鳴り終わりで次の音まで止まる）
 */
const SOFT_SAMPLER_COUNT = 3

/**
 * 両手の音を鳴らす強さ（0〜1．強弱記号は再生に反映しない: SPEC_01「再生の対象にしないもの」）．
 * 装飾音等の音は，これに NoteEvent.velocity を掛ける
 */
const NOTE_VELOCITY = 0.8

/** コードを鳴らす強さ（0〜1．両手の音（NOTE_VELOCITY）より控えめにし，メロディを邪魔しない） */
const CHORD_VELOCITY = 0.5

/** 秒をミリ秒に直す */
const MS_PER_SEC = 1000

/** 1 分の秒数（テンポから 1 拍の秒数を求める） */
const SEC_PER_MIN = 60

/** クリック音の高さ（Hz）．小節の 1 拍目は高くして聞き分けられるようにする */
const CLICK_DOWNBEAT_FREQUENCY_HZ = 1760
const CLICK_BEAT_FREQUENCY_HZ = 1175

/** クリック音の長さ（秒） */
const CLICK_DURATION_SEC = 0.03

/** クリック音の大きさ（dB．ピアノの音を邪魔しないよう少し下げる） */
const CLICK_VOLUME_DB = -8

/**
 * 今の再生を始めた時刻より前の予約の呼び出しを捨てるときの許容の幅（秒．最も細かい tick の長さより十分小さくする）
 */
const STALE_TICK_TOLERANCE_SEC = 1e-4

/** クリック音の減衰の時間（秒） */
const CLICK_DECAY_SEC = 0.05
/** クリック音の立ち上がり・離した後の時間（秒） */
const CLICK_ATTACK_SEC = 0.001
const CLICK_RELEASE_SEC = 0.01

/** 再生の時計からの知らせ */
export interface TonePlayerCallbacks {
  /** カーソルを steps の添字の位置に動かす時が来た（音が実際に鳴る時刻に呼ばれる） */
  onStep: (stepIndex: number) => void
  /** 曲の終わりまで再生した（音が実際に鳴り終わる時刻に呼ばれる．ループ中は呼ばれない） */
  onEnd: () => void
  /** カウントを鳴らし終え，再生の時計が動き始めた（カウントを鳴らしたときだけ呼ばれる） */
  onPlayStart: () => void
}

/** 区間ループで予約するときの指定 */
export interface LoopSchedule {
  /** ループ用の steps の添字 → 元の steps の添字（開発時の記録に残すだけ） */
  sourceStepIndices: readonly number[]
}

/** 鳴らした音の記録（開発時だけ．e2e のテストと動作確認で，音が楽譜どおりの時刻に鳴ったかを確かめる） */
export interface PlaybackDebugLog {
  /** 予約している楽譜（鳴った時刻を楽譜の拍数と突き合わせるため） */
  score: PlaybackScore | null
  /** 再生を始めた記録．audioTime は始めた位置（startBeat）が鳴る AudioContext の時刻（秒） */
  starts: { audioTime: number; startBeat: number; stepIndex: number }[]
  /**
   * 鳴らした音．noteIndex は PlaybackScore.notes の添字，hand は受け持ち（right・left・melody．メロディの音は melody），
   * audioTime は鳴る AudioContext の時刻（秒．再生中にメロディをオンにして途中から鳴らした音は，オンにした時刻）
   */
  notes: { noteIndex: number; midi: number; hand: Hand; audioTime: number }[]
  /** カーソルを動かした記録．audioTime は予約した時刻，drawnAt は実際に動かしたときの AudioContext の時刻（秒） */
  steps: { stepIndex: number; audioTime: number; drawnAt: number }[]
  /**
   * 鳴らしたクリック音．audioTime は鳴る AudioContext の時刻（秒），isDownbeat は小節の 1 拍目か，
   * isCountIn はカウント（再生前の 1 小節分）か（false ならメトロノーム）
   */
  clicks: { audioTime: number; isDownbeat: boolean; isCountIn: boolean }[]
  /**
   * 鳴らしたコード．audioTime は鳴る AudioContext の時刻（秒），midis は鳴らした音（MIDI ノート番号．低い順），
   * chordIndex は予約している楽譜（score．ループ中はループ用の再生用データ）の chords の添字，
   * beat は鳴らし始めた位置（拍数．途中から始めたときは始めた位置）
   */
  chords: { audioTime: number; midis: number[]; chordIndex: number; beat: number }[]
  /** 区間ループで範囲の頭に戻った時刻（AudioContext の時刻．秒） */
  loopWraps: { audioTime: number }[]
  /**
   * ループ中なら，ループ用の steps の添字 → 元の steps の添字（score はループ用の再生用データになる）．ループしていなければ null
   */
  loopSourceStepIndices: number[] | null
  /** ピアノの出力の今の大きさ（0〜1） */
  outputLevel: () => number
  /** 記録を消す */
  clear: () => void
}

declare global {
  interface Window {
    /** 開発時だけ置く，鳴らした音の記録（PlaybackDebugLog） */
    __scorePracticePlayback?: PlaybackDebugLog
  }
}

/** ピアノ音源（サンプルの音）を読み込む．読み込めなかったときは AppError で失敗する */
async function loadPianoBuffers(): Promise<ToneAudioBuffers> {
  const urls: Record<number, string> = {}
  for (const sample of pianoSamples()) urls[sample.midi] = sample.fileName
  return await new Promise<ToneAudioBuffers>((resolve, reject) => {
    const buffers: ToneAudioBuffers = new ToneAudioBuffers({
      urls,
      baseUrl: PIANO_SAMPLE_BASE_URL,
      onload: () => resolve(buffers),
      onerror: (error: Error) => {
        buffers.dispose()
        reject(audioLoadError(error))
      },
    })
  })
}

/**
 * 読み込んだピアノ音源で鳴らす Sampler を作る．
 * 両手の音とコードの音を別の Sampler で鳴らすため（Sampler は同じ高さの音をまとめて止めるので，分けないと
 * コードを止めたときに同じ高さの両手の音まで止まる），読み込んだ音を共有して 2 つ作る（読み込み直さない）
 */
function createPianoSampler(buffers: ToneAudioBuffers): Sampler {
  return new Sampler({ urls: sharedUrls(buffers), release: PIANO_RELEASE_SEC }).toDestination()
}

/** 読み込んだピアノ音源を，Sampler に渡す形にする（読み込み直さず共有する） */
function sharedUrls(
  buffers: ToneAudioBuffers,
): Record<number, ReturnType<ToneAudioBuffers['get']>> {
  const urls: Record<number, ReturnType<ToneAudioBuffers['get']>> = {}
  for (const sample of pianoSamples()) urls[sample.midi] = buffers.get(sample.midi)
  return urls
}

/** 柔らかい音色の経路（SOFT_SAMPLER_COUNT 個の Sampler と，それらをまとめて通すローパスフィルタ） */
interface SoftVoice {
  samplers: Sampler[]
  filter: Filter
}

/**
 * 柔らかい音色の経路を作る．同じ読み込んだ音源を共有し，立ち上がりをぼかし，余韻を長くし，
 * ローパスフィルタを通して出力へつなぐ（音源の強さの段階が 1 つだけのため，弱い音も硬い打鍵音のまま
 * 音量だけ下がるのを和らげる）
 */
function createSoftVoice(buffers: ToneAudioBuffers): SoftVoice {
  const filter = new Filter({ type: 'lowpass', frequency: SOFT_LOWPASS_HZ }).toDestination()
  const samplers = Array.from({ length: SOFT_SAMPLER_COUNT }, () =>
    new Sampler({
      urls: sharedUrls(buffers),
      attack: SOFT_ATTACK_SEC,
      release: SOFT_RELEASE_SEC,
    }).connect(filter),
  )
  return { samplers, filter }
}

/** 音源の読み込みの失敗を，利用者向けのメッセージの AppError に包む */
function audioLoadError(error: unknown): AppError {
  return new AppError(
    'audio-load-failed',
    'ピアノの音源を読み込めませんでした．もう一度再生ボタンを押してください．' +
      '続くときは，アプリを開き直してください．',
    { cause: error },
  )
}

/** 開発時だけ，鳴らした音の記録を用意する */
function createDebugLog(outputs: readonly ToneAudioNode[]): PlaybackDebugLog | null {
  if (!import.meta.env.DEV) return null
  const meter = new Meter({ normalRange: true, smoothing: 0 })
  for (const output of outputs) output.connect(meter)
  const log: PlaybackDebugLog = {
    score: null,
    starts: [],
    notes: [],
    steps: [],
    clicks: [],
    chords: [],
    loopWraps: [],
    loopSourceStepIndices: null,
    outputLevel: () => {
      const value = meter.getValue()
      return typeof value === 'number' ? value : Math.max(...value)
    },
    clear: () => {
      log.starts = []
      log.notes = []
      log.steps = []
      log.clicks = []
      log.chords = []
      log.loopWraps = []
    },
  }
  window.__scorePracticePlayback = log
  return log
}

/** クリック音を鳴らす合成音（サンプル不要）を作る */
function createClickSynth(): Synth {
  return new Synth({
    oscillator: { type: 'square' },
    envelope: {
      attack: CLICK_ATTACK_SEC,
      decay: CLICK_DECAY_SEC,
      sustain: 0,
      release: CLICK_RELEASE_SEC,
    },
    volume: CLICK_VOLUME_DB,
  }).toDestination()
}

/** クリック音の高さ（Hz） */
function clickFrequencyOf(isDownbeat: boolean): number {
  return isDownbeat ? CLICK_DOWNBEAT_FREQUENCY_HZ : CLICK_BEAT_FREQUENCY_HZ
}

/**
 * ピアノの音で，再生用データを再生の時計に予約して鳴らすもの．
 * 位置と長さは拍数を tick に直して予約し，秒には直さない（テンポを変えたとき，予約済みの音にもすぐ効くようにするため）．
 * 再生の時計（Transport）はアプリに 1 つしか無いため，同時に使うのは 1 つだけとする．
 */
export class TonePlayer {
  readonly #sampler: Sampler
  /** コードを鳴らす Sampler（両手の音とは分ける．createPianoSampler を参照） */
  readonly #chordSampler: Sampler
  /** 柔らかい音色（NoteEvent.isSoft）で両手の音を鳴らす経路 */
  readonly #softVoice: SoftVoice
  /** 柔らかい音色の Sampler を，高さ（MIDI ノート番号）ごとに次に使う番号 */
  readonly #nextSoftSamplerByMidi = new Map<number, number>()
  /** メトロノームのクリック音 */
  readonly #metronomeSynth: Synth
  readonly #callbacks: TonePlayerCallbacks
  readonly #debugLog: PlaybackDebugLog | null
  #score: PlaybackScore | null = null
  /** 区間ループで繰り返しているか（score の頭から終わりまでを繰り返す） */
  #isLoop = false
  /** メトロノームを鳴らすか（鳴らす直前に見る．再生中の切り替えがすぐ効く） */
  #isMetronomeEnabled = false
  /** カウントのクリック音（再生を始めるたびに作り，止めたら捨てて，予約済みのクリック音も鳴らさない） */
  #countInSynth: Synth | null = null
  /** カウントの後に再生の時計を動かし始める予定（カウント中だけ．startBeat は始める位置の拍数，time は動き始める時刻） */
  #pendingStart: { startBeat: number; time: number } | null = null
  #startTimer: number | null = null
  /** コードを鳴らすか（鳴らす直前に見る．再生中の切り替えがすぐ効く） */
  #isChordsEnabled = false
  /** 予約しているコードを鳴らす位置と長さ（今の score から作ったもの） */
  #chordStrikes: ChordStrike[] = []
  /**
   * 鳴っているコード（strikeIndex は #chordStrikes の添字，time は鳴り始める AudioContext の時刻）．
   * 次のコードを鳴らすとき・その 1 回の鳴り終わりの予約で止める
   */
  #soundingChord: { strikeIndex: number; midis: readonly number[]; time: number } | null = null
  /** 途中から始めたときに，始める位置でコードを鳴らす 1 回だけの予約（再生の時計の予約の ID）．無ければ null */
  #resumeChordEventId: number | null = null
  /** 鳴らす手（ピアノの右手・左手．鳴らす直前に見る．再生中の切り替えがすぐ効く） */
  #audibleHands: ReadonlySet<Hand> = new Set<Hand>(['right', 'left'])
  /** メロディ（hand が melody の音）を鳴らすか（鳴らす直前に見る．手の切り替えとは別に効く） */
  #isMelodyEnabled = true
  /** 楽譜に書かれたテンポに掛ける倍率（テンポの割合と基準テンポの上書きを合わせたもの．1 = 楽譜のとおり） */
  #tempoFactor = 1
  /**
   * 最後に予約から呼ばれたテンポの切り替え（time は切り替わる AudioContext の時刻）．
   * 再生の時計は先読みして予約を呼ぶため，倍率を変えた時点でまだ効いていない切り替えを入れ直すのに使う．
   */
  #lastTempoChange: { bpm: number; time: number } | null = null
  /**
   * 今の再生で鳴らし始めた音（PlaybackScore.notes の添字 → 鳴り始める AudioContext の時刻と，鳴らした Sampler）．
   * 鳴らしていない音を止めないため，止めるときに鳴らした Sampler で止めるために使う
   */
  #soundingNotes = new Map<number, { time: number; sampler: Sampler }>()
  /** 再生を始めるたびに増やす番号．止めた後に届いた古い知らせを捨てるために使う */
  #session = 0
  /**
   * 今の再生で再生の時計が動き始める時刻（AudioContext の時刻）．止まっている間は無限大．
   * Tone.js の Transport は，止まっている時計をもう一度止めると前の停止を取り消すため，前の再生の位置で
   * 少しの間だけ予約が呼ばれることがある．それより前の時刻の呼び出しはこの値で見分けて捨てる
   */
  #activeFrom = Number.POSITIVE_INFINITY
  #endTimer: number | null = null

  private constructor(
    sampler: Sampler,
    chordSampler: Sampler,
    softVoice: SoftVoice,
    callbacks: TonePlayerCallbacks,
  ) {
    this.#sampler = sampler
    this.#chordSampler = chordSampler
    this.#softVoice = softVoice
    this.#metronomeSynth = createClickSynth()
    this.#callbacks = callbacks
    this.#debugLog = createDebugLog([sampler, chordSampler, softVoice.filter])
    // Tone.js の Draw は既定で，画面の描画が 0.25 秒より遅れたカーソルの移動を捨てる．捨てると，次の音まで
    // カーソルが前の音に残り，一時停止の位置もずれるため，遅れても必ず呼ばせる（止めたときは stop が取り消す）
    getDraw().expiration = Number.POSITIVE_INFINITY
    // ループの終わりに着いた時刻に，鳴っている音を止める（範囲の終わりで鳴り終わる音の予約は，
    // 再生の時計がループの終わりの位置の予約を呼ばずに頭へ戻るため呼ばれない）
    getTransport().on('loop', (time: number) => this.#handleLoop(time))
  }

  /**
   * 音を出せるようにし（AudioContext を始める），ピアノ音源を読み込む．
   * ブラウザは利用者の操作まで音を出せないため，再生ボタンが押されたときに呼ぶ．
   * 読み込めなかったときは AppError で失敗する．
   */
  static async create(callbacks: TonePlayerCallbacks): Promise<TonePlayer> {
    try {
      await start()
    } catch (error: unknown) {
      throw new AppError(
        'audio-load-failed',
        '音を出す準備ができませんでした．もう一度再生ボタンを押してください．',
        { cause: error },
      )
    }
    const buffers = await loadPianoBuffers()
    return new TonePlayer(
      createPianoSampler(buffers),
      createPianoSampler(buffers),
      createSoftVoice(buffers),
      callbacks,
    )
  }

  /**
   * 再生する楽譜を入れ替える（null で予約を消す）．再生中なら止める．
   * @param loop 区間ループ用の再生用データを渡すときの指定．渡すと，score の頭から終わりまでを途切れずに繰り返す
   */
  setScore(score: PlaybackScore | null, loop: LoopSchedule | null = null): void {
    this.stop()
    const transport = getTransport()
    transport.cancel(0)
    transport.loop = false
    this.#isLoop = false
    this.#score = score
    this.#chordStrikes = score === null ? [] : chordStrikes(score)
    if (this.#debugLog !== null) {
      this.#debugLog.score = score
      this.#debugLog.loopSourceStepIndices = loop === null ? null : [...loop.sourceStepIndices]
    }
    if (score === null) return
    transport.PPQ = TICKS_PER_BEAT
    const timeline = buildPlaybackTimeline(score)
    if (loop !== null && timeline.endTicks > 0) {
      transport.loopStart = 0
      transport.loopEnd = toTicks(timeline.endTicks)
      transport.loop = true
      this.#isLoop = true
    }
    // 同じ tick の予約は入れた順に呼ばれる．鳴り終わりを先に入れ，同じ高さの音が続くとき，
    // 前の音を止める予約が次の音まで止めないようにする（Sampler は同じ高さの音をまとめて止めるため）
    for (const note of timeline.notes) {
      transport.schedule(
        (time) => this.#releaseNote(note.noteIndex, note.midi, time),
        toTicks(note.endTicks),
      )
    }
    for (const note of timeline.notes) {
      transport.schedule(
        (time) =>
          this.#attackNote(
            note.noteIndex,
            note.midi,
            note.hand,
            note.velocity ?? 1,
            note.isSoft === true,
            time,
          ),
        toTicks(note.startTicks),
      )
    }
    // コードも両手の音と同じく，鳴り終わりを先に入れる．オフでも予約しておき，鳴らす直前にオンかを見る
    for (const [strikeIndex, strike] of this.#chordStrikes.entries()) {
      const startTicks = beatsToTicks(strike.time)
      const endTicks = Math.max(startTicks + 1, beatsToTicks(strike.time + strike.duration))
      transport.schedule((time) => this.#releaseChord(strikeIndex, time), toTicks(endTicks))
    }
    for (const [strikeIndex, strike] of this.#chordStrikes.entries()) {
      transport.schedule(
        (time) => this.#attackChord(strikeIndex, strike.time, time),
        toTicks(beatsToTicks(strike.time)),
      )
    }
    for (const tempo of timeline.tempos) {
      transport.schedule((time) => this.#changeTempo(tempo.bpm, time), toTicks(tempo.ticks))
    }
    for (const step of timeline.steps) {
      transport.schedule((time) => this.#drawStep(step.stepIndex, time), toTicks(step.ticks))
    }
    // メトロノームはオフでも予約しておき，鳴らす直前にオンかを見る（再生中の切り替えがすぐ効く）
    for (const click of metronomeClicks(score.measures)) {
      transport.schedule(
        (time) => this.#tickMetronome(click.isDownbeat, time),
        toTicks(beatsToTicks(click.time)),
      )
    }
    if (!this.#isLoop) {
      transport.schedule((time) => this.#scheduleEnd(time), toTicks(timeline.endTicks))
    }
  }

  /**
   * 指定の位置（拍数）から再生を始める．
   * countIn を渡すと，先にその並びのクリック音を鳴らし（始める位置のテンポ × 倍率で），鳴り終わる時刻に再生の時計を動かし始める．
   * 動き始めたら onPlayStart で知らせる．
   * @param startBeat 再生を始める位置（拍数．曲の頭 = 0）
   * @param stepIndex その位置の steps の添字（開発時の記録に使う）
   * @param countIn カウントの並び．null ならすぐ始める
   */
  play(startBeat: number, stepIndex: number, countIn: CountInPattern | null = null): void {
    const score = this.#score
    if (score === null) throw new Error('再生する楽譜がありません')
    this.stop()
    const transport = getTransport()
    const requestTime = now()
    const bpm = tempoAt(score.tempos, startBeat) * this.#tempoFactor
    // 前の再生で入れたテンポの切り替えを消し，始める位置のテンポにする（途中から始めても正しい速さで鳴らす）
    transport.bpm.cancelScheduledValues(requestTime)
    transport.bpm.setValueAtTime(bpm, requestTime)
    this.#lastTempoChange = null
    const startTime =
      countIn === null ? requestTime : this.#scheduleCountIn(countIn, bpm, requestTime, startBeat)
    // カウントの後に始めるときも，テンポの区切りを動き始める時刻に置き，最初の音の時刻が始めた時刻と
    // 小数の誤差なく一致するようにする（テンポの積分の起点が始めた時刻になるため）
    if (startTime !== requestTime) transport.bpm.setValueAtTime(bpm, startTime)
    this.#activeFrom = startTime
    this.#scheduleResumeChord(startBeat)
    transport.start(startTime, toTicks(beatsToTicks(startBeat)))
    this.#debugLog?.starts.push({ audioTime: startTime, startBeat, stepIndex })
  }

  /**
   * メトロノームを鳴らすかを変える．予約済みのクリック音は鳴らす直前にこの値を見るため，再生中でもすぐ効く
   */
  setMetronomeEnabled(isEnabled: boolean): void {
    this.#isMetronomeEnabled = isEnabled
  }

  /**
   * コードを鳴らすかを変える．予約済みのコードは鳴らす直前にこの値を見るため，再生中でもすぐ効く．
   * 再生中にオフにしたら鳴っているコードをすぐ止め，オンにしたらその位置で効いているコードをすぐ鳴らす
   */
  setChordsEnabled(isEnabled: boolean): void {
    if (this.#isChordsEnabled === isEnabled) return
    this.#isChordsEnabled = isEnabled
    const changeTime = now()
    if (!isEnabled) {
      this.#silenceChord(changeTime)
      return
    }
    const transport = getTransport()
    if (this.#score === null || transport.state !== 'started' || this.#isStale(changeTime)) return
    const beat = ticksToBeats(transport.getTicksAtTime(changeTime))
    const strikeIndex = chordStrikeIndexToResume(this.#chordStrikes, beat)
    if (strikeIndex !== null) this.#attackChord(strikeIndex, beat, changeTime)
  }

  /**
   * 鳴らす手（ピアノの右手・左手）を変える．再生中なら，鳴らさなくなった手の鳴っている音をすぐ止める．
   * メロディには効かない（メロディは setMelodyEnabled で切り替える．hands に melody を入れても無視する）．
   * ※ Sampler は同じ高さの音をまとめて止めるため，もう片方の手が同じ高さの音を鳴らしていれば，それも止まる
   */
  setAudibleHands(hands: readonly Hand[]): void {
    this.#audibleHands = new Set(hands.filter((hand) => hand !== 'melody'))
    this.#releaseInaudibleNotes()
  }

  /**
   * メロディを鳴らすかを変える．予約済みの音は鳴らす直前にこの値を見るため，再生中でもすぐ効く．
   * 再生中にオフにしたら鳴っているメロディの音をすぐ止め，オンにしたらその位置で鳴っているメロディの音をすぐ鳴らす
   * （コードの切り替えと同じ動き）
   */
  setMelodyEnabled(isEnabled: boolean): void {
    if (this.#isMelodyEnabled === isEnabled) return
    this.#isMelodyEnabled = isEnabled
    if (!isEnabled) {
      this.#releaseInaudibleNotes()
      return
    }
    const score = this.#score
    const transport = getTransport()
    const changeTime = now()
    if (score === null || transport.state !== 'started' || this.#isStale(changeTime)) return
    const beat = ticksToBeats(transport.getTicksAtTime(changeTime))
    for (const noteIndex of melodyNoteIndicesSoundingAt(score.notes, beat)) {
      const note = score.notes[noteIndex]
      // 予約から鳴らし始めた音は鳴らし直さない
      if (note === undefined || this.#soundingNotes.has(noteIndex)) continue
      // 鳴り終わりは，その音のもとの鳴り終わりの予約で止まる
      this.#attackNote(
        noteIndex,
        note.midi,
        note.hand,
        note.velocity ?? 1,
        note.isSoft === true,
        changeTime,
      )
    }
  }

  /** その受け持ち（手・メロディ）の音を今鳴らす設定か */
  #isAudible(hand: Hand): boolean {
    return hand === 'melody' ? this.#isMelodyEnabled : this.#audibleHands.has(hand)
  }

  /** 鳴らさない設定になった受け持ちの，鳴っている音をすぐ止める */
  #releaseInaudibleNotes(): void {
    const score = this.#score
    if (score === null) return
    const stopTime = now()
    for (const [noteIndex, sounding] of this.#soundingNotes) {
      const note = score.notes[noteIndex]
      if (note === undefined || this.#isAudible(note.hand)) continue
      // 先読みで鳴り始めを予約済みの音は，鳴り始める時刻で止める（それより前に止めると止まらないため）
      sounding.sampler.triggerRelease(frequencyOf(note.midi), Math.max(stopTime, sounding.time))
      this.#soundingNotes.delete(noteIndex)
    }
  }

  /**
   * 楽譜に書かれたテンポに掛ける倍率を変える（1 = 楽譜のとおり）．
   * 再生中なら今の位置からすぐ効かせる．予約は拍の位置（tick）で入っているため，予約し直さなくてよい．
   */
  setTempoFactor(factor: number): void {
    if (!(factor > 0)) throw new Error(`テンポの倍率が不正です: ${factor}`)
    this.#tempoFactor = factor
    const score = this.#score
    const transport = getTransport()
    const pendingStart = this.#pendingStart
    if (score !== null && pendingStart !== null) {
      // カウント中は再生の時計がまだ止まっているため，動き始める位置のテンポを新しい倍率で入れ直す
      // （鳴らし始めたカウントのクリック音の速さは変えない）
      const changeTime = now()
      transport.bpm.cancelScheduledValues(changeTime)
      const bpm = tempoAt(score.tempos, pendingStart.startBeat) * factor
      transport.bpm.setValueAtTime(bpm, changeTime)
      transport.bpm.setValueAtTime(bpm, pendingStart.time)
      return
    }
    if (score === null || transport.state !== 'started') return
    const changeTime = now()
    const beat = ticksToBeats(transport.getTicksAtTime(changeTime))
    const pending = this.#lastTempoChange
    transport.bpm.cancelScheduledValues(changeTime)
    if (pending !== null && pending.time > changeTime) {
      // 先読みで入れた，まだ効いていない切り替えより前のテンポにし，その切り替えを新しい倍率で入れ直す
      transport.bpm.setValueAtTime(tempoAt(score.tempos, beat) * factor, changeTime)
      transport.bpm.setValueAtTime(pending.bpm * factor, pending.time)
      return
    }
    transport.bpm.setValueAtTime(tempoAt(score.tempos, beat) * factor, changeTime)
  }

  /**
   * 今耳に届いている再生位置（拍数．予約した再生用データの頭 = 0）．再生の時計が動いていない間
   * （止まっている・カウント中）は null．ループ中は範囲の終わりを越えた値を返すことがある（呼ぶ側で頭からの位置に直す）
   */
  currentBeat(): number | null {
    const transport = getTransport()
    // 再生の時計は先読みして進むため，予約の時刻（AudioContext の時刻）と同じ「今」で位置を読む
    const time = immediate()
    if (transport.state !== 'started' || time < this.#activeFrom) return null
    return ticksToBeats(transport.getTicksAtTime(time))
  }

  /** 再生を止める（位置は呼んだ側が覚えておく）．鳴っている音も止める */
  stop(): void {
    this.#session += 1
    this.#activeFrom = Number.POSITIVE_INFINITY
    if (this.#endTimer !== null) {
      window.clearTimeout(this.#endTimer)
      this.#endTimer = null
    }
    if (this.#startTimer !== null) {
      window.clearTimeout(this.#startTimer)
      this.#startTimer = null
    }
    if (this.#resumeChordEventId !== null) {
      getTransport().clear(this.#resumeChordEventId)
      this.#resumeChordEventId = null
    }
    // 予約済みでまだ鳴っていないカウントのクリック音も鳴らさないよう，音源ごと捨てる
    this.#countInSynth?.dispose()
    this.#countInSynth = null
    this.#pendingStart = null
    const stopTime = now()
    getTransport().stop(stopTime)
    // 先読みで予約済みの，まだ動かしていないカーソルの移動を取り消す
    getDraw().cancel(0)
    this.#sampler.releaseAll(stopTime)
    this.#chordSampler.releaseAll(stopTime)
    for (const sampler of this.#softVoice.samplers) sampler.releaseAll(stopTime)
    this.#soundingChord = null
    this.#soundingNotes.clear()
    this.#lastTempoChange = null
  }

  /**
   * カウントのクリック音を予約し，鳴り終わる（再生の時計を動かし始める）時刻を返す．
   * @param bpm カウントの速さ（4 分音符 / 分．倍率を掛けた後）
   * @param beginTime カウントの頭の AudioContext の時刻（秒）
   * @param startBeat カウントの後に再生を始める位置（拍数）
   */
  #scheduleCountIn(
    countIn: CountInPattern,
    bpm: number,
    beginTime: number,
    startBeat: number,
  ): number {
    const secPerBeat = SEC_PER_MIN / bpm
    const synth = createClickSynth()
    this.#countInSynth = synth
    for (const click of countIn.clicks) {
      const time = beginTime + click.offset * secPerBeat
      synth.triggerAttackRelease(clickFrequencyOf(click.isDownbeat), CLICK_DURATION_SEC, time)
      this.#debugLog?.clicks.push({
        audioTime: time,
        isDownbeat: click.isDownbeat,
        isCountIn: true,
      })
    }
    const startTime = beginTime + countIn.duration * secPerBeat
    this.#pendingStart = { startBeat, time: startTime }
    const session = this.#session
    // 動き始めの知らせは，画面が裏に回っていても届くよう，Draw ではなくタイマーで送る
    const delayMs = Math.max(0, (startTime - immediate()) * MS_PER_SEC)
    this.#startTimer = window.setTimeout(() => {
      this.#startTimer = null
      if (session !== this.#session) return
      this.#pendingStart = null
      // 最後のクリック音は 1 拍前に鳴り終わっているため，ここで捨ててよい
      this.#countInSynth?.dispose()
      this.#countInSynth = null
      this.#callbacks.onPlayStart()
    }, delayMs)
    return startTime
  }

  /** 今の再生より前の時刻の予約の呼び出しか（#activeFrom を参照） */
  #isStale(time: number): boolean {
    return time < this.#activeFrom - STALE_TICK_TOLERANCE_SEC
  }

  #tickMetronome(isDownbeat: boolean, time: number): void {
    if (!this.#isMetronomeEnabled || this.#isStale(time)) return
    this.#metronomeSynth.triggerAttackRelease(
      clickFrequencyOf(isDownbeat),
      CLICK_DURATION_SEC,
      time,
    )
    this.#debugLog?.clicks.push({ audioTime: time, isDownbeat, isCountIn: false })
  }

  #handleLoop(time: number): void {
    if (!this.#isLoop || this.#isStale(time)) return
    const score = this.#score
    if (score !== null) {
      for (const [noteIndex, sounding] of this.#soundingNotes) {
        const note = score.notes[noteIndex]
        if (note !== undefined) sounding.sampler.triggerRelease(frequencyOf(note.midi), time)
      }
    }
    this.#soundingNotes.clear()
    this.#silenceChord(time)
    this.#debugLog?.loopWraps.push({ audioTime: time })
  }

  #changeTempo(bpm: number, time: number): void {
    if (this.#isStale(time)) return
    this.#lastTempoChange = { bpm, time }
    getTransport().bpm.setValueAtTime(bpm * this.#tempoFactor, time)
  }

  /**
   * @param velocity 強さ（ふつうの音に対する割合．0〜1）
   * @param isSoft 柔らかい音色で鳴らすか（NoteEvent.isSoft）
   */
  #attackNote(
    noteIndex: number,
    midi: number,
    hand: Hand,
    velocity: number,
    isSoft: boolean,
    time: number,
  ): void {
    // 片手再生のため，両手（とメロディ）の音をすべて予約しておき，鳴らす直前に鳴らす設定かを見る（SPEC_02「再生の仕組み」）
    if (!this.#isAudible(hand) || this.#isStale(time)) return
    const sampler = isSoft ? this.#nextSoftSampler(midi) : this.#sampler
    sampler.triggerAttack(frequencyOf(midi), time, NOTE_VELOCITY * velocity)
    this.#soundingNotes.set(noteIndex, { time, sampler })
    this.#debugLog?.notes.push({ noteIndex, midi, hand, audioTime: time })
  }

  #releaseNote(noteIndex: number, midi: number, time: number): void {
    if (this.#isStale(time)) return
    // 途中から再生したときの，鳴らし始めていない音の鳴り終わりで，同じ高さの別の音を止めない
    const sounding = this.#soundingNotes.get(noteIndex)
    if (sounding === undefined) return
    this.#soundingNotes.delete(noteIndex)
    // 同じ高さの別の音（別の声部・別の手の長い音）がまだ鳴っていれば止めない．Sampler は同じ高さの音をまとめて止めるため，
    // 最後に鳴り終わる音の予約で一緒に止める
    for (const [otherIndex, other] of this.#soundingNotes) {
      if (other.sampler === sounding.sampler && this.#score?.notes[otherIndex]?.midi === midi)
        return
    }
    sounding.sampler.triggerRelease(frequencyOf(midi), time)
  }

  /**
   * 柔らかい音色で次に使う Sampler．同じ高さでは順に替え，少し重ねて打ち直した前の音の鳴り終わりで
   * 次の音まで止めないようにする
   */
  #nextSoftSampler(midi: number): Sampler {
    const samplers = this.#softVoice.samplers
    const index = this.#nextSoftSamplerByMidi.get(midi) ?? 0
    this.#nextSoftSamplerByMidi.set(midi, (index + 1) % samplers.length)
    const sampler = samplers[index]
    if (sampler === undefined) throw new Error(`柔らかい音色の Sampler がありません: ${index}`)
    return sampler
  }

  /**
   * 途中の位置から再生を始めるとき，始める位置がコードを鳴らしている途中なら，始める位置でそのコードを鳴らす予約を
   * 1 回だけ入れる（ループで頭に戻った後にもう一度呼ばれないよう，1 回きりの予約にする）．
   * 鳴り終わりは，その 1 回のもとの鳴り終わりの予約で止まる
   * @param startBeat 再生を始める位置（拍数）
   */
  #scheduleResumeChord(startBeat: number): void {
    const strikeIndex = chordStrikeIndexToResume(this.#chordStrikes, startBeat)
    if (strikeIndex === null) return
    this.#resumeChordEventId = getTransport().scheduleOnce(
      (time) => {
        this.#resumeChordEventId = null
        this.#attackChord(strikeIndex, startBeat, time)
      },
      toTicks(beatsToTicks(startBeat)),
    )
  }

  /**
   * コードを鳴らす（#chordStrikes の strikeIndex 番目）．鳴っているコードがあれば，先に止める
   * @param beat 鳴らし始める位置（拍数．開発時の記録に使う）
   */
  #attackChord(strikeIndex: number, beat: number, time: number): void {
    if (!this.#isChordsEnabled || this.#isStale(time)) return
    const strike = this.#chordStrikes[strikeIndex]
    if (strike === undefined) return
    const sounding = this.#soundingChord
    // 同じ 1 回を同じ時刻に 2 度鳴らさない（再生の時計が同じ予約を続けて呼ぶことがあったため）
    if (
      sounding !== null &&
      sounding.strikeIndex === strikeIndex &&
      Math.abs(sounding.time - time) < STALE_TICK_TOLERANCE_SEC
    ) {
      return
    }
    this.#silenceChord(time)
    const frequencies = strike.midis.map(frequencyOf)
    this.#chordSampler.triggerAttack(frequencies, time, CHORD_VELOCITY)
    this.#soundingChord = { strikeIndex, midis: strike.midis, time }
    this.#debugLog?.chords.push({
      audioTime: time,
      midis: [...strike.midis],
      chordIndex: strike.chordIndex,
      beat,
    })
  }

  /** strikeIndex 番目のコードの鳴り終わり．そのコードが鳴っているときだけ止める（次のコードを止めない） */
  #releaseChord(strikeIndex: number, time: number): void {
    if (this.#isStale(time) || this.#soundingChord?.strikeIndex !== strikeIndex) return
    this.#silenceChord(time)
  }

  /** 鳴っているコードを止める（先読みで鳴り始めを予約済みなら，鳴り始める時刻で止める） */
  #silenceChord(time: number): void {
    const sounding = this.#soundingChord
    if (sounding === null) return
    this.#chordSampler.triggerRelease(
      sounding.midis.map(frequencyOf),
      Math.max(time, sounding.time),
    )
    this.#soundingChord = null
  }

  #drawStep(stepIndex: number, time: number): void {
    if (this.#isStale(time)) return
    const session = this.#session
    // 再生の時計は少し先読みして予約を呼ぶため，画面は音が実際に鳴る時刻に合わせて動かす（Tone.js の Draw）
    getDraw().schedule(() => {
      if (session !== this.#session) return
      this.#debugLog?.steps.push({ stepIndex, audioTime: time, drawnAt: immediate() })
      this.#callbacks.onStep(stepIndex)
    }, time)
  }

  #scheduleEnd(time: number): void {
    if (this.#isStale(time)) return
    const session = this.#session
    // 終わりの知らせは，画面が裏に回って描画が止まっていても届くよう，Draw ではなくタイマーで送る
    const delayMs = Math.max(0, (time - immediate()) * MS_PER_SEC)
    this.#endTimer = window.setTimeout(() => {
      this.#endTimer = null
      if (session !== this.#session) return
      this.#callbacks.onEnd()
    }, delayMs)
  }
}

/** MIDI ノート番号の音の周波数（Hz） */
function frequencyOf(midi: number): number {
  // Tone.js の型は MIDI ノート番号を 0〜127 の合併型で持つが，楽譜から取り出した値は number のため読み替える
  return mtof(midi as Parameters<typeof mtof>[0])
}

/** tick 数を，再生の時計に渡す位置の書き方にする（"480i" = 480 tick） */
function toTicks(ticks: number): string {
  return `${ticks}i`
}
