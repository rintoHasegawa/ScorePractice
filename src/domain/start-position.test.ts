import { describe, expect, test } from 'vitest'
import { stepIndexOfSourceMeasure } from './start-position.ts'
import type { CursorStep, MeasureInfo, PlaybackScore } from './playback-score.ts'

// 再生を始める位置の計算（SPEC_01「再生を始める位置」）を確かめる．
// タップされた楽譜上の小節（sourceIndex）を，その小節の頭にあたる再生位置（steps の添字）に直す．
// 繰り返し記号で同じ小節を 2 度以上通る曲では，最初に通る位置にする．

/** 4/4 拍子の小節を作る */
function measure(sourceIndex: number, startTime: number, duration = 4): MeasureInfo {
  return { sourceIndex, startTime, duration, beatsPerMeasure: 4, beatUnit: 4 }
}

/** カーソルの止まる位置を作る */
function step(time: number, measureIndex: number): CursorStep {
  return { time, measureIndex }
}

/**
 * 再生順の小節（楽譜上の番号の並び）から，各小節に 2 拍おきの止まる位置を 2 つずつ持つ再生用データを作る．
 * 小節 i（再生順）の止まる位置は steps[2i]・steps[2i + 1]．
 */
function scoreOfOrder(sourceOrder: number[]): PlaybackScore {
  const measures = sourceOrder.map((sourceIndex, i) => measure(sourceIndex, i * 4))
  const steps = measures.flatMap((m, i) => [step(m.startTime, i), step(m.startTime + 2, i)])
  return { notes: [], steps, measures, tempos: [{ time: 0, bpm: 120 }] }
}

describe('stepIndexOfSourceMeasure', () => {
  test('最初の小節は，先頭の再生位置になる', () => {
    expect(stepIndexOfSourceMeasure(scoreOfOrder([0, 1, 2, 3]), 0)).toBe(0)
  })

  test('途中の小節は，その小節の最初の止まる位置になる', () => {
    expect(stepIndexOfSourceMeasure(scoreOfOrder([0, 1, 2, 3]), 2)).toBe(4)
  })

  test('最後の小節は，その小節の最初の止まる位置になる', () => {
    expect(stepIndexOfSourceMeasure(scoreOfOrder([0, 1, 2, 3]), 3)).toBe(6)
  })

  test('戻った位置の小節の頭にあたる拍は，その小節の頭の拍と同じになる', () => {
    const score = scoreOfOrder([0, 1, 2, 3])
    const stepIndex = stepIndexOfSourceMeasure(score, 2)
    expect(score.steps[stepIndex ?? -1]?.time).toBeCloseTo(score.measures[2]?.startTime ?? NaN)
  })

  test('繰り返しで 2 度通る小節は，最初に通る位置になる', () => {
    // 再生順 0,1,2,3,1,2,4,5（1 番かっこ・2 番かっこ付きの繰り返し）
    const score = scoreOfOrder([0, 1, 2, 3, 1, 2, 4, 5])
    expect(stepIndexOfSourceMeasure(score, 1)).toBe(2)
    expect(stepIndexOfSourceMeasure(score, 2)).toBe(4)
  })

  test('繰り返しの後にしか通らない小節（2 番かっこ）は，その位置になる', () => {
    const score = scoreOfOrder([0, 1, 2, 3, 1, 2, 4, 5])
    // 再生順で 7 番目（添字 6）の小節
    expect(stepIndexOfSourceMeasure(score, 4)).toBe(12)
  })

  test('止まる位置が無い小節は，その後で最初に止まる位置になる', () => {
    const measures = [measure(0, 0), measure(1, 4), measure(2, 8)]
    // 小節 1 には止まる位置が無い
    const steps = [step(0, 0), step(2, 0), step(8, 2), step(10, 2)]
    const score: PlaybackScore = { notes: [], steps, measures, tempos: [{ time: 0, bpm: 120 }] }
    expect(stepIndexOfSourceMeasure(score, 1)).toBe(2)
  })

  test('最後の小節に止まる位置が無いと，見つからない（null）', () => {
    const measures = [measure(0, 0), measure(1, 4)]
    const steps = [step(0, 0), step(2, 0)]
    const score: PlaybackScore = { notes: [], steps, measures, tempos: [{ time: 0, bpm: 120 }] }
    expect(stepIndexOfSourceMeasure(score, 1)).toBeNull()
  })

  test('楽譜に無い小節の番号では，見つからない（null）', () => {
    const score = scoreOfOrder([0, 1, 2, 3])
    expect(stepIndexOfSourceMeasure(score, 4)).toBeNull()
    expect(stepIndexOfSourceMeasure(score, -1)).toBeNull()
  })

  test('弱起（最初の小節が短い曲）でも，2 小節目はその頭の位置になる', () => {
    const measures = [measure(0, 0, 1), measure(1, 1), measure(2, 5)]
    const steps = [step(0, 0), step(1, 1), step(3, 1), step(5, 2)]
    const score: PlaybackScore = { notes: [], steps, measures, tempos: [{ time: 0, bpm: 120 }] }
    expect(stepIndexOfSourceMeasure(score, 1)).toBe(1)
    expect(stepIndexOfSourceMeasure(score, 0)).toBe(0)
  })
})
