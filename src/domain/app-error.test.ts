import { describe, expect, test } from 'vitest'
import { AppError } from './app-error.ts'

describe('AppError', () => {
  test('Error の派生として投げて捕まえられ，instanceof で見分けられる', () => {
    const thrown = (() => {
      try {
        throw new AppError('file-unreadable', '読み込めませんでした．')
      } catch (error: unknown) {
        return error
      }
    })()
    expect(thrown).toBeInstanceOf(Error)
    expect(thrown).toBeInstanceOf(AppError)
  })

  test('渡した種類が kind に入る', () => {
    const error = new AppError('file-unsupported', 'この種類は読み込めません．')
    expect(error.kind).toBe('file-unsupported')
  })

  test('渡した日本語の文面がそのまま message に入る', () => {
    const message = '「a.txt」は読み込めない種類のファイルです．選び直してください．'
    const error = new AppError('file-unsupported', message)
    expect(error.message).toBe(message)
  })

  test('元になった例外を cause に残せる', () => {
    const original = new TypeError('failed to fetch')
    const error = new AppError('file-unreadable', '読み込めませんでした．', { cause: original })
    expect(error.cause).toBe(original)
  })

  test('元になった例外を渡さないときは cause が無い', () => {
    const error = new AppError('file-unreadable', '読み込めませんでした．')
    expect(error.cause).toBeUndefined()
  })

  test('name が AppError になり，ログで普通の Error と見分けられる', () => {
    const error = new AppError('file-unreadable', '読み込めませんでした．')
    expect(error.name).toBe('AppError')
  })

  test('普通の Error は AppError とみなされない', () => {
    expect(new Error('x')).not.toBeInstanceOf(AppError)
  })
})
