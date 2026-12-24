import { describe, expect, test } from 'vitest'
import {
  FOLDER_MARKER_FILE_NAME,
  addedImportFilesOf,
  compareFileFingerprints,
  excludeImportFiles,
  importFileIndicesOf,
  importNextStepOf,
  reviewScoreImport,
  selectFolderScoreFiles,
} from './score-import.ts'
import type { FolderFileInfo, ImportDuplicate, ScoreImportReview } from './score-import.ts'
import type { ExistingScoreFilePlan, NewScorePlan, ScoreImportPlan } from './score-library.ts'

// 取り込みの計画（SPEC_01「ホーム画面 > ライブラリ」の「フォルダから追加」「取り込みの確認」，
// SPEC_02「取り込みの計画」）を確かめる．

/** 選んだフォルダの中のファイル 1 つ（中身のある 1 KB のもの） */
function entry(relativePath: string, sizeBytes = 1024): FolderFileInfo {
  return { relativePath, sizeBytes }
}

/** 選んだフォルダ「楽譜」の直下の目印のファイル */
const MARKER = entry(`楽譜/${FOLDER_MARKER_FILE_NAME}`, 0)

/** 選ばれたファイルの相対パスを，選んだ順に並べる */
function selectedPaths(files: readonly FolderFileInfo[]): string[] {
  const selection = selectFolderScoreFiles(files)
  if (!selection.hasMarker) throw new Error('目印があるはずのフォルダです')
  return selection.fileIndices.map((index) => files[index]?.relativePath ?? '')
}

/** 既にある曲に入れるファイル 1 つの計画 */
function existingPlan(
  fileIndex: number,
  kind: 'pdf' | 'musicxml' = 'musicxml',
  title = `曲${fileIndex}`,
): ExistingScoreFilePlan {
  return { scoreId: `id-${title}`, title, file: { fileIndex, kind } }
}

/** 新しい曲の計画 */
function newScore(title: string, ...files: [number, 'pdf' | 'musicxml'][]): NewScorePlan {
  return { title, files: files.map(([fileIndex, kind]) => ({ fileIndex, kind })) }
}

/** 取り込みの計画（既定は空） */
function plan(overrides: Partial<ScoreImportPlan> = {}): ScoreImportPlan {
  return { rejections: [], newScores: [], additions: [], replacements: [], ...overrides }
}

/** 確認の一覧（既定は空） */
function review(overrides: Partial<ScoreImportReview> = {}): ScoreImportReview {
  return {
    newScores: [],
    additions: [],
    changed: [],
    unchanged: [],
    duplicates: [],
    ...overrides,
  }
}

/** 重複 1 件 */
function duplicate(title: string): ImportDuplicate {
  return { title, kind: 'musicxml', paths: [`楽譜/a/${title}.mxl`, `楽譜/b/${title}.mxl`] }
}

/** SHA-256 の形の値（同じ文字を 64 個並べる） */
function hash(char: string): string {
  return char.repeat(64)
}

describe('selectFolderScoreFiles', () => {
  describe('目印のファイル', () => {
    test('選んだフォルダの直下に目印があれば，楽譜のファイルを選ぶ', () => {
      const selection = selectFolderScoreFiles([MARKER, entry('楽譜/月光/月光.mxl')])
      expect(selection.hasMarker).toBe(true)
    })

    test('目印が無ければ，楽譜のファイルがあっても何も選ばない', () => {
      const selection = selectFolderScoreFiles([entry('楽譜/月光/月光.mxl')])
      expect(selection).toEqual({ hasMarker: false })
    })

    test('目印がサブフォルダにだけあるときは，目印が無いものとして扱う', () => {
      const selection = selectFolderScoreFiles([
        entry(`楽譜/月光/${FOLDER_MARKER_FILE_NAME}`, 0),
        entry('楽譜/月光/月光.mxl'),
      ])
      expect(selection.hasMarker).toBe(false)
    })

    test('目印の名前の大文字・小文字は区別しない（すべて小文字）', () => {
      const selection = selectFolderScoreFiles([
        entry('楽譜/scorepractice.txt', 0),
        entry('楽譜/月光.mxl'),
      ])
      expect(selection.hasMarker).toBe(true)
    })

    test('目印の名前の大文字・小文字は区別しない（すべて大文字）', () => {
      const selection = selectFolderScoreFiles([
        entry('楽譜/SCOREPRACTICE.TXT', 0),
        entry('楽譜/月光.mxl'),
      ])
      expect(selection.hasMarker).toBe(true)
    })

    test('目印に似た別の名前（拡張子が違う）は目印にならない', () => {
      const selection = selectFolderScoreFiles([
        entry('楽譜/ScorePractice.md', 0),
        entry('楽譜/月光.mxl'),
      ])
      expect(selection.hasMarker).toBe(false)
    })

    test('フォルダを選べずファイルだけが渡った（相対パスにフォルダが無い）ときは，目印が無いものとして扱う', () => {
      const selection = selectFolderScoreFiles([
        entry(FOLDER_MARKER_FILE_NAME, 0),
        entry('月光.mxl'),
      ])
      expect(selection.hasMarker).toBe(false)
    })

    test('ファイルが 1 つも無ければ，目印が無いものとして扱う', () => {
      expect(selectFolderScoreFiles([])).toEqual({ hasMarker: false })
    })

    test('「\\」区切りの相対パスでも，直下の目印を見つける', () => {
      const selection = selectFolderScoreFiles([
        entry(`楽譜\\${FOLDER_MARKER_FILE_NAME}`, 0),
        entry('楽譜\\月光\\月光.mxl'),
      ])
      expect(selection.hasMarker).toBe(true)
    })
  })

  describe('対象にするファイル', () => {
    test('下のすべての階層の楽譜のファイルを，選んだ順に選ぶ', () => {
      const files = [
        MARKER,
        entry('楽譜/直下.pdf'),
        entry('楽譜/ショパン/夜想曲/夜想曲.mxl'),
        entry('楽譜/月光/月光.musicxml'),
      ]
      expect(selectedPaths(files)).toEqual([
        '楽譜/直下.pdf',
        '楽譜/ショパン/夜想曲/夜想曲.mxl',
        '楽譜/月光/月光.musicxml',
      ])
    })

    test('楽譜の拡張子でないファイル（目印・修正の記録等）は選ばない', () => {
      const files = [
        MARKER,
        entry('楽譜/月光/月光.mxl'),
        entry('楽譜/月光/修正の記録.txt'),
        entry('楽譜/月光/表紙.png'),
      ]
      expect(selectedPaths(files)).toEqual(['楽譜/月光/月光.mxl'])
    })

    test('名前が「.」で始まるファイルは選ばない', () => {
      const files = [MARKER, entry('楽譜/月光/.月光.mxl'), entry('楽譜/月光/月光.pdf')]
      expect(selectedPaths(files)).toEqual(['楽譜/月光/月光.pdf'])
    })

    test('途中のフォルダの名前が「.」で始まるときは，その中のファイルを選ばない', () => {
      const files = [MARKER, entry('楽譜/.old/月光/月光.mxl'), entry('楽譜/悲愴/悲愴.mxl')]
      expect(selectedPaths(files)).toEqual(['楽譜/悲愴/悲愴.mxl'])
    })

    test('選んだフォルダ自体の名前が「.」で始まっても，中のファイルを選ぶ', () => {
      const files = [entry(`.scores/${FOLDER_MARKER_FILE_NAME}`, 0), entry('.scores/月光/月光.mxl')]
      expect(selectedPaths(files)).toEqual(['.scores/月光/月光.mxl'])
    })

    test('「\\」区切りの相対パスでも，「.」で始まるフォルダの中は選ばない', () => {
      const files = [
        entry(`楽譜\\${FOLDER_MARKER_FILE_NAME}`, 0),
        entry('楽譜\\.old\\月光.mxl'),
        entry('楽譜\\悲愴\\悲愴.mxl'),
      ]
      expect(selectedPaths(files)).toEqual(['楽譜\\悲愴\\悲愴.mxl'])
    })

    test('楽譜のファイルが無ければ，目印があっても選ぶものは空', () => {
      const selection = selectFolderScoreFiles([MARKER, entry('楽譜/メモ.txt')])
      expect(selection).toEqual({ hasMarker: true, fileIndices: [], duplicates: [] })
    })

    test('拡張子を除いた名前が同じ PDF と MusicXML は，別の種類なので両方選ぶ（重複ではない）', () => {
      const files = [MARKER, entry('楽譜/月光/月光.pdf'), entry('楽譜/原本/月光.mxl')]
      const selection = selectFolderScoreFiles(files)
      expect(selection).toEqual({ hasMarker: true, fileIndices: [1, 2], duplicates: [] })
    })
  })

  describe('重複', () => {
    test('同じ曲名・同じ種類のファイルが 2 つの場所にあれば，どちらも選ばず重複として返す', () => {
      const files = [MARKER, entry('楽譜/a/月光.mxl'), entry('楽譜/b/月光.mxl')]
      const selection = selectFolderScoreFiles(files)
      expect(selection).toEqual({
        hasMarker: true,
        fileIndices: [],
        duplicates: [
          { title: '月光', kind: 'musicxml', paths: ['楽譜/a/月光.mxl', '楽譜/b/月光.mxl'] },
        ],
      })
    })

    test('拡張子が違っても同じ種類（.mxl と .musicxml）なら重複になる', () => {
      const files = [MARKER, entry('楽譜/a/月光.mxl'), entry('楽譜/b/月光.musicxml')]
      const selection = selectFolderScoreFiles(files)
      if (!selection.hasMarker) throw new Error('目印があるはずのフォルダです')
      expect(selection.duplicates.map((item) => item.paths)).toEqual([
        ['楽譜/a/月光.mxl', '楽譜/b/月光.musicxml'],
      ])
    })

    test('3 つ以上の場所にあれば，すべてのパスを選んだ順に並べた重複 1 件になる', () => {
      const files = [
        MARKER,
        entry('楽譜/c/月光.pdf'),
        entry('楽譜/a/月光.pdf'),
        entry('楽譜/悲愴.pdf'),
        entry('楽譜/b/月光.pdf'),
      ]
      const selection = selectFolderScoreFiles(files)
      expect(selection).toEqual({
        hasMarker: true,
        fileIndices: [3],
        duplicates: [
          {
            title: '月光',
            kind: 'pdf',
            paths: ['楽譜/c/月光.pdf', '楽譜/a/月光.pdf', '楽譜/b/月光.pdf'],
          },
        ],
      })
    })

    test('重複していない種類（同じ曲の PDF）は選ばれる', () => {
      const files = [
        MARKER,
        entry('楽譜/a/月光.mxl'),
        entry('楽譜/b/月光.mxl'),
        entry('楽譜/a/月光.pdf'),
      ]
      expect(selectedPaths(files)).toEqual(['楽譜/a/月光.pdf'])
    })

    test('「.」で始まるフォルダの中のものは，重複の数に入れない', () => {
      const files = [MARKER, entry('楽譜/.old/月光.mxl'), entry('楽譜/月光/月光.mxl')]
      const selection = selectFolderScoreFiles(files)
      expect(selection).toEqual({ hasMarker: true, fileIndices: [2], duplicates: [] })
    })

    test('曲名はファイル名から決め，フォルダの名前は使わない（別のフォルダの同じファイル名は重複）', () => {
      const files = [MARKER, entry('楽譜/第1楽章/score.mxl'), entry('楽譜/第2楽章/score.mxl')]
      const selection = selectFolderScoreFiles(files)
      if (!selection.hasMarker) throw new Error('目印があるはずのフォルダです')
      expect(selection.duplicates.map((item) => item.title)).toEqual(['score'])
    })
  })
})

describe('compareFileFingerprints', () => {
  test('大きさが違えば，ハッシュが無くても変更あり', () => {
    expect(
      compareFileFingerprints({ sizeBytes: 100, sha256: null }, { sizeBytes: 101, sha256: null }),
    ).toBe('changed')
  })

  test('大きさが違えば，ハッシュが同じでも変更あり', () => {
    expect(
      compareFileFingerprints(
        { sizeBytes: 100, sha256: hash('a') },
        { sizeBytes: 101, sha256: hash('a') },
      ),
    ).toBe('changed')
  })

  test('大きさもハッシュも同じなら，同じ', () => {
    expect(
      compareFileFingerprints(
        { sizeBytes: 100, sha256: hash('a') },
        { sizeBytes: 100, sha256: hash('a') },
      ),
    ).toBe('same')
  })

  test('大きさが同じでハッシュが違えば，変更あり', () => {
    expect(
      compareFileFingerprints(
        { sizeBytes: 100, sha256: hash('a') },
        { sizeBytes: 100, sha256: hash('b') },
      ),
    ).toBe('changed')
  })

  test('大きさが同じで，選んだ側のハッシュだけが無ければ，ハッシュが要る', () => {
    expect(
      compareFileFingerprints(
        { sizeBytes: 100, sha256: null },
        { sizeBytes: 100, sha256: hash('a') },
      ),
    ).toBe('needs-hash')
  })

  test('大きさが同じで，保存済みの側のハッシュだけが無ければ，ハッシュが要る', () => {
    expect(
      compareFileFingerprints(
        { sizeBytes: 100, sha256: hash('a') },
        { sizeBytes: 100, sha256: null },
      ),
    ).toBe('needs-hash')
  })

  test('大きさが同じで，両方のハッシュが無ければ，ハッシュが要る', () => {
    expect(
      compareFileFingerprints({ sizeBytes: 0, sha256: null }, { sizeBytes: 0, sha256: null }),
    ).toBe('needs-hash')
  })
})

describe('reviewScoreImport', () => {
  test('比べた結果が同じものは「同じ」に，違うものは「変更あり」に分ける', () => {
    const result = reviewScoreImport(
      plan({ replacements: [existingPlan(0), existingPlan(1)] }),
      new Map([
        [0, 'same'],
        [1, 'changed'],
      ]),
      [],
    )
    expect(result.unchanged).toEqual([existingPlan(0)])
    expect(result.changed).toEqual([existingPlan(1)])
  })

  test('比べた結果が無いファイル（比べられなかった）は，どの区分にも入れない', () => {
    const result = reviewScoreImport(
      plan({ replacements: [existingPlan(0), existingPlan(1)] }),
      new Map([[1, 'changed']]),
      [],
    )
    expect(result.changed).toEqual([existingPlan(1)])
    expect(result.unchanged).toEqual([])
  })

  test('新しい曲と，既にある曲に足すものは，そのまま渡る', () => {
    const newScores = [newScore('月光', [0, 'pdf'], [1, 'musicxml'])]
    const additions = [existingPlan(2, 'pdf')]
    const result = reviewScoreImport(plan({ newScores, additions }), new Map(), [])
    expect(result.newScores).toEqual(newScores)
    expect(result.additions).toEqual(additions)
  })

  test('重複は，そのまま一覧に入る', () => {
    const duplicates = [duplicate('月光')]
    const result = reviewScoreImport(plan(), new Map(), duplicates)
    expect(result.duplicates).toEqual(duplicates)
  })
})

describe('addedImportFilesOf', () => {
  test('新しい曲のファイルと，既にある曲に足すファイルを，選んだ順に並べる', () => {
    const result = addedImportFilesOf(
      review({
        newScores: [newScore('悲愴', [3, 'pdf']), newScore('月光', [0, 'pdf'], [4, 'musicxml'])],
        additions: [existingPlan(1, 'pdf', '別れの曲')],
      }),
    )
    expect(result).toEqual([
      { title: '月光', kind: 'pdf', fileIndex: 0 },
      { title: '別れの曲', kind: 'pdf', fileIndex: 1 },
      { title: '悲愴', kind: 'pdf', fileIndex: 3 },
      { title: '月光', kind: 'musicxml', fileIndex: 4 },
    ])
  })

  test('「変更あり」「同じ」は含めない', () => {
    const result = addedImportFilesOf(
      review({ changed: [existingPlan(0)], unchanged: [existingPlan(1)] }),
    )
    expect(result).toEqual([])
  })
})

describe('importFileIndicesOf', () => {
  test('新しい曲・足すもの・上書きを選んだものの添字を，小さい順に返す', () => {
    const changed = [existingPlan(1), existingPlan(4)]
    const result = importFileIndicesOf(
      review({
        newScores: [newScore('月光', [5, 'pdf'], [2, 'musicxml'])],
        additions: [existingPlan(3, 'pdf')],
        changed,
        unchanged: [existingPlan(0)],
      }),
      [changed[1] ?? existingPlan(4)],
    )
    expect(result).toEqual([2, 3, 4, 5])
  })

  test('上書きを 1 つも選ばなければ，「変更あり」のファイルは含めない', () => {
    const result = importFileIndicesOf(review({ changed: [existingPlan(0)] }), [])
    expect(result).toEqual([])
  })

  test('同じ添字が重なっても 1 つにする', () => {
    const result = importFileIndicesOf(review({ additions: [existingPlan(1, 'pdf')] }), [
      existingPlan(1, 'pdf'),
    ])
    expect(result).toEqual([1])
  })
})

describe('excludeImportFiles', () => {
  test('除くファイルが無ければ，一覧も上書きするものもそのまま', () => {
    const original = review({
      newScores: [newScore('月光', [0, 'pdf'])],
      additions: [existingPlan(1, 'pdf')],
      changed: [existingPlan(2)],
    })
    const result = excludeImportFiles(original, [existingPlan(2)], new Set())
    expect(result).toEqual({ review: original, overwrites: [existingPlan(2)] })
  })

  test('新しい曲のファイルの一部を除くと，残りのファイルだけでその曲を作る', () => {
    const result = excludeImportFiles(
      review({ newScores: [newScore('月光', [0, 'pdf'], [1, 'musicxml'])] }),
      [],
      new Set([0]),
    )
    expect(result.review.newScores).toEqual([newScore('月光', [1, 'musicxml'])])
  })

  test('新しい曲のファイルがすべて除かれたら，その曲も除く', () => {
    const result = excludeImportFiles(
      review({ newScores: [newScore('月光', [0, 'pdf']), newScore('悲愴', [1, 'pdf'])] }),
      [],
      new Set([0]),
    )
    expect(result.review.newScores).toEqual([newScore('悲愴', [1, 'pdf'])])
  })

  test('足すもの・変更あり・同じ・上書きするものから，除く添字のものを外す', () => {
    const result = excludeImportFiles(
      review({
        additions: [existingPlan(0, 'pdf'), existingPlan(1, 'pdf')],
        changed: [existingPlan(2), existingPlan(3)],
        unchanged: [existingPlan(4), existingPlan(5)],
      }),
      [existingPlan(2), existingPlan(3)],
      new Set([1, 3, 5]),
    )
    expect(result.review.additions).toEqual([existingPlan(0, 'pdf')])
    expect(result.review.changed).toEqual([existingPlan(2)])
    expect(result.review.unchanged).toEqual([existingPlan(4)])
    expect(result.overwrites).toEqual([existingPlan(2)])
  })

  test('重複はそのまま残す', () => {
    const duplicates = [duplicate('月光')]
    const result = excludeImportFiles(review({ duplicates }), [], new Set([0, 1]))
    expect(result.review.duplicates).toEqual(duplicates)
  })
})

describe('importNextStepOf', () => {
  describe('楽譜を追加（files）', () => {
    test('新しく追加するものだけなら，確認せずに取り込む', () => {
      expect(importNextStepOf(review({ newScores: [newScore('月光', [0, 'pdf'])] }), 'files')).toBe(
        'import',
      )
    })

    test('既にある曲に足すものだけでも，確認せずに取り込む', () => {
      expect(importNextStepOf(review({ additions: [existingPlan(0, 'pdf')] }), 'files')).toBe(
        'import',
      )
    })

    test('変更ありが 1 件でもあれば，確認を出す', () => {
      expect(
        importNextStepOf(
          review({ newScores: [newScore('月光', [0, 'pdf'])], changed: [existingPlan(1)] }),
          'files',
        ),
      ).toBe('confirm')
    })

    test('新しく追加するものと同じものが混ざっても，変更が無ければ確認せずに取り込む', () => {
      expect(
        importNextStepOf(
          review({ newScores: [newScore('月光', [0, 'pdf'])], unchanged: [existingPlan(1)] }),
          'files',
        ),
      ).toBe('import')
    })

    test('すべて保存済みのものと同じなら，「すべて最新です」と知らせる', () => {
      expect(importNextStepOf(review({ unchanged: [existingPlan(0)] }), 'files')).toBe('up-to-date')
    })

    test('取り込めるものが何も無ければ，何もしない', () => {
      expect(importNextStepOf(review(), 'files')).toBe('nothing')
    })
  })

  describe('フォルダから追加（folder）', () => {
    test('新しく追加するものだけでも，必ず確認を出す', () => {
      expect(
        importNextStepOf(review({ newScores: [newScore('月光', [0, 'pdf'])] }), 'folder'),
      ).toBe('confirm')
    })

    test('変更ありがあれば，確認を出す', () => {
      expect(importNextStepOf(review({ changed: [existingPlan(0)] }), 'folder')).toBe('confirm')
    })

    test('すべて保存済みのものと同じなら，確認を出さずに「すべて最新です」と知らせる', () => {
      expect(importNextStepOf(review({ unchanged: [existingPlan(0)] }), 'folder')).toBe(
        'up-to-date',
      )
    })

    test('同じものと重複だけなら，「すべて最新です」と知らせる（追加も変更も無い）', () => {
      expect(
        importNextStepOf(
          review({ unchanged: [existingPlan(0)], duplicates: [duplicate('悲愴')] }),
          'folder',
        ),
      ).toBe('up-to-date')
    })

    test('重複だけなら，何もしない', () => {
      expect(importNextStepOf(review({ duplicates: [duplicate('月光')] }), 'folder')).toBe(
        'nothing',
      )
    })
  })

  describe('保存済みのものと比べられなかったファイルがあるとき', () => {
    test.each(['files', 'folder'] as const)(
      '残りがすべて同じでも，「すべて最新です」とは知らせない（%s）',
      (source) => {
        expect(importNextStepOf(review({ unchanged: [existingPlan(0)] }), source, 1)).toBe(
          'not-compared',
        )
      },
    )

    test.each(['files', 'folder'] as const)(
      'ほかに何も無くても，取り込めるものが無いとは知らせない（%s）',
      (source) => {
        expect(importNextStepOf(review(), source, 1)).toBe('not-compared')
      },
    )

    test('追加や変更があれば，これまでどおり確認を出すか取り込む', () => {
      const added = review({ newScores: [newScore('月光', [0, 'pdf'])] })
      expect(importNextStepOf(added, 'files', 1)).toBe('import')
      expect(importNextStepOf(added, 'folder', 1)).toBe('confirm')
      expect(importNextStepOf(review({ changed: [existingPlan(0)] }), 'files', 1)).toBe('confirm')
    })
  })
})
