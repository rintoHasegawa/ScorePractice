// ファイル選択で示す候補の絞り込み．拡張子に加えて MIME タイプも書く（Android のファイル選択は MIME タイプで絞り込むため）．
// 絞り込みは目安で，実際に取り込めるかは scoreFileProblemOf（src/domain/score-file.ts）で確かめる．
import { SCORE_FILE_EXTENSIONS } from '../../domain/score-file.ts'
import type { ScoreFileKind } from '../../domain/score-file.ts'

/** 種類ごとの絞り込み */
export const ACCEPT_BY_KIND: Readonly<Record<ScoreFileKind, string>> = {
  pdf: ['application/pdf', ...SCORE_FILE_EXTENSIONS.pdf].join(','),
  musicxml: [
    'application/vnd.recordare.musicxml+xml',
    'application/vnd.recordare.musicxml',
    'application/xml',
    'text/xml',
    ...SCORE_FILE_EXTENSIONS.musicxml,
  ].join(','),
}

/** PDF と MusicXML のどちらも選べる絞り込み（「楽譜を追加」） */
export const ACCEPT_ANY_SCORE_FILE = `${ACCEPT_BY_KIND.pdf},${ACCEPT_BY_KIND.musicxml}`
