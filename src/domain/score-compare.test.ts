import { describe, expect, test } from 'vitest'
import type { PlaybackScore } from './playback-score.ts'
import type { MeasureBox } from './measure-hit.ts'
import type { BarRange, CropSystem, XmlLayoutBreaks } from './score-compare.ts'
import {
  EMPTY_COMPARE_STATE,
  INITIAL_NOTATION_SCALE,
  MIN_NOTATION_SCALE,
  NOTATION_SCALE_STEP,
  alignSystems,
  barCountOf,
  barOfStep,
  baseNameOf,
  cropBarsCommand,
  firstStepIndexOfBar,
  hasUnplannedRowStarts,
  matchByName,
  notationScaleFor,
  pageOfSystemImage,
  parseCompareState,
  parseCropIndex,
  parseSamplesIndex,
  rowStartSourceIndexes,
  samplesLibraryPaths,
  shrunkNotationScale,
  systemBreakSourceIndexes,
  systemIndexAtLine,
  systemIndexOfBar,
} from './score-compare.ts'

// 開発用の比較ページ（Issue #20，ENV_04「変換した楽譜を人が見比べる」）の計算を確かめる．
// - PDF から切り出した段の画像（crop-bars.py の出力）と，MusicXML の小節を突き合わせる（crop-bars の通し番号をそのまま小節番号として扱う）
// - 小節番号は MusicXML の通し番号（1 始まり）
// - 曲の対応は名前で付け，合わなければ手で選ぶ

/** 楽譜上の小節の通し番号（0 始まり）を再生順に並べた再生用データを作る．各小節の頭にカーソルの位置を 1 つ置く */
function scoreOfOrder(sourceOrder: readonly number[]): PlaybackScore {
  return {
    notes: [],
    steps: sourceOrder.map((_, index) => ({ time: index * 4, measureIndex: index })),
    measures: sourceOrder.map((sourceIndex, index) => ({
      sourceIndex,
      startTime: index * 4,
      duration: 4,
      beatsPerMeasure: 4,
      beatUnit: 4,
    })),
    tempos: [{ time: 0, bpm: 120 }],
  }
}

describe('parseCropIndex', () => {
  test('小節の画像がある段の行から，段の画像と通し番号の範囲を読む', () => {
    const text = 'systems/p1-s1.png  小節の画像 4 枚（通し番号 1〜4）\n'
    expect(parseCropIndex(text)).toEqual([
      { kind: 'bars', systemImage: 'systems/p1-s1.png', firstImageNumber: 1, lastImageNumber: 4 },
    ])
  })

  test('「小節線が見つからない」行は，横に分けた画像の一覧（tiles）になる', () => {
    const text =
      'systems/p2-s3.png  小節線が見つからない（bars/p2-s3-t1〜t3.png に横に分けた画像）\n'
    expect(parseCropIndex(text)).toEqual([
      {
        kind: 'tiles',
        systemImage: 'systems/p2-s3.png',
        tileImages: ['bars/p2-s3-t1.png', 'bars/p2-s3-t2.png', 'bars/p2-s3-t3.png'],
      },
    ])
  })

  test('複数の段を行の順に読む', () => {
    const text = [
      'systems/p1-s1.png  小節の画像 3 枚（通し番号 1〜3）',
      'systems/p1-s2.png  小節線が見つからない（bars/p1-s2-t1〜t3.png に横に分けた画像）',
      'systems/p1-s3.png  小節の画像 2 枚（通し番号 4〜5）',
      '',
    ].join('\n')
    expect(parseCropIndex(text).map((system) => system.systemImage)).toEqual([
      'systems/p1-s1.png',
      'systems/p1-s2.png',
      'systems/p1-s3.png',
    ])
  })

  test('読めない行は飛ばす', () => {
    const text = [
      '段 2，小節の画像 3 枚: out',
      'systems/p1-s1.png  小節の画像 3 枚（通し番号 1〜3）',
      'でたらめな行',
    ].join('\n')
    expect(parseCropIndex(text)).toHaveLength(1)
  })

  test('改行が CRLF でも読める', () => {
    const text = 'systems/p1-s1.png  小節の画像 1 枚（通し番号 7〜7）\r\n'
    expect(parseCropIndex(text)).toEqual([
      { kind: 'bars', systemImage: 'systems/p1-s1.png', firstImageNumber: 7, lastImageNumber: 7 },
    ])
  })

  test('空の文字列では段が無い', () => {
    expect(parseCropIndex('')).toEqual([])
  })
})

describe('baseNameOf', () => {
  test('フォルダと拡張子を除いた名前になる', () => {
    expect(baseNameOf('claude/Prema.mxl')).toBe('Prema')
  })

  test('フォルダが無くても拡張子を除く', () => {
    expect(baseNameOf('きらり.pdf')).toBe('きらり')
  })

  test('拡張子が複数あれば最後の 1 つだけを除く', () => {
    expect(baseNameOf('claude/a.b.musicxml')).toBe('a.b')
  })

  test('拡張子が無ければそのまま', () => {
    expect(baseNameOf('work/Prema')).toBe('Prema')
  })

  test('. で始まる名前は拡張子とみなさない', () => {
    expect(baseNameOf('dir/.hidden')).toBe('.hidden')
  })
})

describe('matchByName', () => {
  test('同じ名前があればそれを選ぶ', () => {
    expect(matchByName('Prema', ['Prem', 'Prema', 'Premature'])).toBe('Prema')
  })

  test('同じ名前が無ければ，頭に一致するもののうち最も長いものを選ぶ', () => {
    expect(
      matchByName('ルパン三世カリオストロの城メドレー', ['ルパン', 'ルパン三世', '別の曲']),
    ).toBe('ルパン三世')
  })

  test('候補のほうが長く，名前が候補の頭に一致するものも選ぶ', () => {
    expect(matchByName('ルパン三世', ['ルパン三世カリオストロの城メドレー'])).toBe(
      'ルパン三世カリオストロの城メドレー',
    )
  })

  test('対応するものが無ければ null', () => {
    expect(matchByName('Prema', ['きらり', 'Lemon'])).toBeNull()
  })

  test('候補が空なら null', () => {
    expect(matchByName('Prema', [])).toBeNull()
  })

  test('空の名前の候補は選ばない', () => {
    expect(matchByName('Prema', [''])).toBeNull()
  })
})

describe('cropBarsCommand', () => {
  test('PDF と作業フォルダから，crop-bars.py を実行するコマンドを作る', () => {
    expect(cropBarsCommand('Prema.pdf', 'Prema')).toBe(
      'python3 -I scripts/omr/crop-bars.py "samples/Prema.pdf" "samples/work/Prema/crops"',
    )
  })

  test('PDF が分からなければ仮の名前を入れる', () => {
    expect(cropBarsCommand(null, 'Prema')).toBe(
      'python3 -I scripts/omr/crop-bars.py "samples/<曲名>.pdf" "samples/work/Prema/crops"',
    )
  })
})

describe('barCountOf', () => {
  test('楽譜上の小節の数になる', () => {
    expect(barCountOf(scoreOfOrder([0, 1, 2]))).toBe(3)
  })

  test('繰り返しで 2 度通る小節は 1 つに数える', () => {
    expect(barCountOf(scoreOfOrder([0, 1, 0, 1, 2]))).toBe(3)
  })

  test('小節が無ければ 0', () => {
    expect(barCountOf(scoreOfOrder([]))).toBe(0)
  })
})

describe('firstStepIndexOfBar', () => {
  test('小節（1 始まり）の頭のカーソルの位置を返す', () => {
    expect(firstStepIndexOfBar(scoreOfOrder([0, 1, 2]), 2)).toBe(1)
  })

  test('最初の小節は 0', () => {
    expect(firstStepIndexOfBar(scoreOfOrder([0, 1, 2]), 1)).toBe(0)
  })

  test('繰り返しで 2 度通る小節は，最初に通るほうの位置', () => {
    // 再生順: 1 2 1 2 3 小節目（添字 0〜4）
    expect(firstStepIndexOfBar(scoreOfOrder([0, 1, 0, 1, 2]), 2)).toBe(1)
  })

  test('音符も休符も無い（カーソルの位置が無い）小節は null', () => {
    const score = scoreOfOrder([0, 1, 2])
    // 2 小節目のカーソルの位置を除く
    const withoutBar2: PlaybackScore = {
      ...score,
      steps: score.steps.filter((step) => step.measureIndex !== 1),
    }
    expect(firstStepIndexOfBar(withoutBar2, 2)).toBeNull()
  })

  test('楽譜に無い小節は null', () => {
    expect(firstStepIndexOfBar(scoreOfOrder([0, 1, 2]), 4)).toBeNull()
  })

  test('小節番号が 1 未満なら Error', () => {
    expect(() => firstStepIndexOfBar(scoreOfOrder([0]), 0)).toThrow(Error)
  })

  test('小節番号が整数でなければ Error', () => {
    expect(() => firstStepIndexOfBar(scoreOfOrder([0]), 1.5)).toThrow(Error)
  })
})

describe('parseSamplesIndex', () => {
  /** 正しい形の一覧 */
  function validIndex(): Record<string, unknown> {
    return {
      pdfs: ['Song.pdf'],
      scores: ['claude/Song.mxl'],
      works: [{ name: 'Song', hasCropIndex: true }],
    }
  }

  test('正しい形の一覧を読む', () => {
    expect(parseSamplesIndex(validIndex())).toEqual({
      pdfs: ['Song.pdf'],
      scores: ['claude/Song.mxl'],
      works: [{ name: 'Song', hasCropIndex: true }],
    })
  })

  test('どれも空の一覧を読む', () => {
    expect(parseSamplesIndex({ pdfs: [], scores: [], works: [] })).toEqual({
      pdfs: [],
      scores: [],
      works: [],
    })
  })

  test('オブジェクトでなければ null', () => {
    expect(parseSamplesIndex(null)).toBeNull()
    expect(parseSamplesIndex([])).toBeNull()
    expect(parseSamplesIndex('index')).toBeNull()
  })

  test('pdfs が文字列の配列でなければ null', () => {
    expect(parseSamplesIndex({ ...validIndex(), pdfs: [1] })).toBeNull()
  })

  test('scores が無ければ null', () => {
    const { scores: _scores, ...rest } = validIndex()
    expect(parseSamplesIndex(rest)).toBeNull()
  })

  test('works が配列でなければ null', () => {
    expect(parseSamplesIndex({ ...validIndex(), works: {} })).toBeNull()
  })

  test('作業フォルダの形が違えば null', () => {
    expect(
      parseSamplesIndex({
        ...validIndex(),
        works: [{ name: 'Song', hasCropIndex: 'yes' }],
      }),
    ).toBeNull()
  })
})

describe('parseCompareState', () => {
  test('保存した状態を読む', () => {
    const saved = {
      workName: 'Song',
      pdfName: 'Song.pdf',
    }
    expect(parseCompareState(saved)).toEqual({
      workName: 'Song',
      pdfName: 'Song.pdf',
    })
  })

  test('保存した JSON を読み直しても同じ状態になる', () => {
    const state = {
      workName: null,
      pdfName: 'Song.pdf',
    }
    expect(parseCompareState(JSON.parse(JSON.stringify(state)))).toEqual(state)
  })

  test('何も保存していなければ既定の値', () => {
    expect(parseCompareState(null)).toEqual(EMPTY_COMPARE_STATE)
  })

  test('既定の値は，対応を名前で自動で付ける', () => {
    expect(EMPTY_COMPARE_STATE).toEqual({ workName: null, pdfName: null })
  })

  test('対応の名前が文字列でなければ，名前で自動で対応付ける（null）', () => {
    const state = parseCompareState({ workName: 1, pdfName: {} })
    expect([state.workName, state.pdfName]).toEqual([null, null])
  })

  test('オブジェクトでなければ既定の値', () => {
    expect(parseCompareState('broken')).toEqual(EMPTY_COMPARE_STATE)
    expect(parseCompareState([1, 2])).toEqual(EMPTY_COMPARE_STATE)
  })
})

describe('parseCompareState（前の版で保存したデータ）', () => {
  test('メモ・ずらし量を含む古いデータを渡しても落ちず，対応の名前だけを読む', () => {
    const old = {
      workName: 'Song',
      pdfName: 'Song.pdf',
      notes: { 'systems/p1-s1.png': 'ここがずれている' },
      offsets: [{ page: 1, offset: 2 }],
      offset: 3,
    }
    expect(parseCompareState(old)).toEqual({ workName: 'Song', pdfName: 'Song.pdf' })
  })

  test('古い項目だけで対応の名前が無ければ，名前で自動で対応付ける（null）', () => {
    expect(parseCompareState({ notes: [], offsets: {} })).toEqual(EMPTY_COMPARE_STATE)
  })
})

/** 小節の画像がある段（p<ページ>-s<段>．通し番号 first〜last） */
function barsSystem(page: number, system: number, first: number, last: number): CropSystem {
  return {
    kind: 'bars',
    systemImage: `systems/p${page}-s${system}.png`,
    firstImageNumber: first,
    lastImageNumber: last,
  }
}

/** 小節線が見つからなかった段 */
function tilesSystem(page: number, system: number): CropSystem {
  return {
    kind: 'tiles',
    systemImage: `systems/p${page}-s${system}.png`,
    tileImages: [`bars/p${page}-s${system}-t1.png`, `bars/p${page}-s${system}-t2.png`],
  }
}

/** 小節の画像の枚数の並びから，ページごとの段を作る（通し番号は 1 から順に振る．null は小節線が見つからなかった段） */
function systemsOfPages(pages: readonly (readonly (number | null)[])[]): CropSystem[] {
  const systems: CropSystem[] = []
  let nextImage = 1
  pages.forEach((counts, pageIndex) => {
    counts.forEach((count, systemIndex) => {
      if (count === null) {
        systems.push(tilesSystem(pageIndex + 1, systemIndex + 1))
      } else {
        systems.push(barsSystem(pageIndex + 1, systemIndex + 1, nextImage, nextImage + count - 1))
        nextImage += count
      }
    })
  })
  return systems
}

/** MusicXML の改行（小節番号は 1 始まりで指定する） */
function layoutOf(
  barCount: number,
  newSystemBars: readonly number[],
  newPageBars: readonly number[],
): XmlLayoutBreaks {
  return {
    newSystem: Array.from({ length: barCount }, (_, index) => newSystemBars.includes(index + 1)),
    newPage: Array.from({ length: barCount }, (_, index) => newPageBars.includes(index + 1)),
  }
}

/** 小節の範囲 */
function range(firstBar: number, lastBar: number): BarRange {
  return { firstBar, lastBar }
}

describe('pageOfSystemImage', () => {
  test('段の画像のパスから PDF のページの番号を読む', () => {
    expect(pageOfSystemImage('systems/p12-s3.png')).toBe(12)
  })

  test('フォルダが無くても読む', () => {
    expect(pageOfSystemImage('p1-s1.png')).toBe(1)
  })

  test('形が違えば null', () => {
    expect(pageOfSystemImage('systems/page1.png')).toBeNull()
  })
})

describe('alignSystems', () => {
  test('ページごとの段の数が MusicXML と同じなら，MusicXML の段の改行どおりに当てる（xml）', () => {
    // 2 ページ．1 ページ目: 1〜2・3〜5，2 ページ目: 6〜7・8〜10
    const systems = systemsOfPages([
      [2, 3],
      [2, 3],
    ])
    const layout = layoutOf(10, [3, 8], [6])
    expect(alignSystems(systems, layout, 10)).toEqual([
      { range: range(1, 2), method: 'xml' },
      { range: range(3, 5), method: 'xml' },
      { range: range(6, 7), method: 'xml' },
      { range: range(8, 10), method: 'xml' },
    ])
  })

  test('段の数が同じなら，小節の画像の枚数が MusicXML と違っても MusicXML の改行を使う', () => {
    const systems = systemsOfPages([[4, 1]])
    const layout = layoutOf(5, [3], [])
    expect(alignSystems(systems, layout, 5).map((alignment) => alignment.range)).toEqual([
      range(1, 2),
      range(3, 5),
    ])
  })

  test('小節線が見つからない段があっても，段の数が同じページは MusicXML の段で全段決まる（満ちてゆくの形）', () => {
    // 1 ページ目の 2 段目・2 ページ目の 1 段目で小節線が見つからない
    const systems = systemsOfPages([
      [3, null, 2],
      [null, 3],
    ])
    const layout = layoutOf(14, [4, 7, 12], [9])
    expect(alignSystems(systems, layout, 14)).toEqual([
      { range: range(1, 3), method: 'xml' },
      { range: range(4, 6), method: 'xml' },
      { range: range(7, 8), method: 'xml' },
      { range: range(9, 11), method: 'xml' },
      { range: range(12, 14), method: 'xml' },
    ])
  })

  test('Coda の前の隙間で 1 枚多く，MusicXML にも余分な段の改行があるページは推定し，ページの最後で切る（Prema の形）', () => {
    // 1 ページ目: 1〜4・5〜8（一致）
    // 2 ページ目: 実際は 9〜11・12〜14・15〜17．crop-bars は最後の段（Coda の前の隙間）を 4 枚と数え，
    //   MusicXML は Coda の前に余分な段の改行（16 小節目）を持つため，段の数が 3 と 4 で合わない
    // 3 ページ目: 18〜20（一致）
    const systems = systemsOfPages([[4, 4], [3, 3, 4], [3]])
    const layout = layoutOf(20, [5, 12, 15, 16], [9, 18])
    expect(alignSystems(systems, layout, 20)).toEqual([
      { range: range(1, 4), method: 'xml' },
      { range: range(5, 8), method: 'xml' },
      { range: range(9, 11), method: 'estimated' },
      { range: range(12, 14), method: 'estimated' },
      { range: range(15, 17), method: 'estimated' },
      { range: range(18, 20), method: 'xml' },
    ])
  })

  test('推定のページで途中の段の枚数が多くても，ずれは次のページへ広がらない', () => {
    // 1 ページ目: 実際は 1〜3・4〜6・7〜9 だが，2 段目を 4 枚と数えた．MusicXML は段の改行が 1 つ足りない
    const systems = systemsOfPages([[3, 4, 3], [3]])
    const layout = layoutOf(12, [4], [10])
    const alignments = alignSystems(systems, layout, 12)
    expect(alignments).toEqual([
      { range: range(1, 3), method: 'estimated' },
      { range: range(4, 7), method: 'estimated' },
      { range: range(8, 9), method: 'estimated' },
      { range: range(10, 12), method: 'xml' },
    ])
  })

  test('推定のページで枚数が足りなければ，最後の段をページの最後の小節までにする', () => {
    const systems = systemsOfPages([[2, 2]])
    const layout = layoutOf(6, [], [])
    expect(alignSystems(systems, layout, 6).map((alignment) => alignment.range)).toEqual([
      range(1, 2),
      range(3, 6),
    ])
  })

  test('推定のページで枚数が多すぎて，ページの小節を使い切った後の段は推せない（null）', () => {
    const systems = systemsOfPages([[2, 2, 2]])
    const layout = layoutOf(3, [], [])
    expect(alignSystems(systems, layout, 3).map((alignment) => alignment.range)).toEqual([
      range(1, 2),
      range(3, 3),
      null,
    ])
  })

  test('推定のページで小節線が見つからない段が 1 つなら，前は頭から，後ろは最後から数え，間の小節を当てる', () => {
    // 1〜3・（4〜7）・8〜10．MusicXML は段の改行が無く，段の数が合わない
    const systems = systemsOfPages([[3, null, 3]])
    const layout = layoutOf(10, [], [])
    expect(alignSystems(systems, layout, 10)).toEqual([
      { range: range(1, 3), method: 'estimated' },
      { range: range(4, 7), method: 'estimated' },
      { range: range(8, 10), method: 'estimated' },
    ])
  })

  test('小節線が見つからない段の前で数え違いがあっても，後ろの段はページの最後から数えるためずれない', () => {
    // 1 段目を 1 枚多く数えた．後ろの段は 8〜10 のまま
    const systems = systemsOfPages([[4, null, 3]])
    const layout = layoutOf(10, [], [])
    expect(alignSystems(systems, layout, 10).map((alignment) => alignment.range)).toEqual([
      range(1, 4),
      range(5, 7),
      range(8, 10),
    ])
  })

  test('推定のページで小節線が見つからない段が 2 つ以上なら，その間の段は推せない（null）', () => {
    const systems = systemsOfPages([[2, null, 2, null, 2]])
    const layout = layoutOf(12, [], [])
    expect(alignSystems(systems, layout, 12).map((alignment) => alignment.range)).toEqual([
      range(1, 2),
      null,
      null,
      null,
      range(11, 12),
    ])
  })

  test('推定のページの最後の段で小節線が見つからなければ，前の段の後ろからページの最後までを当てる', () => {
    const systems = systemsOfPages([[3, null]])
    const layout = layoutOf(7, [], [])
    expect(alignSystems(systems, layout, 7).map((alignment) => alignment.range)).toEqual([
      range(1, 3),
      range(4, 7),
    ])
  })

  test('ページの数が合わなければ，ページごとなら段の数が合っても楽譜全体を 1 ページとして推定する', () => {
    // PDF は 2 ページだが MusicXML にはページの改行が無い
    const systems = systemsOfPages([[3], [3]])
    const layout = layoutOf(6, [4], [])
    expect(alignSystems(systems, layout, 6)).toEqual([
      { range: range(1, 3), method: 'estimated' },
      { range: range(4, 6), method: 'estimated' },
    ])
  })

  test('ページの数が合わず全体を推定するとき，最後の段は楽譜の最後の小節までにする', () => {
    const systems = systemsOfPages([[2], [2]])
    const layout = layoutOf(7, [], [3, 5])
    expect(alignSystems(systems, layout, 7).map((alignment) => alignment.range)).toEqual([
      range(1, 2),
      range(3, 7),
    ])
  })

  test('小節 1 のページの改行は，ページを増やさない', () => {
    const systems = systemsOfPages([[2], [2]])
    const layout = layoutOf(4, [], [1, 3])
    expect(alignSystems(systems, layout, 4)).toEqual([
      { range: range(1, 2), method: 'xml' },
      { range: range(3, 4), method: 'xml' },
    ])
  })

  test('MusicXML の改行が読めなかった（null）ときは，楽譜全体を推定する', () => {
    const systems = systemsOfPages([[2, 2]])
    expect(alignSystems(systems, null, 4)).toEqual([
      { range: range(1, 2), method: 'estimated' },
      { range: range(3, 4), method: 'estimated' },
    ])
  })

  test('MusicXML の改行の小節の数が楽譜の小節の数と違えば，楽譜全体を推定する', () => {
    const systems = systemsOfPages([[2, 2]])
    const layout = layoutOf(5, [3], [])
    expect(alignSystems(systems, layout, 4)).toEqual([
      { range: range(1, 2), method: 'estimated' },
      { range: range(3, 4), method: 'estimated' },
    ])
  })

  test('ページの番号を読めない段の画像があれば，楽譜全体を推定する', () => {
    const systems: CropSystem[] = [
      barsSystem(1, 1, 1, 2),
      { kind: 'bars', systemImage: 'systems/other.png', firstImageNumber: 3, lastImageNumber: 4 },
    ]
    const layout = layoutOf(4, [3], [])
    expect(alignSystems(systems, layout, 4)).toEqual([
      { range: range(1, 2), method: 'estimated' },
      { range: range(3, 4), method: 'estimated' },
    ])
  })

  test('小節の数が 0 なら，どの段も推せない', () => {
    const systems = systemsOfPages([[2, 2]])
    expect(alignSystems(systems, layoutOf(0, [], []), 0).map((a) => a.range)).toEqual([null, null])
  })

  test('段が無ければ空', () => {
    expect(alignSystems([], layoutOf(3, [], []), 3)).toEqual([])
  })
})

describe('systemBreakSourceIndexes', () => {
  test('段ごとの範囲の最初の小節を，0 始まりの通し番号にする', () => {
    expect(systemBreakSourceIndexes([range(1, 3), range(4, 6)])).toEqual([0, 3])
  })

  test('推せない段（null）では改行しない', () => {
    expect(systemBreakSourceIndexes([range(1, 3), null, range(8, 9)])).toEqual([0, 7])
  })

  test('同じ小節で始まる段が重なっても 1 つにし，昇順に並べる', () => {
    expect(systemBreakSourceIndexes([range(5, 6), range(1, 4), range(5, 5)])).toEqual([0, 4])
  })

  test('段が無ければ空', () => {
    expect(systemBreakSourceIndexes([])).toEqual([])
  })
})

/** 小節の表示位置（上端だけを指定する） */
function boxAt(sourceIndex: number, topPx: number): MeasureBox {
  return { sourceIndex, leftPx: sourceIndex * 10, topPx, widthPx: 10, heightPx: 50 }
}

describe('rowStartSourceIndexes', () => {
  test('上端の位置が変わった所を段の始まりとする', () => {
    const boxes = [boxAt(0, 0), boxAt(1, 0), boxAt(2, 100), boxAt(3, 100), boxAt(4, 200)]
    expect(rowStartSourceIndexes(boxes)).toEqual([0, 2, 4])
  })

  test('小節が楽譜の順に並んでいなくても，楽譜の順に並べて調べる', () => {
    const boxes = [boxAt(2, 100), boxAt(0, 0), boxAt(1, 0)]
    expect(rowStartSourceIndexes(boxes)).toEqual([0, 2])
  })

  test('上端の差が 1px 以内なら同じ段とみなす', () => {
    expect(rowStartSourceIndexes([boxAt(0, 0), boxAt(1, 1)])).toEqual([0])
  })

  test('上端の差が 1px を超えれば別の段とみなす', () => {
    expect(rowStartSourceIndexes([boxAt(0, 0), boxAt(1, 1.5)])).toEqual([0, 1])
  })

  test('小節が無ければ空', () => {
    expect(rowStartSourceIndexes([])).toEqual([])
  })
})

describe('hasUnplannedRowStarts', () => {
  test('描いた段の始まりがどれも範囲の最初の小節なら，折り返していない', () => {
    expect(hasUnplannedRowStarts([0, 3], [range(1, 3), range(4, 6)])).toBe(false)
  })

  test('範囲の途中で段が始まっていれば，折り返している', () => {
    expect(hasUnplannedRowStarts([0, 1, 3], [range(1, 3), range(4, 6)])).toBe(true)
  })

  test('範囲の最後の小節で段が始まっていても，折り返している', () => {
    expect(hasUnplannedRowStarts([0, 2], [range(1, 3)])).toBe(true)
  })

  test('推せない段（null）の小節での折り返しは数えない', () => {
    // 4〜7 小節目は推せない段．そこで段が始まっても改行を指定していない
    expect(hasUnplannedRowStarts([0, 4, 5], [range(1, 3), null, range(8, 9)])).toBe(false)
  })

  test('最後の段より後の小節での折り返しは数えない', () => {
    expect(hasUnplannedRowStarts([0, 3, 6], [range(1, 3)])).toBe(false)
  })

  test('段の始まりが無ければ，折り返していない', () => {
    expect(hasUnplannedRowStarts([], [range(1, 3)])).toBe(false)
  })
})

describe('右の楽譜の倍率の定数', () => {
  test('始めは 0.5 倍，0.9 倍ずつ小さくし，下限は 0.25 倍', () => {
    expect([INITIAL_NOTATION_SCALE, NOTATION_SCALE_STEP, MIN_NOTATION_SCALE]).toEqual([
      0.5, 0.9, 0.25,
    ])
  })
})

describe('notationScaleFor', () => {
  test('小さくした倍率が無ければ，始めの倍率（0.5）', () => {
    expect(notationScaleFor(null, '3,6')).toBe(0.5)
  })

  test('小さくした倍率が今の改行の指定に対してのものなら，その倍率', () => {
    expect(notationScaleFor({ breaksKey: '3,6', scale: 0.405 }, '3,6')).toBeCloseTo(0.405)
  })

  test('改行の指定が変わったら，始めの倍率に戻る', () => {
    expect(notationScaleFor({ breaksKey: '3,6', scale: 0.405 }, '3,7')).toBe(0.5)
  })

  test('改行の指定が無い（空文字）ときも，空文字に対して小さくした倍率ならそれを使う', () => {
    expect(notationScaleFor({ breaksKey: '', scale: 0.45 }, '')).toBeCloseTo(0.45)
  })

  test('改行の指定が無くなった（空文字）ら，始めの倍率に戻る', () => {
    expect(notationScaleFor({ breaksKey: '3,6', scale: 0.45 }, '')).toBe(0.5)
  })

  test('空文字に対して小さくした倍率は，改行の指定ができたら使わない', () => {
    expect(notationScaleFor({ breaksKey: '', scale: 0.45 }, '3,6')).toBe(0.5)
  })
})

describe('shrunkNotationScale', () => {
  test('始めの倍率（0.5）の次は 0.45', () => {
    expect(shrunkNotationScale(0.5)).toBeCloseTo(0.45)
  })

  test('0.9 倍してちょうど下限（0.25）になるなら，下限の倍率を返す', () => {
    expect(shrunkNotationScale(0.25 / 0.9)).toBeCloseTo(0.25)
  })

  test('0.9 倍すると下限を下回るなら null', () => {
    // 0.27 × 0.9 = 0.243
    expect(shrunkNotationScale(0.27)).toBeNull()
  })

  test('下限そのものからは，それ以上小さくしない', () => {
    expect(shrunkNotationScale(0.25)).toBeNull()
  })

  test('0.5 から 6 回小さくして止まり，そのときの倍率は下限以上', () => {
    const scales: number[] = []
    let scale: number | null = 0.5
    while (scale !== null) {
      scale = shrunkNotationScale(scale)
      if (scale !== null) scales.push(scale)
    }
    expect(scales).toHaveLength(6)
  })

  test('0.5 から 6 回小さくした倍率は 0.5 × 0.9⁶（約 0.266）', () => {
    let scale = 0.5
    for (let count = 0; count < 6; count += 1) {
      const next = shrunkNotationScale(scale)
      if (next === null) throw new Error('6 回目までに止まった')
      scale = next
    }
    expect(scale).toBeCloseTo(0.5 * 0.9 ** 6)
  })
})

describe('systemIndexOfBar', () => {
  test('小節が入っている段の添字を返す', () => {
    expect(systemIndexOfBar([range(1, 3), range(4, 6)], 5)).toBe(1)
  })

  test('範囲の最初・最後の小節も，その段に入る', () => {
    const ranges = [range(1, 3), range(4, 6)]
    expect([systemIndexOfBar(ranges, 4), systemIndexOfBar(ranges, 3)]).toEqual([1, 0])
  })

  test('推せない段（null）を飛ばして探す', () => {
    expect(systemIndexOfBar([null, range(1, 2)], 2)).toBe(1)
  })

  test('範囲が重なるときは，最初の段を返す', () => {
    expect(systemIndexOfBar([range(1, 4), range(3, 5)], 3)).toBe(0)
  })

  test('どの段にも入っていなければ null', () => {
    expect(systemIndexOfBar([range(1, 3), null], 4)).toBeNull()
  })
})

describe('barOfStep', () => {
  test('再生位置がある小節の番号（1 始まり）を返す', () => {
    expect(barOfStep(scoreOfOrder([0, 1, 2]), 2)).toBe(3)
  })

  test('繰り返しで 2 度目に通る位置も，楽譜上の小節の番号を返す', () => {
    // 再生順: 1 2 1 2 3 小節目
    expect(barOfStep(scoreOfOrder([0, 1, 0, 1, 2]), 3)).toBe(2)
  })

  test('範囲外の添字なら null', () => {
    const score = scoreOfOrder([0, 1])
    expect([barOfStep(score, 2), barOfStep(score, -1)]).toEqual([null, null])
  })
})

describe('systemIndexAtLine', () => {
  test('上端が線より上にある段のうち，最後のものを返す', () => {
    expect(systemIndexAtLine([0, 300, 600, 900], 650)).toBe(2)
  })

  test('上端が線と同じ段は，線にかかっているとみなす', () => {
    expect(systemIndexAtLine([0, 300, 600], 300)).toBe(1)
  })

  test('どの段も線より下なら 0', () => {
    expect(systemIndexAtLine([100, 400], 50)).toBe(0)
  })

  test('最後の段より下に線があれば，最後の段', () => {
    expect(systemIndexAtLine([0, 300], 5000)).toBe(1)
  })

  test('段が無ければ null', () => {
    expect(systemIndexAtLine([], 100)).toBeNull()
  })
})

describe('samplesLibraryPaths', () => {
  test('samples/ 直下の PDF と変換した MusicXML を，PDF → MusicXML の順に返す', () => {
    const index = {
      pdfs: ['きらり.pdf', 'Prema.pdf'],
      scores: ['claude/きらり.mxl'],
      works: [{ name: 'きらり', hasCropIndex: true }],
    }
    expect(samplesLibraryPaths(index)).toEqual(['きらり.pdf', 'Prema.pdf', 'claude/きらり.mxl'])
  })

  test('楽譜が 1 つも無ければ空', () => {
    expect(samplesLibraryPaths({ pdfs: [], scores: [], works: [] })).toEqual([])
  })
})
