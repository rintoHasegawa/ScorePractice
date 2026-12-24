import { describe, expect, test } from 'vitest'
import {
  GLISSANDO_ACCELERATION,
  GLISSANDO_FADE_FIRST_VELOCITY,
  GLISSANDO_FADE_LAST_VELOCITY,
  GLISSANDO_FADE_SUSTAIN_NOTES,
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
  staffStepOf,
  staffStepOfPitchName,
  thinEvenly,
  whiteKeysBetween,
} from './glissando.ts'
import type { GlissandoPlan, GlissandoSpec } from './glissando.ts'

// グリッサンド（SPEC_01「奏法の再生」）の計算を確かめる．
// - 行き先のあるもの: 始まりの音を伸ばし，終わりの直前に途中の白鍵を素早く滑らせる．途中の最後の音から終わりの音までも
//   同じ流れの間隔で，終わりの音の頭にちょうどつながる．始まりの音と途中の音を滑らせ終える位置の 0.12 秒後まで鳴らす
//   （終わりの音の前に休符があれば，滑らせ終える位置で離す）．強さは 0.3 から 0.55 へ（±12%）
// - 宙で終わるもの（上行・下行とも）: 始まりの音を打ったらすぐ滑らせ始め，最後の間隔の終わりで終わりの高さの音を鳴らす．
//   終わりの高さの音は始まりの音の長さの終わりまで鳴らす
//   - 上行: 始まりの音と途中の音を，滑らせ終える位置の 0.12 秒後（始まりの音の長さの終わりまでに限る）まで重ねる
//   - 下行: 強さは 0.5 から 0.15 へ．始まりの音と途中の音は後の 4 音目が鳴り始めるまでで離す
// - 滑らせる時間: 0.022 秒 × 鍵の数を 0.2〜0.7 秒に収め，使える時間の 9 割以下にする
//   （使える時間は，行き先のあるものは終わりの音の頭まで，宙で終わるものは始まりの音の長さ）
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

describe('staffStepOf', () => {
  test('中央のド（C4）は 28，D4 は 29，C5 は 35（1 段上がるごとに 1 増える）', () => {
    expect([staffStepOf('C', 4), staffStepOf('D', 4), staffStepOf('C', 5)]).toEqual([28, 29, 35])
  })

  test('B3 と C4 は隣り合う 1 段（オクターブの境目）', () => {
    expect((staffStepOf('C', 4) ?? 0) - (staffStepOf('B', 3) ?? 0)).toBe(1)
  })

  test('E と F，B と C の間も 1 段（白鍵の数え方）', () => {
    expect((staffStepOf('F', 4) ?? 0) - (staffStepOf('E', 4) ?? 0)).toBe(1)
  })

  test('1 オクターブは 7 段', () => {
    expect((staffStepOf('G', 5) ?? 0) - (staffStepOf('G', 4) ?? 0)).toBe(7)
  })

  test('C0 は 0，C-1 は負の段になる', () => {
    expect([staffStepOf('C', 0), staffStepOf('C', -1)]).toEqual([0, -7])
  })

  test.each([
    ['知らない音名', 'H', 4],
    ['小文字の音名', 'c', 4],
    ['空の音名', '', 4],
    ['2 文字の音名', 'CD', 4],
    ['整数でないオクターブ', 'C', 4.5],
    ['NaN のオクターブ', 'C', Number.NaN],
  ])('%s は null', (_label, step, octave) => {
    expect(staffStepOf(step, octave)).toBeNull()
  })
})

describe('staffStepOfPitchName', () => {
  test.each([
    ['C4', 28],
    ['G3', 25],
    ['E7', 51],
    ['D6', 43],
  ])('%s は %s 段', (name, step) => {
    expect(staffStepOfPitchName(name)).toBe(step)
  })

  test.each([
    ['Bb6', 'B6'],
    ['F#5', 'F5'],
    ['Cx4', 'C4'],
    ['Dbb4', 'D4'],
  ])('変化記号は位置を変えない（%s は %s と同じ段）', (name, natural) => {
    expect(staffStepOfPitchName(name)).toBe(staffStepOfPitchName(natural))
  })

  test('B#3 は C4 と同じ高さで鳴るが，段は B3 の位置（C4 の 1 段下）', () => {
    expect(staffStepOfPitchName('B#3')).toBe(27)
  })

  test('前後の空白は無視する', () => {
    expect(staffStepOfPitchName(' G3 ')).toBe(25)
  })

  test('staffStepOf と同じ値になる', () => {
    expect(staffStepOfPitchName('A2')).toBe(staffStepOf('A', 2))
  })

  test.each(['H3', 'c4', 'G', '', 'G3.5', 'G#b3', 'gliss-end:G3'])(
    '読めない書き方（%s）は null',
    (name) => {
      expect(staffStepOfPitchName(name)).toBeNull()
    },
  )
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

    test('終わりの音の前に休符があるときは，途中の音も始まりの音も，滑らせ終える位置で離す', () => {
      const result = plan({ isRestAfter: true })
      expect(result.startDuration).toBeCloseTo(4)
      expect(result.glide.map((n) => n.time + n.duration)).toEqual(
        Array.from({ length: 6 }, () => expect.closeTo(4)),
      )
    })

    test('終わりの音の前に休符があっても，途中の音の高さと頭の位置は変わらない', () => {
      const onsets = (result: GlissandoPlan) => result.glide.map((n) => [n.midi, n.time])
      expect(onsets(plan({ isRestAfter: true }))).toEqual(onsets(plan()))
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
    // 始まりの音は 2 拍（1 秒）．7 鍵 × 0.022 秒は下限より短いため，滑らせる時間は 0.2 秒（0.4 拍）
    const floating = { endMidi: 72, endTime: 2, isEndIncluded: true }
    const glideBeats = GLISSANDO_MIN_GLIDE_SEC / SEC_PER_BEAT_120

    test('終わりの高さの音も最後に鳴らす', () => {
      const midis = plan(floating).glide.map((n) => n.midi)
      expect(midis).toEqual([62, 64, 65, 67, 69, 71, 72])
    })

    test('打ったらすぐ滑らせ始め，最初の途中の音は始まりの音の頭から 1 つ分の間隔の後に鳴る', () => {
      const { glide } = plan(floating)
      const average = glideBeats / glide.length
      const first = glide[0]?.time ?? Number.NaN
      expect(first).toBeGreaterThan(0)
      expect(first).toBeGreaterThan(average * 0.5)
      expect(first).toBeLessThan(average * 1.5)
    })

    test('終わりの高さの音は，始まりの音の頭から滑らせる時間（0.2 秒）の後に鳴る', () => {
      const { glide } = plan(floating)
      expect(glide[glide.length - 1]?.time).toBeCloseTo(glideBeats)
    })

    test('途中の音は位置の順に並び，すべて始まりより後，滑らせ終える位置までに鳴る', () => {
      const times = plan(floating).glide.map((n) => n.time)
      expect(times.every((time) => time > 0 && time <= glideBeats + 1e-9)).toBe(true)
      expect(gapsOf(times).every((gap) => gap > 0)).toBe(true)
    })

    test('始まりの音の位置がずれても，始まりの音の頭から滑らせ始める', () => {
      const { glide } = plan({ ...floating, startTime: 8, endTime: 10 })
      expect(glide[glide.length - 1]?.time).toBeCloseTo(8 + glideBeats)
    })

    test('終わりの高さの音は，始まりの音の長さの終わりまで鳴らす', () => {
      const { glide } = plan(floating)
      const last = glide[glide.length - 1]
      expect(last === undefined ? null : last.time + last.duration).toBeCloseTo(2)
    })

    test('始まりの音と途中の音は，滑らせ終える位置の 0.12 秒後まで重ねて鳴らす', () => {
      const ringEnd = glideBeats + GLISSANDO_RING_SEC / SEC_PER_BEAT_120
      const result = plan(floating)
      expect(result.startDuration).toBeCloseTo(ringEnd)
      const middles = result.glide.slice(0, -1)
      expect(middles.every((n) => Math.abs(n.time + n.duration - ringEnd) < 1e-9)).toBe(true)
    })

    test('音が短いときは，重ねる音も始まりの音の長さの終わりまでで離す', () => {
      // ♩= 120 の 0.2 拍（0.1 秒）では，滑らせ終えて 0.12 秒後は音の長さの終わりを超える
      const result = plan({ ...floating, endTime: 0.2 })
      expect(result.startDuration).toBeCloseTo(0.2)
      expect(result.glide.every((n) => n.time + n.duration <= 0.2 + 1e-9)).toBe(true)
    })

    test('音が短いときは，滑らせる時間を始まりの音の長さの 9 割にする（終わりの高さの音を聞かせる間を 1 割残す）', () => {
      // 0.2 拍（0.1 秒）の 9 割 = 0.18 拍
      const { glide } = plan({ ...floating, endTime: 0.2 })
      expect(glide[glide.length - 1]?.time).toBeCloseTo(0.2 * GLISSANDO_MAX_GLIDE_RATIO)
    })

    test('鍵が多いときの滑らせる時間は，0.022 秒 × 鍵の数（終わりの高さも数える）になる', () => {
      // C2 → C6 の途中の白鍵 27 個 + 終わりの高さ = 28 鍵 × 0.022 秒 = 0.616 秒 = 1.232 拍
      const { glide } = plan({ startMidi: 36, endMidi: 84, endTime: 4, isEndIncluded: true })
      expect(glide[glide.length - 1]?.time).toBeCloseTo((28 * GLISSANDO_KEY_SEC) / SEC_PER_BEAT_120)
    })
  })

  describe('宙で終わる下行（C5 → C4，消えていく）', () => {
    const fading = { startMidi: 72, endMidi: 60, endTime: 2, isEndIncluded: true }
    const glideBeats = GLISSANDO_MIN_GLIDE_SEC / SEC_PER_BEAT_120

    test('途中の白鍵と終わりの高さを，上から順に鳴らす', () => {
      expect(plan(fading).glide.map((n) => n.midi)).toEqual([71, 69, 67, 65, 64, 62, 60])
    })

    test('打ったらすぐ滑らせ始め，最初の途中の音は始まりの音の頭から 1 つ分の間隔の後に鳴る', () => {
      const { glide } = plan(fading)
      const average = glideBeats / glide.length
      const first = glide[0]?.time ?? Number.NaN
      expect(first).toBeGreaterThan(average * 0.5)
      expect(first).toBeLessThan(average * 1.5)
    })

    test('終わりの高さの音は，始まりの音の頭から滑らせる時間（0.2 秒）の後に鳴る', () => {
      const { glide } = plan(fading)
      expect(glide[glide.length - 1]?.time).toBeCloseTo(glideBeats)
    })

    test('終わりの高さの音は，始まりの音の長さの終わりまで鳴らす', () => {
      const { glide } = plan(fading)
      const last = glide[glide.length - 1]
      expect(last === undefined ? null : last.time + last.duration).toBeCloseTo(2)
    })

    test('始まりの音と途中の音は，滑らせ終える位置より後には伸ばさない', () => {
      const result = plan(fading)
      const middles = result.glide.slice(0, -1)
      expect(middles.every((n) => n.time + n.duration <= glideBeats + 1e-9)).toBe(true)
      expect(result.startDuration).toBeLessThanOrEqual(glideBeats + 1e-9)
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

    test('音が短いときは，滑らせる時間を始まりの音の長さの 9 割にする', () => {
      const { glide } = plan({ ...fading, endTime: 0.2 })
      expect(glide[glide.length - 1]?.time).toBeCloseTo(0.2 * GLISSANDO_MAX_GLIDE_RATIO)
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
