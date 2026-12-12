// 再生エンジン．React の外に置く 1 つのオブジェクトで，再生状態と再生位置を持ち，変わったら登録された関数に知らせる．
// 音を鳴らす部分（tone-player.ts．Tone.js を使う）は大きいため，練習モードで楽譜を読み込んだときに裏で読み込み始める．
import { AppError } from '../../domain/app-error.ts'
import { buildLoopPlayback, loopStepIndexOf } from '../../domain/loop-playback.ts'
import type { LoopPlayback } from '../../domain/loop-playback.ts'
import { isSameLoopRange } from '../../domain/loop-range.ts'
import type { LoopRange } from '../../domain/loop-range.ts'
import { countInPattern } from '../../domain/metronome.ts'
import {
  DEFAULT_IS_COUNT_IN_ENABLED,
  DEFAULT_IS_MELODY_ENABLED,
  audibleHandsOf,
} from '../../domain/practice-settings.ts'
import type { HandSelection } from '../../domain/practice-settings.ts'
import { startTimeOfStep } from '../../domain/playback-timeline.ts'
import type { PlaybackScore } from '../../domain/playback-score.ts'
import { tempoFactor } from '../../domain/tempo.ts'
import type { TonePlayer } from './tone-player.ts'

/**
 * 再生状態（SPEC_02「再生エンジンと画面の関係」）．
 * - loading: 音源を読み込んでいる
 * - stopped: 止まっている
 * - counting: カウントを鳴らしている（再生を始める前の 1 小節分のクリック音）
 * - playing: 再生している
 * - paused: 途中で止まっている
 */
export type PlaybackState = 'loading' | 'stopped' | 'counting' | 'playing' | 'paused'

/** 再生エンジンの今の様子．変わるたびに新しいオブジェクトに置き換える */
export interface PlaybackSnapshot {
  /** 読み込んでいる楽譜．無ければ null（画面は，自分の楽譜の様子かをこれで確かめる） */
  readonly score: PlaybackScore | null
  readonly state: PlaybackState
  /**
   * 再生位置（読み込んだ PlaybackScore.steps の添字）．楽譜が無いときは 0．
   * 区間ループ中も，ループ用の再生用データではなく，読み込んだ楽譜の steps の添字（OSMD のカーソルの位置）で表す
   */
  readonly stepIndex: number
  /** 音源を読み込めなかった等の失敗．次に再生を始めるまで残す．無ければ null */
  readonly error: AppError | null
}

/** 楽譜を読み込んだ直後（または楽譜が無いとき）の様子 */
function initialSnapshotOf(score: PlaybackScore | null): PlaybackSnapshot {
  return { score, state: 'stopped', stepIndex: 0, error: null }
}

/** 再生エンジン．アプリに 1 つだけ置く（playbackEngine） */
class PlaybackEngine {
  #snapshot: PlaybackSnapshot = initialSnapshotOf(null)
  readonly #listeners = new Set<() => void>()
  #score: PlaybackScore | null = null
  #player: TonePlayer | null = null
  /** 読み込み中の，音を鳴らす部分（同時に 2 度読み込まないため） */
  #playerPromise: Promise<TonePlayer> | null = null
  /** 再生の求めごとに増やす番号．音源の読み込み中に止められたら，読み込み後に再生を始めないために使う */
  #requestId = 0
  /** 鳴らす手（音を鳴らす部分を読み込んだとき・楽譜を読み込んだときにも渡す） */
  #hands: HandSelection = 'both'
  /** テンポの割合（0.5〜1.0） */
  #tempoRate = 1
  /** 基準テンポの上書き．null なら楽譜のとおり */
  #baseBpmOverride: number | null = null
  /** ループの範囲（楽譜上の小節の通し番号）．null ならループなし */
  #loopRange: LoopRange | null = null
  /** 読み込んだ楽譜とループの範囲から作った，ループ用の再生用データ．ループなし（範囲内の小節が無いときも）なら null */
  #loop: LoopPlayback | null = null
  /** メトロノームを鳴らすか */
  #isMetronomeEnabled = false
  /** コード名のコードを鳴らすか */
  #isChordsEnabled = false
  /** メロディ（ピアノ以外のパートの音）を鳴らすか */
  #isMelodyEnabled = DEFAULT_IS_MELODY_ENABLED
  /** 再生を始める前にカウントを鳴らすか */
  #isCountInEnabled = DEFAULT_IS_COUNT_IN_ENABLED

  /** 今の様子を返す（React の useSyncExternalStore から呼ばれる） */
  getSnapshot = (): PlaybackSnapshot => this.#snapshot

  /** 様子が変わったら listener を呼ぶよう登録する．戻り値の関数で登録を外す */
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  /**
   * 再生する楽譜を読み込む．前の楽譜の再生は止め，位置を先頭にする．
   * 音を鳴らす部分の読み込みも裏で始めておく（最初に再生ボタンを押したときに待たせないため）．
   */
  load(score: PlaybackScore): void {
    this.#requestId += 1
    this.#score = score
    this.#loop = loopPlaybackOf(score, this.#loopRange)
    this.#syncPlayerScore()
    this.#applyTempo()
    this.#setSnapshot(initialSnapshotOf(score))
    import('./tone-player.ts').catch((error: unknown) => {
      // 失敗は，再生ボタンが押されたときに読み込み直して画面に出す
      console.error(error)
    })
  }

  /** 楽譜を手放す（楽譜画面を離れるとき）．音を止め，予約を消す */
  unload(): void {
    this.#requestId += 1
    this.#score = null
    this.#loop = null
    this.#player?.setScore(null)
    this.#setSnapshot(initialSnapshotOf(null))
  }

  /**
   * 今の位置から再生する．最初の 1 回は音源を読み込んでから始める（その間は loading）．
   * 音源を読み込めなかったときは error に入れて stopped に戻る（もう一度呼べば読み込み直す）．
   */
  async play(): Promise<void> {
    const state = this.#snapshot.state
    if (
      this.#score === null ||
      state === 'loading' ||
      state === 'playing' ||
      state === 'counting'
    ) {
      return
    }
    this.#requestId += 1
    const requestId = this.#requestId
    let player = this.#player
    if (player === null) {
      this.#setSnapshot({ ...this.#snapshot, state: 'loading', error: null })
      try {
        player = await this.#loadPlayer()
      } catch (error: unknown) {
        if (!(error instanceof AppError)) throw error
        console.error(error)
        if (requestId !== this.#requestId) return
        this.#setSnapshot({ ...this.#snapshot, state: 'stopped', error })
        return
      }
      // 読み込み中に止められた・別の楽譜に移ったときは始めない
      if (requestId !== this.#requestId) return
    }
    this.#startFrom(player, this.#snapshot.stepIndex, this.#isCountInEnabled)
  }

  /**
   * 一時停止する．位置（今カーソルがある steps の添字）はそのまま残し，次の再生はそこから始める．
   * カウント中なら，再生を始めずに止まる
   */
  pause(): void {
    const state = this.#snapshot.state
    if (state !== 'playing' && state !== 'counting' && state !== 'loading') return
    this.#requestId += 1
    this.#player?.stop()
    this.#setSnapshot({ ...this.#snapshot, state: 'paused' })
  }

  /** 再生を止め，位置を先頭（ループ中はループの先頭）に戻す．カウント中なら，再生を始めずに止まる */
  stop(): void {
    this.#requestId += 1
    this.#player?.stop()
    const stepIndex = this.#loop?.sourceStepIndices[0] ?? 0
    this.#setSnapshot({ ...this.#snapshot, state: 'stopped', stepIndex })
  }

  /**
   * ループの範囲を変える（null で解除する）．SPEC_01「区間ループ」．
   * ループの操作は止めた状態で行うため，再生中・カウント中なら一時停止してから変える．
   * 再生位置は変えない（範囲の外にあれば，次に再生したときに範囲の頭から始まる）．
   */
  setLoop(range: LoopRange | null): void {
    if (isSameLoopRange(this.#loopRange, range)) return
    const state = this.#snapshot.state
    if (state === 'playing' || state === 'counting') this.pause()
    this.#loopRange = range
    const score = this.#score
    if (score === null) return
    this.#loop = loopPlaybackOf(score, range)
    this.#syncPlayerScore()
  }

  /** メトロノームを鳴らすかを変える．再生中でもすぐ効く */
  setMetronomeEnabled(isEnabled: boolean): void {
    this.#isMetronomeEnabled = isEnabled
    this.#player?.setMetronomeEnabled(isEnabled)
  }

  /**
   * コード名のコードを鳴らすかを変える（SPEC_01「コード」）．再生中でもすぐ効く．鳴らす手の切り替えとは別に効く
   * （「なし」とあわせればコードだけを鳴らせる）
   */
  setChordsEnabled(isEnabled: boolean): void {
    this.#isChordsEnabled = isEnabled
    this.#player?.setChordsEnabled(isEnabled)
  }

  /**
   * メロディ（ピアノ以外のパートの音．歌の段等）を鳴らすかを変える（SPEC_01「メロディ」）．再生中でもすぐ効く．
   * 鳴らす手の切り替えとは別に効く（「なし」とあわせればメロディだけを鳴らせる）
   */
  setMelodyEnabled(isEnabled: boolean): void {
    this.#isMelodyEnabled = isEnabled
    this.#player?.setMelodyEnabled(isEnabled)
  }

  /** 再生を始める前にカウントを鳴らすかを変える（次に再生を始めるときから効く） */
  setCountInEnabled(isEnabled: boolean): void {
    this.#isCountInEnabled = isEnabled
  }

  /**
   * 鳴らす手を変える（SPEC_01「再生パネル」）．再生中でもすぐ効き，鳴らさなくなった手の音は止める．
   * none は音符を鳴らさずにカーソルだけを進める．
   */
  setHands(hands: HandSelection): void {
    this.#hands = hands
    this.#player?.setAudibleHands(audibleHandsOf(hands))
  }

  /**
   * テンポの割合と基準テンポの上書きを変える（SPEC_01「テンポ」）．再生中でもすぐ効く．
   * @param tempoRate テンポの割合（0.5〜1.0）
   * @param baseBpmOverride 基準テンポの上書き（4 分音符 / 分）．null なら楽譜のとおり
   */
  setTempo(tempoRate: number, baseBpmOverride: number | null): void {
    this.#tempoRate = tempoRate
    this.#baseBpmOverride = baseBpmOverride
    this.#applyTempo()
  }

  /**
   * 再生位置を steps の添字の位置に移す．再生中なら，その位置から再生し直す．
   * カウント中なら，その位置の小節のカウントから始め直す．
   * 止まっている（stopped）ときに先頭以外へ移したら，途中で止まっている（paused）にする（stopped は先頭にいる状態のため）．
   * 範囲外の添字はプログラムの誤りとして投げる．
   */
  seek(stepIndex: number): void {
    const score = this.#score
    if (score === null) return
    // 範囲外ならここで投げる
    startTimeOfStep(score.steps, stepIndex)
    const current = this.#snapshot.state
    if ((current === 'playing' || current === 'counting') && this.#player !== null) {
      this.#startFrom(this.#player, stepIndex, current === 'counting')
      return
    }
    const state =
      this.#snapshot.state === 'stopped' && stepIndex > 0 ? 'paused' : this.#snapshot.state
    this.#setSnapshot({ ...this.#snapshot, state, stepIndex })
  }

  /**
   * 再生中の今の位置（拍数）．落ちる音符の表示が，1 フレームごとに滑らかに動かすために読む（React の state を通さない）．
   * 鳴らしている再生用データ（ループ中はループ用のもの．範囲の頭 = 0）の拍数で返し，ループ中は範囲の終わりを
   * 越えた値を返すことがある．再生中（playing）でないとき・再生の時計が動き始める前は null
   */
  getPositionBeats = (): number | null => {
    if (this.#snapshot.state !== 'playing' || this.#player === null) return null
    return this.#player.currentBeat()
  }

  /** 今のテンポの設定を，音を鳴らす部分に渡す */
  #applyTempo(): void {
    const score = this.#score
    if (score === null || this.#player === null) return
    this.#player.setTempoFactor(tempoFactor(score.tempos, this.#tempoRate, this.#baseBpmOverride))
  }

  /** 音を鳴らす部分に，今鳴らす再生用データ（ループ中はループ用のもの）を渡す */
  #syncPlayerScore(): void {
    const player = this.#player
    if (player === null) return
    const loop = this.#loop
    if (loop === null) {
      player.setScore(this.#score)
      return
    }
    player.setScore(loop.score, { sourceStepIndices: loop.sourceStepIndices })
  }

  /**
   * 再生位置（読み込んだ楽譜の steps の添字）から再生を始める．
   * ループ中は，ループ用の再生用データの対応する位置から始める（範囲の外なら範囲の頭から）．
   * @param isCountInRequested カウントを鳴らすか
   */
  #startFrom(player: TonePlayer, stepIndex: number, isCountInRequested: boolean): void {
    const score = this.#score
    if (score === null) return
    const loop = this.#loop
    const activeScore = loop?.score ?? score
    if (activeScore.steps.length === 0) {
      const restIndex = loop === null ? 0 : stepIndex
      this.#setSnapshot({ ...this.#snapshot, state: 'stopped', stepIndex: restIndex, error: null })
      return
    }
    const playerStepIndex =
      loop === null ? stepIndex : (loopStepIndexOf(loop, score, stepIndex) ?? 0)
    const sourceStepIndex =
      loop === null ? playerStepIndex : (loop.sourceStepIndices[playerStepIndex] ?? stepIndex)
    const startStep = activeScore.steps[playerStepIndex]
    const startMeasure =
      startStep === undefined ? undefined : activeScore.measures[startStep.measureIndex]
    const countIn =
      isCountInRequested && startMeasure !== undefined ? countInPattern(startMeasure) : null
    player.play(startTimeOfStep(activeScore.steps, playerStepIndex), playerStepIndex, countIn)
    this.#setSnapshot({
      ...this.#snapshot,
      state: countIn === null ? 'playing' : 'counting',
      stepIndex: sourceStepIndex,
      error: null,
    })
  }

  #loadPlayer(): Promise<TonePlayer> {
    this.#playerPromise ??= (async () => {
      let module: typeof import('./tone-player.ts')
      try {
        module = await import('./tone-player.ts')
      } catch (error: unknown) {
        throw new AppError(
          'audio-load-failed',
          '再生の部品を読み込めませんでした．もう一度再生ボタンを押してください．' +
            '続くときは，アプリを開き直してください．',
          { cause: error },
        )
      }
      const player = await module.TonePlayer.create({
        onStep: (stepIndex) => this.#handleStep(stepIndex),
        onEnd: () => this.#handleEnd(),
        onPlayStart: () => this.#handlePlayStart(),
      })
      player.setAudibleHands(audibleHandsOf(this.#hands))
      player.setMetronomeEnabled(this.#isMetronomeEnabled)
      player.setChordsEnabled(this.#isChordsEnabled)
      player.setMelodyEnabled(this.#isMelodyEnabled)
      this.#player = player
      this.#syncPlayerScore()
      this.#applyTempo()
      return player
    })().finally(() => {
      this.#playerPromise = null
    })
    return this.#playerPromise
  }

  /** 音を鳴らす部分がカーソルを動かす時に呼ぶ（stepIndex は音を鳴らす部分に渡した再生用データの添字） */
  #handleStep(stepIndex: number): void {
    if (this.#snapshot.state !== 'playing') return
    const loop = this.#loop
    const sourceStepIndex = loop === null ? stepIndex : loop.sourceStepIndices[stepIndex]
    if (sourceStepIndex === undefined) return
    this.#setSnapshot({ ...this.#snapshot, stepIndex: sourceStepIndex })
  }

  #handlePlayStart(): void {
    if (this.#snapshot.state !== 'counting') return
    this.#setSnapshot({ ...this.#snapshot, state: 'playing' })
  }

  #handleEnd(): void {
    // 曲の最後まで再生したら，止まって位置を先頭に戻す
    this.stop()
  }

  #setSnapshot(snapshot: PlaybackSnapshot): void {
    const current = this.#snapshot
    if (
      current.score === snapshot.score &&
      current.state === snapshot.state &&
      current.stepIndex === snapshot.stepIndex &&
      current.error === snapshot.error
    ) {
      return
    }
    this.#snapshot = snapshot
    for (const listener of this.#listeners) listener()
  }
}

/** 楽譜とループの範囲から，ループ用の再生用データを作る．ループなし・範囲内の小節が無いときは null */
function loopPlaybackOf(score: PlaybackScore, range: LoopRange | null): LoopPlayback | null {
  if (range === null) return null
  const loop = buildLoopPlayback(score, range)
  return loop.score.measures.length === 0 ? null : loop
}

/** アプリに 1 つの再生エンジン（再生の時計 Transport がアプリに 1 つしか無いため） */
export const playbackEngine = new PlaybackEngine()
