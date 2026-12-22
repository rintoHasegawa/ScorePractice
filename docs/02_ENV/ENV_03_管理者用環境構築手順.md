# 管理者用環境構築手順 (Admin Setup)

プロジェクトの作成時に 1 度だけ行う初期設定の手順．開発環境の構築は [ENV_02_環境構築手順](ENV_02_環境構築手順.md) を参照する．

## 実施状況 (Status)

| 手順 | 状況 |
| --- | --- |
| プロジェクトの初期化（Vite + React + TypeScript） | 実施済み |
| Dev Container の設定（`.devcontainer/`） | 実施済み（ビルドと起動を確認） |
| GitHub リポジトリの作成 | 実施済み（`github.com/rintoHasegawa/ScorePractice`） |
| GitHub リポジトリのセキュリティ設定 | 実施済み |
| 依存バージョン更新の設定（`.github/dependabot.yml`） | 作成済み（リポジトリを push した時点から動く） |
| アプリの公開先（GitHub Pages）の設定 | 実施済み（`build_type: workflow`．`https://rintohasegawa.github.io/ScorePractice/` で公開） |

## プロジェクトの初期化 (Project Initialization)

実施済み．やり直す必要はない（記録として残す）．

- `npm create vite@latest`（テンプレート `react-ts`）で土台を作り，リポジトリの直下に配置した
- 追加した依存: `pdfjs-dist`，`opensheetmusicdisplay`，`tone`，`idb`（アプリ本体），`vitest`，`prettier`，`vite-plugin-pwa`（開発用）
- lint は Vite の公式テンプレートが採用している `oxlint` をそのまま使う
- PWA 用の仮アイコンは `python3 scripts/generate-icons.py` で生成した（`public/icons/`）

## GitHub リポジトリの作成 (Creating the GitHub Repository)

実施済み（記録として残す）．以下はユーザーが行う．

1. `gh auth login` でログインする
2. リポジトリを作成して，リモートに登録する．無料プランで GitHub Pages を使うため，公開リポジトリにする（コードは誰でも見られる．楽譜は `samples/` で除外してあり含まれない）

   ```bash
   gh repo create ScorePractice --public --source=. --remote=origin
   ```

3. 最初の push は `/commit push` で行う（`main` ブランチはまだ無いため，初回の扱いは `/commit push` の案内に従う）

※ 作成済み（`github.com/rintoHasegawa/ScorePractice`）．

## GitHub リポジトリのセキュリティ設定 (GitHub Repository Security Settings)

Dependabot alerts（既知の脆弱性の検出）と Dependabot security updates（脆弱性を直す PR の自動作成）は，リポジトリごとに既定で OFF になっている．リポジトリを作成したら必ず有効化する．

### 前提 (Prerequisites)

- `gh auth login` 済みで，リポジトリの admin 権限を持つこと
- カレントディレクトリがそのリポジトリの clone であること

### 手順 (Procedure)

1. リモートの有無を確認する

   ```bash
   gh repo view --json nameWithOwner -q .nameWithOwner
   ```

2. 有効化する（何度実行してもよい）

   ```bash
   gh api -X PUT repos/{owner}/{repo}/vulnerability-alerts        # Dependabot alerts
   gh api -X PUT repos/{owner}/{repo}/automated-security-fixes    # Dependabot security updates
   ```

3. 有効化を検証する

   ```bash
   gh api repos/{owner}/{repo}/vulnerability-alerts               # 成功（204）なら有効．404 なら無効
   gh api repos/{owner}/{repo}/automated-security-fixes           # {"enabled":true,...} なら有効
   ```

`{owner}/{repo}` は `gh` がリモートから自動で補う（そのまま入力してよい）．

※ リポジトリの作成後に実行して確認済み（Dependabot alerts は 204，security updates は `{"enabled":true,"paused":false}`）．

### うまくいかないとき (Troubleshooting)

| 症状 | 原因 | 対処 |
| --- | --- | --- |
| `gh repo view` が失敗する | リモート未設定・リポジトリ未作成・`gh` 未ログイン | リポジトリを作成してから再実行する．`gh auth status` でログインを確認する |
| `PUT` が 403 になる | admin 権限が無い，またはトークンの権限不足 | GitHub の Settings → Code security → Dependabot から手動で ON にする |
| `PUT` が 404 になる | `{owner}/{repo}` を補えなかった | `repos/<owner>/<repo>/...` のように明示する |

## アプリの公開先 (Hosting)

PWA のインストールとオフライン動作には HTTPS での配信が必要なため，ビルド結果（`dist/`）を GitHub Pages に置く．

- 公開されるのはアプリ本体だけで，楽譜データは端末内にしか保存されない
- アプリの URL は `https://<ユーザー名>.github.io/<リポジトリ名>/` になり，URL を知っていれば誰でも開ける
- 無料プランでは公開リポジトリが必要なため，コードも公開される．非公開にしたくなった場合は Cloudflare Pages への移行を検討する

### 仕組み (How It Works)

- `.github/workflows/deploy.yml` が，`main` に取り込まれるたびに `npm run check` → `npm run build` を実行し，通ったものだけを公開する（`docs/`・`.claude/`・Markdown だけの変更では動かない）
- 配信パス（`/<リポジトリ名>/`）は，ワークフローが環境変数 `BASE_PATH` でビルドに渡す（`vite.config.ts` の `base`）．手元の開発では `/` のまま
- Google ドライブとの同期の OAuth クライアント ID は，リポジトリの Variables の `GOOGLE_CLIENT_ID` をワークフローがビルドに渡す（設定の手順は [ENV_02](ENV_02_環境構築手順.md)「Google ドライブとの同期の設定」）

### GitHub 側の有効化 (Enabling on GitHub)

リポジトリを作成して `main` に push した後，ユーザーが 1 度だけ行う．

1. GitHub のリポジトリ画面で Settings → Pages を開く
2. 「Build and deployment」の Source で「GitHub Actions」を選ぶ
   - 画面を使わず，`gh api -X POST repos/{owner}/{repo}/pages -f build_type=workflow` でも同じ設定ができる（このリポジトリではこちらで設定した．確認済み）
3. Actions タブで `deploy` を選び，「Run workflow」で 1 度実行する（以後は `main` への取り込みで自動実行される）
4. 表示された URL をタブレットの Chrome で開き，メニューの「ホーム画面に追加」でインストールする

※ 公開まで確認済み（deploy 成功．`https://rintohasegawa.github.io/ScorePractice/`）．手順 4 のタブレットへのインストールは未確認．
