import { describe, expect, test } from 'vitest'
import { clampPageNumber, movePage, pagesInView, pagesToPrepare } from './page-navigation.ts'

// SPEC_01「見るだけモード」: スワイプ・端のタップで前後のページへ移る．
// 横向きの見開き（優先度 B）は 2 ページずつ送る．
// SPEC_02「PDF 表示」: 表示中のページに加えて前後のページも先に描いておく．

describe('movePage（1 ページ表示）', () => {
  test('次へ送ると，1 つ後のページになる', () => {
    expect(movePage(2, 'next', 4)).toBe(3)
  })

  test('前へ送ると，1 つ前のページになる', () => {
    expect(movePage(3, 'previous', 4)).toBe(2)
  })

  test('最初のページで前へ送っても，最初のページのまま', () => {
    expect(movePage(1, 'previous', 4)).toBe(1)
  })

  test('最後のページで次へ送っても，最後のページのまま', () => {
    expect(movePage(4, 'next', 4)).toBe(4)
  })

  test('最後の 1 つ前のページから次へ送ると，最後のページになる', () => {
    expect(movePage(3, 'next', 4)).toBe(4)
  })

  test('2 ページ目から前へ送ると，最初のページになる', () => {
    expect(movePage(2, 'previous', 4)).toBe(1)
  })

  test('1 ページだけの PDF では，次へも前へも動かない', () => {
    expect(movePage(1, 'next', 1)).toBe(1)
    expect(movePage(1, 'previous', 1)).toBe(1)
  })

  test('範囲の外のページ番号から送っても，結果は 1〜ページ数に収まる', () => {
    expect(movePage(10, 'next', 4)).toBe(4)
    expect(movePage(0, 'previous', 4)).toBe(1)
  })
})

describe('movePage（見開き表示）', () => {
  test('次へ送ると，2 ページ先に進む', () => {
    expect(movePage(1, 'next', 4, 2)).toBe(3)
  })

  test('前へ送ると，2 ページ前に戻る', () => {
    expect(movePage(3, 'previous', 4, 2)).toBe(1)
  })

  test('最後の見開きで次へ送っても，動かない', () => {
    expect(movePage(3, 'next', 4, 2)).toBe(3)
  })

  test('奇数ページの PDF で最後の 1 ページだけの画面へも送れる', () => {
    expect(movePage(3, 'next', 5, 2)).toBe(5)
  })

  test('最初の画面で前へ送っても，最初のページのまま', () => {
    expect(movePage(1, 'previous', 4, 2)).toBe(1)
  })
})

describe('movePage の引数の検査', () => {
  test('ページ数が 0 だとエラーになる', () => {
    expect(() => movePage(1, 'next', 0)).toThrow(Error)
  })

  test('ページ数が整数でないとエラーになる', () => {
    expect(() => movePage(1, 'next', 2.5)).toThrow(Error)
  })

  test('1 画面のページ数が 0 だとエラーになる', () => {
    expect(() => movePage(1, 'next', 4, 0)).toThrow(Error)
  })

  test('1 画面のページ数が整数でないとエラーになる', () => {
    expect(() => movePage(1, 'next', 4, 1.5)).toThrow(Error)
  })
})

describe('clampPageNumber', () => {
  test('範囲内のページ番号はそのまま', () => {
    expect(clampPageNumber(3, 4)).toBe(3)
  })

  test('0 以下は 1 になる', () => {
    expect(clampPageNumber(0, 4)).toBe(1)
    expect(clampPageNumber(-5, 4)).toBe(1)
  })

  test('ページ数を超える番号は最後のページになる', () => {
    expect(clampPageNumber(5, 4)).toBe(4)
  })

  test('範囲の両端（1 と最後のページ）はそのまま', () => {
    expect(clampPageNumber(1, 4)).toBe(1)
    expect(clampPageNumber(4, 4)).toBe(4)
  })

  test('ページ数が 1 未満だとエラーになる', () => {
    expect(() => clampPageNumber(1, 0)).toThrow(Error)
  })
})

describe('pagesInView', () => {
  test('1 ページ表示では，先頭のページだけ', () => {
    expect(pagesInView(2, 4)).toEqual([2])
  })

  test('見開き表示では，先頭のページから 2 ページ', () => {
    expect(pagesInView(1, 4, 2)).toEqual([1, 2])
  })

  test('見開き表示で最後のページを越える分は含めない', () => {
    expect(pagesInView(5, 5, 2)).toEqual([5])
  })

  test('1 ページだけの PDF を見開き表示にすると，その 1 ページだけ', () => {
    expect(pagesInView(1, 1, 2)).toEqual([1])
  })

  test('ページ数が 1 未満だとエラーになる', () => {
    expect(() => pagesInView(1, 0)).toThrow(Error)
  })
})

describe('pagesToPrepare', () => {
  test('途中のページでは，表示中・次・前のページを含む', () => {
    expect(pagesToPrepare(2, 4)).toEqual([2, 3, 1])
  })

  test('先頭は表示中のページになる（最初に描く）', () => {
    expect(pagesToPrepare(3, 4)[0]).toBe(3)
  })

  test('最初のページでは，前のページが無いため表示中と次のページだけ', () => {
    expect(pagesToPrepare(1, 4)).toEqual([1, 2])
  })

  test('最後のページでは，次のページが無いため表示中と前のページだけ', () => {
    expect(pagesToPrepare(4, 4)).toEqual([4, 3])
  })

  test('1 ページだけの PDF では，そのページだけ（重複しない）', () => {
    expect(pagesToPrepare(1, 1)).toEqual([1])
  })

  test('見開き表示では，表示中・次・前の画面のページを含み重複しない', () => {
    const pages = pagesToPrepare(3, 6, 2)
    expect([...pages].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6])
    expect(pages.slice(0, 2)).toEqual([3, 4])
  })

  test('ページ数が 1 未満だとエラーになる', () => {
    expect(() => pagesToPrepare(1, 0)).toThrow(Error)
  })
})
