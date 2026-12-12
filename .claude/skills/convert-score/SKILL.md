---
name: convert-score
model: inherit
description: "samples/ の PDF の楽譜を，アプリで再生できる MusicXML（.mxl）に変換する．Audiveris で読み取り，サブエージェントが元の楽譜の画像と見比べて直し，機械的な検査とアプリでの読み込み確認を通してから samples/claude/ に出力する．ユーザーが楽譜の変換を頼んだときに使う．"
argument-hint: "<samples/ の PDF のパスまたは曲名> [追加の指示（例: コード名は入れない）]"
---

あなたは楽譜の変換の司令塔です．読み取りは Audiveris に，直しは**サブエージェント**に任せ，あなたは**準備・ブリーフの作成・結果の検査・報告**を行います．
背景（なぜこの方法か）は `docs/PROGRESS.md` の「ステップ 0（変換の検証）」，直すときの確認項目と MusicXML の書き方は同じフォルダの `reference.md` にある．

## 守ること (Rules)

- 楽譜（PDF・画像・MusicXML）は `samples/` の外に置かない．作業は `samples/work/<曲名>/` の中で行う（`samples/` は git の対象外）
- 楽譜の内容を外部に送らない（Web 検索に歌詞や譜面を貼る，外部のサービスにアップロードする等をしない）．サブエージェントにも同じ条件を伝える
  - 例外: ユーザーが設定で指定した自分の Google ドライブのフォルダへの保存（下の「Google ドライブへの保存」）．司令塔だけが行い，サブエージェントにはさせない
- リポジトリのファイル（`src/`・`docs/`・`scripts/` 等）は変更しない．アプリ側の不具合を見つけたら，直さずに報告する
- 耳で聴く確認は人にしかできない．検査が通っても「聴いて確かめた」とは報告しない

## ステップ 1: 準備 (Setup)

1. 引数から PDF を特定する．`samples/` の中に無ければ，置いてもらうよう伝えて終了する
   - Google ドライブへの保存がオンで，ユーザーが「ドライブに置いた」と伝えている場合は，設定のフォルダの直下にある PDF を `download_file_content` で取り込み，`samples/<曲名>.pdf` として置く（`<曲名>` は，ファイル名から配布元の接頭辞やアーティスト名を除いた曲名だけにする．付けた名前は報告に書く）
2. 道具を用意する（入っていれば何もしない）

   ```bash
   bash scripts/omr/setup.sh
   ```

3. Audiveris で読み取る（1 曲 30 秒〜2 分）

   ```bash
   bash scripts/omr/convert.sh "samples/<曲名>.pdf"
   ```

   `samples/work/<曲名>/` に，ページ画像（`pages/p-N.png`）と，直す前の MusicXML（`audiveris.musicxml`）ができる．出力されなかった場合は `audiveris.log` の末尾を見て，原因を添えてユーザーに報告する（自分で別の読み取り方法を作らない）
4. 直す前の状態を検査し，問題の数と種類を把握する（ブリーフに書くため）

   ```bash
   python3 -I scripts/omr/musicxml-tool.py check "samples/work/<曲名>/audiveris.musicxml"
   ```

## ステップ 2: 直しの委譲 (Delegate the Repair)

general-purpose のサブエージェントを 1 つ起動し，以下をブリーフに含める．

- 目的: `audiveris.musicxml` を，ページ画像と見比べて，ピアノの練習用に再生できる正しい MusicXML に直す
- 材料の絶対パス: ページ画像のフォルダ，`audiveris.musicxml`，ステップ 1 の検査の出力（要約）
- 読むもの: `.claude/skills/convert-score/reference.md`（確認項目・優先順位・このアプリの MusicXML の書き方）
- 成果物（すべて `samples/work/<曲名>/` の中）
  - `fix.py`: `audiveris.musicxml` を読んで `fixed.musicxml` を書き出すスクリプト（手で XML を書き換えず，直しをスクリプトに残す．やり直しと確認ができるようにするため）
  - `fixed.musicxml`: 直した楽譜
  - `修正の記録.txt`: 直した内容の一覧（1 行に 1 件．小節は「添字（0 始まり）」と「印刷された番号」の両方で書く）
- 終える条件: `musicxml-tool.py check` の「問題」が 0 件．残す場合は，楽譜どおりである理由を記録に書く
- 報告してもらうこと
  - 楽譜の構成（繰り返し・かっこ・D.S.・コーダを，楽譜から読んだとおりの再生順で）
  - 直した内容の要約（種類ごとの件数）
  - 自信が低い箇所（小節と理由）．画像から読み切れなかった所を隠さない
  - 見比べていないページがあれば，そのページ
- 守ること: 上の「守ること」の 4 点．加えて，`samples/work/<曲名>/` の外に書き込まない
- ユーザーの追加の指示（コード名を入れない，歌の段を残す等）があれば，そのまま伝える

ページ数が多い曲でも，まず 1 つのサブエージェントに任せる（9 ページ・219 小節までは 1 つで直せた）．途中で止まった場合は，続きのページを指定して同じエージェントに続けさせる．

## ステップ 3: 検査 (Verify)

サブエージェントの報告は，誤りも確かな口調で返ってくる．以下を**自分で**実行して確かめる．

1. 機械的な検査（問題 0 件を確かめる．「確認」の行は内容を読む）

   ```bash
   python3 -I scripts/omr/musicxml-tool.py check "samples/work/<曲名>/fixed.musicxml"
   ```

2. 連桁を補ってから，`.mxl` にまとめる（書き直した小節には連桁の情報が無く，そのままだと 8 分・16 分音符が 1 つずつ旗で表示される．`beam` は連桁が 1 つも無い声部にだけ付け，音は変えない）

   ```bash
   python3 -I scripts/omr/musicxml-tool.py beam "samples/work/<曲名>/fixed.musicxml" "samples/work/<曲名>/beamed.musicxml"
   python3 -I scripts/omr/musicxml-tool.py pack "samples/work/<曲名>/beamed.musicxml" "samples/work/<曲名>/<曲名>.mxl"
   ```

   その前に，休符の書き落としが無いかを見る．`gaps` が「空き」（譜表ごとに，音符も休符も書かれていない時間）を出したら，その場所をページ画像で見る．休符なら `rests` で埋めてから `beam` にかける（`rests` の出力を `beam` の入力にする）．音符の読み落としなら，サブエージェントに直させる．両手にまたがる音型（片方の譜表が空くのが正しい）なら，そのままでよい

   ```bash
   python3 -I scripts/omr/musicxml-tool.py gaps "samples/work/<曲名>/fixed.musicxml"
   python3 -I scripts/omr/musicxml-tool.py rests "samples/work/<曲名>/fixed.musicxml" "samples/work/<曲名>/rested.musicxml"
   ```

3. アプリと同じ読み込みにかける（読み込めること，小節の長さ，両手に音があることを確かめ，再生順・テンポ・コードの数を表示する）

   ```bash
   OMR_FILE="samples/work/<曲名>/<曲名>.mxl" npx playwright test -c scripts/omr/playwright.config.ts
   ```

   `OMR_SHOT="samples/work/<曲名>/tmp/shot.png"` を足すと，アプリが描いた楽譜の画像が保存される．連桁や記号の見え方を確かめたいときに使う

4. 表示された再生順を，サブエージェントが報告した「楽譜の構成」と突き合わせる．食い違えば，どちらが正しいかをページ画像で確かめる
5. 抜き取りで，ページ画像と `fixed.musicxml` を自分で見比べる．最低でも，最初のページの数小節，サブエージェントが「自信が低い」とした箇所，8va・拍子の変わり目・繰り返しの境目を見る

問題が残っていれば，具体的な箇所を添えて同じサブエージェントに直させ，ステップ 3 をやり直す．2 回やり直しても通らない箇所は，残したまま報告に書く．

## ステップ 4: 出力と報告 (Output & Report)

1. `samples/claude/` に，`<曲名>.mxl` と `<曲名> 修正の記録.txt` を置く．`<曲名>` は PDF のファイル名と同じにする（アプリは，同じ名前の PDF と MusicXML を 1 曲にまとめる）．同じ名前のファイルが既にある場合は，上書きしてよいかをユーザーに確認する
2. Google ドライブへの保存がオンなら，下の「Google ドライブへの保存」を行う
3. ユーザーに報告する
   - 出力したファイルのパス（ドライブに置いた場合は，フォルダのリンクと，置いたファイル）
   - 検査の結果（機械的な検査，アプリでの読み込み，再生順）
   - 直した内容の要約
   - **聴いて確かめてほしい箇所**（自信が低い箇所，8va，グリッサンド・トレモロ等）
   - テンポが楽譜に無い場合は，その旨（アプリは ♩= 120 で再生する．曲ごとの基準テンポで直せる）
   - アプリへの入れ方: 「楽譜を追加」で `.mxl` を選ぶ
4. `samples/work/<曲名>/` は残す（やり直しに使う）．消すかどうかはユーザーが決める

## Google ドライブへの保存 (Saving to Google Drive)

変換した楽譜を，ユーザーの Google ドライブにも置く機能．このマシンだけの設定でオン・オフする．

### 設定 (Settings)

`.claude/convert-score.local.json`（git の対象外）を読む．

```json
{ "drive_upload": true, "drive_folder_id": "<保存先のフォルダの ID>" }
```

- ファイルが無い，`drive_upload` が `true` でない，`drive_folder_id` が無い: **オフ**．ドライブには何もしない（報告にも「ドライブへの保存はオフ」と 1 行書くだけにする）
- オンでも，Google ドライブのコネクタ（`mcp__claude_ai_Google_Drive__*`）が使えない・未認証のとき: 保存を飛ばし，`/mcp` での認証が要ることを報告に書く．変換そのものは最後まで行う
- `drive_folder_id` は，フォルダ制限のフックの設定（`.claude/drive-access.local.json` の `allowed_folders`）に入っている必要がある．フックに拒否されたら，回避せずに報告する

### 手順 (Procedure)

ステップ 3 の検査を通った曲だけを保存する（検査で問題が残った曲は，保存せずに報告する）．

1. 保存先のフォルダの直下に，目印のファイル `ScorePractice.txt` が無ければ作る（`create_file` の `textContent`．中身は「ScorePractice の楽譜フォルダの目印です」の 1 行でよい）．アプリの「フォルダから追加」は，このファイルが直下にあるフォルダだけを取り込む
2. 保存先のフォルダの直下で，`<曲名>` という名前のフォルダを探す（`search_files` で `parentId = '<drive_folder_id>'`）．無ければ `create_file`（`contentMimeType` は `application/vnd.google-apps.folder`）で作る
3. そのフォルダの中身を一覧し，これから置くものと同じ名前のファイルがあれば，新しいものを置いた後で古い方を `trash_file` でゴミ箱に移す（中身の差し替えはできないため）．この接続で作ったファイルでなければ移せないので，その場合は残して報告する
4. 次の 3 つを `create_file` で置く（`base64Content` に `sha256:<ハッシュ>:<絶対パス>` の形のファイル参照を渡し，`disableConversionToGoogleType` を `true` にする）

   | ファイル | `contentMimeType` |
   | --- | --- |
   | `samples/claude/<曲名>.mxl` | `application/vnd.recordare.musicxml` |
   | `samples/<曲名>.pdf` | `application/pdf` |
   | `samples/claude/<曲名> 修正の記録.txt` | `text/plain` |

5. 応答の `fileSize` が手元のファイルの大きさと一致することを確かめる
6. 元の PDF を保存先のフォルダの直下から取り込んだ場合（ステップ 1）は，曲のフォルダに置いた PDF の大きさが一致することを確かめた後で，直下の元の PDF を `trash_file` でゴミ箱に移す．先に `get_file_metadata` で `canTrash` を確かめ，`false` なら移さずに，ファイル名とリンクを添えて「ドライブで消してください」と報告する（ユーザーがドライブに直接置いたファイルは，この接続からは消せないことが多い．名前の変更・複製などで回避しない）
7. 共有の設定は変えない（`share_file` は使わない）．保存先のフォルダの外は，検索も変更もしない

