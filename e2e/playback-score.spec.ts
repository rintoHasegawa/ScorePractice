import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { NoteEvent, PlaybackScore } from '../src/domain/playback-score.ts'
import { extractPlaybackScore } from './helpers/notation.ts'

// MusicXML から取り出した再生用データ（SPEC_02「再生用データ」，SPEC_01「繰り返し記号」「テンポ」）を確かめる．
// 楽譜は src/test-fixtures/ の自作のもの（scripts/generate-test-musicxml.py で生成）を使う．
// 期待値は楽譜の中身と SPEC_02 の決まり（拍数は 4 分音符 = 1，midi は C4 = 60，上の段 = 右手）から求めた．

/** 音の高さ（MIDI ノート番号） */
const MIDI = {
  C2: 36,
  F2: 41,
  G2: 43,
  C3: 48,
  E3: 52,
  F3: 53,
  G3: 55,
  C4: 60,
  D4: 62,
  E4: 64,
  F4: 65,
  G4: 67,
  A4: 69,
  B4: 71,
  C5: 72,
  D5: 74,
  E5: 76,
  F5: 77,
  G5: 79,
  A5: 81,
  C6: 84,
} as const

/** 比べるときに丸める桁（拍数の小数の誤差を無視する．toBeCloseTo の既定の桁より細かい） */
const ROUND_DIGITS = 6

/** 拍数の小数の誤差を丸める */
function round(value: number): number {
  const factor = 10 ** ROUND_DIGITS
  return Math.round(value * factor) / factor
}

/** 音を [時刻, 長さ, 高さ] にして，時刻・高さの順に並べる（同じ時刻の音の並び順は仕様で決まっていないため） */
function notesOf(score: PlaybackScore, hand: NoteEvent['hand']): [number, number, number][] {
  return score.notes
    .filter((note) => note.hand === hand)
    .map((note): [number, number, number] => [round(note.time), round(note.duration), note.midi])
    .sort((a, b) => a[0] - b[0] || a[2] - b[2])
}

/** 小節を [sourceIndex, 頭の位置, 長さ, 拍子の分子, 拍子の分母] にする */
function measuresOf(score: PlaybackScore): [number, number, number, number, number][] {
  return score.measures.map((m) => [
    m.sourceIndex,
    round(m.startTime),
    round(m.duration),
    m.beatsPerMeasure,
    m.beatUnit,
  ])
}

/** カーソルの止まる位置を [時刻, 小節の添字] にする */
function stepsOf(score: PlaybackScore): [number, number][] {
  return score.steps.map((s) => [round(s.time), s.measureIndex])
}

/** テンポを [時刻, bpm] にする */
function temposOf(score: PlaybackScore): [number, number][] {
  return score.tempos.map((t) => [round(t.time), round(t.bpm)])
}

/** 4/4 拍子の小節を，sourceIndex の並びから作る（頭の位置は 4 拍ずつ） */
function fourFourMeasures(order: number[]): [number, number, number, number, number][] {
  return order.map((sourceIndex, index) => [sourceIndex, index * 4, 4, 4, 4])
}

/** アプリを開き，テスト用の楽譜から再生用データを取り出す */
async function load(page: Page, fileName: string): Promise<PlaybackScore> {
  await page.goto('./')
  return extractPlaybackScore(page, fileName)
}

/** 再生用データ全体に成り立つはずのこと（再生順に並ぶ等）を確かめる */
function expectConsistent(score: PlaybackScore): void {
  // 小節は隙間なく並ぶ
  score.measures.forEach((m, index) => {
    const previous = score.measures[index - 1]
    const expectedStart = previous === undefined ? 0 : previous.startTime + previous.duration
    expect(m.startTime, `小節 ${index} の頭の位置`).toBeCloseTo(expectedStart)
  })
  // 音は鳴り始める位置の順に並ぶ
  score.notes.forEach((note, index) => {
    const previous = score.notes[index - 1]
    if (previous !== undefined) {
      expect(note.time, `音 ${index} の時刻`).toBeGreaterThanOrEqual(previous.time - 1e-6)
    }
    expect(note.duration, `音 ${index} の長さ`).toBeGreaterThan(0)
  })
  // カーソルの止まる位置は時刻の昇順で，属する小節の範囲に入る
  score.steps.forEach((step, index) => {
    const previous = score.steps[index - 1]
    if (previous !== undefined) {
      expect(step.time, `カーソル ${index} の時刻`).toBeGreaterThan(previous.time)
    }
    const measure = score.measures[step.measureIndex]
    expect(measure, `カーソル ${index} の小節`).toBeDefined()
    if (measure === undefined) return
    expect(step.time).toBeGreaterThanOrEqual(measure.startTime - 1e-6)
    expect(step.time).toBeLessThan(measure.startTime + measure.duration - 1e-6)
  })
  // テンポの先頭は必ず曲頭
  expect(score.tempos[0]?.time).toBe(0)
}

test.describe('基本の 2 段譜（basic-two-hands.musicxml）', () => {
  test('4/4 拍子の 4 小節が，楽譜の順に 4 拍ずつ並ぶ', async ({ page }) => {
    const score = await load(page, 'basic-two-hands.musicxml')
    expect(measuresOf(score)).toEqual(fourFourMeasures([0, 1, 2, 3]))
  })

  test('上の段の音が右手として，時刻・長さ・高さどおりに入る', async ({ page }) => {
    const score = await load(page, 'basic-two-hands.musicxml')
    expect(notesOf(score, 'right')).toEqual([
      [0, 1, MIDI.C4],
      [1, 1, MIDI.D4],
      [2, 1, MIDI.E4],
      [3, 1, MIDI.F4],
      [4, 2, MIDI.G4],
      [6, 2, MIDI.E4],
      [8, 1, MIDI.F4],
      [9, 1, MIDI.A4],
      [10, 1, MIDI.G4],
      [11, 1, MIDI.F4],
      [12, 4, MIDI.C4],
    ])
  })

  test('下の段の音が左手として，時刻・長さ・高さどおりに入る', async ({ page }) => {
    const score = await load(page, 'basic-two-hands.musicxml')
    expect(notesOf(score, 'left')).toEqual([
      [0, 2, MIDI.C3],
      [2, 2, MIDI.G3],
      [4, 2, MIDI.E3],
      [6, 2, MIDI.C3],
      [8, 4, MIDI.F3],
      [12, 4, MIDI.C3],
    ])
  })

  test('カーソルは，どちらかの手に音がある時点ごとに止まる', async ({ page }) => {
    const score = await load(page, 'basic-two-hands.musicxml')
    expect(stepsOf(score)).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 1],
      [6, 1],
      [8, 2],
      [9, 2],
      [10, 2],
      [11, 2],
      [12, 3],
    ])
  })

  test('楽譜に書かれたテンポ（♩=100）が曲頭のテンポになる', async ({ page }) => {
    const score = await load(page, 'basic-two-hands.musicxml')
    expect(temposOf(score)).toEqual([[0, 100]])
  })
})

test.describe('圧縮形式（basic-two-hands.mxl）', () => {
  test('.mxl から取り出した再生用データは，同じ内容の .musicxml と同じになる', async ({ page }) => {
    const fromMxl = await load(page, 'basic-two-hands.mxl')
    const fromMusicXml = await extractPlaybackScore(page, 'basic-two-hands.musicxml')
    expect(fromMxl).toEqual(fromMusicXml)
  })
})

test.describe('リピート記号と 1 番かっこ・2 番かっこ（repeat-with-volta.musicxml）', () => {
  test('繰り返しを展開した順（1 番かっこの後に繰り返しの頭へ戻り，2 回目は 2 番かっこへ進む）に小節が並ぶ', async ({
    page,
  }) => {
    const score = await load(page, 'repeat-with-volta.musicxml')
    expect(measuresOf(score)).toEqual(fourFourMeasures([0, 1, 2, 3, 1, 2, 4, 5]))
  })

  test('2 度通る小節の音は，2 回とも再生順の時刻に入る', async ({ page }) => {
    const score = await load(page, 'repeat-with-volta.musicxml')
    expect(notesOf(score, 'right')).toEqual([
      [0, 4, MIDI.C4],
      [4, 2, MIDI.D4],
      [6, 2, MIDI.E4],
      [8, 4, MIDI.F4],
      [12, 4, MIDI.G4],
      [16, 2, MIDI.D4],
      [18, 2, MIDI.E4],
      [20, 4, MIDI.F4],
      [24, 4, MIDI.C5],
      [28, 4, MIDI.C4],
    ])
  })

  test('左手の音も繰り返しを展開した順に入る', async ({ page }) => {
    const score = await load(page, 'repeat-with-volta.musicxml')
    expect(notesOf(score, 'left')).toEqual([
      [0, 4, MIDI.C3],
      [4, 4, MIDI.G2],
      [8, 4, MIDI.F2],
      [12, 4, MIDI.G2],
      [16, 4, MIDI.G2],
      [20, 4, MIDI.F2],
      [24, 4, MIDI.C3],
      [28, 4, MIDI.C3],
    ])
  })

  test('カーソルの止まる位置は，2 度目に通る小節では再生順の小節の添字を持つ', async ({ page }) => {
    const score = await load(page, 'repeat-with-volta.musicxml')
    expect(stepsOf(score)).toEqual([
      [0, 0],
      [4, 1],
      [6, 1],
      [8, 2],
      [12, 3],
      [16, 4],
      [18, 4],
      [20, 5],
      [24, 6],
      [28, 7],
    ])
  })

  test('テンポは曲頭の ♩=120 だけになる', async ({ page }) => {
    const score = await load(page, 'repeat-with-volta.musicxml')
    expect(temposOf(score)).toEqual([[0, 120]])
  })
})

test.describe('弱起（pickup.musicxml）', () => {
  test('最初の小節は 1 拍だけの 3/4 拍子の小節になり，以降の小節は 1 拍目から 3 拍ずつ並ぶ', async ({
    page,
  }) => {
    const score = await load(page, 'pickup.musicxml')
    expect(measuresOf(score)).toEqual([
      [0, 0, 1, 3, 4],
      [1, 1, 3, 3, 4],
      [2, 4, 3, 3, 4],
      [3, 7, 3, 3, 4],
    ])
  })

  test('弱起の音は曲頭に入り，次の小節の音は 1 拍の後から始まる', async ({ page }) => {
    const score = await load(page, 'pickup.musicxml')
    expect(notesOf(score, 'right')).toEqual([
      [0, 1, MIDI.G4],
      [1, 3, MIDI.C5],
      [4, 1, MIDI.E5],
      [5, 1, MIDI.D5],
      [6, 1, MIDI.C5],
      [7, 3, MIDI.C5],
    ])
  })

  test('弱起の小節で休符だけの左手は，次の小節から音が入る', async ({ page }) => {
    const score = await load(page, 'pickup.musicxml')
    expect(notesOf(score, 'left')).toEqual([
      [1, 3, MIDI.C3],
      [4, 3, MIDI.G2],
      [7, 3, MIDI.C3],
    ])
  })

  test('カーソルは弱起の位置から止まる', async ({ page }) => {
    const score = await load(page, 'pickup.musicxml')
    expect(stepsOf(score)).toEqual([
      [0, 0],
      [1, 1],
      [4, 2],
      [5, 2],
      [6, 2],
      [7, 3],
    ])
  })

  test('楽譜に書かれたテンポ（♩=90）が曲頭のテンポになる', async ({ page }) => {
    const score = await load(page, 'pickup.musicxml')
    expect(temposOf(score)).toEqual([[0, 90]])
  })
})

test.describe('タイ（ties.musicxml）', () => {
  test('右手のタイ（小節内・和音の一部）は，つながった長さの 1 つの音になる', async ({ page }) => {
    const score = await load(page, 'ties.musicxml')
    expect(notesOf(score, 'right')).toEqual([
      [0, 3, MIDI.C4],
      [3, 1, MIDI.E4],
      [4, 4, MIDI.E4],
      [4, 6, MIDI.G4],
      [8, 2, MIDI.C5],
      [10, 2, MIDI.D5],
      [12, 4, MIDI.C4],
    ])
  })

  test('左手の小節をまたぐタイは，つながった長さの 1 つの音になる', async ({ page }) => {
    const score = await load(page, 'ties.musicxml')
    expect(notesOf(score, 'left')).toEqual([
      [0, 6, MIDI.C3],
      [6, 2, MIDI.G2],
      [8, 8, MIDI.C3],
    ])
  })

  test('タイの先の音の位置でも，カーソルは止まる', async ({ page }) => {
    const score = await load(page, 'ties.musicxml')
    expect(stepsOf(score)).toEqual([
      [0, 0],
      [2, 0],
      [3, 0],
      [4, 1],
      [6, 1],
      [8, 2],
      [10, 2],
      [12, 3],
    ])
  })
})

test.describe('拍子とテンポの変化（time-and-tempo-change.musicxml）', () => {
  test('小節ごとの長さと拍子が，4/4 → 3/4 → 6/8 の変化どおりになる', async ({ page }) => {
    const score = await load(page, 'time-and-tempo-change.musicxml')
    expect(measuresOf(score)).toEqual([
      [0, 0, 4, 4, 4],
      [1, 4, 4, 4, 4],
      [2, 8, 3, 3, 4],
      [3, 11, 3, 6, 8],
      [4, 14, 3, 6, 8],
    ])
  })

  test('6/8 拍子の付点 4 分音符は 1.5 拍の長さで入る', async ({ page }) => {
    const score = await load(page, 'time-and-tempo-change.musicxml')
    expect(notesOf(score, 'right')).toEqual([
      [0, 1, MIDI.C4],
      [1, 1, MIDI.D4],
      [2, 1, MIDI.E4],
      [3, 1, MIDI.F4],
      [4, 2, MIDI.G4],
      [6, 2, MIDI.A4],
      [8, 3, MIDI.B4],
      [11, 1.5, MIDI.C5],
      [12.5, 1.5, MIDI.G4],
      [14, 3, MIDI.C5],
    ])
  })

  test('左手の音は各小節の頭に，その小節の長さで入る', async ({ page }) => {
    const score = await load(page, 'time-and-tempo-change.musicxml')
    expect(notesOf(score, 'left')).toEqual([
      [0, 4, MIDI.C3],
      [4, 4, MIDI.C3],
      [8, 3, MIDI.G2],
      [11, 3, MIDI.C3],
      [14, 3, MIDI.C3],
    ])
  })

  test('途中のテンポの変化（小節の途中・小節の頭）が，その位置の時刻で入る', async ({ page }) => {
    const score = await load(page, 'time-and-tempo-change.musicxml')
    expect(temposOf(score)).toEqual([
      [0, 120],
      [6, 100],
      [8, 80],
      [14, 60],
    ])
  })

  test('カーソルの止まる位置が，拍子の変化をまたいで正しい時刻と小節になる', async ({ page }) => {
    const score = await load(page, 'time-and-tempo-change.musicxml')
    expect(stepsOf(score)).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 1],
      [6, 1],
      [8, 2],
      [11, 3],
      [12.5, 3],
      [14, 4],
    ])
  })
})

test.describe('速度標語と数字が同じ位置にある楽譜（tempo-words-and-number.musicxml）', () => {
  test('再生用の <sound tempo> が無ければ，書かれた数字を 4 分音符あたりに直したテンポになる（繰り返しの 2 回目も同じ）', async ({
    page,
  }) => {
    const score = await load(page, 'tempo-words-and-number.musicxml')
    expect(temposOf(score).filter(([time]) => time < 24)).toEqual([
      [0, 132],
      [4, 60],
      [8, 99],
      [12, 60],
      [16, 99],
      [22, 54],
    ])
  })

  test('同じ位置の標語に <sound tempo> があれば，数字よりそのテンポを使う', async ({ page }) => {
    const score = await load(page, 'tempo-words-and-number.musicxml')
    expect(temposOf(score).filter(([time]) => time >= 24)).toEqual([[24, 170]])
  })
})

// 1 小節目は ♩=145，2 小節目の 3 拍目に Adagio，3 小節目に a tempo，4 小節目に Tempo I，5 小節目に Adagio，6 小節目に Tempo primo
test.describe('曲の途中に数字の無い速度標語がある楽譜（tempo-words-only.musicxml）', () => {
  test('Adagio の位置（小節の途中）から ♩=70 になり，続く a tempo でも 70 のまま変わらない', async ({
    page,
  }) => {
    const score = await load(page, 'tempo-words-only.musicxml')
    expect(temposOf(score).filter(([time]) => time < 12)).toEqual([
      [0, 145],
      [6, 70],
    ])
  })

  test('標語の後の Tempo I・Tempo primo で，曲頭の ♩=145 に戻る', async ({ page }) => {
    const score = await load(page, 'tempo-words-only.musicxml')
    expect(temposOf(score).filter(([time]) => time >= 12)).toEqual([
      [12, 145],
      [16, 70],
      [20, 145],
    ])
  })
})

test.describe('テンポの書かれていない楽譜（no-tempo.musicxml）', () => {
  test('テンポは曲頭の ♩=120 だけになる', async ({ page }) => {
    const score = await load(page, 'no-tempo.musicxml')
    expect(temposOf(score)).toEqual([[0, 120]])
  })

  test('音は楽譜どおりに入る', async ({ page }) => {
    const score = await load(page, 'no-tempo.musicxml')
    expect({ right: notesOf(score, 'right'), left: notesOf(score, 'left') }).toEqual({
      right: [
        [0, 2, MIDI.C4],
        [2, 2, MIDI.D4],
        [4, 4, MIDI.E4],
      ],
      left: [
        [0, 4, MIDI.C3],
        [4, 4, MIDI.G2],
      ],
    })
  })

  test('カーソルは 3 か所に止まる', async ({ page }) => {
    const score = await load(page, 'no-tempo.musicxml')
    expect(stepsOf(score)).toEqual([
      [0, 0],
      [2, 0],
      [4, 1],
    ])
  })
})

test.describe('テンポが 0 と書かれたトレモロの楽譜（tempo-zero-tremolo.musicxml）', () => {
  test('書かれたテンポ 0 は書かれていないものとして扱い，テンポは曲頭の ♩=120 だけになる', async ({
    page,
  }) => {
    const score = await load(page, 'tempo-zero-tremolo.musicxml')
    expect(temposOf(score)).toEqual([[0, 120]])
  })

  test('トレモロの音は，すべて有限の時刻と正の長さで入る', async ({ page }) => {
    const score = await load(page, 'tempo-zero-tremolo.musicxml')
    expect({
      hasNotes: score.notes.length > 0,
      allValid: score.notes.every(
        (n) => Number.isFinite(n.time) && Number.isFinite(n.duration) && n.duration > 0,
      ),
    }).toEqual({ hasNotes: true, allValid: true })
  })

  test('♩=120 で 2 拍のオクターブ（C5・C6）のトレモロは，8 分で C5 と C6 を交互に 4 打する', async ({
    page,
  }) => {
    const score = await load(page, 'tempo-zero-tremolo.musicxml')
    expect(
      score.notes
        .filter((n) => n.time < 2 - 1e-6)
        .sort((a, b) => a.time - b.time)
        .map((n) => n.midi),
    ).toEqual([MIDI.C5, MIDI.C6, MIDI.C5, MIDI.C6])
  })
})

test.describe('1 段だけの楽譜（single-staff.musicxml）', () => {
  test('すべての音が右手になる', async ({ page }) => {
    const score = await load(page, 'single-staff.musicxml')
    expect(score.notes.every((note) => note.hand === 'right')).toBe(true)
  })

  test('音は楽譜どおりに 8 つ入る', async ({ page }) => {
    const score = await load(page, 'single-staff.musicxml')
    expect(notesOf(score, 'right')).toEqual([
      [0, 1, MIDI.E4],
      [1, 1, MIDI.E4],
      [2, 1, MIDI.F4],
      [3, 1, MIDI.G4],
      [4, 1, MIDI.G4],
      [5, 1, MIDI.F4],
      [6, 1, MIDI.E4],
      [7, 1, MIDI.D4],
    ])
  })

  test('カーソルは各音の位置に止まる', async ({ page }) => {
    const score = await load(page, 'single-staff.musicxml')
    expect(stepsOf(score)).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
    ])
  })
})

test.describe('休符と和音（rests-and-chords.musicxml）', () => {
  test('和音の音はすべて同じ時刻に入り，休符は音にならない（右手）', async ({ page }) => {
    const score = await load(page, 'rests-and-chords.musicxml')
    expect(notesOf(score, 'right')).toEqual([
      [0, 2, MIDI.C4],
      [0, 2, MIDI.E4],
      [0, 2, MIDI.G4],
      [12, 1, MIDI.E4],
      [13, 1, MIDI.G4],
      [14, 2, MIDI.C5],
    ])
  })

  test('和音の音はすべて同じ時刻に入り，休符は音にならない（左手）', async ({ page }) => {
    const score = await load(page, 'rests-and-chords.musicxml')
    expect(notesOf(score, 'left')).toEqual([
      [4, 2, MIDI.C3],
      [4, 2, MIDI.G3],
      [12, 4, MIDI.C3],
      [12, 4, MIDI.G3],
    ])
  })

  test('休符だけの位置・両手とも休符の小節でもカーソルは止まる', async ({ page }) => {
    const score = await load(page, 'rests-and-chords.musicxml')
    expect(stepsOf(score)).toEqual([
      [0, 0],
      [2, 0],
      [4, 1],
      [6, 1],
      [8, 2],
      [12, 3],
      [13, 3],
      [14, 3],
    ])
  })

  test('両手とも休符の小節も，再生順の小節として 4 拍の長さで入る', async ({ page }) => {
    const score = await load(page, 'rests-and-chords.musicxml')
    expect(measuresOf(score)).toEqual(fourFourMeasures([0, 1, 2, 3]))
  })
})

// D.C.・D.S.・コーダに従うかは SPEC_01「未決事項」で，ステップ 4 の調査結果を聞いて決める．
// ここでは「従う場合の正しい順」（楽典上の意味）を期待値とし，OSMD から取り出せるかを確かめる．
test.describe('D.C. al Fine（da-capo-al-fine.musicxml）', () => {
  test('終わりまで進んだ後に曲頭へ戻り，Fine の小節で終わる', async ({ page }) => {
    const score = await load(page, 'da-capo-al-fine.musicxml')
    expect(measuresOf(score)).toEqual(fourFourMeasures([0, 1, 2, 3, 0, 1]))
  })

  test('戻った後の音も再生順の時刻に入る', async ({ page }) => {
    const score = await load(page, 'da-capo-al-fine.musicxml')
    expect({ right: notesOf(score, 'right'), left: notesOf(score, 'left') }).toEqual({
      right: [
        [0, 4, MIDI.C4],
        [4, 4, MIDI.D4],
        [8, 4, MIDI.E4],
        [12, 4, MIDI.F4],
        [16, 4, MIDI.C4],
        [20, 4, MIDI.D4],
      ],
      left: [
        [0, 4, MIDI.C3],
        [4, 4, MIDI.G2],
        [8, 4, MIDI.C3],
        [12, 4, MIDI.F2],
        [16, 4, MIDI.C3],
        [20, 4, MIDI.G2],
      ],
    })
  })

  test('カーソルの止まる位置は 6 か所で，再生順の小節の添字を持つ', async ({ page }) => {
    const score = await load(page, 'da-capo-al-fine.musicxml')
    expect(stepsOf(score)).toEqual([
      [0, 0],
      [4, 1],
      [8, 2],
      [12, 3],
      [16, 4],
      [20, 5],
    ])
  })
})

test.describe('D.S. al Coda（dal-segno-al-coda.musicxml）', () => {
  test('D.S. でセーニョの小節へ戻り，To Coda からコーダの小節へ飛ぶ', async ({ page }) => {
    const score = await load(page, 'dal-segno-al-coda.musicxml')
    expect(measuresOf(score)).toEqual(fourFourMeasures([0, 1, 2, 3, 4, 1, 2, 5]))
  })

  test('戻った後・飛んだ後の音も再生順の時刻に入る', async ({ page }) => {
    const score = await load(page, 'dal-segno-al-coda.musicxml')
    expect({ right: notesOf(score, 'right'), left: notesOf(score, 'left') }).toEqual({
      right: [
        [0, 4, MIDI.C4],
        [4, 4, MIDI.D4],
        [8, 4, MIDI.E4],
        [12, 4, MIDI.F4],
        [16, 4, MIDI.G4],
        [20, 4, MIDI.D4],
        [24, 4, MIDI.E4],
        [28, 4, MIDI.C5],
      ],
      left: [
        [0, 4, MIDI.C3],
        [4, 4, MIDI.G2],
        [8, 4, MIDI.C3],
        [12, 4, MIDI.F2],
        [16, 4, MIDI.G2],
        [20, 4, MIDI.G2],
        [24, 4, MIDI.C3],
        [28, 4, MIDI.C3],
      ],
    })
  })

  test('カーソルの止まる位置は 8 か所で，再生順の小節の添字を持つ', async ({ page }) => {
    const score = await load(page, 'dal-segno-al-coda.musicxml')
    expect(stepsOf(score)).toEqual([
      [0, 0],
      [4, 1],
      [8, 2],
      [12, 3],
      [16, 4],
      [20, 5],
      [24, 6],
      [28, 7],
    ])
  })
})

test.describe('長い楽譜（long-score.musicxml）', () => {
  test('120 小節が楽譜の順に，4 拍ずつ隙間なく並ぶ', async ({ page }) => {
    const score = await load(page, 'long-score.musicxml')
    const order = Array.from({ length: 120 }, (_, index) => index)
    expect(measuresOf(score)).toEqual(fourFourMeasures(order))
  })

  test('音は 1 小節 10 個（右手 8・左手 2）ずつ，計 1200 個入る', async ({ page }) => {
    const score = await load(page, 'long-score.musicxml')
    expect({
      right: score.notes.filter((n) => n.hand === 'right').length,
      left: score.notes.filter((n) => n.hand === 'left').length,
    }).toEqual({ right: 960, left: 240 })
  })

  test('カーソルは 8 分音符ごと（0.5 拍おき）に 960 か所止まる', async ({ page }) => {
    const score = await load(page, 'long-score.musicxml')
    const expected = Array.from({ length: 960 }, (_, index) => [index / 2, Math.floor(index / 8)])
    expect(stepsOf(score)).toEqual(expected)
  })

  test('最後の小節の音も正しい時刻に入る', async ({ page }) => {
    const score = await load(page, 'long-score.musicxml')
    expect(notesOf(score, 'left').slice(-2)).toEqual([
      [476, 2, MIDI.C3],
      [478, 2, MIDI.G2],
    ])
  })
})

// どの楽譜でも再生用データ全体に成り立つはずのこと（.mxl は同じ内容の .musicxml と比べているため除く．歌とピアノは下のループの中で確かめる）
test.describe('全体の整合性', () => {
  for (const fileName of [
    'basic-two-hands.musicxml',
    'repeat-with-volta.musicxml',
    'pickup.musicxml',
    'ties.musicxml',
    'time-and-tempo-change.musicxml',
    'tempo-words-and-number.musicxml',
    'tempo-words-only.musicxml',
    'no-tempo.musicxml',
    'tempo-zero-tremolo.musicxml',
    'single-staff.musicxml',
    'rests-and-chords.musicxml',
    'consecutive-rests.musicxml',
    'consecutive-rests-multiple-rest.musicxml',
    'da-capo-al-fine.musicxml',
    'dal-segno-al-coda.musicxml',
    'long-score.musicxml',
  ]) {
    test(`${fileName}: 音とカーソルの位置が再生順に並び，小節が隙間なく並ぶ`, async ({ page }) => {
      expectConsistent(await load(page, fileName))
    })
  }
})

// 歌（1 段）＋ピアノ（2 段）の楽譜（SPEC_02「パートの役割の決め方」）．歌のパートの音はメロディ，ピアノの上の段が右手，下の段が左手．
// 1 小節目の 1・2 拍目（と 4 拍目の頭）はメロディだけ，2 小節目はピアノだけが鳴る
for (const [fileName, order] of [
  ['melody-and-piano.musicxml', '歌 → ピアノ'],
  ['piano-and-melody.musicxml', 'ピアノ → 歌'],
] as const) {
  test.describe(`歌とピアノ（${fileName}．パートの並びは${order}）`, () => {
    test('歌のパートの音がメロディとして，時刻・長さ・高さどおりに入る', async ({ page }) => {
      const score = await load(page, fileName)
      expect(notesOf(score, 'melody')).toEqual([
        [0, 1, MIDI.C5],
        [1, 1, MIDI.D5],
        [2, 1, MIDI.E5],
        [3, 1, MIDI.F5],
        [8, 2, MIDI.G5],
        [10, 2, MIDI.A5],
        [12, 4, MIDI.C5],
      ])
    })

    test('ピアノの上の段の音が右手として入る（歌の段の音は入らない）', async ({ page }) => {
      const score = await load(page, fileName)
      expect(notesOf(score, 'right')).toEqual([
        [2, 2, MIDI.E4],
        [4, 1, MIDI.G4],
        [5, 1, MIDI.A4],
        [6, 1, MIDI.B4],
        [7, 1, MIDI.G4],
        [8, 2, MIDI.E4],
        [10, 2, MIDI.G4],
        [12, 4, MIDI.C4],
      ])
    })

    test('ピアノの下の段の音が左手として入る', async ({ page }) => {
      const score = await load(page, fileName)
      expect(notesOf(score, 'left')).toEqual([
        [2, 2, MIDI.C3],
        [4, 4, MIDI.G2],
        [8, 4, MIDI.C3],
        [12, 4, MIDI.C2],
      ])
    })

    test('カーソルは，メロディだけに音がある位置（1・3 拍）にも止まる', async ({ page }) => {
      const score = await load(page, fileName)
      expect(stepsOf(score)).toEqual([
        [0, 0],
        [1, 0],
        [2, 0],
        [3, 0],
        [4, 1],
        [5, 1],
        [6, 1],
        [7, 1],
        [8, 2],
        [10, 2],
        [12, 3],
      ])
    })

    test('4/4 拍子の 4 小節が，楽譜の順に 4 拍ずつ並ぶ（パートが 2 つでも小節は重複しない）', async ({
      page,
    }) => {
      const score = await load(page, fileName)
      expect(measuresOf(score)).toEqual(fourFourMeasures([0, 1, 2, 3]))
    })

    test('音とカーソルの位置が再生順に並び，小節が隙間なく並ぶ', async ({ page }) => {
      expectConsistent(await load(page, fileName))
    })
  })
}

test.describe('ピアノだけの楽譜のメロディ', () => {
  for (const fileName of [
    'basic-two-hands.musicxml',
    'single-staff.musicxml',
    'rests-and-chords.musicxml',
    'grace-notes.musicxml',
  ]) {
    test(`${fileName} にはメロディの音が無い（今までどおり右手・左手だけ）`, async ({ page }) => {
      const score = await load(page, fileName)
      expect(score.notes.filter((n) => n.hand === 'melody')).toHaveLength(0)
    })
  }
})
