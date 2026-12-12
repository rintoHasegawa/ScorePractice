---
paths: ["src/**", "public/**"]
---

# ディレクトリ構成とファイル配置 (Project Structure)

ファイルを新しく作る・移すときは本ルールに従うこと．設計の背景は [SPEC_02_アーキテクチャ](../../docs/04_SPEC/SPEC_02_アーキテクチャ.md) を参照．

## 全体 (Layout)

```text
ScorePractice/
├── public/                 そのまま配信するファイル
│   ├── icons/              PWA 用アイコン
│   └── audio/piano/        ピアノのサンプル音源
├── src/
│   ├── main.tsx            アプリの入口
│   ├── App.tsx             表示する画面の切り替え
│   ├── index.css           全体に効かせるスタイル
│   ├── screens/            画面
│   │   ├── home/           ホーム画面
│   │   └── score/          楽譜画面（見るだけモード・練習モード）
│   ├── features/           機能ごとの部品
│   │   ├── pdf-view/       PDF の表示（PDF.js）
│   │   ├── notation/       MusicXML の表示と再生用データの取り出し（OSMD）
│   │   ├── playback/       再生（Tone.js）
│   │   ├── piano-roll/     落ちる音符の表示（canvas．外部ライブラリなし）
│   │   ├── library/        楽譜と設定の保存（IndexedDB）
│   │   ├── wake-lock/      画面の自動消灯を止める（Screen Wake Lock API）
│   │   └── drive-sync/     Google ドライブとの同期（GIS でのログインと Drive API．外部との通信はここだけ）
│   ├── domain/             型と純粋な関数
│   └── test-fixtures/      テスト用のデータ（自作の MusicXML 等）
├── scripts/                開発用のスクリプト
├── samples/                手持ちの楽譜（git の対象外）
└── docs/                   ドキュメント
```

※ フォルダは，最初のファイルを置くときに作る．空のフォルダを先に作らない．

## 何をどこに置くか (Where Things Go)

| 置くもの | 場所 |
| --- | --- |
| 1 つの画面を組み立てるコンポーネントと，その画面でしか使わない部品 | `src/screens/<画面名>/` |
| 外部ライブラリを包む処理と，その機能の表示部品・フック | `src/features/<機能名>/` |
| React にも外部ライブラリにも触れない型・計算 | `src/domain/` |
| 複数の画面で使う見た目だけの部品（ボタン等） | `src/components/`（必要になった時点で作る） |
| テスト | 対象のファイルの隣（`loop-range.ts` に対して `loop-range.test.ts`） |
| コンポーネントのスタイル | コンポーネントの隣（`PlaybackPanel.tsx` に対して `PlaybackPanel.css`） |

## 依存の向き (Dependency Direction)

import してよい向きは，上から下への一方向とする．

```text
screens  ──▶  features  ──▶  domain
   └──────────────────────────▶
```

- `domain` は，`react`・`opensheetmusicdisplay`・`tone`・`pdfjs-dist`・`idb` と，`screens`・`features` のどれも import しない
- `features` は `screens` を import しない
- `features` 同士は import し合わない．機能をまたぐやり取り（再生位置を受け取ってカーソルを動かす等）は，`screens` がつなぐ
- 外部ライブラリを import してよいのは，担当の `features` だけとする

| ライブラリ | import してよい場所 |
| --- | --- |
| `pdfjs-dist` | `src/features/pdf-view/` |
| `opensheetmusicdisplay` | `src/features/notation/` |
| `tone` | `src/features/playback/` |
| `idb` | `src/features/library/` |

## その他 (Miscellaneous)

- 新しいフォルダを `src/` の直下や `features/` に足すときは，先に SPEC_02 の構成の表を更新する
- 依存パッケージを増やすときは，先にユーザーに確認し，採用したら [ENV_01_技術スタック](../../docs/02_ENV/ENV_01_技術スタック.md) に追記する
- 楽譜のファイル（PDF・MusicXML）を `samples/` の外に置かない．市販の楽譜を含むため，リポジトリに入れない（テスト用のデータは自作し，`src/test-fixtures/` に置く）
