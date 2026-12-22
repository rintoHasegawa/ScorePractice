// 開発用の比較ページ．PDF から切り出した小節の画像（scripts/omr/crop-bars.py の出力）と，変換した MusicXML の同じ小節を
// 上下に並べ，小節ごとに送りながら見比べる．見つけた誤りは「小節 N: メモ」の形で書き出す．
import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { AppError } from '../../domain/app-error.ts'
import type { LoopRange } from '../../domain/loop-range.ts'
import type { PlaybackScore } from '../../domain/playback-score.ts'
import {
  EMPTY_COMPARE_STATE,
  barCountOf,
  barImagesByNumber,
  baseNameOf,
  buildErrorReport,
  clampBar,
  cropBarsCommand,
  firstStepIndexOfBar,
  imageNumberForBar,
  matchByName,
  offsetAt,
  parseCropIndex,
  systemOfImage,
  withNote,
  withOffsetFrom,
  withoutOffsetFrom,
} from '../../domain/score-compare.ts'
import type { CompareState, SamplesIndex } from '../../domain/score-compare.ts'
import NotationViewer from '../../features/notation/NotationViewer.tsx'
import type { CursorRevealRequest } from '../../features/notation/NotationViewer.tsx'
import { loadCompareState, saveCompareState } from './compare-storage.ts'
import {
  fetchSampleFile,
  fetchSampleTextOrNull,
  fetchSamplesIndex,
  sampleFileUrl,
} from './samples-client.ts'
import './CompareScreen.css'

/** MusicXML の楽譜の大きさの倍率 */
const NOTATION_SCALE = 1
/** 開いている楽譜を URL に残す問い合わせの名前（再読み込みしても同じ曲を開くため） */
const SCORE_QUERY_KEY = 'score'
/** 書き出すファイルの名前の後ろに付ける文字 */
const REPORT_FILE_SUFFIX = ' 見比べの誤り.txt'

/** 読み込み中の楽譜（どの楽譜のものかを持ち，切り替えた後に古い結果を使わない） */
interface LoadedScore {
  scorePath: string
  file: File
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

/** 文字の入力欄で打っているキーか（小節の送りのキーとして扱わない） */
function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLSelectElement
  )
}

/** 選択欄の値．空（未選択）は null */
function selectedValueOrNull(value: string): string | null {
  return value === '' ? null : value
}

/** ずらし量の表示（正の数には + を付ける） */
function formatOffset(offset: number): string {
  return offset > 0 ? `+${offset}` : `${offset}`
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
  const [cropIndex, setCropIndex] = useState<LoadedCropIndex | null>(null)
  const [bar, setBar] = useState(1)
  const [revealRequest, setRevealRequest] = useState<CursorRevealRequest | null>(null)
  const [isSystemShown, setIsSystemShown] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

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

  const barImages = useMemo(() => barImagesByNumber(work?.barImages ?? []), [work])
  const systems = useMemo(
    () =>
      cropIndex !== null && cropIndex.workName === workName && cropIndex.text !== null
        ? parseCropIndex(cropIndex.text)
        : [],
    [cropIndex, workName],
  )
  const tileSystems = systems.filter((system) => system.kind === 'tiles')

  const currentPlaybackScore = loadedScore?.scorePath === scorePath ? playbackScore : null
  const barCount = currentPlaybackScore === null ? 0 : barCountOf(currentPlaybackScore)
  const offset = offsetAt(compareState.offsets, bar)
  const imageNumber = imageNumberForBar(compareState.offsets, bar)
  const barImage = barImages.get(imageNumber) ?? null
  const imageSystem = systemOfImage(systems, imageNumber)
  const cursorStepIndex =
    currentPlaybackScore === null ? null : firstStepIndexOfBar(currentPlaybackScore, bar)
  const highlightRange: LoopRange = { start: bar - 1, end: bar - 1 }
  const note = compareState.notes[bar] ?? ''
  const report = scorePath === null ? null : buildErrorReport(scorePath, compareState.notes)
  const hasBarImages = work !== null && work.hasCropIndex && barImages.size > 0

  /** 比較の状態を書き換えて保存する */
  const updateCompareState = (next: CompareState) => {
    setCompareState(next)
    if (scorePath !== null && !saveCompareState(scorePath, next)) {
      setStatusMessage('ずらし量とメモを保存できませんでした（このページを閉じると消えます）．')
    }
  }

  const selectScore = (nextPath: string | null) => {
    setScorePath(nextPath)
    rememberScorePath(nextPath)
    setCompareState(nextPath === null ? EMPTY_COMPARE_STATE : loadCompareState(nextPath))
    setPlaybackScore(null)
    setLoadedScore(null)
    setBar(1)
    setErrorMessage(null)
    setStatusMessage(null)
  }

  /** 楽譜の表示を今の小節まで送る */
  const requestReveal = () => {
    setRevealRequest((request) => ({ id: (request?.id ?? 0) + 1, isForced: true }))
  }

  const goToBar = (nextBar: number) => {
    if (barCount === 0) return
    setBar(clampBar(nextBar, barCount))
    requestReveal()
  }

  const handleNotationLoad = (loaded: PlaybackScore) => {
    setPlaybackScore(loaded)
    setBar((current) => clampBar(current, barCountOf(loaded)))
    requestReveal()
  }

  /** この小節から後のずらし量を変える */
  const changeOffset = (nextOffset: number) => {
    updateCompareState({
      ...compareState,
      offsets: withOffsetFrom(compareState.offsets, bar, nextOffset),
    })
  }

  const copyReport = () => {
    if (report === null) return
    navigator.clipboard.writeText(report).then(
      () => setStatusMessage('書き出しをコピーしました．'),
      (error: unknown) => {
        console.error('書き出しをコピーできませんでした', error)
        setStatusMessage('コピーできませんでした．下の文面を選んでコピーしてください．')
      },
    )
  }

  const downloadReport = () => {
    if (report === null) return
    const url = URL.createObjectURL(new Blob([report], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${scoreName}${REPORT_FILE_SUFFIX}`
    link.click()
    URL.revokeObjectURL(url)
  }

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (isTypingTarget(event.target)) return
    if (event.key === 'ArrowLeft') goToBar(bar - 1)
    if (event.key === 'ArrowRight') goToBar(bar + 1)
  })

  useEffect(() => {
    const listener = (event: KeyboardEvent) => handleKeyDown(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  return (
    <div className="compare-screen">
      <header className="compare-screen__header">
        <h1 className="compare-screen__title">楽譜の見比べ（開発用）</h1>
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
            <label className="compare-screen__field">
              小節の画像（samples/work/）
              <select
                value={workName ?? ''}
                onChange={(event) =>
                  updateCompareState({
                    ...compareState,
                    workName: selectedValueOrNull(event.target.value),
                  })
                }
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
          <div className="compare-screen__main">
            <nav className="compare-screen__nav">
              <button type="button" onClick={() => goToBar(bar - 1)} disabled={bar <= 1}>
                ◀ 前の小節
              </button>
              <label className="compare-screen__bar-input">
                小節
                <input
                  type="number"
                  min={1}
                  max={Math.max(barCount, 1)}
                  value={bar}
                  onChange={(event) => goToBar(Number(event.target.value))}
                />
                / {barCount === 0 ? '…' : barCount}
              </label>
              <button
                type="button"
                onClick={() => goToBar(bar + 1)}
                disabled={barCount === 0 || bar >= barCount}
              >
                次の小節 ▶
              </button>
              <span className="compare-screen__offset">
                ずらし量（この小節から後）
                <button type="button" onClick={() => changeOffset(offset - 1)}>
                  −1
                </button>
                <strong>{formatOffset(offset)}</strong>
                <button type="button" onClick={() => changeOffset(offset + 1)}>
                  +1
                </button>
              </span>
              <span>画像の通し番号 {imageNumber}</span>
            </nav>

            <section className="compare-screen__pdf" aria-label="PDF の小節の画像">
              {work === null || !work.hasCropIndex ? (
                <div className="compare-screen__notice">
                  <p>
                    小節の画像がありません
                    {work === null
                      ? '（samples/work/ に対応するフォルダが見つかりません．上で選ぶか，作ってください）'
                      : `（samples/work/${work.name}/crops/index.txt がありません）`}
                    ．リポジトリの直下で次のコマンドを実行してから，ページを再読み込みしてください．
                  </p>
                  <code className="compare-screen__command">
                    {cropBarsCommand(pdfName, workName ?? scoreName)}
                  </code>
                </div>
              ) : barImage === null ? (
                <p className="compare-screen__notice">
                  通し番号 {imageNumber} の小節の画像はありません（全 {barImages.size}{' '}
                  枚）．ずらし量で対応を直してください．
                </p>
              ) : (
                <>
                  <p className="compare-screen__caption">
                    {barImage.fileName}（{barImage.page} ページ目の {barImage.system} 段目，
                    {barImage.barInSystem} 小節目）
                    <label>
                      <input
                        type="checkbox"
                        checked={isSystemShown}
                        onChange={(event) => setIsSystemShown(event.target.checked)}
                      />
                      段全体も表示
                    </label>
                  </p>
                  <img
                    className="compare-screen__bar-image"
                    src={sampleFileUrl(`work/${work.name}/crops/bars/${barImage.fileName}`)}
                    alt={`PDF の小節の画像（通し番号 ${imageNumber}）`}
                  />
                  {isSystemShown && imageSystem !== null && (
                    <img
                      className="compare-screen__system-image"
                      src={sampleFileUrl(`work/${work.name}/crops/${imageSystem.systemImage}`)}
                      alt="PDF の段全体の画像"
                    />
                  )}
                </>
              )}
              {hasBarImages && tileSystems.length > 0 && (
                <details className="compare-screen__tiles">
                  <summary>
                    小節線が見つからなかった段（{tileSystems.length} 段．通し番号に入っていない）
                  </summary>
                  <ul>
                    {tileSystems.map((system) => (
                      <li key={system.systemImage}>
                        <a
                          href={sampleFileUrl(`work/${work.name}/crops/${system.systemImage}`)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {system.systemImage}
                        </a>
                        {system.kind === 'tiles' &&
                          system.tileImages.map((tile) => (
                            <a
                              key={tile}
                              href={sampleFileUrl(`work/${work.name}/crops/${tile}`)}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {tile}
                            </a>
                          ))}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>

            <section className="compare-screen__notation" aria-label="MusicXML の楽譜">
              {loadedScore !== null && loadedScore.scorePath === scorePath ? (
                <NotationViewer
                  file={loadedScore.file}
                  scale={NOTATION_SCALE}
                  onLoad={handleNotationLoad}
                  onError={showError}
                  cursorStepIndex={cursorStepIndex}
                  cursorRevealRequest={revealRequest}
                  highlightRange={highlightRange}
                  onMeasureTap={(sourceIndex) => goToBar(sourceIndex + 1)}
                />
              ) : (
                <p>MusicXML を読み込んでいます…</p>
              )}
            </section>
          </div>

          <aside className="compare-screen__side">
            <label className="compare-screen__note">
              小節 {bar} のメモ（誤りの内容）
              <textarea
                value={note}
                rows={4}
                onChange={(event) =>
                  updateCompareState({
                    ...compareState,
                    notes: withNote(compareState.notes, bar, event.target.value),
                  })
                }
              />
            </label>

            {compareState.offsets.length > 0 && (
              <div>
                <h2 className="compare-screen__heading">ずらし量の指定</h2>
                <ul className="compare-screen__offset-list">
                  {compareState.offsets.map((entry) => (
                    <li key={entry.fromBar}>
                      小節 {entry.fromBar} から {formatOffset(entry.offset)}
                      <button
                        type="button"
                        onClick={() =>
                          updateCompareState({
                            ...compareState,
                            offsets: withoutOffsetFrom(compareState.offsets, entry.fromBar),
                          })
                        }
                      >
                        解除
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div>
              <h2 className="compare-screen__heading">書き出し</h2>
              <div className="compare-screen__actions">
                <button type="button" onClick={copyReport} disabled={report === null}>
                  コピー
                </button>
                <button type="button" onClick={downloadReport} disabled={report === null}>
                  ダウンロード
                </button>
              </div>
              {statusMessage !== null && <p className="compare-screen__status">{statusMessage}</p>}
              <pre className="compare-screen__report">{report ?? 'メモはまだありません．'}</pre>
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}

export default CompareScreen
