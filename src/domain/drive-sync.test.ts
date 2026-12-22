import { describe, expect, test } from 'vitest'
import {
  DRIVE_FOLDER_MIME_TYPE,
  checkDriveSyncSettingsInput,
  driveChildrenQuery,
  driveFingerprintOf,
  driveItemKindOf,
  driveRelativePathOf,
  embeddedDriveClientIdOf,
  normalizeDriveSha256,
  parseDriveFolderId,
  parseDriveSizeBytes,
  parseDriveSyncSettings,
  planDriveSync,
} from './drive-sync.ts'
import type { DriveFileEntry } from './drive-sync.ts'
import type { ScoreRecord } from './score-library.ts'
import { DEFAULT_SCORE_SETTINGS } from './score-settings.ts'

// Google ドライブとの同期（SPEC_01「ホーム画面 > ライブラリ」の「ドライブと同期」，SPEC_02「Google ドライブとの同期」）の
// 計算を確かめる．ID・クライアント ID はすべて仮の値．

/** 仮のフォルダの ID（ドライブの ID に使われる文字だけの並び） */
const FOLDER_ID = 'fakeFolderId_0123-abc'

/** 仮の OAuth クライアント ID */
const CLIENT_ID = '000000000000-example.apps.googleusercontent.com'

/** アプリに組み込まれた，仮の OAuth クライアント ID（CLIENT_ID とは別の値） */
const EMBEDDED_CLIENT_ID = '111111111111-embedded.apps.googleusercontent.com'

/** ドライブのファイル 1 つ（相対パスの最後の部分をファイルの名前にする） */
function driveFile(relativePath: string, overrides: Partial<DriveFileEntry> = {}): DriveFileEntry {
  const name = relativePath.split('/').at(-1) ?? relativePath
  return {
    id: `id:${relativePath}`,
    name,
    relativePath,
    mimeType: 'application/octet-stream',
    sizeBytes: 1024,
    sha256: null,
    ...overrides,
  }
}

/** 楽譜のフォルダ「楽譜」の直下の目印のファイル */
const MARKER = driveFile('楽譜/ScorePractice.txt', { mimeType: 'text/plain', sizeBytes: 0 })

/** 既にある曲 1 つ */
function record(overrides: Partial<ScoreRecord> = {}): ScoreRecord {
  return {
    id: 'score-1',
    title: '月光',
    hasPdf: false,
    hasMusicXml: true,
    addedAt: 1000,
    lastOpenedAt: 1000,
    settings: DEFAULT_SCORE_SETTINGS,
    ...overrides,
  }
}

describe('parseDriveFolderId', () => {
  test('ID そのものを入れると，その ID になる', () => {
    expect(parseDriveFolderId(FOLDER_ID)).toBe(FOLDER_ID)
  })

  test('前後の空白は除く', () => {
    expect(parseDriveFolderId(`  ${FOLDER_ID}\n`)).toBe(FOLDER_ID)
  })

  test('共有のリンク（/drive/folders/<ID>?usp=sharing）から ID を取り出す', () => {
    expect(
      parseDriveFolderId(`https://drive.google.com/drive/folders/${FOLDER_ID}?usp=sharing`),
    ).toBe(FOLDER_ID)
  })

  test('アカウントの番号の入ったアドレス（/drive/u/0/folders/<ID>）から ID を取り出す', () => {
    expect(parseDriveFolderId(`https://drive.google.com/drive/u/0/folders/${FOLDER_ID}`)).toBe(
      FOLDER_ID,
    )
  })

  test('「open?id=<ID>」の形のアドレスから ID を取り出す', () => {
    expect(parseDriveFolderId(`https://drive.google.com/open?id=${FOLDER_ID}`)).toBe(FOLDER_ID)
  })

  test('Google ドライブでないアドレスからは取り出さない', () => {
    expect(parseDriveFolderId(`https://example.com/drive/folders/${FOLDER_ID}`)).toBeNull()
  })

  test('Google ドライブのアドレスでも，フォルダの ID が無ければ取り出さない', () => {
    expect(parseDriveFolderId('https://drive.google.com/drive/my-drive')).toBeNull()
  })

  test('空の入力からは取り出さない', () => {
    expect(parseDriveFolderId('   ')).toBeNull()
  })

  test('短すぎる文字列は ID とみなさない', () => {
    expect(parseDriveFolderId('abc')).toBeNull()
  })

  test('ID に使われない文字（空白・記号）を含む文字列は ID とみなさない', () => {
    expect(parseDriveFolderId('楽譜のフォルダ 0123456789')).toBeNull()
  })

  test("「'」を含む文字列は ID とみなさない（検索の式に入れるため）", () => {
    expect(parseDriveFolderId("abcdefghij'klmn")).toBeNull()
  })
})

describe('checkDriveSyncSettingsInput', () => {
  test('正しいクライアント ID とフォルダの URL なら，フォルダの ID を取り出した設定になる', () => {
    const check = checkDriveSyncSettingsInput(
      CLIENT_ID,
      `https://drive.google.com/drive/folders/${FOLDER_ID}`,
    )
    expect(check).toEqual({ isValid: true, settings: { clientId: CLIENT_ID, folderId: FOLDER_ID } })
  })

  test('クライアント ID の前後の空白は除く', () => {
    const check = checkDriveSyncSettingsInput(`  ${CLIENT_ID} `, FOLDER_ID)
    expect(check).toEqual({ isValid: true, settings: { clientId: CLIENT_ID, folderId: FOLDER_ID } })
  })

  test('クライアント ID が空なら，クライアント ID にだけメッセージが出る', () => {
    const check = checkDriveSyncSettingsInput('', FOLDER_ID)
    if (check.isValid) throw new Error('正しくない入力のはずです')
    expect(check.clientIdMessage).not.toBeNull()
    expect(check.folderMessage).toBeNull()
  })

  test('クライアント ID が「.apps.googleusercontent.com」で終わらなければ，メッセージが出る', () => {
    const check = checkDriveSyncSettingsInput('000000000000-example', FOLDER_ID)
    if (check.isValid) throw new Error('正しくない入力のはずです')
    expect(check.clientIdMessage).toContain('.apps.googleusercontent.com')
  })

  test('クライアント ID の途中に空白があれば，メッセージが出る', () => {
    const check = checkDriveSyncSettingsInput(
      '000000000000 example.apps.googleusercontent.com',
      FOLDER_ID,
    )
    expect(check.isValid).toBe(false)
  })

  test('フォルダが空なら，フォルダにだけメッセージが出る', () => {
    const check = checkDriveSyncSettingsInput(CLIENT_ID, '  ')
    if (check.isValid) throw new Error('正しくない入力のはずです')
    expect(check.clientIdMessage).toBeNull()
    expect(check.folderMessage).not.toBeNull()
  })

  test('フォルダの URL か ID として読めなければ，フォルダにメッセージが出る', () => {
    const check = checkDriveSyncSettingsInput(CLIENT_ID, 'https://example.com/x')
    if (check.isValid) throw new Error('正しくない入力のはずです')
    expect(check.folderMessage).not.toBeNull()
  })

  test('空のときと読めないときで，フォルダのメッセージは違う', () => {
    const empty = checkDriveSyncSettingsInput(CLIENT_ID, '')
    const unreadable = checkDriveSyncSettingsInput(CLIENT_ID, 'https://example.com/x')
    if (empty.isValid || unreadable.isValid) throw new Error('正しくない入力のはずです')
    expect(empty.folderMessage).not.toBe(unreadable.folderMessage)
  })

  test('両方とも正しくなければ，両方にメッセージが出る', () => {
    const check = checkDriveSyncSettingsInput('abc', 'xyz')
    if (check.isValid) throw new Error('正しくない入力のはずです')
    expect(check.clientIdMessage).not.toBeNull()
    expect(check.folderMessage).not.toBeNull()
  })
})

describe('embeddedDriveClientIdOf', () => {
  test('クライアント ID の形の値は，そのまま組み込みの ID になる', () => {
    expect(embeddedDriveClientIdOf(EMBEDDED_CLIENT_ID)).toBe(EMBEDDED_CLIENT_ID)
  })

  test('前後の空白は除く', () => {
    expect(embeddedDriveClientIdOf(`  ${EMBEDDED_CLIENT_ID}\n`)).toBe(EMBEDDED_CLIENT_ID)
  })

  test.each([
    ['未定義', undefined],
    ['空文字', ''],
    ['空白だけ', ' \t\n'],
    ['「.apps.googleusercontent.com」で終わらない値', '111111111111-embedded'],
    ['末尾の後に余分な文字がある値', `${EMBEDDED_CLIENT_ID}/`],
    ['途中に空白がある値', '111111111111 -embedded.apps.googleusercontent.com'],
  ])('%sなら，組み込みなし（null）になる', (_, envValue) => {
    expect(embeddedDriveClientIdOf(envValue)).toBeNull()
  })
})

describe('parseDriveSyncSettings', () => {
  test('保存した形の設定は，そのまま読める', () => {
    expect(parseDriveSyncSettings({ clientId: CLIENT_ID, folderId: FOLDER_ID })).toEqual({
      clientId: CLIENT_ID,
      folderId: FOLDER_ID,
    })
  })

  test('保存されていない（undefined）ときは，設定していないもの（null）とする', () => {
    expect(parseDriveSyncSettings(undefined)).toBeNull()
  })

  test('オブジェクトでなければ null', () => {
    expect(parseDriveSyncSettings('settings')).toBeNull()
  })

  test('項目が欠けていれば null', () => {
    expect(parseDriveSyncSettings({ clientId: CLIENT_ID })).toBeNull()
  })

  test('項目の型が違えば null', () => {
    expect(parseDriveSyncSettings({ clientId: CLIENT_ID, folderId: 12345678901 })).toBeNull()
  })

  test('クライアント ID の形が正しくなければ null', () => {
    expect(parseDriveSyncSettings({ clientId: 'abc', folderId: FOLDER_ID })).toBeNull()
  })

  test('フォルダの ID の形が正しくなければ null', () => {
    expect(parseDriveSyncSettings({ clientId: CLIENT_ID, folderId: 'x' })).toBeNull()
  })
})

describe('parseDriveSyncSettings（クライアント ID が組み込まれているとき）', () => {
  test.each([
    ['別の ID が保存されていても', { clientId: CLIENT_ID, folderId: FOLDER_ID }],
    ['ID が保存されていなくても', { folderId: FOLDER_ID }],
    ['保存された ID の形が正しくなくても', { clientId: 'abc', folderId: FOLDER_ID }],
    ['保存された ID の型が違っても', { clientId: 123, folderId: FOLDER_ID }],
  ])('%s，組み込みの ID と保存済みのフォルダの設定になる', (_, value) => {
    expect(parseDriveSyncSettings(value, EMBEDDED_CLIENT_ID)).toEqual({
      clientId: EMBEDDED_CLIENT_ID,
      folderId: FOLDER_ID,
    })
  })

  test.each([
    ['何も保存されていなければ', undefined],
    ['フォルダが保存されていなければ', { clientId: CLIENT_ID }],
    ['フォルダの ID の形が正しくなければ', { clientId: CLIENT_ID, folderId: 'x' }],
    ['フォルダの ID の型が違えば', { clientId: CLIENT_ID, folderId: 12345678901 }],
  ])('%s，設定していないもの（null）とする', (_, value) => {
    expect(parseDriveSyncSettings(value, EMBEDDED_CLIENT_ID)).toBeNull()
  })
})

describe('parseDriveSyncSettings（組み込みなしを null で渡したとき）', () => {
  test('保存済みの ID を使う', () => {
    expect(parseDriveSyncSettings({ clientId: CLIENT_ID, folderId: FOLDER_ID }, null)).toEqual({
      clientId: CLIENT_ID,
      folderId: FOLDER_ID,
    })
  })

  test('保存済みの ID が無ければ null', () => {
    expect(parseDriveSyncSettings({ folderId: FOLDER_ID }, null)).toBeNull()
  })
})

describe('driveItemKindOf', () => {
  test('フォルダは中をたどる', () => {
    expect(driveItemKindOf(DRIVE_FOLDER_MIME_TYPE)).toBe('folder')
  })

  test('ショートカットは無視する', () => {
    expect(driveItemKindOf('application/vnd.google-apps.shortcut')).toBe('ignored')
  })

  test('Google ドキュメント等，ドライブで作った書類は無視する', () => {
    expect(driveItemKindOf('application/vnd.google-apps.document')).toBe('ignored')
  })

  test('PDF はファイル（取り込みの候補）', () => {
    expect(driveItemKindOf('application/pdf')).toBe('file')
  })

  test('MIME タイプが分からないファイル（octet-stream）もファイル', () => {
    expect(driveItemKindOf('application/octet-stream')).toBe('file')
  })
})

describe('driveChildrenQuery', () => {
  test('フォルダの直下の，ゴミ箱に入っていないものを探す式になる', () => {
    expect(driveChildrenQuery(FOLDER_ID)).toBe(`'${FOLDER_ID}' in parents and trashed = false`)
  })

  test("ID の中の「'」は「\\」で逃がす", () => {
    expect(driveChildrenQuery("a'b")).toBe("'a\\'b' in parents and trashed = false")
  })

  test('ID の中の「\\」は「\\」で逃がす', () => {
    expect(driveChildrenQuery('a\\b')).toBe("'a\\\\b' in parents and trashed = false")
  })

  test("「\\」と「'」が並んでいても，それぞれを逃がす", () => {
    expect(driveChildrenQuery("\\'")).toBe("'\\\\\\'' in parents and trashed = false")
  })
})

describe('parseDriveSizeBytes', () => {
  test('10 進の文字列を数にする', () => {
    expect(parseDriveSizeBytes('1024')).toBe(1024)
  })

  test('0 バイトも数にする', () => {
    expect(parseDriveSizeBytes('0')).toBe(0)
  })

  test('無い（undefined）ときは null', () => {
    expect(parseDriveSizeBytes(undefined)).toBeNull()
  })

  test('文字列でなく数で来たときは null（Drive API は文字列で返す）', () => {
    expect(parseDriveSizeBytes(1024)).toBeNull()
  })

  test('空の文字列は null', () => {
    expect(parseDriveSizeBytes('')).toBeNull()
  })

  test('負の数・小数・数でない文字を含むものは null', () => {
    expect([
      parseDriveSizeBytes('-1'),
      parseDriveSizeBytes('1.5'),
      parseDriveSizeBytes('12a'),
    ]).toEqual([null, null, null])
  })

  test('安全に扱える整数より大きいものは null', () => {
    expect(parseDriveSizeBytes('9007199254740993')).toBeNull()
  })
})

describe('normalizeDriveSha256', () => {
  const lower = '0123456789abcdef'.repeat(4)

  test('16 進の小文字 64 文字は，そのまま', () => {
    expect(normalizeDriveSha256(lower)).toBe(lower)
  })

  test('大文字は小文字に揃える', () => {
    expect(normalizeDriveSha256(lower.toUpperCase())).toBe(lower)
  })

  test('前後の空白は除く', () => {
    expect(normalizeDriveSha256(` ${lower} `)).toBe(lower)
  })

  test('63 文字なら null（形が違う）', () => {
    expect(normalizeDriveSha256(lower.slice(1))).toBeNull()
  })

  test('65 文字なら null', () => {
    expect(normalizeDriveSha256(`${lower}0`)).toBeNull()
  })

  test('16 進でない文字を含めば null', () => {
    expect(normalizeDriveSha256(`${lower.slice(1)}g`)).toBeNull()
  })

  test('無い（undefined）・文字列でなければ null', () => {
    expect([normalizeDriveSha256(undefined), normalizeDriveSha256(123)]).toEqual([null, null])
  })
})

describe('driveRelativePathOf', () => {
  test('名前を「/」でつなぐ', () => {
    expect(driveRelativePathOf(['楽譜', '月光', '月光.mxl'])).toBe('楽譜/月光/月光.mxl')
  })

  test('名前の中の「/」は全角の「／」に置き換える', () => {
    expect(driveRelativePathOf(['楽譜', 'A/B', 'C.mxl'])).toBe('楽譜/A／B/C.mxl')
  })

  test('名前の中の「\\」は全角の「＼」に置き換える', () => {
    expect(driveRelativePathOf(['楽譜', 'A\\B.mxl'])).toBe('楽譜/A＼B.mxl')
  })

  test('名前が 1 つなら，そのまま', () => {
    expect(driveRelativePathOf(['楽譜'])).toBe('楽譜')
  })
})

describe('planDriveSync', () => {
  test('楽譜のフォルダの直下に目印が無ければ，楽譜のフォルダではない', () => {
    expect(planDriveSync([driveFile('楽譜/月光/月光.mxl')], [])).toEqual({
      kind: 'not-score-folder',
    })
  })

  test('目印がサブフォルダにだけあっても，楽譜のフォルダではない', () => {
    const files = [
      driveFile('楽譜/月光/ScorePractice.txt', { sizeBytes: 0 }),
      driveFile('楽譜/月光/月光.mxl'),
    ]
    expect(planDriveSync(files, []).kind).toBe('not-score-folder')
  })

  test('目印があれば，楽譜のファイルだけを取り込みの対象にする（目印・楽譜以外・「.」で始まる名前は除く）', () => {
    const score = driveFile('楽譜/月光/月光.mxl')
    const files = [
      MARKER,
      driveFile('楽譜/月光/修正の記録.txt'),
      score,
      driveFile('楽譜/.old/悲愴.mxl'),
      driveFile('楽譜/月光/.月光.pdf'),
    ]
    const planned = planDriveSync(files, [])
    if (planned.kind !== 'planned') throw new Error('計画が作られるはずです')
    expect(planned.entries).toEqual([score])
  })

  test('計画の添字は，取り込みの対象のファイル（entries）を指す', () => {
    const pdf = driveFile('楽譜/月光/月光.pdf')
    const xml = driveFile('楽譜/月光/月光.mxl')
    const planned = planDriveSync([MARKER, pdf, driveFile('楽譜/メモ.txt'), xml], [])
    if (planned.kind !== 'planned') throw new Error('計画が作られるはずです')
    const newScore = planned.plan.newScores[0]
    expect(newScore?.title).toBe('月光')
    const refs = newScore?.files.map((file) => planned.entries[file.fileIndex]) ?? []
    expect(refs).toEqual([pdf, xml])
  })

  test('同じ曲名の曲が既にあれば，その曲に無い種類は足すもの，ある種類は比べる対象になる', () => {
    const planned = planDriveSync(
      [MARKER, driveFile('楽譜/月光/月光.pdf'), driveFile('楽譜/月光/月光.mxl')],
      [record({ id: 'score-1', title: '月光', hasPdf: false, hasMusicXml: true })],
    )
    if (planned.kind !== 'planned') throw new Error('計画が作られるはずです')
    expect(planned.plan.newScores).toEqual([])
    expect(planned.plan.additions.map((item) => [item.scoreId, item.file.kind])).toEqual([
      ['score-1', 'pdf'],
    ])
    expect(planned.plan.replacements.map((item) => [item.scoreId, item.file.kind])).toEqual([
      ['score-1', 'musicxml'],
    ])
  })

  test('同じ曲名・同じ種類が複数の場所にあれば，重複として返し，計画には入れない', () => {
    const planned = planDriveSync(
      [MARKER, driveFile('楽譜/a/月光.mxl'), driveFile('楽譜/b/月光.mxl')],
      [],
    )
    if (planned.kind !== 'planned') throw new Error('計画が作られるはずです')
    expect(planned.entries).toEqual([])
    expect(planned.plan.newScores).toEqual([])
    expect(planned.duplicates).toEqual([
      { title: '月光', kind: 'musicxml', paths: ['楽譜/a/月光.mxl', '楽譜/b/月光.mxl'] },
    ])
  })

  test('中身が空（0 バイト）の楽譜のファイルは，取り込まないものとして理由が付く', () => {
    const planned = planDriveSync([MARKER, driveFile('楽譜/空.pdf', { sizeBytes: 0 })], [])
    if (planned.kind !== 'planned') throw new Error('計画が作られるはずです')
    expect(planned.plan.newScores).toEqual([])
    expect(planned.plan.rejections.map((item) => item.fileName)).toEqual(['空.pdf'])
  })
})

describe('driveFingerprintOf', () => {
  test('ドライブが返した大きさとハッシュを，比べるための情報にする', () => {
    const sha256 = 'a'.repeat(64)
    expect(driveFingerprintOf(driveFile('楽譜/月光.mxl', { sizeBytes: 2048, sha256 }))).toEqual({
      sizeBytes: 2048,
      sha256,
    })
  })

  test('ハッシュが返らなかったファイルは，ハッシュ無し（null）になる', () => {
    expect(driveFingerprintOf(driveFile('楽譜/月光.pdf', { sha256: null })).sha256).toBeNull()
  })
})
