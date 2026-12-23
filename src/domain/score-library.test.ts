import { describe, expect, test } from 'vitest'
import {
  MAX_SCORE_TITLE_LENGTH,
  checkScoreTitle,
  hasSameScoreInfo,
  hasScoreFile,
  newScoreRecord,
  parseScoreRecord,
  planScoreImport,
  scoreTitleFromFileName,
  sortScoresByLastOpened,
  withOverwriteUndone,
  withScoreFile,
} from './score-library.ts'
import type { ImportFileInfo, ScoreRecord } from './score-library.ts'
import { DEFAULT_SCORE_SETTINGS } from './score-settings.ts'

// ライブラリ（SPEC_01「ホーム画面 > ライブラリ」，SPEC_02「保存」の ScoreRecord）の計算を確かめる．

/** 既定値から一部だけを変えた楽譜 1 曲の情報 */
function record(overrides: Partial<ScoreRecord> = {}): ScoreRecord {
  return {
    id: 'id-1',
    title: '曲',
    hasPdf: true,
    hasMusicXml: true,
    addedAt: 1000,
    lastOpenedAt: 1000,
    settings: DEFAULT_SCORE_SETTINGS,
    ...overrides,
  }
}

/** 中身のある（1 KB の）ファイルの情報 */
function file(name: string, sizeBytes = 1024): ImportFileInfo {
  return { name, sizeBytes }
}

describe('newScoreRecord', () => {
  test('PDF と MusicXML の両方を持つ曲は，両方の印が付く', () => {
    const created = newScoreRecord('a', '月光', ['pdf', 'musicxml'], 5000)
    expect(created.hasPdf).toBe(true)
    expect(created.hasMusicXml).toBe(true)
  })

  test('PDF だけの曲は，MusicXML の印が付かない', () => {
    const created = newScoreRecord('a', '月光', ['pdf'], 5000)
    expect(created.hasPdf).toBe(true)
    expect(created.hasMusicXml).toBe(false)
  })

  test('MusicXML だけの曲は，PDF の印が付かない', () => {
    const created = newScoreRecord('a', '月光', ['musicxml'], 5000)
    expect(created.hasPdf).toBe(false)
    expect(created.hasMusicXml).toBe(true)
  })

  test('取り込んだ時刻が，最後に開いた時刻にもなる（まだ開いていない曲）', () => {
    const created = newScoreRecord('a', '月光', ['pdf'], 5000)
    expect(created.addedAt).toBe(5000)
    expect(created.lastOpenedAt).toBe(5000)
  })

  test('ID と曲名は渡したもの，設定は既定値になる', () => {
    const created = newScoreRecord('abc', '月光', ['pdf'], 5000)
    expect(created.id).toBe('abc')
    expect(created.title).toBe('月光')
    expect(created.settings).toEqual(DEFAULT_SCORE_SETTINGS)
  })
})

describe('hasScoreFile', () => {
  test.each([
    { hasPdf: true, hasMusicXml: false },
    { hasPdf: false, hasMusicXml: true },
  ])('PDF・MusicXML のそれぞれについて，その種類の印どおりに答える（%o）', (marks) => {
    expect(hasScoreFile(marks, 'pdf')).toBe(marks.hasPdf)
    expect(hasScoreFile(marks, 'musicxml')).toBe(marks.hasMusicXml)
  })
})

describe('withScoreFile', () => {
  const withLoop = record({
    hasPdf: false,
    hasMusicXml: false,
    settings: { ...DEFAULT_SCORE_SETTINGS, loop: { start: 1, end: 2 }, tempoRate: 0.7 },
  })

  test('PDF を入れると PDF の印が付く', () => {
    expect(withScoreFile(withLoop, 'pdf').hasPdf).toBe(true)
  })

  test('PDF を入れてもループの範囲は残る', () => {
    expect(withScoreFile(withLoop, 'pdf').settings.loop).toEqual({ start: 1, end: 2 })
  })

  test('MusicXML を入れると MusicXML の印が付く', () => {
    expect(withScoreFile(withLoop, 'musicxml').hasMusicXml).toBe(true)
  })

  test('MusicXML を入れる（差し替える）と，ループの範囲が消える', () => {
    expect(withScoreFile(withLoop, 'musicxml').settings.loop).toBeNull()
  })

  test('MusicXML を入れても，ループ以外の設定は残る', () => {
    expect(withScoreFile(withLoop, 'musicxml').settings.tempoRate).toBeCloseTo(0.7)
  })

  test('元の情報は書き換えない', () => {
    const before = structuredClone(withLoop)
    withScoreFile(withLoop, 'musicxml')
    expect(withLoop).toEqual(before)
  })
})

describe('hasSameScoreInfo', () => {
  test('設定だけが違うなら同じとみなす', () => {
    const changed = record({ settings: { ...DEFAULT_SCORE_SETTINGS, tempoRate: 0.7 } })
    expect(hasSameScoreInfo(record(), changed)).toBe(true)
  })

  test.each([
    { title: '別の曲名' },
    { hasPdf: false },
    { hasMusicXml: false },
    { addedAt: 1 },
    { lastOpenedAt: 1 },
  ])('設定以外が違えば違うとみなす（%o）', (change) => {
    expect(hasSameScoreInfo(record(), record(change))).toBe(false)
  })
})

describe('withOverwriteUndone', () => {
  const written = record({ title: '古い曲名', hasPdf: false, lastOpenedAt: 1000 })
  const previous = record({ title: '新しい曲名', hasPdf: true, lastOpenedAt: 2000 })

  test('上書きしたままの項目は，上書きする前の値に戻る', () => {
    expect(withOverwriteUndone(written, written, previous)).toEqual(previous)
  })

  test('上書きの後にさらに変わった項目は今の値のまま残り，他の項目は戻る', () => {
    const current = { ...written, title: 'もっと新しい曲名' }
    expect(withOverwriteUndone(current, written, previous)).toEqual({
      ...previous,
      title: 'もっと新しい曲名',
    })
  })

  test('設定は，上書きしたものでも戻さない', () => {
    const settings = { ...DEFAULT_SCORE_SETTINGS, tempoRate: 0.7 }
    const saved = { ...written, settings }
    expect(withOverwriteUndone(saved, saved, previous).settings).toEqual(settings)
  })
})

describe('sortScoresByLastOpened', () => {
  test('最後に開いた時刻が新しい順に並ぶ', () => {
    const records = [
      record({ id: 'old', lastOpenedAt: 100 }),
      record({ id: 'new', lastOpenedAt: 300 }),
      record({ id: 'mid', lastOpenedAt: 200 }),
    ]
    expect(sortScoresByLastOpened(records).map((r) => r.id)).toEqual(['new', 'mid', 'old'])
  })

  test('取り込んだばかりの（まだ開いていない）曲は，前に開いた曲より上に来る', () => {
    const opened = record({ id: 'opened', addedAt: 100, lastOpenedAt: 200 })
    const added = newScoreRecord('added', '新しい曲', ['pdf'], 300)
    expect(sortScoresByLastOpened([opened, added]).map((r) => r.id)).toEqual(['added', 'opened'])
  })

  test('元の配列の並びは変えない', () => {
    const records = [record({ id: 'a', lastOpenedAt: 1 }), record({ id: 'b', lastOpenedAt: 2 })]
    sortScoresByLastOpened(records)
    expect(records.map((r) => r.id)).toEqual(['a', 'b'])
  })

  test('空の一覧は空のまま', () => {
    expect(sortScoresByLastOpened([])).toEqual([])
  })
})

describe('checkScoreTitle', () => {
  test('前後の空白を除いた曲名になる', () => {
    expect(checkScoreTitle('  月光  ')).toEqual({ isValid: true, title: '月光' })
  })

  test('途中の空白は残る', () => {
    expect(checkScoreTitle('Moonlight Sonata')).toEqual({
      isValid: true,
      title: 'Moonlight Sonata',
    })
  })

  test('空の曲名にはできない', () => {
    expect(checkScoreTitle('').isValid).toBe(false)
  })

  test('空白だけの曲名にはできない', () => {
    expect(checkScoreTitle(' 　\t ').isValid).toBe(false)
  })

  test('空の曲名の理由が日本語で示される', () => {
    const result = checkScoreTitle('')
    expect(result.isValid ? '' : result.message).toMatch(/曲名/)
  })

  test('ちょうど 100 文字の曲名にはできる', () => {
    const title = 'あ'.repeat(MAX_SCORE_TITLE_LENGTH)
    expect(checkScoreTitle(title)).toEqual({ isValid: true, title })
  })

  test('101 文字の曲名にはできない', () => {
    expect(checkScoreTitle('あ'.repeat(MAX_SCORE_TITLE_LENGTH + 1)).isValid).toBe(false)
  })

  test('前後の空白を除いて 100 文字なら曲名にできる', () => {
    const title = 'a'.repeat(MAX_SCORE_TITLE_LENGTH)
    expect(checkScoreTitle(`  ${title}  `)).toEqual({ isValid: true, title })
  })

  test('長すぎる曲名の理由には上限の文字数が示される', () => {
    const result = checkScoreTitle('a'.repeat(150))
    expect(result.isValid ? '' : result.message).toContain('100')
  })
})

describe('scoreTitleFromFileName', () => {
  test('拡張子を除いたファイル名が曲名になる', () => {
    expect(scoreTitleFromFileName('月光.pdf')).toBe('月光')
  })

  test.each(['song.musicxml', 'song.xml', 'song.mxl', 'song.PDF'])(
    '%s の曲名は song になる',
    (name) => {
      expect(scoreTitleFromFileName(name)).toBe('song')
    },
  )

  test('100 文字を超える名前は，100 文字に切った曲名になる', () => {
    const title = scoreTitleFromFileName(`${'a'.repeat(120)}.pdf`)
    expect(title).toBe('a'.repeat(MAX_SCORE_TITLE_LENGTH))
  })

  test('作った曲名は，曲名の検査を通る', () => {
    const title = scoreTitleFromFileName(`${'a'.repeat(120)}.pdf`)
    expect(checkScoreTitle(title).isValid).toBe(true)
  })
})

describe('parseScoreRecord', () => {
  test('形の正しい値は，そのまま使われる', () => {
    const saved = record({
      settings: { ...DEFAULT_SCORE_SETTINGS, hands: 'left', loop: { start: 0, end: 1 } },
    })
    expect(parseScoreRecord(saved)).toEqual(saved)
  })

  test.each([null, undefined, 'score', 1])(
    'オブジェクトでない値（%s）は一覧に出さない',
    (value) => {
      expect(parseScoreRecord(value)).toBeNull()
    },
  )

  test.each([
    ['ID が無い', { id: undefined }],
    ['ID が空', { id: '' }],
    ['曲名が文字列でない', { title: 1 }],
    ['PDF の有無が真偽値でない', { hasPdf: 'yes' }],
    ['MusicXML の有無が無い', { hasMusicXml: undefined }],
    ['取り込んだ時刻が数でない', { addedAt: '2026' }],
    ['取り込んだ時刻が NaN', { addedAt: Number.NaN }],
  ])('欠かせない項目の壊れた曲（%s）は一覧に出さない', (_label, broken) => {
    expect(parseScoreRecord({ ...record(), ...broken })).toBeNull()
  })

  test('最後に開いた時刻が壊れていたら，取り込んだ時刻を使う', () => {
    const parsed = parseScoreRecord({ ...record({ addedAt: 1234 }), lastOpenedAt: 'x' })
    expect(parsed?.lastOpenedAt).toBe(1234)
  })

  test('設定が無い曲は，設定を既定値にして一覧に出す', () => {
    const parsed = parseScoreRecord({ ...record(), settings: undefined })
    expect(parsed?.settings).toEqual(DEFAULT_SCORE_SETTINGS)
  })

  test('設定の壊れた項目は既定値に直す（他の項目は残す）', () => {
    const parsed = parseScoreRecord({
      ...record(),
      settings: { ...DEFAULT_SCORE_SETTINGS, hands: 'right', tempoRate: 3 },
    })
    expect(parsed?.settings).toEqual({ ...DEFAULT_SCORE_SETTINGS, hands: 'right', tempoRate: 1 })
  })
})

describe('planScoreImport', () => {
  describe('新しい曲', () => {
    test('PDF を 1 つ選ぶと，ファイル名（拡張子を除く）を曲名にした 1 曲になる', () => {
      const plan = planScoreImport([file('月光.pdf')], [])
      expect(plan.newScores).toEqual([{ title: '月光', files: [{ fileIndex: 0, kind: 'pdf' }] }])
    })

    test('拡張子を除いた名前が同じ PDF と MusicXML は 1 曲にまとまる', () => {
      const plan = planScoreImport([file('月光.pdf'), file('月光.musicxml')], [])
      expect(plan.newScores).toEqual([
        {
          title: '月光',
          files: [
            { fileIndex: 0, kind: 'pdf' },
            { fileIndex: 1, kind: 'musicxml' },
          ],
        },
      ])
    })

    test.each(['月光.xml', '月光.mxl'])('PDF と %s も 1 曲にまとまる', (name) => {
      const plan = planScoreImport([file(name), file('月光.pdf')], [])
      expect(plan.newScores).toHaveLength(1)
      expect(plan.newScores[0]?.files.map((f) => f.kind).sort()).toEqual(['musicxml', 'pdf'])
    })

    test('名前の違うファイルは別の曲になる（選んだ順）', () => {
      const plan = planScoreImport([file('B.pdf'), file('A.musicxml')], [])
      expect(plan.newScores.map((s) => s.title)).toEqual(['B', 'A'])
    })

    test('ファイルを選ばなかったときは何もしない', () => {
      expect(planScoreImport([], [])).toEqual({
        rejections: [],
        newScores: [],
        additions: [],
        replacements: [],
      })
    })
  })

  describe('取り込まないファイル', () => {
    test('対応していない種類のファイルは，ファイル名と理由を出して取り込まない', () => {
      const plan = planScoreImport([file('memo.txt')], [])
      expect(plan.newScores).toEqual([])
      expect(plan.rejections).toHaveLength(1)
      expect(plan.rejections[0]?.fileName).toBe('memo.txt')
      expect(plan.rejections[0]?.message).toContain('memo.txt')
    })

    test('中身が空のファイルは，ファイル名と理由を出して取り込まない', () => {
      const plan = planScoreImport([file('空.pdf', 0)], [])
      expect(plan.newScores).toEqual([])
      expect(plan.rejections[0]?.fileName).toBe('空.pdf')
      expect(plan.rejections[0]?.message).toContain('空')
    })

    test('対応していないファイルが混ざっていても，残りは取り込む', () => {
      const plan = planScoreImport([file('memo.txt'), file('月光.pdf'), file('空.xml', 0)], [])
      expect(plan.newScores.map((s) => s.title)).toEqual(['月光'])
      expect(plan.rejections.map((r) => r.fileName)).toEqual(['memo.txt', '空.xml'])
    })

    test('取り込まないファイルの理由は空でない', () => {
      const plan = planScoreImport([file('memo.txt'), file('空.pdf', 0)], [])
      for (const rejection of plan.rejections) expect(rejection.message).not.toBe('')
    })

    test('同じ名前・同じ種類のファイル（a.xml と a.musicxml）は，先に選んだ方だけを使う', () => {
      const plan = planScoreImport([file('a.xml'), file('a.musicxml')], [])
      expect(plan.newScores).toEqual([{ title: 'a', files: [{ fileIndex: 0, kind: 'musicxml' }] }])
    })

    test('同じ名前・同じ種類の 2 つ目のファイルは，理由を出して取り込まない', () => {
      const plan = planScoreImport([file('a.xml'), file('a.musicxml')], [])
      expect(plan.rejections).toHaveLength(1)
      expect(plan.rejections[0]?.fileName).toBe('a.musicxml')
      expect(plan.rejections[0]?.message).toContain('a.musicxml')
    })

    test('同じ名前・同じ種類のファイルが 3 つあれば，2 つ目と 3 つ目を取り込まない', () => {
      const plan = planScoreImport([file('a.mxl'), file('a.xml'), file('a.musicxml')], [])
      expect(plan.newScores[0]?.files).toEqual([{ fileIndex: 0, kind: 'musicxml' }])
      expect(plan.rejections.map((r) => r.fileName)).toEqual(['a.xml', 'a.musicxml'])
    })

    test('同じ名前・同じ種類のファイルの前のほうが空なら，後のほうを使う', () => {
      const plan = planScoreImport([file('a.xml', 0), file('a.musicxml')], [])
      expect(plan.newScores[0]?.files).toEqual([{ fileIndex: 1, kind: 'musicxml' }])
      expect(plan.rejections.map((r) => r.fileName)).toEqual(['a.xml'])
    })
  })

  describe('既にある曲と同じ曲名', () => {
    test('その曲に無い種類なら，新しい曲を作らず，確かめずに足す', () => {
      const existing = record({ id: 'moon', title: '月光', hasPdf: true, hasMusicXml: false })
      const plan = planScoreImport([file('月光.musicxml')], [existing])
      expect(plan.newScores).toEqual([])
      expect(plan.replacements).toEqual([])
      expect(plan.additions).toEqual([
        { scoreId: 'moon', title: '月光', file: { fileIndex: 0, kind: 'musicxml' } },
      ])
    })

    test('その曲に既にある種類なら，差し替えるかを確かめる', () => {
      const existing = record({ id: 'moon', title: '月光', hasPdf: true, hasMusicXml: false })
      const plan = planScoreImport([file('月光.pdf')], [existing])
      expect(plan.newScores).toEqual([])
      expect(plan.additions).toEqual([])
      expect(plan.replacements).toEqual([
        { scoreId: 'moon', title: '月光', file: { fileIndex: 0, kind: 'pdf' } },
      ])
    })

    test('PDF と MusicXML を一緒に選ぶと，無い種類は足し，ある種類は確かめる', () => {
      const existing = record({ id: 'moon', title: '月光', hasPdf: false, hasMusicXml: true })
      const plan = planScoreImport([file('月光.pdf'), file('月光.xml')], [existing])
      expect(plan.additions.map((a) => a.file.kind)).toEqual(['pdf'])
      expect(plan.replacements.map((a) => a.file.kind)).toEqual(['musicxml'])
    })

    test('同じ曲名の曲が複数あるときは，最後に開いた曲に入れる', () => {
      const older = record({ id: 'older', title: '月光', hasMusicXml: false, lastOpenedAt: 100 })
      const newer = record({ id: 'newer', title: '月光', hasMusicXml: false, lastOpenedAt: 200 })
      const plan = planScoreImport([file('月光.musicxml')], [older, newer])
      expect(plan.additions.map((a) => a.scoreId)).toEqual(['newer'])
    })

    test('曲名の違う曲しか無ければ，新しい曲を作る', () => {
      const existing = record({ id: 'moon', title: '月光' })
      const plan = planScoreImport([file('悲愴.pdf')], [existing])
      expect(plan.newScores.map((s) => s.title)).toEqual(['悲愴'])
      expect(plan.additions).toEqual([])
      expect(plan.replacements).toEqual([])
    })

    test('既にある曲への追加と，新しい曲の追加が混ざっても，それぞれに分かれる', () => {
      const existing = record({ id: 'moon', title: '月光', hasPdf: true, hasMusicXml: false })
      const plan = planScoreImport([file('悲愴.pdf'), file('月光.musicxml')], [existing])
      expect(plan.newScores.map((s) => s.title)).toEqual(['悲愴'])
      expect(plan.additions.map((a) => a.scoreId)).toEqual(['moon'])
    })
  })
})
