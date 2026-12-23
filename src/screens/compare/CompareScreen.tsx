// 開発用の比較ページ．左に PDF から切り出した段の画像（scripts/omr/crop-bars.py の出力）を縦に並べ，
// 右に変換した MusicXML の楽譜を描く．左で見ている段に当たる小節を右で色付けし，そこまでスクロールする．
// 右の楽譜の段は左の段と同じ小節で改行し，1 段が幅に収まるまで楽譜を小さくする．
// 音も確かめられるよう，今見ている段から再生できる（再生中は左右とも鳴っている所を追いかける）．
import { useEffect, useMemo, useRef, useState } from 'react'
import { AppError } from '../../domain/app-error.ts'
import type { LoopRange } from '../../domain/loop-range.ts'
import type { PlaybackScore } from '../../domain/playback-score.ts'
import {
  EMPTY_COMPARE_STATE,
  barCountOf,
  alignSystems,
  barOfStep,
  baseNameOf,
  cropBarsCommand,
  firstStepIndexOfBar,
  hasUnplannedRowStarts,
  matchByName,
  notationScaleFor,
  parseCropIndex,
  rowStartSourceIndexes,
  shrunkNotationScale,
  systemBreakSourceIndexes,
  systemIndexAtLine,
  systemIndexOfBar,
} from '../../domain/score-compare.ts'
import type { MeasureBox } from '../../domain/measure-hit.ts'
import type {
  BarRange,
  CompareState,
  FittedNotationScale,
  SamplesIndex,
  SystemAlignment,
  XmlLayoutBreaks,
} from '../../domain/score-compare.ts'
import { stepIndexOfSourceMeasure } from '../../domain/start-position.ts'
import NotationViewer from '../../features/notation/NotationViewer.tsx'
import type { CursorRevealRequest } from '../../features/notation/NotationViewer.tsx'
import { playbackEngine } from '../../features/playback/playback-engine.ts'
import { usePlayback } from '../../features/playback/use-playback.ts'
import { loadCompareState, saveCompareState } from './compare-storage.ts'
import {
  fetchSampleFile,
  fetchSampleTextOrNull,
  fetchSamplesIndex,
  sampleFileUrl,
} from './samples-client.ts'
import './CompareScreen.css'

/** 開いている楽譜を URL に残す問い合わせの名前（再読み込みしても同じ曲を開くため） */
const SCORE_QUERY_KEY = 'score'
/** 「今見ている段」を決める基準の線の位置（左のペインの見えている高さに対する，上端からの割合） */
const CURRENT_SYSTEM_LINE_RATIO = 0.25
/** 左のペインを段まで送るとき，段の上端を基準の線よりこれだけ上に置く（送った後のスクロールで別の段にならないため） */
const SYSTEM_SCROLL_MARGIN_PX = 4
/** 左のペインが，小節のクリックで送った位置のままとみなすずれ（この値未満．px） */
const SAME_SCROLL_TOLERANCE_PX = 1

/** 読み込み中の楽譜（どの楽譜のものかを持ち，切り替えた後に古い結果を使わない） */
interface LoadedScore {
  scorePath: string
  file: File
}

/** 左のペインを送った先（楽譜を切り替えるとペインが作り直されるため，どのペインのものかも持つ） */
interface PaneScrollPosition {
  pane: HTMLElement
  scrollTop: number
}

/** crops/index.txt の読み込みの結果 */
interface LoadedCropIndex {
  workName: string
  /** 無ければ null */
  text: string | null
}

/** URL の問い合わせから，最初に開く楽譜 */
function initialScorePath(): string | null {
  return new URLSearchParams(window.location.search).get(SCORE_QUERY_KEY)
}

/** 開いている楽譜を URL に残す */
function rememberScorePath(scorePath: string | null): void {
  const url = new URL(window.location.href)
  if (scorePath === null) {
    url.searchParams.delete(SCORE_QUERY_KEY)
  } else {
    url.searchParams.set(SCORE_QUERY_KEY, scorePath)
  }
  window.history.replaceState(null, '', url)
}

/** 選択欄の値．空（未選択）は null */
function selectedValueOrNull(value: string): string | null {
  return value === '' ? null : value
}

/**
 * 段の見出し（当てた小節の範囲と決め方．分からなければその理由）．
 * MusicXML の段の改行で決めたものはそのまま，小節の画像の枚数から推したものは「推定」と出す
 */
function systemCaption(
  alignment: SystemAlignment | null,
  isTiles: boolean,
  isScoreLoaded: boolean,
): string {
  if (!isScoreLoaded || alignment === null) return '小節 …'
  const tileNote = isTiles ? '小節線が見つからなかった段．' : ''
  const range: BarRange | null = alignment.range
  if (range === null) return `小節を推せない（${tileNote}右の楽譜では改行しない）`
  const bars =
    range.firstBar === range.lastBar
      ? `小節 ${range.firstBar}`
      : `小節 ${range.firstBar}〜${range.lastBar}`
  if (alignment.method === 'xml') return isTiles ? `${bars}（小節線が見つからなかった段）` : bars
  return `${bars}（${tileNote}推定）`
}

/**
 * 読み込みの結果を受け取る．返す後片付けの関数を呼んだ後に届いた結果は捨てる（楽譜を切り替えた後に古い結果を使わない）．
 * useEffect の後片付けに渡す
 */
function receiveWhileActive<T>(
  promise: Promise<T>,
  onLoad: (value: T) => void,
  onFailure: (error: unknown) => void,
): () => void {
  let isActive = true
  promise
    .then((value) => {
      if (isActive) onLoad(value)
    })
    .catch((error: unknown) => {
      if (isActive) onFailure(error)
    })
  return () => {
    isActive = false
  }
}

/** PDF と MusicXML の比較ページ */
function CompareScreen() {
  const [index, setIndex] = useState<SamplesIndex | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [scorePath, setScorePath] = useState<string | null>(initialScorePath)
  const [compareState, setCompareState] = useState<CompareState>(() =>
    scorePath === null ? EMPTY_COMPARE_STATE : loadCompareState(scorePath),
  )
  const [loadedScore, setLoadedScore] = useState<LoadedScore | null>(null)
  const [playbackScore, setPlaybackScore] = useState<PlaybackScore | null>(null)
  /** 読み込んだ MusicXML に書かれた段・ページの改行（PDF の段と小節の対応づけに使う） */
  const [xmlLayout, setXmlLayout] = useState<XmlLayoutBreaks | null>(null)
  const [cropIndex, setCropIndex] = useState<LoadedCropIndex | null>(null)
  const [systemIndex, setSystemIndex] = useState(0)
  const [revealRequest, setRevealRequest] = useState<CursorRevealRequest | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  /** 右の楽譜でクリックした（または一時停止した）再生位置．次の再生はここから始める．無ければ今の段の最初から */
  const [pendingStepIndex, setPendingStepIndex] = useState<number | null>(null)
  /** 1 段が幅に収まるよう小さくした倍率（どの改行の指定に対してのものか）．無ければ始めの倍率 */
  const [fittedScale, setFittedScale] = useState<FittedNotationScale | null>(null)
  const pdfPaneRef = useRef<HTMLElement | null>(null)
  /** 小節のクリックに合わせて左のペインを送った先．そこから離れたら null */
  const tapScrollRef = useRef<PaneScrollPosition | null>(null)
  const systemElementsRef = useRef<(HTMLButtonElement | null)[]>([])
  const engineSnapshot = usePlayback()

  // 想定していない例外は，描画中に投げ直して React の既定のエラー表示に回す
  const [unexpectedError, setUnexpectedError] = useState<unknown>(null)
  if (unexpectedError !== null) throw unexpectedError

  const showError = (error: AppError) => {
    console.error(error.message, error.cause)
    setErrorMessage(error.message)
  }

  /** 読み込みの失敗を受ける．AppError は画面に出し，それ以外はプログラムの誤りとして投げ直す */
  const handleFailure = (error: unknown) => {
    if (error instanceof AppError) {
      showError(error)
    } else {
      setUnexpectedError(error)
    }
  }

  useEffect(() => receiveWhileActive(fetchSamplesIndex(), setIndex, handleFailure), [])

  useEffect(() => {
    if (scorePath === null) return
    return receiveWhileActive(
      fetchSampleFile(scorePath),
      (file) => setLoadedScore({ scorePath, file }),
      handleFailure,
    )
  }, [scorePath])

  const scoreName = scorePath === null ? '' : baseNameOf(scorePath)
  const workNames = useMemo(() => index?.works.map((work) => work.name) ?? [], [index])
  const workName = compareState.workName ?? matchByName(scoreName, workNames)
  const work = index?.works.find((candidate) => candidate.name === workName) ?? null
  const pdfNames = index?.pdfs ?? []
  const matchedPdfBase = matchByName(scoreName, pdfNames.map(baseNameOf))
  const pdfName =
    compareState.pdfName ?? pdfNames.find((name) => baseNameOf(name) === matchedPdfBase) ?? null

  useEffect(() => {
    if (work === null || !work.hasCropIndex) return
    const name = work.name
    return receiveWhileActive(
      fetchSampleTextOrNull(`work/${name}/crops/index.txt`),
      (text) => setCropIndex({ workName: name, text }),
      handleFailure,
    )
  }, [work])

  const isCropIndexLoaded = cropIndex !== null && cropIndex.workName === workName
  const systems = useMemo(
    () =>
      cropIndex !== null && cropIndex.workName === workName && cropIndex.text !== null
        ? parseCropIndex(cropIndex.text)
        : [],
    [cropIndex, workName],
  )

  const currentPlaybackScore = loadedScore?.scorePath === scorePath ? playbackScore : null
  const barCount = currentPlaybackScore === null ? 0 : barCountOf(currentPlaybackScore)
  const systemAlignments = useMemo(
    () => alignSystems(systems, currentPlaybackScore === null ? null : xmlLayout, barCount),
    [systems, currentPlaybackScore, xmlLayout, barCount],
  )
  const systemRanges = useMemo(
    () => systemAlignments.map((alignment) => alignment.range),
    [systemAlignments],
  )
  // 右の楽譜を左の段と同じ小節で改行する．段の一覧が無い（小節も分からない）ときは楽譜のとおり
  const systemBreaks = useMemo(() => {
    const breaks = systemBreakSourceIndexes(systemRanges)
    return breaks.length === 0 ? null : breaks
  }, [systemRanges])
  const systemBreaksKey = systemBreaks?.join(',') ?? ''
  const notationScale = notationScaleFor(fittedScale, systemBreaksKey)
  // 再生エンジンが別の楽譜（切り替える前の楽譜等）の様子を持っている間は，この楽譜の様子として扱わない
  const playback =
    currentPlaybackScore !== null && engineSnapshot.score === currentPlaybackScore
      ? engineSnapshot
      : null
  const isPlaying =
    playback !== null &&
    (playback.state === 'loading' || playback.state === 'playing' || playback.state === 'counting')
  const playingBar =
    !isPlaying || currentPlaybackScore === null
      ? null
      : barOfStep(currentPlaybackScore, playback.stepIndex)
  // 再生中は，鳴っている小節の段を今の段として見せる（左のスクロールで決めた段より優先する）
  const playingSystemIndex = playingBar === null ? null : systemIndexOfBar(systemRanges, playingBar)
  const shownSystemIndex = playingSystemIndex ?? systemIndex
  const currentRange = systemRanges[shownSystemIndex] ?? null
  const systemStartStepIndex =
    currentPlaybackScore === null || currentRange === null
      ? null
      : firstStepIndexOfBar(currentPlaybackScore, currentRange.firstBar)
  const cursorStepIndex = isPlaying
    ? playback.stepIndex
    : (pendingStepIndex ?? systemStartStepIndex)
  const highlightRange: LoopRange | null =
    currentRange === null
      ? null
      : { start: currentRange.firstBar - 1, end: currentRange.lastBar - 1 }
  const canPlay = currentPlaybackScore !== null && currentPlaybackScore.steps.length > 0

  // 見比べでは楽譜どおりに両手で鳴らし，カウントは入れない（ページを開いたときに 1 度だけ渡す）
  useEffect(() => {
    playbackEngine.setHands('both')
    playbackEngine.setTempo(1, null)
    playbackEngine.setLoop(null)
    playbackEngine.setCountInEnabled(false)
  }, [])

  useEffect(() => {
    if (currentPlaybackScore === null) return
    playbackEngine.load(currentPlaybackScore)
    // 別の楽譜に切り替えるとき・ページを閉じるときは，音を止めて後片付けする
    return () => playbackEngine.unload()
  }, [currentPlaybackScore])

  /** 左のペインを，段の上端が基準の線に来るまでスクロールする */
  const scrollPdfPaneTo = (targetIndex: number) => {
    const pane = pdfPaneRef.current
    const element = systemElementsRef.current[targetIndex]
    if (pane === null || element === null || element === undefined) return
    pane.scrollTop =
      element.offsetTop - pane.clientHeight * CURRENT_SYSTEM_LINE_RATIO + SYSTEM_SCROLL_MARGIN_PX
  }

  // 再生中に鳴っている段が変わったら，左の PDF もその段まで送る
  useEffect(() => {
    if (playingSystemIndex !== null) scrollPdfPaneTo(playingSystemIndex)
  }, [playingSystemIndex])

  /** 比較の状態を書き換えて保存する */
  const updateCompareState = (next: CompareState) => {
    setCompareState(next)
    if (scorePath !== null && !saveCompareState(scorePath, next)) {
      setStatusMessage('選んだ対応を保存できませんでした（このページを閉じると消えます）．')
    }
  }

  /** 右の楽譜を，今の段の最初の小節まで送る */
  const requestReveal = () => {
    setRevealRequest((request) => ({ id: (request?.id ?? 0) + 1, isForced: true }))
  }

  const selectScore = (nextPath: string | null) => {
    setScorePath(nextPath)
    rememberScorePath(nextPath)
    setCompareState(nextPath === null ? EMPTY_COMPARE_STATE : loadCompareState(nextPath))
    setPlaybackScore(null)
    setXmlLayout(null)
    setLoadedScore(null)
    setSystemIndex(0)
    setPendingStepIndex(null)
    setErrorMessage(null)
    setStatusMessage(null)
  }

  const selectWork = (nextWorkName: string | null) => {
    updateCompareState({ ...compareState, workName: nextWorkName })
    setSystemIndex(0)
    setPendingStepIndex(null)
  }

  /** 左の段をクリックしたとき．その段を今の段にして右の楽譜を合わせる．再生中なら，その段の最初から鳴らし直す */
  const showSystem = (nextIndex: number) => {
    setSystemIndex(nextIndex)
    setPendingStepIndex(null)
    const range = systemRanges[nextIndex] ?? null
    if (isPlaying && currentPlaybackScore !== null && range !== null) {
      const stepIndex = firstStepIndexOfBar(currentPlaybackScore, range.firstBar)
      if (stepIndex !== null) playbackEngine.seek(stepIndex)
      return
    }
    requestReveal()
  }

  /**
   * 左のペインのスクロールで，基準の線にかかる段を今の段にする（変わったときだけ右を動かす）．
   * 再生中は右を動かさない（右は鳴っている所を追いかけ，左は再生に合わせて送るため，追いかけ合わない）．
   * 小節のクリックに合わせて送ったときの知らせでは変えない（端の段は基準の線まで送れず，別の段に見えるため）
   */
  const handlePdfScroll = (pane: HTMLElement) => {
    const tapScroll = tapScrollRef.current
    if (
      tapScroll !== null &&
      tapScroll.pane === pane &&
      Math.abs(pane.scrollTop - tapScroll.scrollTop) < SAME_SCROLL_TOLERANCE_PX
    ) {
      return
    }
    tapScrollRef.current = null
    const tops = systems.map((_, at) => systemElementsRef.current[at]?.offsetTop ?? 0)
    const linePx = pane.scrollTop + pane.clientHeight * CURRENT_SYSTEM_LINE_RATIO
    const nextIndex = systemIndexAtLine(tops, linePx)
    if (nextIndex === null || nextIndex === systemIndex) return
    setSystemIndex(nextIndex)
    setPendingStepIndex(null)
    if (!isPlaying) requestReveal()
  }

  /** 再生／停止．止めたときは位置を残し，次の再生はそこから続ける．止まっているときは今の段の最初（クリックした小節があればそこ）から鳴らす */
  const handlePlayToggle = () => {
    if (playback === null || !canPlay) return
    if (isPlaying) {
      playbackEngine.pause()
      setSystemIndex(shownSystemIndex)
      setPendingStepIndex(playback.stepIndex)
      return
    }
    playbackEngine.seek(cursorStepIndex ?? 0)
    setPendingStepIndex(null)
    requestReveal()
    playbackEngine.play().catch((error: unknown) => setUnexpectedError(error))
  }

  /**
   * 右の楽譜の小節をクリックしたとき．再生中ならその小節から鳴らし直し，止まっているならそこを次の再生の始まりにする
   * （左もその小節の段に合わせる）
   */
  const handleMeasureTap = (sourceIndex: number) => {
    if (playback === null || currentPlaybackScore === null) return
    const stepIndex = stepIndexOfSourceMeasure(currentPlaybackScore, sourceIndex)
    if (stepIndex === null) return
    if (isPlaying) {
      playbackEngine.seek(stepIndex)
      return
    }
    const nextIndex = systemIndexOfBar(systemRanges, sourceIndex + 1)
    if (nextIndex !== null) {
      setSystemIndex(nextIndex)
      scrollPdfPaneTo(nextIndex)
      const pane = pdfPaneRef.current
      // 端で止まった後の，実際の位置を覚える
      tapScrollRef.current = pane === null ? null : { pane, scrollTop: pane.scrollTop }
    }
    setPendingStepIndex(stepIndex)
  }

  /** 右の楽譜を描き終えたとき．左の段に当たる小節の途中で折り返した段があれば，楽譜を小さくして描き直す */
  const handleNotationLayout = (boxes: MeasureBox[]) => {
    if (systemBreaks === null) return
    if (!hasUnplannedRowStarts(rowStartSourceIndexes(boxes), systemRanges)) return
    const nextScale = shrunkNotationScale(notationScale)
    if (nextScale === null) return
    setFittedScale({ breaksKey: systemBreaksKey, scale: nextScale })
  }

  const handleNotationLoad = (loaded: PlaybackScore) => {
    setPlaybackScore(loaded)
    requestReveal()
  }

  return (
    <div className="compare-screen">
      <header className="compare-screen__header">
        <h1 className="compare-screen__title">見比べ（開発用）</h1>
        <label className="compare-screen__field">
          MusicXML
          <select
            value={scorePath ?? ''}
            onChange={(event) => selectScore(selectedValueOrNull(event.target.value))}
          >
            <option value="">選んでください</option>
            {index?.scores.map((path) => (
              <option key={path} value={path}>
                {path}
              </option>
            ))}
          </select>
        </label>
        {scorePath !== null && (
          <>
            <button type="button" onClick={handlePlayToggle} disabled={!canPlay}>
              {playback?.state === 'loading' ? '読み込み中…' : isPlaying ? '停止' : '再生'}
            </button>
            <label className="compare-screen__field">
              段の画像（samples/work/）
              <select
                value={workName ?? ''}
                onChange={(event) => selectWork(selectedValueOrNull(event.target.value))}
              >
                <option value="">（名前で自動）</option>
                {workNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="compare-screen__field">
              PDF
              <select
                value={pdfName ?? ''}
                onChange={(event) =>
                  updateCompareState({
                    ...compareState,
                    pdfName: selectedValueOrNull(event.target.value),
                  })
                }
              >
                <option value="">（名前で自動）</option>
                {pdfNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {statusMessage !== null && <span className="compare-screen__status">{statusMessage}</span>}
        {playback !== null && playback.error !== null && (
          <span className="compare-screen__status" role="alert">
            {playback.error.message}
          </span>
        )}
      </header>

      {errorMessage !== null && (
        <p className="compare-screen__error" role="alert">
          {errorMessage}
        </p>
      )}
      {index === null && errorMessage === null && <p>samples/ の一覧を読み込んでいます…</p>}
      {index !== null && scorePath === null && (
        <p>見比べる MusicXML（samples/claude/）を選んでください．</p>
      )}

      {scorePath !== null && (
        <div className="compare-screen__body">
          <section
            key={`${scorePath}|${workName ?? ''}`}
            className="compare-screen__pdf"
            aria-label="PDF の段の画像"
            ref={pdfPaneRef}
            onScroll={(event) => handlePdfScroll(event.currentTarget)}
          >
            {work === null || !work.hasCropIndex ? (
              <div className="compare-screen__notice">
                <p>
                  段の画像がありません
                  {work === null
                    ? '（samples/work/ に対応するフォルダが見つかりません．上で選ぶか，作ってください）'
                    : `（samples/work/${work.name}/crops/index.txt がありません）`}
                  ．リポジトリの直下で次のコマンドを実行してから，ページを再読み込みしてください．
                </p>
                <code className="compare-screen__command">
                  {cropBarsCommand(pdfName, workName ?? scoreName)}
                </code>
              </div>
            ) : !isCropIndexLoaded ? (
              <p className="compare-screen__notice">段の一覧を読み込んでいます…</p>
            ) : systems.length === 0 ? (
              <p className="compare-screen__notice">
                samples/work/{work.name}/crops/index.txt に段がありません．crop-bars.py
                を実行し直してください．
              </p>
            ) : (
              systems.map((system, at) => (
                <button
                  type="button"
                  key={system.systemImage}
                  ref={(element) => {
                    systemElementsRef.current[at] = element
                  }}
                  className={
                    at === shownSystemIndex
                      ? 'compare-screen__system compare-screen__system--current'
                      : 'compare-screen__system'
                  }
                  onClick={() => showSystem(at)}
                >
                  <span className="compare-screen__caption">
                    {system.systemImage}・
                    {systemCaption(
                      systemAlignments[at] ?? null,
                      system.kind === 'tiles',
                      barCount > 0,
                    )}
                  </span>
                  <img
                    className="compare-screen__system-image"
                    src={sampleFileUrl(`work/${work.name}/crops/${system.systemImage}`)}
                    alt={`PDF の段の画像（${system.systemImage}）`}
                  />
                </button>
              ))
            )}
          </section>

          <section className="compare-screen__notation" aria-label="MusicXML の楽譜">
            {loadedScore !== null && loadedScore.scorePath === scorePath ? (
              <NotationViewer
                file={loadedScore.file}
                scale={notationScale}
                onLoad={handleNotationLoad}
                onError={showError}
                cursorStepIndex={cursorStepIndex}
                cursorRevealRequest={revealRequest}
                highlightRange={highlightRange}
                isAutoScrollEnabled={isPlaying}
                onMeasureTap={handleMeasureTap}
                systemBreaks={systemBreaks}
                onLayout={handleNotationLayout}
                onXmlLayoutBreaks={setXmlLayout}
              />
            ) : (
              <p>MusicXML を読み込んでいます…</p>
            )}
          </section>
        </div>
      )}
    </div>
  )
}

export default CompareScreen
