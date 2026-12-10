# 管理者用環境構築手順 (Admin Setup)

プロジェクトの作成時に 1 度だけ行う初期設定の手順．開発環境の構築は [ENV_02_環境構築手順](ENV_02_環境構築手順.md) を参照する．

## 実施状況 (Status)

| 手順 | 状況 |
| --- | --- |
| プロジェクトの初期化（Vite + React + TypeScript） | 実施済み |
| GitHub リポジトリの作成 | 未実施 |
| GitHub リポジトリのセキュリティ設定 | 未実施（リポジトリ作成後に行う） |
| 依存バージョン更新の設定（`.github/dependabot.yml`） | 作成済み（リポジトリを push した時点から動く） |
| アプリの公開先の設定 | 未実施（公開先が未決定） |

## プロジェクトの初期化 (Project Initialization)

実施済み．やり直す必要はない（記録として残す）．

- `npm create vite@latest`（テンプレート `react-ts`）で土台を作り，リポジトリの直下に配置した
- 追加した依存: `pdfjs-dist`，`opensheetmusicdisplay`，`tone`，`idb`（アプリ本体），`vitest`，`prettier`，`vite-plugin-pwa`（開発用）
- lint は Vite の公式テンプレートが採用している `oxlint` をそのまま使う
- PWA 用の仮アイコンは `python3 scripts/generate-icons.py` で生成した（`public/icons/`）

## GitHub リポジトリの作成 (Creating the GitHub Repository)

未実施．以下はユーザーが行う．

1. `gh auth login` でログインする
2. リポジトリを作成して，リモートに登録する（公開範囲は「アプリの公開先」の選択に合わせる）

   ```bash
   gh repo create ScorePractice --private --source=. --remote=origin
   ```

3. 最初の push は `/commit push` で行う（`main` ブランチはまだ無いため，初回の扱いは `/commit push` の案内に従う）

※ 未検証（リポジトリが未作成のため）

## GitHub リポジトリのセキュリティ設定 (GitHub Repository Security Settings)

Dependabot alerts（既知の脆弱性の検出）と Dependabot security updates（脆弱性を直す PR の自動作成）は，リポジトリごとに既定で OFF になっている．リポジトリを作成したら必ず有効化する．

### 前提

- `gh auth login` 済みで，リポジトリの admin 権限を持つこと
- カレントディレクトリがそのリポジトリの clone であること

### 手順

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

※ 未検証（リポジトリが未作成のため．作成後に Claude が実行する）

### うまくいかないとき

| 症状 | 原因 | 対処 |
| --- | --- | --- |
| `gh repo view` が失敗する | リモート未設定・リポジトリ未作成・`gh` 未ログイン | リポジトリを作成してから再実行する．`gh auth status` でログインを確認する |
| `PUT` が 403 になる | admin 権限が無い，またはトークンの権限不足 | GitHub の Settings → Code security → Dependabot から手動で ON にする |
| `PUT` が 404 になる | `{owner}/{repo}` を補えなかった | `repos/<owner>/<repo>/...` のように明示する |

## アプリの公開先 (Hosting)

PWA のインストールとオフライン動作には HTTPS での配信が必要なため，ビルド結果（`dist/`）を置く静的ホスティングを 1 つ使う．公開先はまだ決めていない．

| 候補 | リポジトリの公開範囲 | 特徴 |
| --- | --- | --- |
| GitHub Pages | 無料プランでは公開リポジトリが必要 | GitHub だけで完結する．コードが公開される |
| Cloudflare Pages | 非公開のままでよい | Cloudflare のアカウントが必要．コードを公開せずに済む |

- どちらを選んでも，公開されるのはアプリ本体だけで，楽譜データは端末内にしか保存されない
- アプリの URL は誰でも開ける（URL を知っていれば使える）．楽譜を含まないため実害は小さいが，気になる場合は Cloudflare Access 等での制限を検討する
- GitHub Pages を選ぶ場合，アプリの URL が `https://<ユーザー名>.github.io/ScorePractice/` になるため，`vite.config.ts` に `base: '/ScorePractice/'` の設定が必要になる

公開先を決めた後，アカウントの作成・コンソールでの設定はユーザーが行う．手順は決定後に本書へ追記する．
