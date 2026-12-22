import { describe, expect, test } from 'vitest'
import type { PlaybackScore } from './playback-score.ts'
import {
  EMPTY_COMPARE_STATE,
  barCountOf,
  barImagesByNumber,
  baseNameOf,
  buildErrorReport,
  clampBar,
  cropBarsCommand,
  firstStepIndexOfBar,
  imageNumberForBar,
  matchByName,
  offsetAt,
  parseBarImageName,
  parseCompareState,
  parseCropIndex,
  parseSamplesIndex,
  samplesLibraryPaths,
  systemOfImage,
  withNote,
  withOffsetFrom,
  withoutOffsetFrom,
} from './score-compare.ts'
import type { BarOffset, CropSystem } from './score-compare.ts'

// 開発用の比較ページ（Issue #20，ENV_04「変換した楽譜を人が見比べる」）の計算を確かめる．
// - PDF から切り出した小節の画像（crop-bars.py の出力）と，MusicXML の小節を小節番号で突き合わせる
// - 小節番号は MusicXML の通し番号（1 始まり）
// - crop-bars の通し番号とのずれは，ずらし量（この小節から後に効く．途中から別の値にできる）で直す
// - 見つけた誤りは「小節 N: メモ」形式で書き出す（1 行目に楽譜のファイルと数え方）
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

describe('parseBarImageName', () => {
  test('crop-bars の小節の画像の名前から，通し番号・ページ・段・段の中の順を読む', () => {
    expect(parseBarImageName('n012-p2-s3-b4.png')).toEqual({
      fileName: 'n012-p2-s3-b4.png',
      imageNumber: 12,
      page: 2,
      system: 3,
      barInSystem: 4,
    })
  })

  test('3 桁を超える通し番号も読める', () => {
    expect(parseBarImageName('n1234-p10-s1-b1.png')?.imageNumber).toBe(1234)
  })

  test('小節線が見つからない段を横に分けた画像の名前は null', () => {
    expect(parseBarImageName('p1-s2-t1.png')).toBeNull()
  })

  test('拡張子が png でない名前は null', () => {
    expect(parseBarImageName('n001-p1-s1-b1.jpg')).toBeNull()
  })

  test('前後に余計な文字がある名前は null', () => {
    expect(parseBarImageName('xn001-p1-s1-b1.png')).toBeNull()
    expect(parseBarImageName('n001-p1-s1-b1.png.bak')).toBeNull()
  })
})

describe('barImagesByNumber', () => {
  test('通し番号から画像を引ける', () => {
    const images = barImagesByNumber(['n001-p1-s1-b1.png', 'n002-p1-s1-b2.png'])
    expect(images.get(2)?.fileName).toBe('n002-p1-s1-b2.png')
  })

  test('形が違うファイル（横に分けた画像等）は除く', () => {
    const images = barImagesByNumber(['n001-p1-s1-b1.png', 'p1-s2-t1.png', 'memo.txt'])
    expect([...images.keys()]).toEqual([1])
  })

  test('空の一覧では何も引けない', () => {
    expect(barImagesByNumber([]).size).toBe(0)
  })
})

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

describe('offsetAt', () => {
  const offsets: BarOffset[] = [
    { fromBar: 5, offset: 1 },
    { fromBar: 10, offset: -1 },
  ]

  test('指定が無ければ 0', () => {
    expect(offsetAt([], 3)).toBe(0)
  })

  test('最初の指定より前の小節は 0', () => {
    expect(offsetAt(offsets, 4)).toBe(0)
  })

  test('fromBar ちょうどの小節から，その指定が効く', () => {
    expect(offsetAt(offsets, 5)).toBe(1)
  })

  test('次の指定の手前の小節までは，前の指定が効く', () => {
    expect(offsetAt(offsets, 9)).toBe(1)
  })

  test('途中から別のずらし量にした小節より後は，後の指定が効く', () => {
    expect(offsetAt(offsets, 10)).toBe(-1)
    expect(offsetAt(offsets, 100)).toBe(-1)
  })

  test('小節番号が 1 未満なら Error', () => {
    expect(() => offsetAt(offsets, 0)).toThrow(Error)
  })

  test('小節番号が整数でなければ Error', () => {
    expect(() => offsetAt(offsets, 1.5)).toThrow(Error)
    expect(() => offsetAt(offsets, Number.NaN)).toThrow(Error)
  })
})

describe('imageNumberForBar', () => {
  test('ずらし量の指定が無ければ，小節番号と同じ通し番号の画像', () => {
    expect(imageNumberForBar([], 1)).toBe(1)
  })

  test('ずらし量を足した通し番号の画像になる', () => {
    expect(imageNumberForBar([{ fromBar: 3, offset: 2 }], 3)).toBe(5)
  })

  test('ずらし量が負なら，前の通し番号の画像になる', () => {
    expect(imageNumberForBar([{ fromBar: 3, offset: -1 }], 8)).toBe(7)
  })

  test('指定より前の小節には効かない', () => {
    expect(imageNumberForBar([{ fromBar: 3, offset: 2 }], 2)).toBe(2)
  })
})

describe('withOffsetFrom', () => {
  test('指定が無いところに足すと，その小節から後に効く', () => {
    const next = withOffsetFrom([], 4, 1)
    expect(next).toEqual([{ fromBar: 4, offset: 1 }])
  })

  test('途中の小節に別のずらし量を足すと，そこから後だけが変わる', () => {
    const next = withOffsetFrom([{ fromBar: 4, offset: 1 }], 10, 2)
    expect(next).toEqual([
      { fromBar: 4, offset: 1 },
      { fromBar: 10, offset: 2 },
    ])
  })

  test('前に足しても，後ろの指定はそのまま残る', () => {
    const next = withOffsetFrom([{ fromBar: 10, offset: 2 }], 4, 1)
    expect(next).toEqual([
      { fromBar: 4, offset: 1 },
      { fromBar: 10, offset: 2 },
    ])
  })

  test('同じ小節の指定は置き換わる', () => {
    const next = withOffsetFrom([{ fromBar: 4, offset: 1 }], 4, 3)
    expect(next).toEqual([{ fromBar: 4, offset: 3 }])
  })

  test('前の指定と同じずらし量になる指定は消える', () => {
    const next = withOffsetFrom([{ fromBar: 4, offset: 1 }], 8, 1)
    expect(next).toEqual([{ fromBar: 4, offset: 1 }])
  })

  test('最初の指定を 0 にすると，その指定は消える', () => {
    expect(withOffsetFrom([{ fromBar: 4, offset: 1 }], 4, 0)).toEqual([])
  })

  test('前の指定を変えて後ろの指定と同じずらし量になると，後ろの指定が消える', () => {
    const next = withOffsetFrom(
      [
        { fromBar: 4, offset: 1 },
        { fromBar: 8, offset: 2 },
      ],
      4,
      2,
    )
    expect(next).toEqual([{ fromBar: 4, offset: 2 }])
  })

  test('作った指定は，それ以降の小節の画像の対応に反映される', () => {
    const next = withOffsetFrom(withOffsetFrom([], 3, -1), 6, 1)
    expect([2, 3, 5, 6, 9].map((bar) => imageNumberForBar(next, bar))).toEqual([2, 2, 4, 7, 10])
  })

  test('元の指定を書き換えない', () => {
    const offsets: BarOffset[] = [{ fromBar: 4, offset: 1 }]
    withOffsetFrom(offsets, 8, 2)
    expect(offsets).toEqual([{ fromBar: 4, offset: 1 }])
  })

  test('小節番号が 1 未満なら Error', () => {
    expect(() => withOffsetFrom([], 0, 1)).toThrow(Error)
  })

  test('小節番号が整数でなければ Error', () => {
    expect(() => withOffsetFrom([], 2.5, 1)).toThrow(Error)
  })

  test('ずらし量が整数でなければ Error', () => {
    expect(() => withOffsetFrom([], 2, 0.5)).toThrow(Error)
  })
})

describe('withoutOffsetFrom', () => {
  test('指定を除くと，その小節からは前の指定が効く', () => {
    const next = withoutOffsetFrom(
      [
        { fromBar: 4, offset: 1 },
        { fromBar: 8, offset: 2 },
      ],
      8,
    )
    expect(next).toEqual([{ fromBar: 4, offset: 1 }])
  })

  test('除いた結果，前と同じずらし量になった指定も除く', () => {
    const next = withoutOffsetFrom(
      [
        { fromBar: 4, offset: 1 },
        { fromBar: 8, offset: 0 },
        { fromBar: 12, offset: 1 },
      ],
      4,
    )
    // 8 小節目の 0 は前（指定なし = 0）と同じになるので消え，12 小節目の 1 だけが残る
    expect(next).toEqual([{ fromBar: 12, offset: 1 }])
  })

  test('その小節に指定が無ければ変わらない', () => {
    const offsets: BarOffset[] = [{ fromBar: 4, offset: 1 }]
    expect(withoutOffsetFrom(offsets, 5)).toEqual(offsets)
  })
})

describe('withNote', () => {
  test('小節のメモを書き足す', () => {
    expect(withNote({}, 3, '左手の音が違う')).toEqual({ 3: '左手の音が違う' })
  })

  test('同じ小節のメモは書き換わる', () => {
    expect(withNote({ 3: 'a' }, 3, 'b')).toEqual({ 3: 'b' })
  })

  test('空のメモにすると，その小節のメモが消える', () => {
    expect(withNote({ 3: 'a', 4: 'b' }, 3, '')).toEqual({ 4: 'b' })
  })

  test('空白だけのメモにすると，その小節のメモが消える', () => {
    expect(withNote({ 3: 'a' }, 3, '  \n\t ')).toEqual({})
  })

  test('元のメモを書き換えない', () => {
    const notes = { 3: 'a' }
    withNote(notes, 4, 'b')
    expect(notes).toEqual({ 3: 'a' })
  })

  test('小節番号が 1 未満なら Error', () => {
    expect(() => withNote({}, 0, 'a')).toThrow(Error)
  })

  test('小節番号が整数でなければ Error', () => {
    expect(() => withNote({}, 1.5, 'a')).toThrow(Error)
  })
})

describe('buildErrorReport', () => {
  test('1 行目に楽譜のファイルと小節番号の数え方を書く', () => {
    const report = buildErrorReport('claude/Song.mxl', { 2: 'x' })
    const firstLine = report?.split('\n')[0] ?? ''
    expect(firstLine).toContain('samples/claude/Song.mxl')
    expect(firstLine).toContain('MusicXML の通し番号')
    expect(firstLine).toContain('1 始まり')
  })

  test('続けて「小節 N: メモ」を並べる', () => {
    const report = buildErrorReport('claude/Song.mxl', { 2: '右手の C が C# になっている' })
    expect(report?.split('\n')[1]).toBe('小節 2: 右手の C が C# になっている')
  })

  test('小節の順に並ぶ（数として比べる）', () => {
    const report = buildErrorReport('claude/Song.mxl', { 10: 'c', 2: 'a', 9: 'b' })
    expect(report?.split('\n').slice(1, 4)).toEqual(['小節 2: a', '小節 9: b', '小節 10: c'])
  })

  test('メモの中の改行は「 / 」になる', () => {
    const report = buildErrorReport('claude/Song.mxl', {
      1: '1 拍目が違う\n3 拍目も違う\r\nタイが無い',
    })
    expect(report?.split('\n')[1]).toBe('小節 1: 1 拍目が違う / 3 拍目も違う / タイが無い')
  })

  test('メモの前後の空白は除く', () => {
    const report = buildErrorReport('claude/Song.mxl', { 1: '  音が違う \n' })
    expect(report?.split('\n')[1]).toBe('小節 1: 音が違う')
  })

  test('空白だけのメモは書き出さない', () => {
    const report = buildErrorReport('claude/Song.mxl', { 1: '   ', 2: 'a' })
    expect(report?.split('\n').filter((line) => line.startsWith('小節'))).toEqual(['小節 2: a'])
  })

  test('メモが無ければ null', () => {
    expect(buildErrorReport('claude/Song.mxl', {})).toBeNull()
  })

  test('空白だけのメモしか無ければ null', () => {
    expect(buildErrorReport('claude/Song.mxl', { 1: ' \n ' })).toBeNull()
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

describe('clampBar', () => {
  test('範囲の中の小節番号はそのまま', () => {
    expect(clampBar(3, 10)).toBe(3)
  })

  test('1 未満は 1 になる', () => {
    expect(clampBar(0, 10)).toBe(1)
    expect(clampBar(-5, 10)).toBe(1)
  })

  test('小節の数を超えると最後の小節になる', () => {
    expect(clampBar(11, 10)).toBe(10)
  })

  test('最初と最後の小節ちょうどはそのまま', () => {
    expect(clampBar(1, 10)).toBe(1)
    expect(clampBar(10, 10)).toBe(10)
  })

  test('整数でなければ整数に丸める', () => {
    expect(clampBar(2.6, 10)).toBe(3)
  })

  test('小節が無い楽譜では 1 になる', () => {
    expect(clampBar(5, 0)).toBe(1)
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

describe('systemOfImage', () => {
  const systems: CropSystem[] = [
    { kind: 'bars', systemImage: 'systems/p1-s1.png', firstImageNumber: 1, lastImageNumber: 3 },
    {
      kind: 'tiles',
      systemImage: 'systems/p1-s2.png',
      tileImages: ['bars/p1-s2-t1.png', 'bars/p1-s2-t2.png', 'bars/p1-s2-t3.png'],
    },
    { kind: 'bars', systemImage: 'systems/p1-s3.png', firstImageNumber: 4, lastImageNumber: 6 },
  ]

  test('通し番号が入っている段を返す', () => {
    expect(systemOfImage(systems, 5)?.systemImage).toBe('systems/p1-s3.png')
  })

  test('段の最初と最後の通し番号はその段に入る', () => {
    expect(systemOfImage(systems, 1)?.systemImage).toBe('systems/p1-s1.png')
    expect(systemOfImage(systems, 3)?.systemImage).toBe('systems/p1-s1.png')
    expect(systemOfImage(systems, 4)?.systemImage).toBe('systems/p1-s3.png')
  })

  test('どの段にも入らない通し番号は null', () => {
    expect(systemOfImage(systems, 7)).toBeNull()
    expect(systemOfImage(systems, 0)).toBeNull()
  })

  test('段が無ければ null', () => {
    expect(systemOfImage([], 1)).toBeNull()
  })
})

describe('parseSamplesIndex', () => {
  /** 正しい形の一覧 */
  function validIndex(): Record<string, unknown> {
    return {
      pdfs: ['Song.pdf'],
      scores: ['claude/Song.mxl'],
      works: [{ name: 'Song', hasCropIndex: true, barImages: ['n001-p1-s1-b1.png'] }],
    }
  }

  test('正しい形の一覧を読む', () => {
    expect(parseSamplesIndex(validIndex())).toEqual({
      pdfs: ['Song.pdf'],
      scores: ['claude/Song.mxl'],
      works: [{ name: 'Song', hasCropIndex: true, barImages: ['n001-p1-s1-b1.png'] }],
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
        works: [{ name: 'Song', hasCropIndex: 'yes', barImages: [] }],
      }),
    ).toBeNull()
  })
})

describe('parseCompareState', () => {
  test('保存した状態を読む', () => {
    const saved = {
      offsets: [{ fromBar: 3, offset: 1 }],
      notes: { 2: '音が違う' },
      workName: 'Song',
      pdfName: 'Song.pdf',
    }
    expect(parseCompareState(saved)).toEqual({
      offsets: [{ fromBar: 3, offset: 1 }],
      notes: { 2: '音が違う' },
      workName: 'Song',
      pdfName: 'Song.pdf',
    })
  })

  test('保存した JSON を読み直しても同じ状態になる', () => {
    const state = {
      offsets: [
        { fromBar: 3, offset: 1 },
        { fromBar: 9, offset: -1 },
      ],
      notes: { 2: 'a', 12: 'b' },
      workName: null,
      pdfName: 'Song.pdf',
    }
    expect(parseCompareState(JSON.parse(JSON.stringify(state)))).toEqual(state)
  })

  test('何も保存していなければ既定の値', () => {
    expect(parseCompareState(null)).toEqual(EMPTY_COMPARE_STATE)
  })

  test('既定の値は，ずらし量もメモも無く，対応は名前で自動で付ける', () => {
    expect(EMPTY_COMPARE_STATE).toEqual({ offsets: [], notes: {}, workName: null, pdfName: null })
  })

  test('壊れたずらし量の指定は除く', () => {
    const state = parseCompareState({
      offsets: [
        { fromBar: 0, offset: 1 },
        { fromBar: 2.5, offset: 1 },
        { fromBar: 3, offset: 0.5 },
        { fromBar: '4', offset: 1 },
        null,
        { fromBar: 5, offset: 2 },
      ],
    })
    expect(state.offsets).toEqual([{ fromBar: 5, offset: 2 }])
  })

  test('ずらし量の指定が順に並んでいなくても，小節の順に並べ直す', () => {
    const state = parseCompareState({
      offsets: [
        { fromBar: 9, offset: -1 },
        { fromBar: 3, offset: 1 },
      ],
    })
    expect(state.offsets).toEqual([
      { fromBar: 3, offset: 1 },
      { fromBar: 9, offset: -1 },
    ])
  })

  test('壊れたメモ（小節番号が不正・文字列でない・空白だけ）は除く', () => {
    const state = parseCompareState({
      notes: { 0: 'a', '1.5': 'b', x: 'c', 2: 3, 4: '  ', 5: 'ok' },
    })
    expect(state.notes).toEqual({ 5: 'ok' })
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

describe('samplesLibraryPaths', () => {
  test('samples/ 直下の PDF と変換した MusicXML を，PDF → MusicXML の順に返す', () => {
    const index = {
      pdfs: ['きらり.pdf', 'Prema.pdf'],
      scores: ['claude/きらり.mxl'],
      works: [{ name: 'きらり', hasCropIndex: true, barImages: ['n1-p1-s1-b1.png'] }],
    }
    expect(samplesLibraryPaths(index)).toEqual(['きらり.pdf', 'Prema.pdf', 'claude/きらり.mxl'])
  })

  test('楽譜が 1 つも無ければ空', () => {
    expect(samplesLibraryPaths({ pdfs: [], scores: [], works: [] })).toEqual([])
  })
})
