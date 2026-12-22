---
paths: ["src/**", "vite.config.ts"]
---

# コーディング規約 (Coding Style)

TypeScript・React のコードを書くときは本ルールに従うこと．
基本は [TypeScript 公式ハンドブック](https://www.typescriptlang.org/docs/handbook/intro.html) と [React 公式ドキュメント](https://react.dev/learn) の書き方に則り，ここにはこのプロジェクトで決めたことだけを書く．

## 整形と静的解析 (Formatting & Linting)

- 書式（インデント・引用符・セミコロン・行の長さ）は Prettier に任せ，手で整えない．設定は `.prettierrc.json`（セミコロンなし・シングルクォート・1 行 100 文字）
- lint は oxlint（`.oxlintrc.json`）．警告も残さない
- 警告を消すための無効化コメント（`// oxlint-disable` 等）や `@ts-expect-error` は，理由をコメントで添えた場合に限り使う
- 作業の区切りで `npm run check:changed` を通す（コマンドは `docs/02_ENV/ENV_04_開発コマンド.md`）

## 命名 (Naming)

| 対象 | 書き方 | 例 |
| --- | --- | --- |
| 変数・関数 | `camelCase` | `tempoRate`，`buildLoopScore` |
| 型・インターフェース・React コンポーネント | `PascalCase` | `NoteEvent`，`PlaybackPanel` |
| 定数（モジュール直下の固定値） | `UPPER_SNAKE_CASE` | `MIN_TEMPO_RATE` |
| カスタムフック | `use` で始める | `usePlayback` |
| ファイル（コンポーネント） | コンポーネント名と同じ `PascalCase.tsx` | `PlaybackPanel.tsx` |
| ファイル（それ以外） | `kebab-case.ts` | `loop-range.ts` |
| フォルダ | `kebab-case` | `pdf-view/` |

- 名前は英語で付ける．略語は一般的なもの（`pdf`・`midi`・`bpm`・`id`）に限る
- 真偽値は `is`・`has`・`can` で始める（例: `isPlaying`，`hasPdf`）
- 単位が紛れる数値は，名前に単位を入れる（例: `durationBeats`，`offsetPx`，`delaySec`）．SPEC_02 で定めた型のフィールド（`time`・`duration` は拍数）はそのまま使う

## 型 (Types)

- `any` は使わない．形が分からない値は `unknown` で受け，確かめてから使う
- 型アサーション（`as`）と非 null アサーション（`!`）は，確かめようがない箇所（DOM 要素の取得，外部ライブラリの型の不足）に限り，理由をコメントで添える
- オブジェクトの形は `interface`，それ以外（合併型・関数の型など）は `type` で書く
- 取りうる値が決まっている文字列は，合併型で書く（例: `type Hand = 'right' | 'left'`）．`enum` は使わない（`tsconfig` の `erasableSyntaxOnly` で禁止されている）
- 「値が無い」は `null` で表す（`undefined` は「まだ設定されていない・省略された」に限る）
- 外に公開する関数（`export` する関数）は，戻り値の型を書く
- 型だけを読み込むときは `import type` を使う（`verbatimModuleSyntax` で必須）

## import (Imports)

- 並び順: 外部パッケージ → プロジェクト内（遠い順）→ 同じフォルダ → スタイル（CSS）．グループの間に空行は入れない
- プロジェクト内の import は相対パスで書き，拡張子を付ける（例: `import App from './App.tsx'`）
- フォルダの外へ公開するものをまとめるだけのファイル（`index.ts` での再エクスポート）は作らない．使う側は定義のあるファイルを直接 import する
- フォルダ間の依存の向きは `project-structure.md` に従う

## 関数と React コンポーネント (Functions & Components)

- コンポーネントは関数で書く（`function PlaybackPanel(props: PlaybackPanelProps) { ... }`）．クラスコンポーネントは，画面全体のエラー表示（エラーバウンダリ）に限る
- 1 ファイルに置くコンポーネントは原則 1 つ．そのファイルの中でしか使わない小さな部品は同じファイルに置いてよい
- props の型は `コンポーネント名 + Props` の `interface` で書く
- コンポーネントの中に計算を書き込まない．拍の計算・範囲の判定などは `src/domain/` の関数に出し，コンポーネントからは呼ぶだけにする
- 外部ライブラリ（OSMD・Tone.js・PDF.js）をコンポーネントから直接呼ばない．`features` の中の薄い包み（クラスまたは関数）を通す
- `useEffect` は外の世界（ライブラリ・DOM・タイマー）との同期に限る．props や state から計算できる値は，描画時にそのまま計算する
- `useEffect` で始めたもの（イベントの登録・タイマー・ライブラリのオブジェクト）は，必ず後片付けの関数で止める
- 状態を書き換えない．配列やオブジェクトは新しいものを作って置き換える

## 数値の扱い (Numbers)

- 意味のある数値をコードに直接書かない．名前を付けた定数にする（例: テンポの下限 `0.5`，テンポの刻み `0.05`）
- 拍数は小数の誤差が出るため，`===` で比べない．比較用の関数を `src/domain/` に 1 つ用意し，それを使う

## スタイル (CSS)

- CSS はコンポーネントごとのファイル（`PlaybackPanel.css`）に書き，そのコンポーネントから import する．全体に効かせるものだけを `src/index.css` に置く
- クラス名は `kebab-case` で，コンポーネント名を頭に付ける（例: `.playback-panel__button`）
- 押せる部品の大きさは 1 辺 48 px 以上にする（SPEC_01「再生パネル」．譜面台に置いたまま片手で押すため）

## コメント (Comments)

- コメントは日本語で書く（要件定義書の方針）
- ファイルの先頭に，そのファイルの役割を 1〜2 行で書く
- `export` する関数・型・コンポーネントには，何をするものかを `/** ... */` で書く．引数や戻り値の単位・範囲・`null` の意味など，型から読み取れないことを書く
- 処理の中のコメントは「なぜそうするか」を書く．コードを読めば分かる「何をしているか」は書かない
- ライブラリの仕組みに頼った書き方（Tone.js の先読み，Service Worker の更新等）には，背景を 1 行添える
- 消したコードをコメントで残さない（履歴は git にある）
- 後でやることは `// TODO: 内容` で書く
