// 曲ごとの設定（SPEC_02「保存」の ScoreSettings）とアプリ全体の設定（カウント・楽譜の大きさ・落ちる速さ）の形と既定値，
// 保存されていた値の検査と，今の楽譜に合わない値を既定値に直す計算（SPEC_01「曲ごとに覚えておく設定」）．
import type { LoopRange } from './loop-range.ts'
import { DEFAULT_ROLL_FALL_SPEED, parseRollFallSpeed } from './piano-roll.ts'
import type { RollFallSpeed } from './piano-roll.ts'
import {
  DEFAULT_IS_COUNT_IN_ENABLED,
  DEFAULT_PRACTICE_SETTINGS,
  HAND_SELECTIONS,
} from './practice-settings.ts'
import type { HandSelection, PracticeSettings } from './practice-settings.ts'
import type { PlaybackScore } from './playback-score.ts'
import { parsePracticeView } from './practice-view.ts'
import type { ScoreMode } from './score-file.ts'
import {
  MAX_BASE_BPM,
  MAX_TEMPO_RATE,
  MIN_BASE_BPM,
  MIN_TEMPO_RATE,
  clampBaseBpm,
  normalizeTempoRate,
} from './tempo.ts'

/** 最初のページの番号（ページ番号は 1 始まり） */
export const FIRST_PDF_PAGE = 1

/**
 * 曲ごとに保存する設定（SPEC_02「保存」）．再生の設定（PracticeSettings）に，
 * 最後に使ったモードと，見るだけモードで最後に見ていたページを足したもの
 */
export interface ScoreSettings extends PracticeSettings {
  lastMode: ScoreMode
  /** 見るだけモードで最後に見ていたページ（1 始まり） */
  lastPdfPage: number
}

/** 曲ごとの設定の既定値（練習モード・1 ページ目・再生の設定は DEFAULT_PRACTICE_SETTINGS） */
export const DEFAULT_SCORE_SETTINGS: ScoreSettings = {
  ...DEFAULT_PRACTICE_SETTINGS,
  lastMode: 'practice',
  lastPdfPage: FIRST_PDF_PAGE,
}

/** 練習モードの楽譜の大きさ（SPEC_01「楽譜の表示」） */
export type NotationSize = 'small' | 'medium' | 'large'

/** 楽譜の大きさの並び順（設定画面に並べる順） */
export const NOTATION_SIZES: readonly NotationSize[] = ['small', 'medium', 'large']

/** 楽譜の大きさごとの倍率（OSMD の Zoom．中 = 1 が標準） */
export const NOTATION_SCALES: Readonly<Record<NotationSize, number>> = {
  small: 0.8,
  medium: 1,
  large: 1.25,
}

/** 楽譜の大きさの表示名 */
export const NOTATION_SIZE_LABELS: Readonly<Record<NotationSize, string>> = {
  small: '小',
  medium: '中',
  large: '大',
}

/** アプリ全体の設定（SPEC_02「保存」の appSettings） */
export interface AppSettings {
  /** 再生を始める前にカウントを鳴らすか */
  isCountInEnabled: boolean
  /** 練習モードの楽譜の大きさ */
  notationSize: NotationSize
  /** 落ちる音符の落ちる速さ（向きや端末の大きさに合わせて選ぶため，曲ごとにしない） */
  rollFallSpeed: RollFallSpeed
}

/** アプリ全体の設定の既定値（カウントあり・楽譜の大きさは中・落ちる速さは標準） */
export const DEFAULT_APP_SETTINGS: AppSettings = {
  isCountInEnabled: DEFAULT_IS_COUNT_IN_ENABLED,
  notationSize: 'medium',
  rollFallSpeed: DEFAULT_ROLL_FALL_SPEED,
}

/** 値が（配列でない）オブジェクトか */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 値が 0 以上の整数か */
function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function normalizeMode(value: unknown): ScoreMode {
  return value === 'view' || value === 'practice' ? value : DEFAULT_SCORE_SETTINGS.lastMode
}

function normalizePage(value: unknown): number {
  return isNonNegativeInteger(value) && value >= FIRST_PDF_PAGE
    ? value
    : DEFAULT_SCORE_SETTINGS.lastPdfPage
}

/** テンポの割合．範囲（50%〜100%）の外や数でない値は既定値（100%）にし，範囲内なら 5% の刻みにそろえる */
function normalizeRate(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_SCORE_SETTINGS.tempoRate
  if (value < MIN_TEMPO_RATE || value > MAX_TEMPO_RATE) return DEFAULT_SCORE_SETTINGS.tempoRate
  return normalizeTempoRate(value)
}

/** 基準テンポの上書き．範囲（♩= 20〜300）の外や数でない値は既定値（楽譜のとおり = null）にする */
function normalizeBaseBpmOverride(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  if (value < MIN_BASE_BPM || value > MAX_BASE_BPM) return null
  return clampBaseBpm(value)
}

function normalizeHands(value: unknown): HandSelection {
  const found = HAND_SELECTIONS.find((selection) => selection === value)
  return found ?? DEFAULT_SCORE_SETTINGS.hands
}

function normalizeMetronome(value: unknown): boolean {
  return typeof value === 'boolean' ? value : DEFAULT_SCORE_SETTINGS.metronome
}

/** コードを鳴らすか．真偽値でなければ省略する（省略はオフ．後から足した項目のため，保存済みのデータには無いことがある） */
function normalizedChordsOf(value: unknown): Pick<PracticeSettings, 'chords'> {
  return typeof value === 'boolean' ? { chords: value } : {}
}

/** メロディを鳴らすか．真偽値でなければ省略する（省略はオン．後から足した項目のため，保存済みのデータには無いことがある） */
function normalizedMelodyOf(value: unknown): Pick<PracticeSettings, 'melody'> {
  return typeof value === 'boolean' ? { melody: value } : {}
}

/** ループの範囲．形が違う・開始が終了より後のものはループなし（null）にする */
function normalizeLoop(value: unknown): LoopRange | null {
  if (!isObject(value)) return null
  const { start, end } = value
  if (!isNonNegativeInteger(start) || !isNonNegativeInteger(end) || start > end) return null
  return { start, end }
}

/**
 * 保存されていた曲ごとの設定を検査し，足りない・形の違う・範囲外の項目を既定値に直す．
 * 楽譜の中身に依存する検査（ページ数・小節数）は，楽譜を読み込んだ後に fitPdfPage・fitLoopToScore で行う
 * @param value 保存されていた値（形が分からないもの）
 */
export function normalizeScoreSettings(value: unknown): ScoreSettings {
  const source = isObject(value) ? value : {}
  return {
    lastMode: normalizeMode(source.lastMode),
    lastPdfPage: normalizePage(source.lastPdfPage),
    tempoRate: normalizeRate(source.tempoRate),
    baseBpmOverride: normalizeBaseBpmOverride(source.baseBpmOverride),
    hands: normalizeHands(source.hands),
    metronome: normalizeMetronome(source.metronome),
    ...normalizedChordsOf(source.chords),
    ...normalizedMelodyOf(source.melody),
    loop: normalizeLoop(source.loop),
    // 表示は，保存されていない・知らない値なら省略する（省略 = 既定値の楽譜）
    ...viewEntryOf(source.view),
  }
}

/** 保存されていた表示が知っている値なら { view } を，そうでなければ空のオブジェクトを返す */
function viewEntryOf(value: unknown): Pick<ScoreSettings, 'view'> {
  const view = parsePracticeView(value)
  return view === null ? {} : { view }
}

/**
 * 保存されていたアプリ全体の設定を検査し，形の違う値を既定値に直す．
 * @param source 設定名ごとの保存されていた値（保存されていなければ undefined）
 */
export function normalizeAppSettings(
  source: Readonly<Record<keyof AppSettings, unknown>>,
): AppSettings {
  const size = NOTATION_SIZES.find((candidate) => candidate === source.notationSize)
  return {
    isCountInEnabled:
      typeof source.isCountInEnabled === 'boolean'
        ? source.isCountInEnabled
        : DEFAULT_APP_SETTINGS.isCountInEnabled,
    notationSize: size ?? DEFAULT_APP_SETTINGS.notationSize,
    rollFallSpeed: parseRollFallSpeed(source.rollFallSpeed),
  }
}

/** 曲ごとの設定のうち，練習モードの再生の設定だけを取り出す */
export function practiceSettingsOf(settings: ScoreSettings): PracticeSettings {
  return {
    hands: settings.hands,
    tempoRate: settings.tempoRate,
    baseBpmOverride: settings.baseBpmOverride,
    metronome: settings.metronome,
    ...(settings.chords === undefined ? {} : { chords: settings.chords }),
    ...(settings.melody === undefined ? {} : { melody: settings.melody }),
    loop: settings.loop,
    ...(settings.view === undefined ? {} : { view: settings.view }),
  }
}

/** 楽譜上の小節の数（再生用データに現れる，楽譜上の小節の通し番号の最大 + 1） */
export function sourceMeasureCountOf(score: PlaybackScore): number {
  let count = 0
  for (const measure of score.measures) count = Math.max(count, measure.sourceIndex + 1)
  return count
}

/**
 * 保存されていたループの範囲を，今の楽譜に合わせる．範囲の終わりが楽譜の小節数を超えていたら，
 * ループなし（null）にする（MusicXML の中身が変わった等で，小節の番号が合わなくなったもの）
 */
export function fitLoopToScore(loop: LoopRange | null, score: PlaybackScore): LoopRange | null {
  if (loop === null) return null
  return loop.end < sourceMeasureCountOf(score) ? loop : null
}

/**
 * 保存されていたページ番号を，今の PDF に合わせる．1〜ページ数の範囲の外（整数でない値を含む）なら，
 * 既定値（1 ページ目）にする
 * @param pageCount PDF のページ数（1 以上）
 */
export function fitPdfPage(pageNumber: number, pageCount: number): number {
  if (!Number.isInteger(pageCount) || pageCount < FIRST_PDF_PAGE) {
    throw new Error(`pageCount は 1 以上の整数にしてください: ${pageCount}`)
  }
  if (!Number.isInteger(pageNumber) || pageNumber < FIRST_PDF_PAGE || pageNumber > pageCount) {
    return FIRST_PDF_PAGE
  }
  return pageNumber
}
