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

## 人間の動作確認用の開発サーバー (Dev Server for Human Review)

人間がブラウザで動作確認するとき，開発サーバーは **Claude が起動し，開く URL を伝える**（人間にコマンドを頼まない）．`/implement` で動作確認を依頼するとき（`.claude/skills/implement/SKILL.md`「動作確認用サーバーの起動」）のほか，「サーバーを立てて」と頼まれたときもこの手順に従う．

### 人間がすること (For the Reviewer)

1. Claude が伝えた URL（例: `http://localhost:5174/`）を Windows のブラウザで開く
2. 動作を確かめ，結果（OK か，問題点）を Claude に伝える．コードの修正は，開いている画面に自動で反映される

- サーバーが動いていないとき・URL が分からないときは，Claude に「動作確認用のサーバーを立てて」と頼む
- 楽譜の一覧が空に見えることがある．取り込んだ楽譜と設定は，ブラウザに URL のホスト名とポートの組ごとに保存されるため（`localhost:5173` と `localhost:5174` は別）．「楽譜を追加」で入れ直す
- 音の鳴り方・タッチの感触・PWA としてのインストールは，タブレットの実機で確かめる（[ENV_02](ENV_02_環境構築手順.md)「タブレットでの確認」）

### 起動の手順 (Steps for Claude)

1. 確認する変更がある作業ディレクトリ（ワークツリーならその中）で作業する．`node_modules` が無ければ `npm ci` を実行する
2. 使用中のポートを `ss -ltn | grep ':517'` で確かめ，下の表から空いている番号を選ぶ．同じ作業ディレクトリのサーバーが既に動いていれば，それを使い回す
3. Bash のバックグラウンド実行で起動する

   ```bash
   # 元の作業ディレクトリ
   npm run dev -- --host 127.0.0.1 --port 5173 --strictPort

   # ワークツリー（samples/ が無いため，比較ページ用に元のリポジトリのものを指す）
   SCORE_SAMPLES_DIR=/workspaces/ScorePractice/samples npm run dev -- --host 127.0.0.1 --port 5174 --strictPort
   ```

4. `curl -s -o /dev/null -w '%{http_code}' --max-time 60 http://127.0.0.1:<ポート>/` が 200 を返すことを確かめる
5. `"$BROWSER" http://localhost:<ポート>/` を実行し，Windows のブラウザで開く（Dev Container のとき．VS Code のポート転送もこのとき作られる．自動の転送を待つと，開けないことがある）
6. 人間に，URL（`http://localhost:<ポート>/`．比較ページなら末尾に `compare.html`）・作業ディレクトリ・確認してほしい点を伝える

| ポート | 用途 |
| --- | --- |
| 5173 | 元の作業ディレクトリ．「ドライブと同期」の確認（Google に登録した生成元が `http://localhost:5173` のため，ほかのポートではログインできない） |
| 5174〜5179 | ワークツリー，または 5173 が使用中のとき |
| 4173（使用中なら 4174〜4179） | PWA・オフライン動作の確認．`npm run build` の後，`npm run preview -- --host 127.0.0.1 --port 4173 --strictPort` で起動する（修正は自動で反映されないので，ビルドし直す） |

- 他のセッションが起動したサーバーは止めない．使いたいポートが使用中なら，別の番号を選ぶか人間に相談する
- 確認用のサーバーを動かしたまま e2e を実行するときは，`E2E_PORT=<確認用のポート> npm run e2e` で使い回す（同じ作業ディレクトリでは 2 つ目の開発サーバーを起動できないため）
  - `.env.local` でクライアント ID を組み込んだサーバーは使い回せない（ドライブの設定の e2e が失敗する）．下の「画面を動かすテスト」のとおり，`VITE_GOOGLE_CLIENT_ID=` と `--bypass-lock` を付けて e2e 用のサーバーを別に立てる

### 止めるとき (Stopping)

- ワークツリーのサーバーは，`/commit merge` の後の片付けで Claude が止める（`.claude/skills/commit/SKILL.md`「ワークツリーの片付け」）
- 元の作業ディレクトリのサーバーは，起動したセッションの Claude が，確認が済んで不要になったときに止める
- すぐ止めたいときは，Claude に「サーバーを止めて」と頼む

### 開けないとき (Troubleshooting)

- 手順 4 の `curl` は 200 を返すのに，ブラウザで「接続が拒否されました」（`ERR_CONNECTION_REFUSED`）と出るときは，VS Code のポート転送がまだ無い．Claude が手順 5 の `"$BROWSER"` で開き直す（2026-12-22，5176 番で発生し，この方法で接続が届いた）．直らなければ，VS Code の「ポート」タブで番号を追加するか，Claude が空いている別のポートで起動し直して URL を伝え直す
- `Found another Vite dev process for this project` で起動に失敗したときは，同じ作業ディレクトリで別の開発サーバーが動いている．表示された URL のサーバーを使い回す
- `Port <番号> is already in use` で失敗したときは，別の番号で起動し直す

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
| `npm run e2e` | `e2e/` のテストをすべて実行する（開発サーバーはポート 5199（比較ページの e2e 用は 5197）で自動的に起動・終了する） |
| `npx playwright test e2e/smoke.spec.ts` | 特定のファイルだけを実行する（パスを差し替える） |
| `npx playwright install --with-deps chromium` | テスト用のブラウザを入れる（初回と，Playwright を更新したとき） |

- ポートは環境変数 `E2E_PORT` で変えられる（例: `E2E_PORT=5299 npm run e2e`．ワークツリーで別の作業のサーバーと同時に動かすとき．既に動いているサーバーを再利用するため，同じポートだと別のブランチのサーバーに対してテストしてしまう）
- 開発用の比較ページ（`compare.html`）の e2e（`e2e/compare.spec.ts`）は，楽譜の場所（`SCORE_SAMPLES_DIR`）を自作の楽譜（`src/test-fixtures/compare-samples/`）にした 2 つ目の開発サーバーで動かす．`npm run e2e` で一緒に起動・終了する（ポート 5197．`playwright.config.ts` の project `compare`．ほかのテストは project `app` でポート 5199 のサーバーを使う）
  - 比較ページだけを動かす: `npx playwright test e2e/compare.spec.ts`
  - ポートは環境変数 `E2E_COMPARE_PORT` で変えられる．このサーバーは使い回さない（`SCORE_SAMPLES_DIR` が違う手元のサーバーを拾わないため）ので，ポートが使用中だと起動に失敗する．ワークツリーで別の作業の e2e と同時に動かすときは，`E2E_PORT` とあわせて変える（例: `E2E_PORT=5291 E2E_COMPARE_PORT=5292 npm run e2e`）
  - 同じ作業ディレクトリの 2 つ目の開発サーバーのため，Vite のプロセスロックを外して（`--bypass-lock`）起動し，依存の変換結果は `node_modules/.vite-e2e-compare/` に分けて置く（環境変数 `SCORE_VITE_CACHE_DIR`．`vite.config.ts`）
  - 自作の楽譜は `python3 scripts/generate-test-compare-samples.py` で生成し直す（下の「その他」）
- 設定は `playwright.config.ts`．画面はタブレットの縦向き相当（800 × 1280，タッチあり）
- テストは同時にいくつか動かす（テスト単位で分ける．`fullyParallel`）．数は，手元では CPU の数の半分（2〜6．8 コアなら 4），CI では 2．環境変数 `E2E_WORKERS` で変えられる（例: 再生のテストが揺れるときに `E2E_WORKERS=1 npm run e2e` で 1 つずつ順に動かす．`npm run e2e:changed` にも効く）
  - 同じマシンで別の作業の e2e が動いていて CPU が混んでいると，実時間で進む再生のテストが揺れやすい．そのときは `E2E_WORKERS` を下げる
- 失敗したときの画面の写しは `e2e-results/` に出る（git の対象外）
- 別の開発サーバー（`npm run dev`）が同じ作業ディレクトリで動いていると，e2e 用のサーバーが起動せずに止まる．先にそのサーバーを止めるか，`VITE_GOOGLE_CLIENT_ID= npm run dev -- --port 5199 --strictPort --bypass-lock` で e2e 用のサーバーを自分で立ててから `npm run e2e` を実行する
- e2e 用のサーバーは，クライアント ID の組み込みなし（`VITE_GOOGLE_CLIENT_ID` が空）で起動する．手元の `.env.local` の値は使われない（サーバーを自分で立てるときは，上のコマンドのように空にして起動する）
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

PR を作ると，GitHub Actions（`.github/workflows/ci.yml`）が同じ決め方で範囲を選び，型・lint・整形・単体テスト・ビルドと e2e を実行する．e2e は最大 6 台に分けて同時に動かし，各台の中でも 2 つずつ同時に動かす．全体の合否は `ci` という名前のチェックに出る．

- Actions の画面から `ci` を手で起動すると，すべてのチェックを動かす
- 台の数と各台で動かすファイルは `scripts/test-scope/shards.ts` が決める．ファイルごとの所要時間の見込み（`E2E_SECONDS`．CI の実行記録から集計した秒数）の合計 180 秒ごとに 1 台（最大 6 台）とし，台ごとの合計がそろうようにファイル単位で振り分ける（Playwright の `--shard` はテストの数で分けるため，遅いテストが集まった台だけが長くなっていた）．表に無いファイルはテストの数から見積もる．テストの足し引きや速さの見直しで大きくずれたら，下の `npm run e2e:seconds` で表を直す
- Playwright のブラウザは，台ごとに毎回入れる（1 台あたり 15〜25 秒）．`actions/cache` での使い回しは採らない（保存は PR ごとに分かれ，別の PR から読めるのは `main` で保存したものだけで，`ci` は `main` では動かないため当たらない．2026-12，#57 で入れて #59 で戻した）
- e2e が失敗したときの画面の写しは，実行結果の Artifacts（`e2e-results-<番号>`）に 7 日間残る
- CI の e2e は失敗すると 1 度だけやり直す．やり直しで通ったものは記録に `flaky` と出る

#### 所要時間の見込みの表を CI の実行記録から書き直す (E2E Seconds)

| コマンド | 内容 |
| --- | --- |
| `npm run e2e:seconds` | e2e をすべてのファイルで動かした直近の成功した `ci` の実行（新しい順に 30 回まで探す）のログを `gh` で読み，`scripts/test-scope/shards.ts` の `E2E_SECONDS` と，その説明のコメント（集計元の run の ID・日付）を書き直す |
| `npm run e2e:seconds -- <実行の ID>` | 実行を指定して集計する（ID は Actions の実行の URL の `/runs/<ID>`．成功していない・一部のファイルだけを動かした実行でも，注意を出して集計する） |

- 定期実行はしない．テストを足したり速さを見直したりした後に人が時々動かし，`git diff scripts/test-scope/shards.ts` で差分を確かめてコミットする（`gh` でログインしておく）
- 「すべてのファイルを動かした」かは，範囲を決めるジョブ（`scope`）のログの `e2e: すべて` で見分ける（手で起動した `ci` と，すべてを動かすことになった PR の実行）．見つからないときは，Actions の画面から `ci` を手で起動してから動かす
- 集計の決め方（計算の正本は `scripts/test-scope/seconds.ts`）
  - Playwright の list reporter の行から，テストごとの時間を足す．台の中で 2 つずつ同時に動かした実行でも，テストごとの時間の和なので「1 つずつ順に動かしたときの合計」の見込みになる（同時に動かした分，やや長めに出る）
  - やり直したテストは最後の回だけを数える（失敗した回は時間切れで長くなりやすく，ふだんの時間より長く見込んでしまうため）
  - 秒は整数に丸める（1 秒未満は 1 秒）．表はファイル名の順
  - 実行記録に無いファイル（記録の後に足した，一部だけを動かした実行だった等）は前の値を残し，今の `e2e/` に無いファイルは表から外す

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
| `python3 -I scripts/omr/musicxml-tool.py check <ファイル>` | 機械的な検査（小節の長さ，タイの対応と印の重複，和音のトレモロ等）．問題があれば終了コード 1 |
| `python3 -I scripts/omr/check-arcs.py check "samples/<曲名>.pdf" <ファイル>` | PDF に描かれた弧（タイ・スラー）と符頭を取り出し，MusicXML と 1 本ずつ突き合わせる．食い違いがあれば終了コード 1，照合できない PDF（紙を読み取った画像等）なら 2 |
| `python3 -I scripts/omr/check-arcs.py direct "samples/<曲名>.pdf" <入力.musicxml> <出力.musicxml>` | タイの弧の向き（上・下）を楽譜に合わせる（音は変えない） |
| `python3 -I scripts/omr/musicxml-tool.py pack <入力.musicxml> <出力.mxl>` | `.mxl` にまとめる（`unpack` で逆） |
| `python3 -I scripts/omr/musicxml-tool.py beam <入力.musicxml> <出力.musicxml>` | 連桁が 1 つも無い声部に，拍ごとの連桁を付ける（音は変えない．連桁が 1 つでもある声部は触らない） |
| `python3 -I scripts/omr/musicxml-tool.py gaps <ファイル>` | 譜表ごとに，音符も休符も書かれていない時間を一覧にする |
| `python3 -I scripts/omr/musicxml-tool.py rests <入力.musicxml> <出力.musicxml>` | `gaps` が出す空いた時間を休符で埋める（音は変えない．音符の読み落としのこともあるため，先に楽譜の画像で休符であることを確かめる） |
| `OMR_FILE=<ファイル> npx playwright test -c scripts/omr/playwright.config.ts` | アプリと同じ読み込みにかけ，小節の長さ・手の分かれ方・タイのつながり方を確かめて，再生順・音の数・テンポ・コードの数・タイの数を表示する．`OMR_SHOT=<画像のパス>` を足すと，アプリが描いた楽譜全体の画像を保存する（保存先は `samples/work/` の中にする） |
| `python3 -B -m unittest discover -s scripts/omr/tests` | 変換の道具（`scripts/omr/`）の単体テストを実行する |

- 楽譜と作業用のファイルは `samples/` の中だけに置く（git の対象外）．変換した楽譜は `samples/claude/` に出力する
- 変換の道具の単体テストは，`npm run check` にも CI にも含まれない．`scripts/omr/` を変えたら手で実行する
- `rests` は，手がかりにする隣の音符・休符が無い空き（何も書かれていない譜表等）と，1 つの休符で書けない長さの空きを埋めない．その数を「足せなかった空き: N」と表示するので，0 でなければ手で休符を書く（先に楽譜の画像で休符であることを確かめる）
- アプリでの読み込み確認は，開発サーバーを 5198 番で自動で起動する（`OMR_PORT` で変えられる．`npm run e2e` の 5199 番とは別）
- ポートは別でも，別の開発サーバー（`npm run dev`・`npm run e2e` が起動したもの）が同じ作業ディレクトリで動いていると，Vite が同じプロジェクトの 2 つ目の開発サーバーを起動させないため，読み込み確認用のサーバーが起動せずに止まる（逆に読み込み確認の実行中は `npm run e2e` が同じ理由で止まる）．先にそのサーバーを止めるか，`npm run dev -- --port 5198 --strictPort --bypass-lock` で読み込み確認用のサーバーを自分で立ててから実行する

### 変換した楽譜を人が見比べる (Compare Page)

`npm run dev` の開発サーバーで `http://localhost:5173/compare.html` を開くと，左に PDF から切り出した段の画像（`crop-bars.py` の出力），右に変換した MusicXML の楽譜を並べて見比べられる．再生して音も確かめられる（開発用のページ．`npm run build` の成果物には入らない）．

| コマンド | 内容 |
| --- | --- |
| `npm run dev` | 開発サーバーを起動し，`http://localhost:5173/compare.html` を開く |
| `SCORE_SAMPLES_DIR=/workspaces/ScorePractice/samples npm run dev` | samples のフォルダを指定して起動する（ワークツリーは `samples/` を持たないため，元のリポジトリの `samples/` を絶対パスで指す） |

- Claude のシェルから起動した開発サーバーが IPv6（`::1`）だけで待ち受け，Windows のブラウザから開くと `ERR_EMPTY_RESPONSE` になったことがある．その場合は `-- --host 127.0.0.1` を付けて起動する
- 5173 番を別のワークツリーの開発サーバーが使っているときは，`-- --port 5180 --strictPort --bypass-lock` 等で番号を変え，VS Code の「ポート」タブで転送する
- 上の帯の選択で `samples/claude/` の MusicXML を選ぶ．段の画像は `samples/work/<名前>/crops/` を，PDF は `samples/<名前>.pdf` を名前で対応付ける（合わなければ帯の選択で選ぶ）．段の画像が無ければ，作るコマンド（`crop-bars.py`）が画面に出る
- 選んだ楽譜は URL の `?score=<samples/ からのパス>`（例: `claude/<曲名>.mxl`）に残り，再読み込みしても同じ曲が開く
- 左は `crops/systems/` の段の画像を縦に並べる（小節線が見つからなかった段も並べる）．左をスクロールすると，上から 4 分の 1 あたりにある段が「今の段」になり，右の楽譜でその段に当たる小節に色が付き，そこまでスクロールする．左の段をクリックしても，その段に合わせる（右を手でスクロールしても左は動かない）
- 段に当たる小節（MusicXML の通し番号．1 始まり．`musicxml-tool.py` と同じ）は，次の順に決めて段の見出しに出す．1 か所の数え違いが後ろ全部に広がらないよう，ページごとに決め直す
  1. MusicXML に残っている Audiveris の改行（`<print new-page="yes">`）と小節 1 でページを分け，`crops/index.txt` の段の画像のページ（`p<ページ>`）と順に対応づける．ページの数が合わなければ，楽譜全体を 1 ページとして 3 で決める
  2. ページの中の MusicXML の段の数（ページの最初の小節と `<print new-system="yes">` の数）が，そのページの段の画像の数と同じなら，MusicXML の段の改行どおりにする（小節線が見つからなかった段もこれで決まる）
  3. 数が違うページは，段ごとの小節の画像の枚数をページの最初の小節から数えて当て，ページの最後の段はページの最後の小節までにする．小節線が見つからなかった段があれば，その後ろの段はページの最後から数え，1 段だけならその間の小節を当てる（2 段以上の間は推せない）．見出しに「推定」と出る
- 右の楽譜は，左の段と同じ小節で改行する（小節を推せない段では改行しない）．1 段が右の幅に収まらないときは，収まるまで楽譜を自動で小さくする
- 「推定」のページは，`crop-bars.py` の小節の画像の数え違い（隙間を小節線と見る等）や Audiveris の段の読み違いで，ページの中で小節がずれることがある（その場合は右の色付けも，右の楽譜の改行もずれる）．ずれは次のページへは広がらない
- 帯の「再生」で，今の段の最初の小節から楽譜どおりのテンポで両手を鳴らす（カウントなし）．右の楽譜の小節をクリックしておくと，そこから鳴らす（停止中のクリックでは，左もその小節の段まで送る）．再生中は右のカーソルと左の段が鳴っている所を追いかける．再生中に左の段・右の小節をクリックすると，そこから鳴らし直す．「停止」で止めた所から，次の「再生」で続ける
- 手で選んだ対応は，曲ごとにブラウザ（localStorage）に保存する．見つけた誤りは Claude に直接伝える
- 開発サーバーは `samples/` の中のファイル（PDF・MusicXML・PNG・テキスト）だけを `/__samples/` で返す
- 画面の動き（段の画像と楽譜の表示・スクロールの連動・段の改行・再生の追従）は `e2e/compare.spec.ts` で確かめる（上の「画面を動かすテスト」）

### samples の楽譜をアプリに取り込む (Samples Import)

開発サーバーで開いたアプリのホーム画面には「samples から追加」ボタンが出る（`npm run build` の成果物には出ない）．押すと `samples/` 直下の PDF と `samples/claude/` の MusicXML をまとめて取り込む（同じ名前の PDF と MusicXML は 1 曲になる）．

- 取り込んだ楽譜・設定はブラウザに，開いたアドレスの生成元（`http://localhost:5173` と `http://127.0.0.1:5174` は別もの）ごとに保存される．ポートやホスト名を変えて開くとライブラリが空に見えるので，そのときにこのボタンで戻す
- ワークツリーで動かすときは，比較ページと同じく `SCORE_SAMPLES_DIR` で元のリポジトリの `samples/` を指す

## 公開 (Deploy)

公開用のコマンドは無い．`main` に取り込まれると，GitHub Actions（`.github/workflows/deploy.yml`）が自動でビルドして GitHub Pages に公開する．

| コマンド | 内容 |
| --- | --- |
| `BASE_PATH=/ScorePractice/ npm run build` | 公開時と同じ配信パスでビルドできるかを手元で確かめる |

- Google ドライブとの同期の OAuth クライアント ID は，環境変数 `VITE_GOOGLE_CLIENT_ID` でビルドに組み込む（手元は `.env.local`，公開用は GitHub の Variables．[ENV_02](ENV_02_環境構築手順.md)「Google ドライブとの同期の設定」）

## その他 (Miscellaneous)

| コマンド | 内容 |
| --- | --- |
| `python3 scripts/generate-icons.py` | PWA 用の仮アイコン（`public/icons/`）を生成し直す |
| `python3 scripts/generate-test-pdf.py` | テスト用の PDF（`src/test-fixtures/` の `four-pages.pdf`・`three-pages.pdf`・`one-page.pdf`・`mixed-sizes.pdf`・`broken.pdf`）を生成し直す |
| `python3 scripts/generate-test-musicxml.py` | テスト用の MusicXML（`src/test-fixtures/*.musicxml`・`basic-two-hands.mxl`）を生成し直す |
| `python3 scripts/generate-test-compare-samples.py` | 比較ページの e2e 用の楽譜（`src/test-fixtures/compare-samples/`．samples/ と同じ形の MusicXML・`crops/index.txt`・段の画像）を生成し直す |
| `python3 scripts/download-piano-samples.py` | ピアノ音源（Salamander Grand Piano を短 3 度おきに間引いた 30 個．`public/audio/piano/`）を取得し直す（ネットワークが必要） |
