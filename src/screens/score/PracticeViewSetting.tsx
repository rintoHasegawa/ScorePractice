// 練習モードの設定画面の「表示」の項目（楽譜／落ちる音符／半々から選ぶ．SPEC_01「練習モードの表示の切り替え」）．
// スタイルは設定画面の部品（PracticeSettingsDialog.css）のものを使う．
import { PRACTICE_VIEWS, PRACTICE_VIEW_LABELS } from '../../domain/practice-view.ts'
import type { PracticeView } from '../../domain/practice-view.ts'

interface PracticeViewSettingProps {
  /** 今の表示 */
  view: PracticeView
  /** 表示を選んだときに呼ばれる */
  onViewChange: (view: PracticeView) => void
}

/** 設定画面の「表示」の項目 */
function PracticeViewSetting({ view, onViewChange }: PracticeViewSettingProps) {
  return (
    <section
      className="practice-settings__item"
      aria-labelledby="practice-settings-view"
      data-testid="practice-view-setting"
      data-view={view}
    >
      <h3 id="practice-settings-view" className="practice-settings__item-title">
        表示
      </h3>
      <p className="practice-settings__note">
        楽譜・落ちる音符（鍵盤に向かって音符が落ちてくる）・上下に半分ずつ（曲ごとに覚える）
      </p>
      <div className="practice-settings__choices" role="group" aria-label="表示">
        {PRACTICE_VIEWS.map((candidate) => (
          <button
            key={candidate}
            type="button"
            className="practice-settings__choice"
            aria-pressed={candidate === view}
            aria-label={`表示 ${PRACTICE_VIEW_LABELS[candidate]}`}
            data-view={candidate}
            onClick={() => {
              if (candidate !== view) onViewChange(candidate)
            }}
          >
            {PRACTICE_VIEW_LABELS[candidate]}
          </button>
        ))}
      </div>
    </section>
  )
}

export default PracticeViewSetting
