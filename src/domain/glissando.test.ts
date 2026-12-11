import { describe, expect, test } from 'vitest'
import {
  GLISSANDO_ACCELERATION,
  GLISSANDO_FADE_FIRST_VELOCITY,
  GLISSANDO_FADE_LAST_VELOCITY,
  GLISSANDO_FADE_SUSTAIN_NOTES,
  GLISSANDO_FADE_TAIL_MAX_RATIO,
  GLISSANDO_FADE_TAIL_SEC,
  GLISSANDO_FIRST_VELOCITY,
  GLISSANDO_KEY_SEC,
  GLISSANDO_LAST_VELOCITY,
  GLISSANDO_MAX_GLIDE_RATIO,
  GLISSANDO_MAX_GLIDE_SEC,
  GLISSANDO_MIN_GLIDE_SEC,
  GLISSANDO_MIN_NOTE_SEC,
  GLISSANDO_RING_SEC,
  GLISSANDO_VELOCITY_JITTER,
  glideDurationSec,
  glideIntervalRatios,
  parsePitchName,
  pitchToMidi,
  planGlissando,
  thinEvenly,
  whiteKeysBetween,
} from './glissando.ts'
import type { GlissandoPlan, GlissandoSpec } from './glissando.ts'

// グリッサンド（SPEC_01「奏法の再生」）の計算を確かめる．
// - 始まりの音を伸ばし，終わりの直前に途中の白鍵を素早く滑らせる
// - 行き先のあるもの: 途中の最後の音から終わりの音までも同じ流れの間隔で，終わりの音の頭にちょうどつながる．
//   始まりの音と途中の音を滑らせ終える位置の 0.12 秒後まで鳴らす．強さは 0.3 から 0.55 へ（±12%）
// - 宙で終わる下行: 始まりの音の長さの終わりより 0.1 秒（2 割まで）前に滑らせ終え，強さは 0.5 から 0.15 へ．
//   後の 4 音目が鳴り始めるまでで離す
// - 滑らせる時間: 0.022 秒 × 鍵の数を 0.2〜0.7 秒に収め，使える時間の 9 割以下にする
// - 一番短い間隔が 0.01 秒より短くなるときだけ，等間隔に間引く

/** 1 分の秒数 */
const SECONDS_PER_MINUTE = 60

/** ♩= 120 の 1 拍の秒数 */
const SEC_PER_BEAT_120 = 0.5

/** 白鍵の音名（0 = C … 11 = B） */
const WHITE_KEYS = new Set([0, 2, 4, 5, 7, 9, 11])

/** グリッサンドの指定を作る（♩= 120．C4 から C5 へ，4 拍目の頭の終わりの音につながる） */
function spec(overrides: Partial<GlissandoSpec> = {}): GlissandoSpec {
  return {
    startTime: 0,
    startMidi: 60,
    endMidi: 72,
    endTime: 4,
    isEndIncluded: false,
    bpm: 120,
    ...overrides,
  }
}

/** 鳴らし方を作る（滑らせる幅が無いときはテストを失敗させる） */
function plan(overrides: Partial<GlissandoSpec> = {}): GlissandoPlan {
  const result = planGlissando(spec(overrides))
  if (result === null) throw new Error('グリッサンドの鳴らし方がありません')
  return result
}

/** 隣り合う音の頭の間隔（拍数） */
function gapsOf(times: readonly number[]): number[] {
  return times.slice(1).map((time, i) => time - (times[i] ?? 0))
}

describe('parsePitchName', () => {
  test.each([
    ['C4', 60],
    ['G3', 55],
    ['Bb6', 94],
    ['F#5', 78],
    ['C##4', 62],
    ['Cx4', 62],
    ['Dbb4', 60],
    ['C-1', 0],
  ])('%s は MIDI %s になる（中央のド = C4）', (name, midi) => {
    expect(parsePitchName(name)).toBe(midi)
  })

  test('前後の空白は無視する', () => {
    expect(parsePitchName(' G3 ')).toBe(55)
  })

  test.each(['H3', 'c4', 'G', '', 'G3.5', 'G#b3', 'gliss-end:G3'])(
    '読めない書き方（%s）は null',
    (name) => {
      expect(parsePitchName(name)).toBeNull()
    },
  )
})

describe('pitchToMidi', () => {
  test('C4 は 60（中央のド）', () => {
    expect(pitchToMidi('C', 0, 4)).toBe(60)
  })

  test('A4 は 69', () => {
    expect(pitchToMidi('A', 0, 4)).toBe(69)
  })

  test('E♭4 は 63', () => {
    expect(pitchToMidi('E', -1, 4)).toBe(63)
  })

  test('B♯3 は C4 と同じ 60', () => {
    expect(pitchToMidi('B', 1, 3)).toBe(60)
  })

  test('微分音の alter は最も近い半音に丸める', () => {
    expect(pitchToMidi('C', 0.25, 4)).toBe(60)
  })

  test.each([
    ['知らない音名', 'H', 0, 4],
    ['小文字の音名', 'c', 0, 4],
    ['整数でないオクターブ', 'C', 0, 4.5],
    ['NaN の alter', 'C', Number.NaN, 4],
    ['無限大の alter', 'C', Number.POSITIVE_INFINITY, 4],
  ])('%s は null', (_label, step, alter, octave) => {
    expect(pitchToMidi(step, alter, octave)).toBeNull()
  })
})

describe('whiteKeysBetween', () => {
  test('上行では，両端を含まない間の白鍵を下から順に並べる（C4 → G4: D・E・F）', () => {
    expect(whiteKeysBetween(60, 67)).toEqual([62, 64, 65])
  })

  test('下行では，上から順に並べる（G4 → C4: F・E・D）', () => {
    expect(whiteKeysBetween(67, 60)).toEqual([65, 64, 62])
  })

  test('始まりと終わりが黒鍵でも，間の白鍵を並べる（C♯4 → F♯4: D・E・F）', () => {
    expect(whiteKeysBetween(61, 66)).toEqual([62, 64, 65])
  })

  test('間に黒鍵しか無ければ空（C4 → D4）', () => {
    expect(whiteKeysBetween(60, 62)).toEqual([])
  })

  test('隣り合う白鍵（E4 → F4）では空', () => {
    expect(whiteKeysBetween(64, 65)).toEqual([])
  })

  test('同じ高さでは空', () => {
    expect(whiteKeysBetween(60, 60)).toEqual([])
  })

  test('並ぶのはすべて白鍵', () => {
    expect(whiteKeysBetween(21, 108).every((midi) => WHITE_KEYS.has(midi % 12))).toBe(true)
  })

  test.each([
    [60.5, 67],
    [60, Number.NaN],
  ])('整数でない高さ（%s・%s）はエラーになる', (from, to) => {
    expect(() => whiteKeysBetween(from, to)).toThrow(Error)
  })
})

describe('thinEvenly', () => {
  const items = Array.from({ length: 10 }, (_, i) => i)

  test('数が上限以下なら，そのままの並びになる', () => {
    expect(thinEvenly(items, 10)).toEqual(items)
  })

  test('そのままのときも，元の並びとは別の配列を返す', () => {
    expect(thinEvenly(items, 20)).not.toBe(items)
  })

  test('上限が 0 なら空になる', () => {
    expect(thinEvenly(items, 0)).toEqual([])
  })

  test('上限が負なら空になる', () => {
    expect(thinEvenly(items, -1)).toEqual([])
  })

  test('間引くと，上限の数だけを，順を保って重なりなく選ぶ', () => {
    const picked = thinEvenly(items, 4)
    expect(picked).toHaveLength(4)
    expect(picked).toEqual([...new Set(picked)].sort((a, b) => a - b))
  })

  test('間引くとき，両端に寄らずに等間隔に選ぶ', () => {
    expect(thinEvenly(items, 1)).toEqual([5])
  })
})

describe('glideDurationSec', () => {
  test('鍵が少なければ下限の 0.2 秒になる', () => {
    expect(glideDurationSec(3, 10)).toBe(GLISSANDO_MIN_GLIDE_SEC)
  })

  test('間の数なら，0.022 秒 × 鍵の数になる', () => {
    expect(glideDurationSec(20, 10)).toBeCloseTo(20 * GLISSANDO_KEY_SEC)
  })

  test('鍵が多ければ上限の 0.7 秒になる', () => {
    expect(glideDurationSec(100, 10)).toBe(GLISSANDO_MAX_GLIDE_SEC)
  })

  test('使える時間が短ければ，その 9 割になる（下限より短くてもよい）', () => {
    expect(glideDurationSec(3, 0.1)).toBeCloseTo(0.1 * GLISSANDO_MAX_GLIDE_RATIO)
  })
})

describe('glideIntervalRatios', () => {
  test('音が 1 つなら [1]', () => {
    expect(glideIntervalRatios(1)).toEqual([1])
  })

  test('合計は 1 になる', () => {
    expect(glideIntervalRatios(7).reduce((a, b) => a + b, 0)).toBeCloseTo(1)
  })

  test('最初の間隔は平均の 1.15 倍，最後は 0.85 倍になる', () => {
    const ratios = glideIntervalRatios(5)
    expect([ratios[0], ratios[4]]).toEqual([
      expect.closeTo((1 + GLISSANDO_ACCELERATION) / 5),
      expect.closeTo((1 - GLISSANDO_ACCELERATION) / 5),
    ])
  })

  test('後ろほど詰まる', () => {
    const ratios = glideIntervalRatios(6)
    expect(gapsOf(ratios).every((gap) => gap < 0)).toBe(true)
  })
})

describe('planGlissando', () => {
  describe('滑らせる幅が無いとき', () => {
    test('終わりが始まりと同じ位置なら null', () => {
      expect(planGlissando(spec({ endTime: 0 }))).toBeNull()
    })

    test('終わりが始まりより前なら null', () => {
      expect(planGlissando(spec({ endTime: -1 }))).toBeNull()
    })

    test('終わりの高さが始まりと同じなら null', () => {
      expect(planGlissando(spec({ endMidi: 60 }))).toBeNull()
    })

    test('間に白鍵が無ければ途中の音は無く，始まりの音は終わりまで伸ばす', () => {
      expect(planGlissando(spec({ endMidi: 62 }))).toEqual({ startDuration: 4, glide: [] })
    })
  })

  test.each([0, -120, Number.NaN])('テンポが %s ならエラーになる', (bpm) => {
    expect(() => planGlissando(spec({ bpm }))).toThrow(Error)
  })

  describe('終わりの音があるもの（C4 → C5 の上行）', () => {
    test('途中の白鍵をすべて下から順に鳴らし，終わりの音そのものは鳴らさない', () => {
      expect(plan().glide.map((n) => n.midi)).toEqual([62, 64, 65, 67, 69, 71])
    })

    test('滑らせる時間（0.2 秒）の間に並べ，最後の間隔の終わりが終わりの音の頭にちょうどつながる', () => {
      // 6 鍵 × 0.022 秒は下限の 0.2 秒より短い．0.2 秒 = 0.4 拍なので，最初の音は 4 − 0.4 拍
      const glideBeats = GLISSANDO_MIN_GLIDE_SEC / SEC_PER_BEAT_120
      const { glide } = plan()
      expect(glide[0]?.time).toBeCloseTo(4 - glideBeats)
    })

    test('途中の音はすべて始まりより後，終わりの音の頭より前で鳴り始め，位置の順に並ぶ', () => {
      const times = plan().glide.map((n) => n.time)
      expect(times.every((time) => time > 0 && time < 4)).toBe(true)
      expect(gapsOf(times).every((gap) => gap > 0)).toBe(true)
    })

    test('最後の途中の音から終わりの音までの間隔も，途中の音どうしの間隔と同じくらいになる', () => {
      const times = plan().glide.map((n) => n.time)
      const gaps = gapsOf(times)
      const lastGap = 4 - (times[times.length - 1] ?? 0)
      const average = gaps.reduce((a, b) => a + b, 0) / gaps.length
      expect(lastGap).toBeGreaterThan(average * 0.5)
      expect(lastGap).toBeLessThan(average * 1.5)
    })

    test('途中の音と始まりの音は，終わりの音の頭の 0.12 秒後まで鳴らし続ける', () => {
      const ringEnd = 4 + GLISSANDO_RING_SEC / SEC_PER_BEAT_120
      const result = plan()
      expect(result.startDuration).toBeCloseTo(ringEnd)
      expect(result.glide.every((n) => Math.abs(n.time + n.duration - ringEnd) < 1e-9)).toBe(true)
    })

    test('強さは 0.3 前後から 0.55 前後へ強くなり（±12%），終わりの音より必ず弱い', () => {
      const velocities = plan().glide.map((n) => n.velocity)
      const first = velocities[0] ?? 0
      const last = velocities[velocities.length - 1] ?? 0
      const jitter = GLISSANDO_VELOCITY_JITTER
      expect(first).toBeGreaterThanOrEqual(GLISSANDO_FIRST_VELOCITY * (1 - jitter))
      expect(first).toBeLessThanOrEqual(GLISSANDO_FIRST_VELOCITY * (1 + jitter))
      expect(last).toBeGreaterThanOrEqual(GLISSANDO_LAST_VELOCITY * (1 - jitter))
      expect(last).toBeLessThanOrEqual(GLISSANDO_LAST_VELOCITY * (1 + jitter))
      expect(velocities.every((v) => v > 0 && v < 1)).toBe(true)
    })

    test('同じ指定からは，毎回同じ鳴らし方になる', () => {
      expect(plan()).toEqual(plan())
    })

    test('位置が違うと，揺らぎも変わる', () => {
      const a = plan().glide.map((n) => n.time)
      const b = plan({ startTime: 8, endTime: 12 }).glide.map((n) => n.time - 8)
      expect(a).not.toEqual(b)
    })
  })

  test('終わりの音がある下行（C5 → C4）では，途中の白鍵を上から順に鳴らす', () => {
    expect(plan({ startMidi: 72, endMidi: 60 }).glide.map((n) => n.midi)).toEqual([
      71, 69, 67, 65, 64, 62,
    ])
  })

  test('終わりの音がある下行は消えていく形にせず，終わりの音の頭まで滑らせる', () => {
    const { glide } = plan({ startMidi: 72, endMidi: 60 })
    const last = glide[glide.length - 1]
    expect(last === undefined ? null : last.time + last.duration).toBeCloseTo(
      4 + GLISSANDO_RING_SEC / SEC_PER_BEAT_120,
    )
  })

  describe('宙で終わる上行（C4 → C5，終わりの高さも鳴らす）', () => {
    const floating = { endMidi: 72, endTime: 2, isEndIncluded: true }

    test('終わりの高さの音も最後に鳴らす', () => {
      const midis = plan(floating).glide.map((n) => n.midi)
      expect(midis).toEqual([62, 64, 65, 67, 69, 71, 72])
    })

    test('始まりの音の長さの終わりに滑らせ終える', () => {
      const glideBeats = GLISSANDO_MIN_GLIDE_SEC / SEC_PER_BEAT_120
      expect(plan(floating).glide[0]?.time).toBeCloseTo(2 - glideBeats)
    })
  })

  describe('宙で終わる下行（C5 → C4，消えていく）', () => {
    const fading = { startMidi: 72, endMidi: 60, endTime: 2, isEndIncluded: true }

    test('途中の白鍵と終わりの高さを，上から順に鳴らす', () => {
      expect(plan(fading).glide.map((n) => n.midi)).toEqual([71, 69, 67, 65, 64, 62, 60])
    })

    test('始まりの音の長さの終わりより 0.1 秒前に滑らせ終える', () => {
      // 0.1 秒（0.2 拍）前に滑らせ終える．滑らせる時間は 0.2 秒（0.4 拍）
      const tail = GLISSANDO_FADE_TAIL_SEC / SEC_PER_BEAT_120
      const glideBeats = GLISSANDO_MIN_GLIDE_SEC / SEC_PER_BEAT_120
      expect(plan(fading).glide[0]?.time).toBeCloseTo(2 - tail - glideBeats)
    })

    test('音が短いときは，滑らせ終えてからの余白を音の長さの 2 割までにする', () => {
      // ♩= 120 の 0.5 拍（0.25 秒）では，0.1 秒（0.2 拍）より音の長さの 2 割（0.1 拍）が短い
      const result = plan({ ...fading, endTime: 0.5 })
      const tail = 0.5 * GLISSANDO_FADE_TAIL_MAX_RATIO
      const releases = result.glide.map((n) => n.time + n.duration)
      expect(Math.max(...releases)).toBeCloseTo(0.5 - tail)
    })

    test('どの音も，滑らせ終える位置より後には伸ばさない', () => {
      const arrival = 2 - GLISSANDO_FADE_TAIL_SEC / SEC_PER_BEAT_120
      const result = plan(fading)
      expect(result.glide.every((n) => n.time + n.duration <= arrival + 1e-9)).toBe(true)
      expect(result.startDuration).toBeLessThanOrEqual(arrival + 1e-9)
    })

    test('各音は，後の 4 音目が鳴り始めるまでで離す', () => {
      const { glide } = plan(fading)
      const first = glide[0]
      const fourthLater = glide[GLISSANDO_FADE_SUSTAIN_NOTES]
      expect(first === undefined ? null : first.time + first.duration).toBeCloseTo(
        fourthLater?.time ?? Number.NaN,
      )
    })

    test('始まりの音は，滑らせ始めてから 4 音目が鳴り始めるまでで離す', () => {
      const { glide, startDuration } = plan(fading)
      expect(startDuration).toBeCloseTo(glide[GLISSANDO_FADE_SUSTAIN_NOTES - 1]?.time ?? Number.NaN)
    })

    test('強さは 0.5 前後から 0.15 前後へだんだん弱くなる', () => {
      const velocities = plan(fading).glide.map((n) => n.velocity)
      const first = velocities[0] ?? 0
      const last = velocities[velocities.length - 1] ?? 0
      const jitter = GLISSANDO_VELOCITY_JITTER
      expect(first).toBeGreaterThanOrEqual(GLISSANDO_FADE_FIRST_VELOCITY * (1 - jitter))
      expect(first).toBeLessThanOrEqual(GLISSANDO_FADE_FIRST_VELOCITY * (1 + jitter))
      expect(last).toBeGreaterThanOrEqual(GLISSANDO_FADE_LAST_VELOCITY * (1 - jitter))
      expect(last).toBeLessThanOrEqual(GLISSANDO_FADE_LAST_VELOCITY * (1 + jitter))
    })
  })

  describe('間引き', () => {
    test('使える時間に対して鍵が多すぎるときだけ，途中の白鍵を間引く', () => {
      // A0 → C8 の 50 鍵を 0.25 秒（♩= 120 の 0.5 拍）で滑らせる
      const wide = plan({ startMidi: 21, endMidi: 108, endTime: 0.5 })
      const all = whiteKeysBetween(21, 108)
      expect(wide.glide.length).toBeLessThan(all.length)
      expect(wide.glide.map((n) => n.midi).every((midi) => all.includes(midi))).toBe(true)
    })

    test('間引いても，揺らぎを付ける前の一番短い間隔は 0.01 秒を下回らない数にする', () => {
      const bpm = 120
      const windowSec = 0.5 * SEC_PER_BEAT_120
      const glideSec = glideDurationSec(50, windowSec)
      const maxCount = Math.floor(
        (glideSec * (1 - GLISSANDO_ACCELERATION)) / GLISSANDO_MIN_NOTE_SEC,
      )
      const wide = plan({ startMidi: 21, endMidi: 108, endTime: 0.5, bpm })
      expect(wide.glide.length).toBeLessThanOrEqual(maxCount)
    })

    test('間引いた音も，滑らせる向きの順に並ぶ', () => {
      const midis = plan({ startMidi: 21, endMidi: 108, endTime: 0.5 }).glide.map((n) => n.midi)
      expect(gapsOf(midis).every((gap) => gap > 0)).toBe(true)
    })

    test('ふつうの速さでは，2 オクターブの白鍵をすべて鳴らす（鍵を飛ばさない）', () => {
      const result = plan({ startMidi: 48, endMidi: 72, endTime: 4 })
      expect(result.glide.map((n) => n.midi)).toEqual(whiteKeysBetween(48, 72))
    })
  })

  test('滑らせる時間は，楽譜のテンポで見積もる（テンポが半分なら拍数も半分）', () => {
    const at120 = plan({ endTime: 8 }).glide[0]?.time ?? 0
    const at60 = plan({ endTime: 8, bpm: 60 }).glide[0]?.time ?? 0
    const glideSec = GLISSANDO_MIN_GLIDE_SEC
    expect([8 - at120, 8 - at60]).toEqual([
      expect.closeTo((glideSec * 120) / SECONDS_PER_MINUTE),
      expect.closeTo((glideSec * 60) / SECONDS_PER_MINUTE),
    ])
  })
})
