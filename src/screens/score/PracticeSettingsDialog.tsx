// 練習モードの「その他の設定」の小さな画面（再生パネルの設定ボタンから開く）．
// 項目は上から: 表示（楽譜／落ちる音符／半々．PracticeViewSetting.tsx），基準テンポ（ステップ 8），カウントのオン・オフ（ステップ 10），楽譜の大きさ（ステップ 12），
// 落ちる音符の落ちる速さ．
import { useEffect, useEffectEvent, useRef } from 'react'
import { ROLL_FALL_SPEEDS, ROLL_FALL_SPEED_LABELS } from '../../domain/piano-roll.ts'
import type { RollFallSpeed } from '../../domain/piano-roll.ts'
import type { PracticeView } from '../../domain/practice-view.ts'
import { NOTATION_SIZES, NOTATION_SIZE_LABELS } from '../../domain/score-settings.ts'
import type { NotationSize } from '../../domain/score-settings.ts'
import { MAX_BASE_BPM, MIN_BASE_BPM, clampBaseBpm } from '../../domain/tempo.ts'
import PracticeViewSetting from './PracticeViewSetting.tsx'
import './PracticeSettingsDialog.css'

/** 基準テンポのボタンで変える量（4 分音符 / 分．値の左に下げるボタン，右に上げるボタンを並べる） */
const BASE_BPM_DOWN_STEPS = [-10, -1] as const
const BASE_BPM_UP_STEPS = [1, 10] as const

interface PracticeSettingsDialogProps {
  /** 楽譜に書かれた基準テンポ（4 分音符 / 分） */
  scoreBaseBpm: number
  /** 基準テンポの上書き．null なら楽譜のとおり */
  baseBpmOverride: number | null
  /** 基準テンポの上書きを変えたときに呼ばれる（null = 楽譜のとおりに戻す） */
  onBaseBpmOverrideChange: (baseBpmOverride: number | null) => void
  /** 再生を始める前にカウントを鳴らすか */
  isCountInEnabled: boolean
  /** カウントのオン・オフを変えたときに呼ばれる */
  onCountInChange: (isEnabled: boolean) => void
  /** 練習モードの楽譜の大きさ */
  notationSize: NotationSize
  /** 楽譜の大きさを選んだときに呼ばれる */
  onNotationSizeChange: (size: NotationSize) => void
  /** 落ちる音符の落ちる速さ */
  rollFallSpeed: RollFallSpeed
  /** 落ちる速さを選んだときに呼ばれる */
  onRollFallSpeedChange: (speed: RollFallSpeed) => void
  /** 練習モードの表示（楽譜／落ちる音符／半々）．省略なら表示の項目を出さない */
  view?: PracticeView
  /** 表示を選んだときに呼ばれる */
  onViewChange?: (view: PracticeView) => void
  /** 閉じるときに呼ばれる */
  onClose: () => void
}

/** 基準テンポのボタンの表示（例: −10，＋1） */
function stepLabelOf(step: number): string {
  return step < 0 ? `−${-step}` : `＋${step}`
}

/** 練習モードの設定画面 */
function PracticeSettingsDialog({
  scoreBaseBpm,
  baseBpmOverride,
  onBaseBpmOverrideChange,
  isCountInEnabled,
  onCountInChange,
  notationSize,
  onNotationSizeChange,
  rollFallSpeed,
  onRollFallSpeedChange,
  view,
  onViewChange,
  onClose,
}: PracticeSettingsDialogProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const baseBpm = baseBpmOverride ?? scoreBaseBpm
  const handleEscape = useEffectEvent(() => onClose())

  // 開いたら閉じるボタンに入力の焦点を移し，Esc キーで閉じられるようにする
  useEffect(() => {
    closeButtonRef.current?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') handleEscape()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  // 楽譜のテンポと同じ値にしたときも上書きとして持つ（楽譜のとおりに戻すのは「楽譜のとおりに戻す」で明示する）
  const stepButtonOf = (step: number) => (
    <button
      key={step}
      type="button"
      className="practice-settings__step-button"
      aria-label={`基準テンポを ${Math.abs(step)} ${step < 0 ? '下げる' : '上げる'}`}
      disabled={step < 0 ? baseBpm <= MIN_BASE_BPM : baseBpm >= MAX_BASE_BPM}
      onClick={() => onBaseBpmOverrideChange(clampBaseBpm(baseBpm + step))}
    >
      {stepLabelOf(step)}
    </button>
  )

  return (
    <div
      className="practice-settings__backdrop"
      onClick={(event) => {
        // 画面の外側（暗くした部分）を押したら閉じる
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="practice-settings"
        role="dialog"
        aria-modal="true"
        aria-labelledby="practice-settings-title"
        data-testid="practice-settings"
      >
        <header className="practice-settings__header">
          <h2 id="practice-settings-title" className="practice-settings__title">
            設定
          </h2>
          <button
            ref={closeButtonRef}
            type="button"
            className="practice-settings__close"
            onClick={onClose}
          >
            閉じる
          </button>
        </header>
        {view !== undefined && onViewChange !== undefined && (
          <PracticeViewSetting view={view} onViewChange={onViewChange} />
        )}
        <section
          className="practice-settings__item"
          aria-labelledby="practice-settings-base-bpm"
          data-testid="base-bpm-setting"
          data-base-bpm={baseBpm}
          data-base-bpm-override={baseBpmOverride ?? undefined}
        >
          <h3 id="practice-settings-base-bpm" className="practice-settings__item-title">
            基準テンポ
          </h3>
          <p className="practice-settings__note">
            テンポ 100% のときの速さ．楽譜に書かれたテンポは ♩= {scoreBaseBpm}
          </p>
          <div className="practice-settings__stepper">
            {BASE_BPM_DOWN_STEPS.map(stepButtonOf)}
            <output className="practice-settings__value" aria-label="基準テンポの値">
              ♩= {baseBpm}
            </output>
            {BASE_BPM_UP_STEPS.map(stepButtonOf)}
          </div>
          <div className="practice-settings__state-row">
            <span className="practice-settings__state">
              {baseBpmOverride === null ? '楽譜のとおり' : '変更済み'}
            </span>
            <button
              type="button"
              className="practice-settings__reset"
              disabled={baseBpmOverride === null}
              onClick={() => onBaseBpmOverrideChange(null)}
            >
              楽譜のとおりに戻す
            </button>
          </div>
        </section>
        <section
          className="practice-settings__item"
          aria-labelledby="practice-settings-count-in"
          data-testid="count-in-setting"
          data-count-in={isCountInEnabled}
        >
          <div className="practice-settings__switch-row">
            <div>
              <h3 id="practice-settings-count-in" className="practice-settings__item-title">
                カウント
              </h3>
              <p className="practice-settings__note">
                再生を始める前に，1 小節分のクリック音を鳴らす
              </p>
            </div>
            <button
              type="button"
              role="switch"
              className="practice-settings__switch"
              aria-checked={isCountInEnabled}
              aria-label="再生前のカウント"
              onClick={() => onCountInChange(!isCountInEnabled)}
            >
              {isCountInEnabled ? 'オン' : 'オフ'}
            </button>
          </div>
        </section>
        <section
          className="practice-settings__item"
          aria-labelledby="practice-settings-notation-size"
          data-testid="notation-size-setting"
          data-notation-size={notationSize}
        >
          <h3 id="practice-settings-notation-size" className="practice-settings__item-title">
            楽譜の大きさ
          </h3>
          <p className="practice-settings__note">練習モードで描く楽譜の大きさ（全曲で共通）</p>
          <div className="practice-settings__choices" role="group" aria-label="楽譜の大きさ">
            {NOTATION_SIZES.map((size) => (
              <button
                key={size}
                type="button"
                className="practice-settings__choice"
                aria-pressed={size === notationSize}
                aria-label={`楽譜の大きさ ${NOTATION_SIZE_LABELS[size]}`}
                data-notation-size={size}
                onClick={() => onNotationSizeChange(size)}
              >
                {NOTATION_SIZE_LABELS[size]}
              </button>
            ))}
          </div>
        </section>
        <section
          className="practice-settings__item"
          aria-labelledby="practice-settings-roll-fall-speed"
          data-testid="roll-fall-speed-setting"
          data-roll-fall-speed={rollFallSpeed}
        >
          <h3 id="practice-settings-roll-fall-speed" className="practice-settings__item-title">
            落ちる速さ
          </h3>
          <p className="practice-settings__note">
            落ちる音符の帯の落ちる速さ．速いほど帯が長く，遅いほど先まで見える（全曲で共通）
          </p>
          <div className="practice-settings__choices" role="group" aria-label="落ちる速さ">
            {ROLL_FALL_SPEEDS.map((speed) => (
              <button
                key={speed}
                type="button"
                className="practice-settings__choice"
                aria-pressed={speed === rollFallSpeed}
                aria-label={`落ちる速さ ${ROLL_FALL_SPEED_LABELS[speed]}`}
                data-roll-fall-speed={speed}
                onClick={() => onRollFallSpeedChange(speed)}
              >
                {ROLL_FALL_SPEED_LABELS[speed]}
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}

export default PracticeSettingsDialog
