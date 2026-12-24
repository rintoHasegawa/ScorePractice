// OSMD の薄い包み．MusicXML を読み込んで SVG の楽譜を描き，再生用データを取り出す．
// OSMD は大きい（数 MB）ため，練習モードを開いたときに初めて読み込む（動的 import）．
// OSMD の例外はここで AppError に包み直す（.claude/rules/error-handling.md）．
import type { OpenSheetMusicDisplay } from 'opensheetmusicdisplay'
import { AppError } from '../../domain/app-error.ts'
import type { VerticalRange } from '../../domain/auto-scroll.ts'
import type { MeasureBox } from '../../domain/measure-hit.ts'
import { buildPlaybackScore } from '../../domain/playback-score-builder.ts'
import type { ScoreWalk } from '../../domain/playback-score-builder.ts'
import type { PlaybackScore } from '../../domain/playback-score.ts'
import type { XmlLayoutBreaks } from '../../domain/score-compare.ts'
import { drawFloatingGlissandos, drawWavyGlissandos } from './glissando-lines.ts'
import { readLayoutBreaks } from './layout-breaks.ts'
import { readScoreMarks } from './score-marks.ts'
import type { ScoreMarks } from './score-marks.ts'
import { walkScore } from './score-walk.ts'
import { withSoundTempos } from './written-tempos.ts'

/** 楽譜を開くときの指定 */
export interface NotationOptions {
  /** 楽譜の大きさの倍率（1 = OSMD の標準の大きさ） */
  scale: number
  /** 楽譜を描き終えるたびに呼ばれる（画面の幅が変わって描き直したときも呼ばれる） */
  onRender: () => void
}

/** 読み込み中の楽譜．cancel で取りやめる（画面を離れたとき等） */
export interface NotationLoadJob {
  promise: Promise<NotationDocument>
  cancel: () => void
}

/** カーソル（再生位置の縦線）の色 */
const CURSOR_COLOR = '#2563eb'
/** カーソルの不透明度（0〜1） */
const CURSOR_ALPHA = 0.85

/** OSMD の長さの単位 1 つが，倍率 1 のときに何 px か（OSMD の VexFlow 描画の unitInPixels） */
const OSMD_UNIT_PX = 10

/** 開いて描いた楽譜 1 つ */
export class NotationDocument {
  /** 楽譜から取り出した再生用データ */
  readonly playbackScore: PlaybackScore
  readonly #fileName: string
  readonly #osmd: OpenSheetMusicDisplay
  /** 楽譜を描いている要素（カーソルの位置を測る基準） */
  readonly #container: HTMLElement
  /** OSMD が読んだ MusicXML の文字列（.mxl は展開した後のもの）．取れなかったときは null */
  readonly #xml: string | null
  /**
   * OSMD のカーソルが今いる位置（steps の添字）．
   * 描き直してもカーソルの位置は OSMD が引き継ぐ（RestoreCursorAfterRerender）ため，描き直しで変わらない．
   */
  #cursorStepIndex = 0
  /**
   * 段の改行を指定する前の，OSMD の改行の設定（setSystemBreaks で戻すため）．一度も指定していなければ null
   * （指定しない限り，OSMD の設定に触れない）
   */
  #originalSystemBreaks: { isEnabled: boolean; flags: boolean[] } | null = null
  /** 今の段の改行の指定（比べるための文字列）．楽譜（OSMD）のとおりなら null */
  #systemBreaksKey: string | null = null

  constructor(
    fileName: string,
    osmd: OpenSheetMusicDisplay,
    container: HTMLElement,
    playbackScore: PlaybackScore,
    xml: string | null,
  ) {
    this.#fileName = fileName
    this.#osmd = osmd
    this.#container = container
    this.playbackScore = playbackScore
    this.#xml = xml
  }

  /**
   * MusicXML に書かれた段・ページの改行（開発用の比較ページで使う）．呼ばれたときに MusicXML を読む．
   * MusicXML の文字列が無い・読めないときは null
   */
  xmlLayoutBreaks(): XmlLayoutBreaks | null {
    return this.#xml === null ? null : readLayoutBreaks(this.#xml)
  }

  /**
   * カーソル（今の位置を示す縦線）を steps の添字の位置に動かして表示する．
   * 先へ進むときは今の位置から進め，戻るときだけ先頭から進め直す（長い楽譜で 1 歩ごとに先頭から数えないため）．
   * 範囲外の添字はプログラムの誤りとして投げる．
   */
  showCursorAt(stepIndex: number): void {
    const stepCount = this.playbackScore.steps.length
    if (!Number.isInteger(stepIndex) || stepIndex < 0 || stepIndex >= stepCount) {
      throw new Error(`カーソルの位置が範囲外です: ${stepIndex}（全 ${stepCount} 個）`)
    }
    const cursor = this.#osmd.cursor
    if (stepIndex < this.#cursorStepIndex) {
      cursor.resetIterator()
      this.#cursorStepIndex = 0
    }
    // カーソルの next() は 1 歩ごとに画面を更新するため，位置だけを進めて最後に 1 度だけ画面を更新する．
    // next() と同じ進め方（表示される音符か休符のある位置へ進む）にし，steps の順と合わせる
    const iterator = cursor.Iterator
    while (this.#cursorStepIndex < stepIndex && !iterator.EndReached) {
      iterator.moveToNextVisibleVoiceEntry(false)
      this.#cursorStepIndex += 1
    }
    if (cursor.Hidden) {
      cursor.show()
    } else {
      cursor.update()
    }
  }

  /** カーソルを隠す */
  hideCursor(): void {
    this.#osmd.cursor.hide()
  }

  /**
   * カーソルの縦の範囲（楽譜を描いている要素の上端からの px）．カーソルは段の上端から下端までの縦線になる．
   * カーソルを表示していないときは null．
   */
  cursorRange(): VerticalRange | null {
    const cursor = this.#osmd.cursor
    if (cursor.Hidden) return null
    const element = cursor.cursorElement
    const rect = element.getBoundingClientRect()
    if (rect.height === 0) return null
    const containerRect = this.#container.getBoundingClientRect()
    return { topPx: rect.top - containerRect.top, heightPx: rect.height }
  }

  /**
   * 楽譜上の小節ごとの表示位置（楽譜を描いている要素の左上からの px）．
   * 各小節は，すべての段（右手・左手）とその間をまとめた 1 つの四角形にする．
   * 描き直すと位置が変わるため，描き直した後に取り直すこと．
   */
  measureBoxes(): MeasureBox[] {
    const svg = this.#container.querySelector('svg')
    if (svg === null) return []
    const containerRect = this.#container.getBoundingClientRect()
    const svgRect = svg.getBoundingClientRect()
    const offsetX = svgRect.left - containerRect.left
    const offsetY = svgRect.top - containerRect.top
    const pxPerUnit = OSMD_UNIT_PX * this.#osmd.Zoom
    const boxes: MeasureBox[] = []
    // MeasureList は楽譜上の小節ごとに，段ごとの小節の描画を持つ（描かれない段は undefined になりうる）
    for (const staffMeasures of this.#osmd.GraphicSheet.MeasureList) {
      let sourceIndex: number | null = null
      let left = Number.POSITIVE_INFINITY
      let right = Number.NEGATIVE_INFINITY
      let top = Number.POSITIVE_INFINITY
      let bottom = Number.NEGATIVE_INFINITY
      for (const measure of staffMeasures) {
        // 型は配列の要素を必ずあるものとしているが，実際には欠けることがある
        if ((measure as typeof measure | undefined) === undefined || !measure.isVisible()) continue
        const shape = measure.PositionAndShape
        const position = shape.AbsolutePosition
        sourceIndex = measure.parentSourceMeasure.measureListIndex
        left = Math.min(left, position.x)
        right = Math.max(right, position.x + shape.Size.width)
        top = Math.min(top, position.y)
        // 小節の高さ（Size.height）は上下にはみ出す記号を含みうるため，譜表の 5 線の高さを使う
        bottom = Math.max(bottom, position.y + measure.ParentStaffLine.StaffHeight)
      }
      if (sourceIndex === null) continue
      boxes.push({
        sourceIndex,
        leftPx: offsetX + left * pxPerUnit,
        topPx: offsetY + top * pxPerUnit,
        widthPx: (right - left) * pxPerUnit,
        heightPx: (bottom - top) * pxPerUnit,
      })
    }
    return boxes
  }

  /**
   * 楽譜の大きさの倍率を変えて描き直す．同じ倍率なら何もしない．
   * 描けなかったときは AppError を投げる．
   */
  setScale(scale: number): void {
    if (this.#osmd.Zoom === scale) return
    this.#osmd.Zoom = scale
    try {
      this.#osmd.render()
    } catch (error: unknown) {
      throw renderError(this.#fileName, error)
    }
  }

  /**
   * 段の改行を指定して描き直す．breaks は新しい段を始める小節（楽譜上の小節の通し番号．0 始まり）の一覧で，
   * それ以外の小節では MusicXML の改行（new-system）を使わない（幅に収まらなければ OSMD が折り返す）．
   * null なら楽譜（OSMD）のとおりに戻す．前と同じ指定なら何もしない．描けなかったときは AppError を投げる
   */
  setSystemBreaks(breaks: readonly number[] | null): void {
    const key = breaks === null ? null : breaks.join(',')
    if (key === this.#systemBreaksKey) return
    this.#systemBreaksKey = key
    const rules = this.#osmd.EngravingRules
    const sourceMeasures = this.#osmd.Sheet.SourceMeasures
    this.#originalSystemBreaks ??= {
      isEnabled: rules.NewSystemAtXMLNewSystemAttribute,
      flags: sourceMeasures.map((measure) => measure.printNewSystemXml),
    }
    if (breaks === null) {
      const original = this.#originalSystemBreaks
      rules.NewSystemAtXMLNewSystemAttribute = original.isEnabled
      sourceMeasures.forEach((measure, index) => {
        measure.printNewSystemXml = original.flags[index] ?? false
      })
    } else {
      // MusicXML の <print new-system="yes"/> と同じ印（OSMD が読み込み時に付ける）を，指定した小節だけに付け直す
      const breakSet = new Set(breaks)
      rules.NewSystemAtXMLNewSystemAttribute = true
      sourceMeasures.forEach((measure, index) => {
        measure.printNewSystemXml = breakSet.has(index)
      })
    }
    try {
      this.#osmd.render()
    } catch (error: unknown) {
      throw renderError(this.#fileName, error)
    }
  }

  /** 楽譜の表示を片付け，OSMD が持つデータと画面の変化の監視を手放す */
  destroy(): void {
    this.#osmd.destroy()
  }
}

/** OSMD の読み込みの失敗を，利用者向けのメッセージの AppError に包む */
function loadError(fileName: string, error: unknown): AppError {
  if (error instanceof AppError) return error
  return new AppError(
    'file-unreadable',
    `「${fileName}」は MusicXML として読み込めませんでした．` +
      'MuseScore で開けるか確かめて，書き出し直してください．',
    { cause: error },
  )
}

/** OSMD の描画の失敗を，利用者向けのメッセージの AppError に包む */
function renderError(fileName: string, error: unknown): AppError {
  return new AppError(
    'file-unreadable',
    `「${fileName}」の楽譜を表示できませんでした．` +
      'MuseScore で開けるか確かめて，書き出し直してください．',
    { cause: error },
  )
}

/** 取りやめたときに promise を終わらせるエラー（画面には出さない） */
class NotationLoadCancelledError extends Error {
  constructor() {
    super('楽譜の読み込みを取りやめました')
    this.name = 'NotationLoadCancelledError'
  }
}

/**
 * MusicXML（.musicxml・.xml・.mxl）を開き，container の中に楽譜を描く．
 * 楽譜はページの区切りの無い縦に長い 1 枚で，横幅は container の幅に合わせる．
 * container の幅が変わると，OSMD が自動で描き直す（options.onRender が呼ばれる）．
 * 開けなかったときは AppError で失敗する（取りやめたときも失敗する）．
 */
export function openNotation(
  container: HTMLElement,
  file: File,
  options: NotationOptions,
): NotationLoadJob {
  let isCancelled = false
  let osmd: OpenSheetMusicDisplay | null = null
  /** OSMD が読んだ MusicXML の文字列（.mxl は展開した後のもの）．OSMD が読まない記号を直接読むために使う */
  let loadedXml: string | null = null
  /** MusicXML から直接読んだ記号（読み込んだ後に決まる．描き終えるたびに，宙で終わるグリッサンドを描き足すのに使う） */
  let marks: ScoreMarks | null = null
  const throwIfCancelled = () => {
    if (isCancelled) throw new NotationLoadCancelledError()
  }
  const run = async (): Promise<NotationDocument> => {
    try {
      let osmdModule: typeof import('opensheetmusicdisplay')
      try {
        osmdModule = await import('opensheetmusicdisplay')
      } catch (error: unknown) {
        throw new AppError(
          'notation-unavailable',
          '楽譜を表示する部品を読み込めませんでした．アプリを開き直してください．',
          { cause: error },
        )
      }
      throwIfCancelled()
      osmd = new osmdModule.OpenSheetMusicDisplay(container, {
        backend: 'svg',
        // 既定の Endless は，ページの区切りの無い縦に長い 1 枚
        pageFormat: 'Endless',
        // container の大きさの変化（画面の幅・端末の向き）を OSMD が監視して描き直す
        autoResize: true,
        // 再生位置を示すカーソル．再生用データの steps はカーソルを 1 つずつ進めた順と一致する
        disableCursor: false,
        // 今鳴っている位置を，音符の左の細い縦線で示す（SPEC_01「再生位置の表示と自動スクロール」）
        cursorsOptions: [
          {
            type: osmdModule.CursorType.ThinLeft,
            color: CURSOR_COLOR,
            alpha: CURSOR_ALPHA,
            follow: false,
          },
        ],
        // 練習中に楽譜の外へ勝手にスクロールさせない（自動スクロールはアプリが行う）
        followCursor: false,
        // 別の楽譜を描くための裏の描画（Chromium 向けの高速化）は，1 曲ずつ開くこのアプリでは不要
        keepWarm: false,
        // OSMD が描かない宙で終わるグリッサンドと，OSMD が直線で描く波線のグリッサンドを，
        // 描き終えるたび（描き直しを含む）に波線で描き足してから知らせる
        onRender: () => {
          if (osmd !== null) drawWavyGlissandos(osmd, container, OSMD_UNIT_PX)
          if (osmd !== null && marks !== null) {
            drawFloatingGlissandos(osmd, container, marks, OSMD_UNIT_PX)
          }
          options.onRender()
        },
        // OSMD は読み込んだ XML（.mxl は展開後）をここに渡してから読む．控えは元のまま取り，OSMD には
        // 速度の数字に再生用のテンポを書き足したものを読ませる（標語と並ぶ数字を捨てさせないため）
        onXMLRead: (xml: string) => {
          loadedXml = xml
          return withSoundTempos(xml)
        },
      })
      osmd.Zoom = options.scale
      // OSMD は既定で，コード名どうしが横に重ならないよう小節全体を最大 2.5 倍まで引き伸ばす．
      // コード名の多い楽譜では，音の少ない小節（例: きらりの 66 小節）が 1 段を占めてしまうため，
      // 引き伸ばしを止め，小節の幅は音符だけで決める（重なるコード名は OSMD が上下にずらして避ける）．
      // この値は歌詞の引き伸ばしの上限も兼ねるが，このアプリの楽譜は歌詞を表示しない
      osmd.EngravingRules.MaximumLyricsElongationFactor = 1
      // OSMD は既定で，全部の段が休みの小節が続くと 1 つの長休符にまとめて描き，2 小節目以降の表示位置が無くなる．
      // どの小節もタップやループの範囲に選べるよう，まとめずに 1 小節ずつ描く．
      // この指定は，MusicXML に <multiple-rest> が書かれている場合と，OSMD が自動でまとめる場合の両方に効く
      osmd.EngravingRules.RenderMultipleRestMeasures = false
      try {
        await osmd.load(file, file.name)
      } catch (error: unknown) {
        throwIfCancelled()
        throw loadError(file.name, error)
      }
      throwIfCancelled()
      if (osmd.Sheet.SourceMeasures.length === 0) {
        throw new AppError(
          'file-unreadable',
          `「${file.name}」には小節がありません．` +
            'MuseScore で開けるか確かめて，書き出し直してください．',
        )
      }
      marks = loadedXml === null ? null : readScoreMarks(loadedXml)
      try {
        osmd.render()
      } catch (error: unknown) {
        throw renderError(file.name, error)
      }
      let walk: ScoreWalk
      try {
        const chordKinds = osmdModule.ChordSymbolEnum
        walk = walkScore(
          osmd.Sheet,
          osmd.cursor.SkipInvisibleNotes,
          (kind) => chordKinds[kind],
          marks,
        )
      } catch (error: unknown) {
        throw loadError(file.name, error)
      }
      // ここから先は OSMD に触れない計算のため，失敗はプログラムの誤りとしてそのまま投げる
      return new NotationDocument(file.name, osmd, container, buildPlaybackScore(walk), loadedXml)
    } catch (error: unknown) {
      // 途中で失敗したときは，描きかけの楽譜を片付ける
      osmd?.destroy()
      throw error
    }
  }
  return {
    promise: run(),
    cancel: () => {
      isCancelled = true
      osmd?.destroy()
    },
  }
}
