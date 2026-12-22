# 環境構築手順 (Environment Setup)

開発環境を新しく作るとき，または作り直すときの手順．初回だけ行う管理者作業は [ENV_03_管理者用環境構築手順](ENV_03_管理者用環境構築手順.md)，日常のコマンドは [ENV_04_開発コマンド](ENV_04_開発コマンド.md) を参照する．

※ 本書の手順は，Windows 上の WSL2（Ubuntu）で実際に実行して確認した（2026-12-11）．「※ 未検証」と書いた箇所だけは実行していない．

## 前提 (Prerequisites)

開発は Windows 上の WSL2（Ubuntu）で行う．以下が入っていること．

| ツール | 確認コマンド | 確認済みのバージョン | 用途 |
| --- | --- | --- | --- |
| git | `git --version` | － | バージョン管理 |
| GitHub CLI | `gh --version` | 2.46.0 | PR の作成・マージ，リポジトリ設定 |
| Node.js | `node -v` | v24.16.0 | ビルドとテストの実行 |
| npm | `npm -v` | 11.13.0 | 依存パッケージの管理（Node.js に付属） |
| Python 3 | `python3 --version` | 3.14.4 | Claude Code のフック，仮アイコンの生成 |

- Node.js は LTS 版を使う．入っていない場合は [Node.js の公式サイト](https://nodejs.org/) の案内に従って導入する
- Android Studio・JDK は不要（PWA として配布するため）
- 後述の Dev Container を使う場合，Node.js・GitHub CLI・Python を個別に入れる必要はない（Docker Desktop と VS Code が要る）

## 手順 (Procedure)

### リポジトリの取得 (Cloning the Repository)

```bash
git clone <リポジトリの URL>
cd ScorePractice
```

### GitHub CLI のログイン (GitHub CLI Login)

```bash
gh auth login
gh auth status   # ログイン済みと表示されることを確認する
```

### 依存パッケージのインストール (Installing Dependencies)

```bash
npm ci
```

- `package-lock.json` に固定されたバージョンがそのまま入る
- 依存を追加・更新するときだけ `npm install <パッケージ名>` を使う

### 疎通確認 (Smoke Test)

```bash
npm run check   # 型チェック・lint・整形の確認・テストをまとめて実行する
npm run build   # 本番用のビルド（dist/ に出力される）
npm run dev     # 開発サーバーを起動する
```

- `npm run dev` の後，Windows のブラウザで `http://localhost:5173/` を開き，「ScorePractice」と表示されれば成功
- 止めるときは，起動した端末で `Ctrl + C` を押す

### 動作確認用の楽譜の配置 (Placing Sample Scores)

- 手持ちの楽譜（PDF・MusicXML）は `samples/` に置く
- `samples/` は git の対象外（市販の楽譜を含むため，リポジトリに入れない）．環境を作り直すときは自分でコピーし直す

## Dev Container を使う場合 (Using the Dev Container)

`.devcontainer/devcontainer.json` に開発用コンテナの設定がある．Docker Desktop と VS Code（拡張機能 Dev Containers）があれば，上記の「前提」のツールを個別に入れなくても同じ環境が立ち上がる．

### コンテナに入っているもの (Container Contents)

| ツール | 確認済みのバージョン（2026-12-11） |
| --- | --- |
| Node.js | v24.22.3 |
| npm | 11.19.1 |
| git | 2.56.1 |
| GitHub CLI | 2.106.1 |
| Claude Code | 2.1.337 |
| Python 3 | 3.13.5（Claude Code のフックが使う） |

### 手順 (Procedure)

1. Docker Desktop を起動しておく
2. VS Code でリポジトリを開き，コマンドパレットから「Dev Containers: Reopen in Container」を実行する
3. 初回はイメージの取得と `npm ci`，画面を動かすテスト用のブラウザの導入（`npx playwright install --with-deps chromium`）が自動で走る（イメージは約 4 GB．初回は数分かかる）
   - コンテナを使わない場合や，既にあるコンテナで `npm run e2e` を使う場合は，同じコマンドを 1 度手で実行する（確認済み．システムのライブラリを入れるため `sudo` が使われる）
4. コンテナの中で `gh auth login` と Claude Code のログインを 1 度行う（ログイン状態はボリュームに保存され，コンテナを作り直しても残る）
5. 「疎通確認」のコマンドを実行する．開発サーバーのポート（5173・4173）は VS Code が Windows 側へ転送する

### 確認したこと・していないこと (Verified and Unverified)

- 確認済み: Dev Containers の CLI（`npx @devcontainers/cli up --workspace-folder .`）でのビルドと起動，コンテナ内での `npm run check`・`npm run build`，Claude Code のフックの起動（`run_python.sh`）
- 確認済み: コンテナ内での `gh`・Claude Code のログインと，ログイン後の `npm run check`
- ※ 未検証: VS Code からの起動，ポート転送でのブラウザ表示（対話操作のため）

### 注意点 (Notes)

- `node_modules/` は WSL2 側とコンテナで同じフォルダを共有する．どちらも Linux（x64）のため，そのまま両方で動くことを確認した
- 使う機能（features）のバージョンは `.devcontainer/devcontainer-lock.json` に固定される．このファイルはコミットする
- コンテナを止める・消すのは Docker Desktop の画面から行える．ログイン状態を保存しているボリュームは `scorepractice-claude-config` と `scorepractice-gh-config`

## タブレットでの確認 (Checking on the Tablet)

PWA としてのインストールとオフライン動作には，HTTPS での配信が必要になる．

- 基本: 公開先（[ENV_03](ENV_03_管理者用環境構築手順.md)「アプリの公開先」）に置いたものを，タブレットの Chrome で開いて確認する
- 公開前に手元で確かめたい場合: タブレットを USB でつなぎ，Chrome のポート転送（`chrome://inspect` → Port forwarding）で PC の `localhost` をタブレットから開く．`localhost` は HTTPS でなくても PWA の機能が動く

※ USB のポート転送による確認は未検証（WSL2 上の開発サーバーへ LAN 経由で直接つなぐ方法は，WSL2 のネットワーク設定に左右されるため採らない）．

## アプリの外で使うツール (External Tools)

再生機能に必要な MusicXML を作るためのツール（アプリのビルドには不要）．

| ツール | 入手先 | 用途 |
| --- | --- | --- |
| Audiveris | `bash scripts/omr/setup.sh` が開発コンテナの中に入れる | PDF の楽譜の読み取り |
| MuseScore（任意） | [MuseScore の公式サイト](https://musescore.org/)（Windows 側に入れる） | 変換結果を手で直したいとき |

`bash scripts/omr/setup.sh` は次のことを行う（何度実行してもよい）．変換の手順は [ENV_04_開発コマンド](ENV_04_開発コマンド.md) の「楽譜の変換」を参照．

- Audiveris 5.11.0 の配布パッケージ（Ubuntu 24.04 用の `.deb`）を取得し，リポジトリ直下の `.tools/audiveris/`（git の対象外）に展開する．システムには入れない．コンテナを作り直しても残る
- Audiveris が必要とするライブラリ（GTK 3，X の数個）と，PDF を画像にする `pdftoppm`（`poppler-utils`）を apt で入れる．コンテナを作り直すと消えるので，その後の最初の実行で入り直す

※ 文字認識（OCR）の言語データは入れていない．Audiveris は曲名・歌詞・コード名・テンポの数字を読まない（必要なものは，修正の段階で画像から読んで書き足す）．

## Google ドライブとの同期の設定 (Google Drive Sync Setup)

アプリの「ドライブと同期」（[SPEC_01](../04_SPEC/SPEC_01_画面と操作.md)「ホーム画面 > ライブラリ」）を使うには，開発者の Google Cloud のプロジェクトで OAuth クライアント ID を作り，ビルド時にアプリに組み込む．アプリを使う友達は，クライアント ID を作ることも入れることも要らない．

### クライアント ID を作る (Creating the Client ID)

開発者が 1 度だけ行う．

1. [Google Cloud のコンソール](https://console.cloud.google.com/) でプロジェクトを作る（名前は任意）
2. 「API とサービス」→「ライブラリ」で「Google Drive API」を探し，有効にする
3. 「Google Auth Platform」（または「API とサービス」→「OAuth 同意画面」）で同意画面を作る
   - ユーザーの種類は「外部」にし，公開ステータスは「テスト」のままにする
   - 「対象」の「テストユーザー」に，楽譜のフォルダを置いている自分の Google アカウントを足す（テストユーザー以外はログインできない）
   - スコープは足さなくてよい（アプリがログインのときに `drive.readonly` を求める）
4. 「クライアント」（または「認証情報」→「認証情報を作成」→「OAuth クライアント ID」）で，種類「ウェブ アプリケーション」のクライアントを作る
   - 「承認済みの JavaScript 生成元」に，公開先の生成元（`https://<ユーザー名>.github.io` のように，パスを含めない）と `http://localhost:5173`（開発サーバー）を入れる．`npm run preview` で確かめるときは `http://localhost:4173` も入れる
   - `https://<ユーザー名>.github.io` は，同じアカウントの他の GitHub Pages（別のリポジトリのサイト）と同じオリジンになる．そこで動くスクリプトは，このアプリが保存した楽譜・設定を読め，このクライアント ID でログインを求められる．このアカウントの GitHub Pages には，自分の信頼できるものだけを公開する
   - 「承認済みのリダイレクト URI」は入れなくてよい（ポップアップで受け取るため）
   - 作ると表示される「クライアント ID」（`000000000000-xxxx.apps.googleusercontent.com` の形）をコピーする．クライアント シークレットは使わない
5. 下の「クライアント ID をアプリに組み込む」を行う
6. Google ドライブで楽譜のフォルダの直下に `ScorePractice.txt`（中身は空でよい）を置き，フォルダを開いたときのアドレス（`https://drive.google.com/drive/folders/<フォルダの ID>`）をコピーする
7. アプリのホーム画面で「ドライブの設定」を押し，フォルダのアドレスを入れて保存する（クライアント ID を組み込んでいないときは，クライアント ID の入力欄も出るので，両方を入れる）．「ドライブと同期」を押すと Google のログインの画面が出るので，テストユーザーに足したアカウントで許可する

- クライアント ID・フォルダ ID は，ソースコード・ドキュメント等のリポジトリに入るファイルに書かない．フォルダ ID は，アプリの中（この端末）にだけ保存する
- ログインの画面に「エラー 400: redirect_uri_mismatch」や「origin_mismatch」が出るときは，4. の「承認済みの JavaScript 生成元」に，アプリを開いているアドレスの生成元が入っているかを確かめる（反映に数分かかることがある）

※ この手順でクライアント ID を作り，実際の Google アカウントで同期できることをユーザーが確認した（2026-12-12）．タブレット（Chrome・インストールしたアプリ）でのログインは未検証．Google Cloud のコンソールの画面の名前は変わることがある．

### クライアント ID をアプリに組み込む (Embedding the Client ID)

環境変数 `VITE_GOOGLE_CLIENT_ID` の値が，ビルド時にアプリに組み込まれる．組み込んだ値は配信する JavaScript から見えるが，秘密の情報ではない（使える場所は「承認済みの JavaScript 生成元」で，ログインできる人はテストユーザーで制限される）．

- 手元（`npm run dev`・`npm run build`）: リポジトリの直下に `.env.local`（git の対象外）を作り，次の 1 行を書く．開発サーバーが動いていれば起動し直す

  ```text
  VITE_GOOGLE_CLIENT_ID=<クライアント ID>
  ```

- 公開しているアプリ: GitHub に登録した値を，`deploy.yml` がビルドに渡す
  1. GitHub のリポジトリ画面で Settings → Secrets and variables → Actions → 「Variables」タブを開く
  2. 「Repository variables」に，名前 `GOOGLE_CLIENT_ID`，値にクライアント ID を登録する（「Environment variables」に登録すると，ビルドに渡らない）
  3. Actions タブで `deploy` を選び，「Run workflow」で実行し直す（登録・変更しただけでは，公開済みのアプリに反映されない）
- 組み込めたかは，「ドライブの設定」のダイアログにクライアント ID の入力欄が出ないことで確かめる．入力欄が出るときは，値が渡っていないか，`.apps.googleusercontent.com` で終わる形になっていない（この場合は組み込みなしとして動く）
- 前にクライアント ID を自分で入れた端末でも，組み込んだものが優先される．フォルダは入れ直さなくてよい

※ GitHub の Variables での設定と，組み込んだ ID での実際のログインは未検証．

### 友達に使ってもらう (Sharing with Friends)

公開ステータスは「テスト」のままにし，友達の Google アカウントをテストユーザーに登録する．登録していないアカウントではログインできない．

開発者が行うこと:

1. 友達に，使う Google アカウントのメールアドレスを聞く
2. Google Cloud のコンソールの「Google Auth Platform」→「対象」の「テストユーザー」に，そのアドレスを足す（最大 100 人）
3. アプリのアドレスを友達に伝える

友達が行うこと:

1. 自分の Google ドライブで，楽譜のフォルダの直下に `ScorePractice.txt`（中身は空でよい）を置く
2. フォルダを開き，アドレス（URL）をコピーする
3. アプリのホーム画面で「ドライブの設定」を押し，フォルダの URL を貼って保存する
4. 「ドライブと同期」を押し，テストユーザーに登録してもらったアカウントでログインして，ドライブの読み取りを許可する

- ログインの途中で「このアプリは Google で確認されていません」という趣旨の警告が出ることがある（公開ステータスが「テスト」のため）．「続行」で進める
- 楽譜のフォルダとその中身は，友達の端末のアプリが直接読む．開発者には見えない

## 既知の注意点 (Known Issues)

- `npm install` の後に「4 moderate severity vulnerabilities」と表示される．`vite-plugin-pwa` がビルド時に使うパッケージ（`glob`・`minimatch`）に対するもので，配布するアプリには含まれない．`npm audit fix --force` は `vite-plugin-pwa` を古い版に戻してしまうため実行しない（修正版が出たら Dependabot の更新で解消する）
- 楽譜表示のライブラリ（OSMD）を含めるとアプリのファイルが 2 MiB を超え，既定の設定ではオフライン用の保存対象から外れる．`vite.config.ts` で上限を 10 MiB に上げてある

## Google ドライブのフォルダ制限 (Google Drive Folder Restriction)

Claude Code から Google ドライブのコネクタ（`/mcp` の「claude.ai Google Drive」）を使うとき，触れる範囲を指定したフォルダの配下だけに制限している．フック `.claude/hooks/restrict_drive_access.py` が，ドライブのツールの呼び出しを検査する．

- 設定ファイルは `.claude/drive-access.local.json`（git の対象外．フォルダの ID を公開しないため）．新しく clone した環境では自分で作る．無い間は，ドライブのツールがすべて拒否される

  ```json
  { "allowed_folders": ["<触ってよいフォルダの ID>"], "known_ids": [] }
  ```

- `known_ids` は，配下だと確かめられたファイル・フォルダの ID で，フックが自動で書き足す
- 共有・最近のファイルの一覧・フォルダで絞らない検索は，常に拒否される
- 制限が効くのは，このリポジトリで動かす Claude Code だけである．コネクタ自体はドライブ全体を読めるので，claude.ai のチャットや他のリポジトリには効かない
- フックのテスト: `python3 -B -m unittest discover -s .claude/hooks/tests`

### 変換した楽譜の自動保存 (Auto-saving Converted Scores)

`/convert-score` は，設定がオンのとき，変換と検査が済んだ楽譜（`.mxl`・元の PDF・修正の記録）を，ドライブの曲ごとのフォルダに置く．設定ファイルは `.claude/convert-score.local.json`（git の対象外）．

```json
{ "drive_upload": true, "drive_folder_id": "<保存先のフォルダの ID>" }
```

- オフにするには，`drive_upload` を `false` にするか，ファイルを消す
- `drive_folder_id` は，上のフォルダ制限の `allowed_folders` にも入れておく
- コネクタが未認証のときは，保存だけを飛ばして変換は行う（`/mcp` で認証する）
