import { describe, expect, test } from 'vitest'
import { AppError } from './app-error.ts'
import {
  assertScoreFileOpenable,
  canUseMode,
  createOpenedScore,
  detectScoreFileKind,
  initialModeOf,
  openingModeOf,
  scoreFileProblemOf,
  titleFromFileName,
} from './score-file.ts'
import type { OpenedScore } from './score-file.ts'

/** 指定した名前と中身のファイルを作る */
function makeFile(name: string, content = 'x'): File {
  return new File([content], name)
}

/** assertScoreFileOpenable が投げた例外を返す（投げなければ undefined） */
function errorFrom(fileName: string, sizeBytes: number, expectedKind: 'pdf' | 'musicxml'): unknown {
  try {
    assertScoreFileOpenable(fileName, sizeBytes, expectedKind)
  } catch (error: unknown) {
    return error
  }
  return undefined
}

describe('detectScoreFileKind', () => {
  test('.pdf は PDF と判定される', () => {
    expect(detectScoreFileKind('song.pdf')).toBe('pdf')
  })

  test.each(['song.musicxml', 'song.xml', 'song.mxl'])('%s は MusicXML と判定される', (name) => {
    expect(detectScoreFileKind(name)).toBe('musicxml')
  })

  test.each([
    ['SONG.PDF', 'pdf'],
    ['Song.Pdf', 'pdf'],
    ['SONG.MUSICXML', 'musicxml'],
    ['SONG.XML', 'musicxml'],
    ['SONG.MXL', 'musicxml'],
  ] as const)('大文字の拡張子 %s も %s と判定される', (name, kind) => {
    expect(detectScoreFileKind(name)).toBe(kind)
  })

  test.each(['song.txt', 'song.png', 'song.mid', 'song.mscz', 'song.pdf.txt'])(
    '対応外の拡張子 %s は判定されない',
    (name) => {
      expect(detectScoreFileKind(name)).toBeNull()
    },
  )

  test('拡張子が無い名前は判定されない', () => {
    expect(detectScoreFileKind('song')).toBeNull()
  })

  test('末尾がドットの名前は判定されない', () => {
    expect(detectScoreFileKind('song.')).toBeNull()
  })

  test('拡張子の前にドットを含む名前（a.b.musicxml）は最後の拡張子で判定される', () => {
    expect(detectScoreFileKind('a.b.musicxml')).toBe('musicxml')
  })

  test('拡張子に似た語で終わるだけの名前（songpdf）は判定されない', () => {
    expect(detectScoreFileKind('songpdf')).toBeNull()
  })

  test('空の名前は判定されない', () => {
    expect(detectScoreFileKind('')).toBeNull()
  })
})

describe('titleFromFileName', () => {
  test('拡張子を除いたファイル名が曲名になる', () => {
    expect(titleFromFileName('月光.pdf')).toBe('月光')
  })

  test('大文字の拡張子も除かれ，名前の大文字小文字はそのまま残る', () => {
    expect(titleFromFileName('Moonlight Sonata.MUSICXML')).toBe('Moonlight Sonata')
  })

  test('途中にドットを含む名前は最後の拡張子だけが除かれる', () => {
    expect(titleFromFileName('a.b.musicxml')).toBe('a.b')
  })

  test('拡張子が無い名前はそのまま曲名になる', () => {
    expect(titleFromFileName('song')).toBe('song')
  })

  test('.pdf だけの名前は，除くと空になるため名前がそのまま曲名になる', () => {
    expect(titleFromFileName('.pdf')).toBe('.pdf')
  })

  test('末尾がドットの名前はそのまま曲名になる', () => {
    expect(titleFromFileName('song.')).toBe('song.')
  })
})

describe('assertScoreFileOpenable', () => {
  test('「PDF を開く」で中身のある .pdf を選ぶと開ける', () => {
    expect(() => assertScoreFileOpenable('song.pdf', 100, 'pdf')).not.toThrow()
  })

  test.each(['song.musicxml', 'song.xml', 'song.mxl', 'SONG.MXL'])(
    '「MusicXML を開く」で中身のある %s を選ぶと開ける',
    (name) => {
      expect(() => assertScoreFileOpenable(name, 100, 'musicxml')).not.toThrow()
    },
  )

  test('大きさが 1 バイトのファイルは開ける', () => {
    expect(() => assertScoreFileOpenable('song.pdf', 1, 'pdf')).not.toThrow()
  })

  test('対応外の種類のファイルは file-unsupported の AppError になる', () => {
    const error = errorFrom('memo.txt', 100, 'pdf')
    expect(error).toBeInstanceOf(AppError)
    expect((error as AppError).kind).toBe('file-unsupported')
  })

  test('対応外の種類のメッセージにはファイル名が含まれる', () => {
    const error = errorFrom('memo.txt', 100, 'musicxml') as AppError
    expect(error.message).toContain('memo.txt')
  })

  test('対応外の種類のメッセージには，選べる種類（PDF と MusicXML）が示される', () => {
    const error = errorFrom('memo.txt', 100, 'pdf') as AppError
    expect(error.message).toContain('PDF')
    expect(error.message).toContain('MusicXML')
  })

  test('拡張子が無いファイルは file-unsupported の AppError になる', () => {
    const error = errorFrom('song', 100, 'pdf') as AppError
    expect(error).toBeInstanceOf(AppError)
    expect(error.kind).toBe('file-unsupported')
  })

  test('「MusicXML を開く」で .pdf を選ぶと file-unsupported の AppError になる', () => {
    const error = errorFrom('song.pdf', 100, 'musicxml') as AppError
    expect(error).toBeInstanceOf(AppError)
    expect(error.kind).toBe('file-unsupported')
  })

  test('「PDF を開く」で .musicxml を選ぶと file-unsupported の AppError になる', () => {
    const error = errorFrom('song.musicxml', 100, 'pdf') as AppError
    expect(error).toBeInstanceOf(AppError)
    expect(error.kind).toBe('file-unsupported')
  })

  test('種類違いのメッセージにはファイル名と，選び直す先のボタンが示される', () => {
    const error = errorFrom('song.pdf', 100, 'musicxml') as AppError
    expect(error.message).toContain('song.pdf')
    expect(error.message).toContain('PDF を開く')
  })

  test('種類違いと対応外の種類とでは，メッセージが異なる', () => {
    const mismatched = errorFrom('song.pdf', 100, 'musicxml') as AppError
    const unsupported = errorFrom('song.txt', 100, 'musicxml') as AppError
    expect(mismatched.message).not.toBe(unsupported.message)
  })

  test('大きさが 0 のファイルは file-unreadable の AppError になる', () => {
    const error = errorFrom('song.pdf', 0, 'pdf') as AppError
    expect(error).toBeInstanceOf(AppError)
    expect(error.kind).toBe('file-unreadable')
  })

  test('大きさが 0 のファイルのメッセージにはファイル名が含まれる', () => {
    const error = errorFrom('empty.musicxml', 0, 'musicxml') as AppError
    expect(error.message).toContain('empty.musicxml')
  })

  test('大きさが 0 で種類も違うときは，種類違いとして扱われる', () => {
    const error = errorFrom('empty.pdf', 0, 'musicxml') as AppError
    expect(error.kind).toBe('file-unsupported')
  })
})

describe('createOpenedScore', () => {
  test('PDF を開くと，曲名がファイル名から付き，PDF だけを持つ楽譜になる', () => {
    const file = makeFile('月光.pdf')
    const score = createOpenedScore(file, 'pdf')
    expect(score).toEqual({ title: '月光', pdf: file, musicXml: null })
  })

  test('MusicXML を開くと，曲名がファイル名から付き，MusicXML だけを持つ楽譜になる', () => {
    const file = makeFile('月光.musicxml')
    const score = createOpenedScore(file, 'musicxml')
    expect(score).toEqual({ title: '月光', pdf: null, musicXml: file })
  })
})

describe('canUseMode', () => {
  const file = makeFile('x')
  const pdfOnly: OpenedScore = { title: 't', pdf: file, musicXml: null }
  const musicXmlOnly: OpenedScore = { title: 't', pdf: null, musicXml: file }
  const both: OpenedScore = { title: 't', pdf: file, musicXml: file }

  test('PDF しか無い楽譜は見るだけモードを使える', () => {
    expect(canUseMode(pdfOnly, 'view')).toBe(true)
  })

  test('PDF しか無い楽譜は練習モードを使えない', () => {
    expect(canUseMode(pdfOnly, 'practice')).toBe(false)
  })

  test('MusicXML しか無い楽譜は練習モードを使える', () => {
    expect(canUseMode(musicXmlOnly, 'practice')).toBe(true)
  })

  test('MusicXML しか無い楽譜は見るだけモードを使えない', () => {
    expect(canUseMode(musicXmlOnly, 'view')).toBe(false)
  })

  test.each(['view', 'practice'] as const)('両方ある楽譜は %s モードを使える', (mode) => {
    expect(canUseMode(both, mode)).toBe(true)
  })
})

describe('initialModeOf', () => {
  const file = makeFile('x')

  test('PDF しか無い楽譜は見るだけモードで開く', () => {
    expect(initialModeOf({ title: 't', pdf: file, musicXml: null })).toBe('view')
  })

  test('MusicXML しか無い楽譜は練習モードで開く', () => {
    expect(initialModeOf({ title: 't', pdf: null, musicXml: file })).toBe('practice')
  })

  test('両方ある楽譜は，初回は練習モードで開く', () => {
    expect(initialModeOf({ title: 't', pdf: file, musicXml: file })).toBe('practice')
  })
})

describe('openingModeOf', () => {
  const file = makeFile('x')
  const pdfOnly: OpenedScore = { title: 't', pdf: file, musicXml: null }
  const musicXmlOnly: OpenedScore = { title: 't', pdf: null, musicXml: file }
  const both: OpenedScore = { title: 't', pdf: file, musicXml: file }

  test('両方ある楽譜は，前回が見るだけモードなら見るだけモードで開く', () => {
    expect(openingModeOf(both, 'view')).toBe('view')
  })

  test('両方ある楽譜は，前回が練習モードなら練習モードで開く', () => {
    expect(openingModeOf(both, 'practice')).toBe('practice')
  })

  test.each(['view', 'practice'] as const)(
    'PDF しか無い楽譜は，前回のモード（%s）によらず見るだけモードで開く',
    (lastMode) => {
      expect(openingModeOf(pdfOnly, lastMode)).toBe('view')
    },
  )

  test.each(['view', 'practice'] as const)(
    'MusicXML しか無い楽譜は，前回のモード（%s）によらず練習モードで開く',
    (lastMode) => {
      expect(openingModeOf(musicXmlOnly, lastMode)).toBe('practice')
    },
  )
})

describe('scoreFileProblemOf', () => {
  test.each(['song.pdf', 'song.musicxml', 'song.xml', 'song.mxl', 'SONG.PDF'])(
    '種類を問わないとき，中身のある %s は取り込める',
    (name) => {
      expect(scoreFileProblemOf(name, 100, null)).toBeNull()
    },
  )

  test('大きさが 1 バイトのファイルは取り込める', () => {
    expect(scoreFileProblemOf('song.pdf', 1, null)).toBeNull()
  })

  test('PDF を求めるとき，.pdf は取り込める', () => {
    expect(scoreFileProblemOf('song.pdf', 100, 'pdf')).toBeNull()
  })

  test('MusicXML を求めるとき，.mxl は取り込める', () => {
    expect(scoreFileProblemOf('song.mxl', 100, 'musicxml')).toBeNull()
  })

  test('対応外の種類のファイルは，ファイル名を含む理由が返る', () => {
    expect(scoreFileProblemOf('memo.txt', 100, null)).toContain('memo.txt')
  })

  test('対応外の種類の理由には，選べる種類（PDF と MusicXML）が示される', () => {
    const problem = scoreFileProblemOf('memo.txt', 100, null) ?? ''
    expect(problem).toContain('PDF')
    expect(problem).toContain('MusicXML')
  })

  test('拡張子が無いファイルは取り込めない', () => {
    expect(scoreFileProblemOf('song', 100, null)).not.toBeNull()
  })

  test('中身が空のファイルは，ファイル名を含む理由が返る', () => {
    expect(scoreFileProblemOf('empty.musicxml', 0, null)).toContain('empty.musicxml')
  })

  test('中身が空の理由と，対応外の種類の理由とは異なる', () => {
    expect(scoreFileProblemOf('empty.pdf', 0, null)).not.toBe(
      scoreFileProblemOf('empty.txt', 100, null),
    )
  })

  test('PDF を求めるときに MusicXML を選ぶと，ファイル名を含む理由が返る', () => {
    expect(scoreFileProblemOf('song.musicxml', 100, 'pdf')).toContain('song.musicxml')
  })

  test('MusicXML を求めるときに PDF を選ぶと，求める種類（MusicXML）が示される', () => {
    expect(scoreFileProblemOf('song.pdf', 100, 'musicxml')).toContain('MusicXML')
  })

  test('種類違いの理由は，古い「〜を開く」ボタンへの案内を含まない', () => {
    expect(scoreFileProblemOf('song.pdf', 100, 'musicxml')).not.toContain('を開く')
  })

  test('種類を求めるときでも，対応外の種類のファイルは取り込めない', () => {
    expect(scoreFileProblemOf('memo.txt', 100, 'pdf')).not.toBeNull()
  })

  test('種類違いで中身も空のときも，取り込めない', () => {
    expect(scoreFileProblemOf('empty.pdf', 0, 'musicxml')).not.toBeNull()
  })
})
