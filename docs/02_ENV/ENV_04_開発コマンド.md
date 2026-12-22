# 開発コマンド (Development Commands)

日常の開発で使うコマンドの一覧．コマンドの実体は `package.json` の `scripts` にあり，本書はその一覧である．コマンドを推測で試さず，本書を参照すること．

※ すべてリポジトリの直下で実行する．いずれも実際に実行して確認済み（2026-12-11）．

## 起動 (Run)

| コマンド | 内容 |
| --- | --- |
| `npm run dev` | 開発サーバーを起動する（`http://localhost:5173/`．コードを保存すると画面に即反映される） |
| `npm run build` | 型チェックの後，本番用にビルドする（`dist/` に出力．Service Worker も生成される） |
| `npm run preview` | ビルド結果を手元で配信して確かめる（`http://localhost:4173/`．PWA・オフライン動作の確認はこちらで行う） |

- ポートを変えるとき: `npm run dev -- --port 5199`
- 開発サーバーでは Service Worker は動かない（PWA の動作は `npm run build` → `npm run preview` で確かめる）

## テスト (Test)

| コマンド | 内容 |
| --- | --- |
| `npm run test` | 全テストを 1 回実行する |
| `npm run test:quiet` | 全テストを簡潔表示で実行する（失敗したテストと集計だけが出る．エージェントは通常こちらを使う） |
| `npx vitest run src/App.test.tsx` | 特定のファイルだけを実行する（パスを差し替える） |
| `npm run test:watch` | ファイルの変更を監視して，関係するテストを自動で再実行する（人が手元で使う．エージェントは使わない） |

- テストファイルは対象のファイルの隣に `*.test.ts`／`*.test.tsx` として置く

## 画面を動かすテスト (End-to-end Test)

ヘッドレスの Chromium（Playwright）でアプリを実際に開き，タッチ操作を再現して動きを確かめる．

| コマンド | 内容 |
| --- | --- |
| `npm run e2e` | `e2e/` のテストをすべて実行する（開発サーバーはポート 5199 で自動的に起動・終了する） |
| `npx playwright test e2e/smoke.spec.ts` | 特定のファイルだけを実行する（パスを差し替える） |
| `npx playwright install --with-deps chromium` | テスト用のブラウザを入れる（初回と，Playwright を更新したとき） |

- ポートは環境変数 `E2E_PORT` で変えられる（例: `E2E_PORT=5299 npm run e2e`．ワークツリーで別の作業のサーバーと同時に動かすとき．既に動いているサーバーを再利用するため，同じポートだと別のブランチのサーバーに対してテストしてしまう）
- 設定は `playwright.config.ts`．画面はタブレットの縦向き相当（800 × 1280，タッチあり）
- 失敗したときの画面の写しは `e2e-results/` に出る（git の対象外）
- 別の開発サーバー（`npm run dev`）が同じ作業フォルダで動いていると，e2e 用のサーバーが起動せずに止まる．先にそのサーバーを止めるか，`npm run dev -- --port 5199 --strictPort --bypass-lock` で e2e 用のサーバーを自分で立ててから `npm run e2e` を実行する
- `npm run check` には含めていない（時間がかかるため）．画面に関わる変更をしたときは，関係するものだけを動かす `npm run e2e:changed` を実行する（下の「変更に関係するものだけを動かす」）
- 音が実際に鳴っているか，操作の感触はこのテストでは分からない．タブレット実機で人が確かめる

## 品質チェック (Quality Checks)

| コマンド | 内容 |
| --- | --- |
| `npm run check` | 型チェック・lint・整形の確認・テストをまとめて実行する（コミット前はこれを通す） |
| `npm run typecheck` | 型チェックだけを行う |
| `npm run lint` | lint（oxlint）を実行する |
| `npm run format` | コードを整形する（Prettier．ファイルを書き換える） |
| `npm run format:check` | 整形されているかを確認する（書き換えない） |

## 変更に関係するものだけを動かす (Changed Only)

`origin/main` から分かれた後の変更（未コミットの変更と新しいファイルを含む）を見て，関係しないチェックを省略する．ふだんはこちらを使い，すべて動かしたいときだけ `npm run check`・`npm run e2e` を使う．

| コマンド | 内容 |
| --- | --- |
| `npm run check:changed` | `npm run check` と同じ．ドキュメント等だけの変更なら省略する |
| `npm run e2e:changed` | 変更に関係する e2e のテストだけを実行する（無ければ省略する） |
| `TEST_BASE=<ブランチ等> npm run e2e:changed` | 比べる相手を変える（既定は `origin/main`．先に `git fetch` しておく） |

- 範囲の決め方の正本は `scripts/test-scope/select.ts`．画面・機能ごとの対応表と，import の関係（`src/domain/`・`e2e/helpers/`），テスト用の楽譜の名前から選ぶ
- 判断できない変更（依存の更新・設定・`src/App.tsx`・`src/features/library/` 等）では，e2e をすべて動かす
- 対応表に載っていない e2e のテストは，画面に関わる変更があれば必ず動く．`e2e/` にファイルを足したら，対応表にも足すと省略の対象になる
- 単体テストはファイル単位では選ばない（全部で 10 秒ほどのため）

### CI

PR を作ると，GitHub Actions（`.github/workflows/ci.yml`）が同じ決め方で範囲を選び，型・lint・整形・単体テスト・ビルドと e2e を実行する．e2e は最大 6 台に分けて同時に動かす．全体の合否は `ci` という名前のチェックに出る．

- Actions の画面から `ci` を手で起動すると，すべてのチェックを動かす
- e2e が失敗したときの画面の写しは，実行結果の Artifacts（`e2e-results-<番号>`）に 7 日間残る
- CI の e2e は失敗すると 1 度だけやり直す．やり直しで通ったものは記録に `flaky` と出る

## 依存パッケージ (Dependencies)

| コマンド | 内容 |
| --- | --- |
| `npm ci` | `package-lock.json` のとおりに依存を入れ直す |
| `npm install <パッケージ名>` | アプリ本体の依存を追加する |
| `npm install -D <パッケージ名>` | 開発用の依存を追加する |

## 楽譜の変換 (Score Conversion)

PDF の楽譜を，アプリで再生できる MusicXML（`.mxl`）に変換する．ふだんは Claude Code で `/convert-score samples/<曲名>.pdf` を実行する（下のコマンドを順に実行し，間の修正をサブエージェントが行う）．手順の正本は `.claude/skills/convert-score/SKILL.md`．

| コマンド | 内容 |
| --- | --- |
| `bash scripts/omr/setup.sh` | 変換の道具（Audiveris 等）を入れる．入っていれば何もしない |
| `bash scripts/omr/convert.sh "samples/<曲名>.pdf" [作業フォルダの名前]` | Audiveris で読み取り，`samples/work/<曲名>/` にページ画像と直す前の MusicXML を作る．第 2 引数を渡すと，作業フォルダを `samples/work/<作業フォルダの名前>/` にする |
| `python3 -I scripts/omr/crop-bars.py "samples/<曲名>.pdf" "samples/work/<曲名>/crops"` | 段ごと・小節ごとの大きな画像を切り出す（変換した楽譜と見比べる用） |
| `python3 -I scripts/omr/musicxml-tool.py dump <ファイル> [最初 最後]` | 小節ごとの内容（拍の位置・音の高さ・長さ・タイ・記号）を文字で出す．小節は通し番号（1 始まり） |
| `python3 -I scripts/omr/musicxml-tool.py check <ファイル>` | 機械的な検査（小節の長さ，タイの対応，和音のトレモロ等）．問題があれば終了コード 1 |
| `python3 -I scripts/omr/musicxml-tool.py pack <入力.musicxml> <出力.mxl>` | `.mxl` にまとめる（`unpack` で逆） |
| `python3 -I scripts/omr/musicxml-tool.py beam <入力.musicxml> <出力.musicxml>` | 連桁が 1 つも無い声部に，拍ごとの連桁を付ける（音は変えない．連桁が 1 つでもある声部は触らない） |
| `python3 -I scripts/omr/musicxml-tool.py gaps <ファイル>` | 譜表ごとに，音符も休符も書かれていない時間を一覧にする |
| `python3 -I scripts/omr/musicxml-tool.py rests <入力.musicxml> <出力.musicxml>` | `gaps` が出す空いた時間を休符で埋める（音は変えない．音符の読み落としのこともあるため，先に楽譜の画像で休符であることを確かめる） |
| `OMR_FILE=<ファイル> npx playwright test -c scripts/omr/playwright.config.ts` | アプリと同じ読み込みにかけ，小節の長さと手の分かれ方を確かめて，再生順・テンポ・コードの数を表示する |

- 楽譜と作業用のファイルは `samples/` の中だけに置く（git の対象外）．変換した楽譜は `samples/claude/` に出力する
- アプリでの読み込み確認は，開発サーバーを 5198 番で自動で起動する（`OMR_PORT` で変えられる．`npm run e2e` の 5199 番とは別）
- ポートは別でも，別の開発サーバー（`npm run dev`・`npm run e2e` が起動したもの）が同じ作業フォルダで動いていると，Vite が同じプロジェクトの 2 つ目の開発サーバーを起動させないため，読み込み確認用のサーバーが起動せずに止まる（逆に読み込み確認の実行中は `npm run e2e` が同じ理由で止まる）．先にそのサーバーを止めるか，`npm run dev -- --port 5198 --strictPort --bypass-lock` で読み込み確認用のサーバーを自分で立ててから実行する

### 変換した楽譜を人が見比べる (Compare Page)

`npm run dev` の開発サーバーで `http://localhost:5173/compare.html` を開くと，PDF から切り出した小節の画像（`crop-bars.py` の出力）と，変換した MusicXML の同じ小節を上下に並べて見比べられる（開発用のページ．`npm run build` の成果物には入らない）．

| コマンド | 内容 |
| --- | --- |
| `npm run dev` | 開発サーバーを起動し，`http://localhost:5173/compare.html` を開く |
| `SCORE_SAMPLES_DIR=/workspaces/ScorePractice/samples npm run dev` | samples のフォルダを指定して起動する（ワークツリーは `samples/` を持たないため，元のリポジトリの `samples/` を絶対パスで指す） |

- 上の選択で `samples/claude/` の MusicXML を選ぶ．小節の画像は `samples/work/<名前>/crops/` を，PDF は `samples/<名前>.pdf` を名前で対応付ける（合わなければ横の選択で選ぶ）．小節の画像が無ければ，作るコマンド（`crop-bars.py`）が画面に出る
- 小節は MusicXML の通し番号（1 始まり．`musicxml-tool.py` と同じ）．「前の小節」「次の小節」か，キーボードの ← → で送る．楽譜の小節をクリックしても移る
- `crop-bars.py` の画像の通し番号は楽譜の小節とずれることがある．「ずらし量」の −1／+1 で，今の小節から後の対応を直す（途中から別のずらし量にもできる）
- 見つけた誤りは右のメモに書く．「コピー」「ダウンロード」で「小節 N: メモ」の一覧を書き出し，そのまま Claude に直しを頼める
- ずらし量・メモ・手で選んだ対応は，曲ごとにブラウザ（localStorage）に保存する
- 開発サーバーは `samples/` の中のファイル（PDF・MusicXML・PNG・テキスト）だけを `/__samples/` で返す

## 公開 (Deploy)

公開用のコマンドは無い．`main` に取り込まれると，GitHub Actions（`.github/workflows/deploy.yml`）が自動でビルドして GitHub Pages に公開する．

| コマンド | 内容 |
| --- | --- |
| `BASE_PATH=/ScorePractice/ npm run build` | 公開時と同じ配信パスでビルドできるかを手元で確かめる |

## その他 (Miscellaneous)

| コマンド | 内容 |
| --- | --- |
| `python3 scripts/generate-icons.py` | PWA 用の仮アイコン（`public/icons/`）を生成し直す |
| `python3 scripts/generate-test-pdf.py` | テスト用の PDF（`src/test-fixtures/` の `four-pages.pdf`・`three-pages.pdf`・`one-page.pdf`・`mixed-sizes.pdf`・`broken.pdf`）を生成し直す |
| `python3 scripts/generate-test-musicxml.py` | テスト用の MusicXML（`src/test-fixtures/*.musicxml`・`basic-two-hands.mxl`）を生成し直す |
| `python3 scripts/download-piano-samples.py` | ピアノ音源（Salamander Grand Piano を短 3 度おきに間引いた 30 個．`public/audio/piano/`）を取得し直す（ネットワークが必要） |
