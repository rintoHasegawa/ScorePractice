// 装飾音の置き方の計算．本来の音の直前に短く鳴らす（拍の前に食い込む．SPEC_01「奏法の再生」）．

/** 装飾音 1 つ（同時に鳴らすまとまり 1 つ）の長さの目安（拍数） */
export const GRACE_NOTE_BEATS = 0.125

/** 装飾音の強さ（本来の音に対する割合） */
export const GRACE_VELOCITY = 0.85

/** 前に置く場所が足りないとき，目安の長さのどこまで詰めてよいか（割合）．これより詰まるなら拍の頭から鳴らす */
const MIN_COMPRESS_RATIO = 0.5

/** 装飾音の置き方 */
export interface GracePlacement {
  /** 装飾音（同時に鳴らすまとまり）ごとの鳴り始める位置（拍数．楽譜の順） */
  times: number[]
  /** 装飾音 1 つの長さ（拍数） */
  durationBeats: number
  /** 本来の音を遅らせる拍数．拍の前に置けたときは 0 */
  mainDelayBeats: number
}

/**
 * 本来の音の前に続く装飾音の置き方を決める．
 * - 本来の音の直前に，目安の長さ（GRACE_NOTE_BEATS）ずつ順に並べる
 * - 置ける場所（earliestTime から本来の音まで）が足りなければ，目安の半分まで詰める
 * - それでも足りない（小節・曲の頭の音，直前に同じ手の音がある等）ときは，本来の音の頭から順に鳴らし，
 *   本来の音をその分だけ遅らせる．本来の音が短いときは，本来の音の長さを (装飾音の数 + 1) 等分した長さにする
 * @param count 装飾音（同時に鳴らすまとまり）の数（1 以上）
 * @param mainTime 本来の音の鳴り始める位置（拍数）
 * @param earliestTime 装飾音を置いてよい最も前の位置（拍数．小節の頭と，同じ手の直前の音の鳴り始めの遅い方）
 * @param mainDurationBeats 本来の音の長さ（拍数．同じ位置の音が複数あれば最も短いもの）．本来の音が無ければ null
 */
export function placeGraceNotes(
  count: number,
  mainTime: number,
  earliestTime: number,
  mainDurationBeats: number | null,
): GracePlacement {
  if (!Number.isInteger(count) || count < 1) throw new Error(`装飾音の数が不正です: ${count}`)
  const room = mainTime - earliestTime
  const wanted = count * GRACE_NOTE_BEATS
  if (room >= wanted * MIN_COMPRESS_RATIO) {
    const durationBeats = Math.min(GRACE_NOTE_BEATS, room / count)
    return {
      times: Array.from(
        { length: count },
        (_, index) => mainTime - (count - index) * durationBeats,
      ),
      durationBeats,
      mainDelayBeats: 0,
    }
  }
  const durationBeats =
    mainDurationBeats !== null && mainDurationBeats < (count + 1) * GRACE_NOTE_BEATS
      ? mainDurationBeats / (count + 1)
      : GRACE_NOTE_BEATS
  return {
    times: Array.from({ length: count }, (_, index) => mainTime + index * durationBeats),
    durationBeats,
    mainDelayBeats: count * durationBeats,
  }
}
