// 曲ごとの設定を保存する係．設定が変わるたびに呼ばれてよく，少し待ってから最後の値だけを書く
// （テンポの −／＋ の連打等で書き込みが重ならないように）．画面を離れるときは flush で待たずに書く．
import { AppError } from '../../domain/app-error.ts'
import type { ScoreSettings } from '../../domain/score-settings.ts'
import { saveScoreSettings } from './score-library-store.ts'

/** 設定が変わってから書き込むまで待つ時間（ミリ秒）．この間にまた変われば，待ち直す */
const SAVE_DELAY_MS = 400

/** 曲ごとの設定を保存する係 */
export class ScoreSettingsSaver {
  readonly #scoreId: string
  readonly #onError: (error: AppError) => void
  /** まだ書いていない最新の設定（無ければ null） */
  #pending: ScoreSettings | null = null
  #timerId: ReturnType<typeof setTimeout> | null = null

  /**
   * @param onError 書き込みに失敗したときに呼ばれる（開いている楽譜はそのまま使える）
   */
  constructor(scoreId: string, onError: (error: AppError) => void) {
    this.#scoreId = scoreId
    this.#onError = onError
  }

  /** 設定を保存する（少し待ってから，その時点の最新の値を書く） */
  schedule(settings: ScoreSettings): void {
    this.#pending = settings
    if (this.#timerId !== null) clearTimeout(this.#timerId)
    this.#timerId = setTimeout(() => this.flush(), SAVE_DELAY_MS)
  }

  /** まだ書いていない設定があれば，すぐに書き始める（画面を離れるとき・アプリが裏に回るとき） */
  flush(): void {
    if (this.#timerId !== null) clearTimeout(this.#timerId)
    this.#timerId = null
    const settings = this.#pending
    if (settings === null) return
    this.#pending = null
    // 開いている曲の設定は，その場で書き込みの要求まで出る（pagehide の中でもページが閉じる前に書ける）．
    // 書き込みは始めた順に行われるため，前の書き込みを待たずに頼んでよい
    saveScoreSettings(this.#scoreId, settings).catch((error: unknown) => {
      console.error(error)
      // 保存の失敗は score-library-store が AppError に包むため，それ以外は記録だけにとどめる
      if (error instanceof AppError) this.#onError(error)
    })
  }
}
