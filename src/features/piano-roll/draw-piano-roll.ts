// 落ちる音符の表示を canvas（2D）に描く．描く内容（帯・鍵・線の位置）は src/domain/piano-roll.ts で求めたものを使い，
// ここでは色と形だけを決める．帯が見やすいよう，この領域だけ暗い背景にする（ループの色は楽譜と同じ黄色）．
import { cKeyLabelOf, isCKey } from '../../domain/piano-keyboard.ts'
import type { PianoRollFrame } from '../../domain/piano-roll.ts'
import type { Hand } from '../../domain/playback-score.ts'

/**
 * 帯と光る鍵の色．fill は帯と光っている鍵の色，bright は鳴っている帯の色，light は弾く側の帯の薄い塗り，
 * glow は鳴っている帯・光っている鍵のにじみの色
 */
interface NoteColors {
  fill: string
  bright: string
  light: string
  glow: string
}

/**
 * 受け持ちごとの色．暗い背景の上で，右手は水色，左手は橙，メロディは緑にして，色みで分ける．
 * 黒鍵の音は，同じ色みのまま白鍵の音より濃く（暗く）する（暗い背景に埋もれない明るさは保つ）
 */
const HAND_COLORS: Readonly<Record<Hand, { white: NoteColors; black: NoteColors }>> = {
  right: {
    white: {
      fill: '#38bdf8',
      bright: '#bae6fd',
      light: 'rgb(56 189 248 / 16%)',
      glow: 'rgb(56 189 248 / 90%)',
    },
    black: {
      fill: '#0284c7',
      bright: '#7dd3fc',
      light: 'rgb(2 132 199 / 24%)',
      glow: 'rgb(2 132 199 / 90%)',
    },
  },
  left: {
    white: {
      fill: '#fb923c',
      bright: '#fed7aa',
      light: 'rgb(251 146 60 / 18%)',
      glow: 'rgb(251 146 60 / 90%)',
    },
    black: {
      fill: '#c2620e',
      bright: '#fdba74',
      light: 'rgb(194 98 14 / 26%)',
      glow: 'rgb(194 98 14 / 90%)',
    },
  },
  // メロディ（ピアノ以外のパートの音）は緑．オンのときだけ描き，常に鳴らす側の描き方になる
  melody: {
    white: {
      fill: '#4ade80',
      bright: '#bbf7d0',
      light: 'rgb(74 222 128 / 16%)',
      glow: 'rgb(74 222 128 / 90%)',
    },
    black: {
      fill: '#16a34a',
      bright: '#86efac',
      light: 'rgb(22 163 74 / 24%)',
      glow: 'rgb(22 163 74 / 90%)',
    },
  },
}

/** 受け持ちと鍵の種類（白鍵・黒鍵）から色を選ぶ */
function noteColorsOf(hand: Hand, isBlack: boolean): NoteColors {
  return isBlack ? HAND_COLORS[hand].black : HAND_COLORS[hand].white
}

/** 帯の落ちる領域の背景（上から下へ少し明るくして，鍵盤に近い所を目立たせる） */
const BACKGROUND_TOP_COLOR = '#0b1220'
const BACKGROUND_BOTTOM_COLOR = '#172033'
/** 黒鍵の列に付ける薄い影と，オクターブの境（C の鍵の左端）の縦線 */
const BLACK_LANE_COLOR = 'rgb(0 0 0 / 22%)'
const OCTAVE_LINE_COLOR = 'rgb(255 255 255 / 7%)'
const MEASURE_LINE_COLOR = 'rgb(255 255 255 / 28%)'
const BEAT_LINE_COLOR = 'rgb(255 255 255 / 7%)'
const MEASURE_NUMBER_COLOR = 'rgb(255 255 255 / 55%)'
/** ループの範囲の色（楽譜のループの色と同じ黄色）と，範囲の頭・終わりの線の色 */
const LOOP_FILL_COLOR = 'rgb(250 204 21 / 7%)'
const LOOP_LINE_COLOR = '#facc15'
/** ループの範囲の頭の線に添える文字 */
const LOOP_HEAD_LABEL = 'ループの頭'
const WHITE_KEY_COLOR = '#f8fafc'
const WHITE_KEY_SHADE_COLOR = '#dbe3ee'
const BLACK_KEY_COLOR = '#111827'
const KEY_BORDER_COLOR = '#64748b'
const KEY_LABEL_COLOR = '#64748b'
const ACTIVE_KEY_LABEL_COLOR = '#0b1220'
/** 鍵盤の上端の線（帯が届く所）の色と太さ（px） */
const HIT_LINE_COLOR = 'rgb(255 255 255 / 85%)'
const HIT_LINE_WIDTH_PX = 2

/** 帯の角の丸みの上限（px．細い帯では幅の半分まで） */
const BAR_RADIUS_PX = 6
/** 帯の周りの暗い縁の色と，帯の外に出る太さ（px．重なった帯の境目を見せる） */
const BAR_EDGE_COLOR = '#0b1220'
const BAR_EDGE_PX = 2
/** 帯の左端に入れる明るい筋の幅（px．立体感を出す） */
const BAR_HIGHLIGHT_WIDTH_PX = 3
const BAR_HIGHLIGHT_COLOR = 'rgb(255 255 255 / 28%)'
/** 鳴っている帯・光っている鍵のにじみの大きさ（px） */
const GLOW_BLUR_PX = 14
/** 鍵の下の角の丸み（px） */
const KEY_RADIUS_PX = 3
/** 弾く側の帯の輪郭の太さ（px） */
const PLAYER_BAR_STROKE_PX = 2
const LOOP_LINE_WIDTH_PX = 2
/** 小節番号・音名の文字の大きさ（px） */
const MEASURE_NUMBER_FONT_PX = 12
const KEY_LABEL_FONT_PX = 10
/** 小節番号を線から離す量（px） */
const MEASURE_NUMBER_OFFSET_PX = 4
/** 音名を鍵の下端から離す量（px） */
const KEY_LABEL_BOTTOM_PX = 4
/** 音名を出す，白鍵の最小の幅（px．狭すぎると読めないため出さない） */
const MIN_KEY_LABEL_WIDTH_PX = 14

/**
 * 1 枚分を描く．ctx は CSS の px で描けるよう，呼ぶ側で画素密度に合わせた変換を設定しておく
 */
export function drawPianoRoll(ctx: CanvasRenderingContext2D, frame: PianoRollFrame): void {
  const { widthPx, heightPx, keyboardTopPx } = frame
  ctx.clearRect(0, 0, widthPx, heightPx)
  const background = ctx.createLinearGradient(0, 0, 0, keyboardTopPx)
  background.addColorStop(0, BACKGROUND_TOP_COLOR)
  background.addColorStop(1, BACKGROUND_BOTTOM_COLOR)
  ctx.fillStyle = background
  ctx.fillRect(0, 0, widthPx, keyboardTopPx)

  // 帯の落ちる領域の外（鍵盤）に帯がはみ出さないよう，領域で切り抜く
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, widthPx, keyboardTopPx)
  ctx.clip()
  drawLanes(ctx, frame)
  drawLoopBounds(ctx, frame)
  drawLines(ctx, frame)
  // 隣り合う白鍵と黒鍵の帯は横に重なるので，鍵盤と同じく黒鍵を手前にする
  for (const bar of frame.bars) if (!bar.isBlack) drawBar(ctx, bar)
  for (const bar of frame.bars) if (bar.isBlack) drawBar(ctx, bar)
  drawMeasureNumbers(ctx, frame)
  ctx.restore()

  drawKeyboard(ctx, frame)
}

/** 帯 1 本．大きさは求められたとおりに描き（続く音とのすき間は除いてある），鳴っている間は明るくしてにじませる */
function drawBar(ctx: CanvasRenderingContext2D, bar: PianoRollFrame['bars'][number]): void {
  const colors = noteColorsOf(bar.hand, bar.isBlack)
  // 弾く側の輪郭の線が帯の外にはみ出して続く音とのすき間を埋めないよう，線の太さの半分だけ内側に描く
  const insetPx = bar.isAudible ? 0 : PLAYER_BAR_STROKE_PX / 2
  const top = bar.topPx + insetPx
  const width = bar.widthPx - insetPx * 2
  const height = bar.heightPx - insetPx * 2
  const radius = Math.min(BAR_RADIUS_PX, width / 2, height / 2)
  ctx.beginPath()
  ctx.roundRect(bar.leftPx + insetPx, top, width, height, radius)
  // 縁は帯の下に敷く（線の内側の半分は，この後の塗りで隠れる）
  ctx.strokeStyle = BAR_EDGE_COLOR
  ctx.lineWidth = (BAR_EDGE_PX + insetPx) * 2
  ctx.stroke()
  if (bar.isBlack) {
    // 弾く側の塗りは薄いので，後ろの白鍵の帯が透けないよう先に塗りつぶす
    ctx.fillStyle = BAR_EDGE_COLOR
    ctx.fill()
  }
  if (!bar.isAudible) {
    // 自分が弾く側は，薄い塗りと輪郭だけにして鳴る側と見分ける
    ctx.fillStyle = colors.light
    ctx.fill()
    ctx.strokeStyle = bar.isSounding ? colors.bright : colors.fill
    ctx.lineWidth = PLAYER_BAR_STROKE_PX
    ctx.stroke()
    return
  }
  if (bar.isSounding) {
    ctx.save()
    ctx.shadowColor = colors.glow
    ctx.shadowBlur = GLOW_BLUR_PX
    ctx.fillStyle = colors.bright
    ctx.fill()
    ctx.restore()
    return
  }
  ctx.fillStyle = colors.fill
  ctx.fill()
  if (bar.widthPx > BAR_HIGHLIGHT_WIDTH_PX * 3) {
    ctx.fillStyle = BAR_HIGHLIGHT_COLOR
    ctx.beginPath()
    ctx.roundRect(bar.leftPx + 2, top + 2, BAR_HIGHLIGHT_WIDTH_PX, Math.max(0, height - 4), 1.5)
    ctx.fill()
  }
}

/** 黒鍵の列に薄い影を付け，オクターブの境に縦線を引く（帯がどの鍵に落ちるかを追いやすくする） */
function drawLanes(ctx: CanvasRenderingContext2D, frame: PianoRollFrame): void {
  ctx.fillStyle = BLACK_LANE_COLOR
  for (const key of frame.keys) {
    if (key.isBlack) ctx.fillRect(key.leftPx, 0, key.widthPx, frame.keyboardTopPx)
  }
  ctx.strokeStyle = OCTAVE_LINE_COLOR
  ctx.lineWidth = 1
  ctx.beginPath()
  for (const key of frame.keys) {
    if (key.isBlack || !isCKey(key.midi)) continue
    const x = Math.round(key.leftPx) + 0.5
    ctx.moveTo(x, 0)
    ctx.lineTo(x, frame.keyboardTopPx)
  }
  ctx.stroke()
}

/** ループ中は，帯の落ちる領域全体に薄い色を付け（ループの範囲の中だけを見せているため），範囲の頭に線を引く */
function drawLoopBounds(ctx: CanvasRenderingContext2D, frame: PianoRollFrame): void {
  if (frame.loopBounds === null) return
  ctx.fillStyle = LOOP_FILL_COLOR
  ctx.fillRect(0, 0, frame.widthPx, frame.keyboardTopPx)
  ctx.strokeStyle = LOOP_LINE_COLOR
  ctx.lineWidth = LOOP_LINE_WIDTH_PX
  ctx.fillStyle = LOOP_LINE_COLOR
  ctx.font = `bold ${MEASURE_NUMBER_FONT_PX}px system-ui, sans-serif`
  ctx.textAlign = 'right'
  ctx.textBaseline = 'bottom'
  for (const line of frame.loopLines) {
    ctx.beginPath()
    ctx.moveTo(0, line.yPx)
    ctx.lineTo(frame.widthPx, line.yPx)
    ctx.stroke()
    ctx.fillText(LOOP_HEAD_LABEL, frame.widthPx - MEASURE_NUMBER_OFFSET_PX, line.yPx - 2)
  }
}

function drawLines(ctx: CanvasRenderingContext2D, frame: PianoRollFrame): void {
  ctx.lineWidth = 1
  ctx.strokeStyle = BEAT_LINE_COLOR
  ctx.beginPath()
  for (const line of frame.beatLines) {
    // 1 px の線がぼやけないよう，画素の中心に置く
    const y = Math.round(line.yPx) + 0.5
    ctx.moveTo(0, y)
    ctx.lineTo(frame.widthPx, y)
  }
  ctx.stroke()
  ctx.strokeStyle = MEASURE_LINE_COLOR
  ctx.beginPath()
  for (const line of frame.measureLines) {
    const y = Math.round(line.yPx) + 0.5
    ctx.moveTo(0, y)
    ctx.lineTo(frame.widthPx, y)
  }
  ctx.stroke()
}

function drawMeasureNumbers(ctx: CanvasRenderingContext2D, frame: PianoRollFrame): void {
  ctx.fillStyle = MEASURE_NUMBER_COLOR
  ctx.font = `${MEASURE_NUMBER_FONT_PX}px system-ui, sans-serif`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'bottom'
  for (const line of frame.measureLines) {
    if (line.number === null) continue
    ctx.fillText(String(line.number), MEASURE_NUMBER_OFFSET_PX, line.yPx - 2)
  }
}

function drawKeyboard(ctx: CanvasRenderingContext2D, frame: PianoRollFrame): void {
  ctx.lineWidth = 1
  for (const key of frame.keys) {
    const active = key.activeHand === null ? null : noteColorsOf(key.activeHand, key.isBlack)
    ctx.beginPath()
    ctx.roundRect(key.leftPx, key.topPx, key.widthPx, key.heightPx, [
      0,
      0,
      KEY_RADIUS_PX,
      KEY_RADIUS_PX,
    ])
    if (active !== null) {
      ctx.save()
      ctx.shadowColor = active.glow
      ctx.shadowBlur = GLOW_BLUR_PX
      ctx.fillStyle = active.fill
      ctx.fill()
      ctx.restore()
    } else if (key.isBlack) {
      ctx.fillStyle = BLACK_KEY_COLOR
      ctx.fill()
    } else {
      const shade = ctx.createLinearGradient(0, key.topPx, 0, key.topPx + key.heightPx)
      shade.addColorStop(0, WHITE_KEY_SHADE_COLOR)
      shade.addColorStop(0.25, WHITE_KEY_COLOR)
      shade.addColorStop(1, WHITE_KEY_COLOR)
      ctx.fillStyle = shade
      ctx.fill()
    }
    ctx.strokeStyle = KEY_BORDER_COLOR
    ctx.stroke()
    if (!key.isBlack && isCKey(key.midi) && key.widthPx >= MIN_KEY_LABEL_WIDTH_PX) {
      ctx.fillStyle = active !== null ? ACTIVE_KEY_LABEL_COLOR : KEY_LABEL_COLOR
      ctx.font = `${KEY_LABEL_FONT_PX}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'bottom'
      ctx.fillText(
        cKeyLabelOf(key.midi),
        key.leftPx + key.widthPx / 2,
        key.topPx + key.heightPx - KEY_LABEL_BOTTOM_PX,
      )
    }
  }
  ctx.strokeStyle = HIT_LINE_COLOR
  ctx.lineWidth = HIT_LINE_WIDTH_PX
  ctx.beginPath()
  ctx.moveTo(0, frame.keyboardTopPx)
  ctx.lineTo(frame.widthPx, frame.keyboardTopPx)
  ctx.stroke()
}
