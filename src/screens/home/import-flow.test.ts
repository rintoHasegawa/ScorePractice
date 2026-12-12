import { describe, expect, test } from 'vitest'
import { AppError } from '../../domain/app-error.ts'
import { duplicateMessageOf, importedNoticeOf, storageFailureMessage } from './import-flow.ts'
import type { ImportSummary } from './import-flow.ts'

// 取り込みの結果のメッセージ（SPEC_01「ホーム画面 > ライブラリ」の「取り込みの確認」）を確かめる．

/** 何もしなかった結果から一部だけを変えたもの */
function summary(overrides: Partial<ImportSummary> = {}): ImportSummary {
  return {
    createdCount: 0,
    filledCount: 0,
    overwrittenCount: 0,
    unchangedCount: 0,
    messages: [],
    ...overrides,
  }
}

describe('importedNoticeOf', () => {
  test('曲を追加し，ファイルを上書きしたときは，両方を続けて知らせる', () => {
    expect(importedNoticeOf(summary({ createdCount: 1, overwrittenCount: 2 }))).toBe(
      '1 曲を追加しました．2 つのファイルを上書きしました．',
    )
  })

  test('既にある曲に足したファイルの数を知らせる', () => {
    expect(importedNoticeOf(summary({ filledCount: 1 }))).toContain('1 つのファイル')
  })

  test('同じため何もしなかったファイルの数を知らせる', () => {
    expect(importedNoticeOf(summary({ createdCount: 1, unchangedCount: 3 }))).toContain(
      '3 つのファイルは保存済みのものと同じ',
    )
  })

  test('何もしなかったときは，知らせない（null）', () => {
    expect(importedNoticeOf(summary())).toBeNull()
  })

  test('保存できなかったものだけのときも，知らせない（失敗は別に出す）', () => {
    expect(importedNoticeOf(summary({ messages: ['保存できませんでした．'] }))).toBeNull()
  })
})

describe('duplicateMessageOf', () => {
  test('曲名・種類・重なったファイルの場所をすべて含める', () => {
    const message = duplicateMessageOf({
      title: '月光',
      kind: 'musicxml',
      paths: ['楽譜/a/月光.mxl', '楽譜/b/月光.mxl', '楽譜/c/月光.musicxml'],
    })
    expect(message).toContain('「月光」')
    expect(message).toContain('MusicXML')
    expect(message).toContain('「楽譜/a/月光.mxl」')
    expect(message).toContain('「楽譜/b/月光.mxl」')
    expect(message).toContain('「楽譜/c/月光.musicxml」')
  })

  test('どれも取り込まなかったことと，どうすればよいかを伝える', () => {
    const message = duplicateMessageOf({
      title: '月光',
      kind: 'pdf',
      paths: ['楽譜/a/月光.pdf', '楽譜/b/月光.pdf'],
    })
    expect(message).toContain('どれも取り込みませんでした')
    expect(message).toContain('1 つにしてから')
  })
})

describe('storageFailureMessage', () => {
  test('ファイル名を添えて，保存できなかった理由を出す', () => {
    const error = new AppError('storage-failed', '端末の空き容量が足りません．')
    expect(storageFailureMessage(['月光.pdf', '月光.mxl'], error)).toBe(
      '「月光.pdf」，「月光.mxl」を保存できませんでした．端末の空き容量が足りません．',
    )
  })

  test('ファイル名が無ければ，理由だけを出す', () => {
    const error = new AppError('storage-failed', '端末の空き容量が足りません．')
    expect(storageFailureMessage([], error)).toBe('端末の空き容量が足りません．')
  })

  test('AppError でない例外（プログラムの誤り）は投げ直す', () => {
    const error = new TypeError('想定していない例外')
    expect(() => storageFailureMessage(['月光.pdf'], error)).toThrow(error)
  })
})
