# 楽譜の変換: 確認項目と MusicXML の書き方 (Score Conversion Reference)

Audiveris の出力を直すサブエージェントが読む資料．手持ちの 5 曲を直した結果（`SKILL.md`「背景」）をもとにしている．

## 前提 (Assumptions)

- 対象はピアノの楽譜で，アプリは「上の段 = 右手，下の段 = 左手」として扱う．出力はピアノ 1 パート・2 段にする
- 歌の段やほかの楽器の段がある楽譜は，ピアノのパートだけを残す（ユーザーが残すよう指示した場合を除く）
- Audiveris は音の高さをほぼ正しく読む．誤りは，構造・拍子・リズム・タイ・8va に集中する．先に下の確認項目を順に見て直し，その後で全部の小節を小節ごとの画像と見比べる（自分で書き直した小節は，音の高さの読み違いが入りやすい）
- 文字（曲名・歌詞・コード名・テンポの数字）は読み取られていない．必要なものは画像から読んで書き足す

## 進め方 (How to Work)

1. 先に全ページの画像を見て，楽譜の構成（拍子・調・テンポ・繰り返し・かっこ・D.S.・コーダ・段の数）を書き出す
2. `musicxml-tool.py check` の出力で，機械的に分かる問題の場所を把握する
3. 下の優先順位の順に直す．直しは `fix.py` に書き，`audiveris.musicxml` から `fixed.musicxml` を作り直せるようにする
4. 直すたびに `check` を流す．小節の長さが合ったら，小節ごとの画像と 1 小節ずつ見比べる（長さが合っていても誤りは残る．Audiveris が読んだままの小節も，和音の高さは見比べる）
5. 画像から読み切れない所は，推定で埋めたうえで「自信が低い箇所」として記録する

ページ画像（110 dpi）では，加線の本数や厚い和音の音の数が読めない（和音の一番上の音が 1 音ずれていても見分けられない）．**音の高さは，小節ごとの画像（`crops/bars/n<通し番号>-p<ページ>-s<段>-b<順>.png`）で読む**．段ごとの画像は `crops/systems/`，一覧は `crops/index.txt` にある．通し番号は切り出した順で，楽譜の小節の数と合うとは限らない（段の頭に印刷された小節番号で確かめる）．段と段の間が詰まっているページでは，画像の上端・下端に隣の段の音符や記号が写り込むことがある（その段の譜表に付いたものだけを読む）．

直した結果は，`dump` で小節ごとに文字で出して，小節の画像と見比べる（XML を直接読むより速く，読み違いが少ない．小節は通し番号（1 始まり）で指定する）．

```bash
python3 -I scripts/omr/musicxml-tool.py dump "samples/work/<曲名>/fixed.musicxml" 53 55
```

さらに大きく見たい所は，元の PDF から必要な所だけを高い解像度で切り出して見る（出力先は作業フォルダの中にする）．

```bash
pdftoppm -r 600 -png -f <ページ> -l <ページ> -x <左> -y <上> -W <幅> -H <高さ> "samples/<曲名>.pdf" "samples/work/<曲名>/tmp/crop"
```

`-x`・`-y`・`-W`・`-H` は，指定した解像度でのピクセル数．

小節の場所は，「添字（0 始まり．`<measure>` の並び順）」と「印刷された小節番号（`number` 属性）」を区別する．弱起の小節を番号に数えない楽譜では 1 つずれる（弱起を 1 と数える楽譜もある．段の頭に印刷された番号で確かめる）．`<measure` の数え方は，`<measure-numbering>` 等のほかの要素を数えないよう注意する．

## 確認項目（優先順位の順） (Checklist)

### 1. パートと段 (Parts & Staves)

- 歌の段がピアノより上にあると，歌が右手・ピアノ全体が左手になる．歌のパートを外し，ピアノの 2 段だけにする
- 歌の段のスラーや記号が，ピアノのかっこ・繰り返しとして誤読されていることがある

### 2. 構造 (Structure)

- 繰り返し線（`<repeat direction="forward|backward">`）の抜けと，余分なもの
- 1 番かっこ・2 番かっこ: 段をまたぐ長いかっこが 2 つに分かれて出力される（途中の小節が飛ばされる）．`start` から `stop` までが楽譜どおりかを確かめる
- D.S.・D.C.・コーダ・To Coda・Fine は出力されない．画像にあれば書き足す（書き方は下）
- 直したら，再生順を自分で書き出して，楽譜の指示と合うかを確かめる

### 3. 拍子とテンポ (Meter & Tempo)

- 拍子の変更の読み落とし（4/4 のまま 3 拍しか無い小節が続く等）と，戻る指定の抜け（1 小節だけの 6/4 の後に 4/4 へ戻らない等）
- 弱起の小節は，短いままでよい（`implicit="yes"` を付ける）
- テンポ（♩= 数字）は出力されない．画像にあれば最初の小節と変わり目に書き足す．数字が無い楽譜には入れない（推定で入れない）

### 4. 小節の長さとリズム (Rhythm)

- 3 連符・5 連符の読み落としと，ふつうの音符を連符と読み違えたもの
- 休符の抜け，付点の抜け
- 装飾音を 8 分音符として読み，小節が 4.5 拍になる（装飾音の多い曲で一番多い誤り）．このとき，もう片方の譜表の頭に余分な `<forward>` が入り，`<backup>` の長さも 4.5 拍分になっている．音符を装飾音に直したら，`<backup>` の長さと余分な `<forward>` も直す（直さないと，もう片方の手がずれる）
- x の符頭の音（手のひら・腕で押さえる音，打楽器的な音）は，長さや高さを読み違えやすい
- 2 つの声部がある所で，伸ばす音が短く読まれる，または声部の分け方が違う
- 片方の手が丸ごと抜けた小節（長さの検査では見つからないことがある．`check` の「確認: 譜表 N に音符も休符も無い」を見る）

### 5. 8va・8vb (Octave Shifts)

- **Audiveris は，8va の下の音を書かれた高さのまま出す**．長さの検査では見つからない
- MusicXML では，8va の区間の音は**鳴る高さ**で書き，区間を `<octave-shift>` で示す．区間の音を 1 オクターブ動かし，`start` と `stop` を楽譜どおりに置く
- 段の頭で同じ 8va の `start` が繰り返し出力されることがある（前の段から続くものは 1 つにまとめる）
- 左手の下に書かれた「8va」は，1 オクターブ下（8vb）の意味のことがある．前後の音のつながりで判断し，自信が低い箇所として記録する
- 楽譜に無いオクターブ記号が誤検出されることもある

### 6. タイ (Ties)

- タイの抜け（伸ばす音が打ち直される）が多い．小節線・段・ページをまたぐ所を重点的に見る
- 余分なタイ（スラーをタイと読んだもの）
- 見比べは `check-arcs.py check`（下の「タイとスラーの照合」）で行う．画像だけでは，抜け・余分が残る
- 同じ向きの `<tie>`・`<tied>` を 1 つの音に 2 つ付けない．アプリ（OSMD）がタイとして読まず，打ち直しになる（`check` が見つける．Audiveris の出力に足したときに起きやすい）
- `<tie type="start|stop">`（再生用）と `<notations><tied>`（表示用）の両方を書く
- **アプリ（OSMD）のつなぎ方**: OSMD は，時刻ではなく**ファイルに書かれた順**で，始まりの後に出てくる同じ高さの音へタイをつなぐ．同じ高さの音が同じ小節の複数の声部にあると，MusicXML として正しくても別の音につながる（Prema の 9→10 小節目では，次の小節の 1 拍目ではなく 2 拍目につながった．満ちてゆくの 32 小節目では，7 小節以上先の音につながった）．ステップ 3 の読み込み確認で見つかったら，タイの終わりの音を含む声部を，同じ高さのほかの音より先に書く

#### タイとスラーの照合 (Checking Arcs)

PDF に描かれた弧と符頭を取り出し，MusicXML と 1 本ずつ突き合わせる．小節は通し番号で出る．

```bash
python3 -I scripts/omr/check-arcs.py check "samples/<曲名>.pdf" "samples/work/<曲名>/fixed.musicxml"
```

- 直しの最後だけでなく，小節の数が合った時点で一度流す．「符頭の数が合わない」「ファイルに無い符頭」は，音の抜け・余分・高さの読み違いなので，先に直す（め組のひとの 39 小節目では，画像から読めなかった和音の一番下の音が，これで D1 と分かった）
- 出た問題は，小節の画像で確かめてから直す．道具の見間違いもあるので，道具に合わせるために楽譜と違う内容にしない

### 7. スラー (Slurs)

- **Audiveris は，タイの弧や音符の旗をスラーとしても出力する**．スラーが 1 本も無い楽譜に 50 本以上付いた曲がある．逆に，段をまたぐスラーは抜けるか，終わりの印が無いまま出力される
- `check-arcs.py check` の「スラーが〜」をすべて直す．消すときは始まりと終わりの両方を消す
- 書き方: 始まりの音に `<notations><slur type="start" number="1" placement="above"/></notations>`，終わりの音に `<slur type="stop" number="1"/>`．弧が下にあれば `placement="below"`．同時に続くスラーは `number` を変える
- 和音に付けるときは，弧が上なら一番上の音，下なら一番下の音に付ける
- 装飾音から本来の音への小さな弧も，スラーとして書く

### 8. 音の高さ (Pitch)

- 臨時記号の抜けと，付く音のずれ（装飾音の ♯ が隣の音に移る等）
- 調号の変わり目
- コード名がある楽譜では，コード名と和音が合わない所を疑う（ただし印刷どおりなら直さず，記録に書く）

### 9. 楽譜に無い記号 (Spurious Marks)

- スタッカート・テヌート・アクセント・フェルマータ・トリル・強弱記号・caesura が，楽譜に無い所に大量に付くことがある．画像に無いものは削除する（テヌートは加線の誤読が多い）
- 本物の記号が多い曲では，一括で消さず 1 つずつ確かめる

### 10. 奏法 (Playing Techniques)

アプリが再生に反映するのは，装飾音・スウィング・トレモロ・グリッサンドの 4 つ（書き方は下）．画像にあるのに出力に無ければ書き足す．

- 段をまたぐグリッサンドは，次の段の頭に短い波線として続きが書かれる．1 つのグリッサンドとして，次の小節の頭の音で止める
- x の符頭の音とクラスターは，書かれた高さのふつうの音として書く（特別な鳴らし方はしない）．高さの読みは推定になりやすいので，自信が低い箇所として記録する
- かっこ付きの音（省略してよい音）は，ふつうの音として書く

### 11. コード名 (Chord Names)

楽譜にコード名があれば，画像から読んで書き足す（ユーザーが不要と言った場合を除く）．先取りして裏拍に書かれたコードは，書かれた位置のままにする．

## このアプリでの MusicXML の書き方 (Notation Conventions)

アプリは OpenSheetMusicDisplay（OSMD）で MusicXML を読む．OSMD が読まない書き方をすると，再生に反映されない．

### コード名 (Harmony)

```xml
<harmony><root><root-step>D</root-step><root-alter>-1</root-alter></root><kind text="m7">minor-seventh</kind><bass><bass-step>F</bass-step></bass><staff>1</staff></harmony>
```

- 鳴らしたい音符の**直前**に置く．`<offset>` は読まれない（位置は直後の音符で決まる）．音符の無い位置で変わるコードは，声部を分けるなどして，その位置に音符か休符がある状態にする
- `<root>` の無い `<harmony>` は読まれない．N.C.（コードなし）は，仮の `<root>` を置いて次のように書く

  ```xml
  <harmony><root><root-step>C</root-step></root><kind text="N.C.">none</kind><staff>1</staff></harmony>
  ```

- `<kind>` は MusicXML の種類の名前（`major`・`minor`・`dominant`・`major-seventh`・`minor-seventh`・`diminished`・`augmented`・`suspended-fourth` 等）．`text` 属性に，楽譜に書かれた表記を入れる．根音だけのコード（B♭ 等）は `<kind text="">major</kind>`
- 装飾音のある位置のコード名は，装飾音の前に置く

### 繰り返しとジャンプ (Repeats & Jumps)

```xml
<barline location="left"><ending number="1" type="start"/></barline>
<barline location="right"><bar-style>light-heavy</bar-style><ending number="1" type="stop"/><repeat direction="backward"/></barline>
<direction placement="above"><direction-type><segno/></direction-type><sound segno="segno"/></direction>
<direction placement="above"><direction-type><words>To Coda</words></direction-type><sound tocoda="coda"/></direction>
<direction placement="below"><direction-type><words>D.S. al Coda</words></direction-type><sound dalsegno="segno"/></direction>
<direction placement="above"><direction-type><coda/></direction-type><sound coda="coda"/></direction>
```

2 番かっこの終わりは `type="discontinue"`（右が開いたかっこ）にする．

### テンポとスウィング (Tempo & Swing)

```xml
<direction placement="above">
  <direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>145</per-minute></metronome></direction-type>
  <staff>1</staff>
  <sound tempo="145"/>
</direction>
```

- スウィングは，`<sound>` の中に `<swing><first>2</first><second>1</second><swing-type>eighth</swing-type></swing>` を書く．解除する所には `<sound><swing><straight/></swing></sound>` を書く
- rit.・accel. は，文字（`<words>`）として残してよい．再生の速さには反映されない

### 8va (Octave Shift)

```xml
<direction placement="above"><direction-type><octave-shift type="down" number="1" size="8"/></direction-type><staff>1</staff></direction>
<direction placement="above"><direction-type><octave-shift type="stop" number="1" size="8"/></direction-type><staff>1</staff></direction>
```

8va（1 オクターブ上で弾く）は `type="down"`，8vb は `type="up"`（MusicXML の決まり．表示される音符を動かす向き）．区間の音符の `<pitch>` は鳴る高さで書く．

### 装飾音・トレモロ・グリッサンド (Grace Notes, Tremolo, Glissando)

- 装飾音: `<note><grace slash="yes"/>...`（`<duration>` を書かない）
  - 小節の最後の音に付く装飾音は，`<type>` を `16th` にする．`eighth` で書くと，アプリ（OSMD）が小節を 0.25 拍長く読み，アプリでの読み込みの検査に落ちることがある（`check` では出ない．鳴り方は `<type>` で変わらない）
- トレモロ: 音符の `<notations><ornaments><tremolo type="single">3</tremolo></ornaments></notations>`．**和音は，全部の音に付ける**（最初の音にだけ付けると，残りの音が打ち直されない）
- グリッサンド: 始まりの音に `<glissando type="start" number="1" line-type="wavy"/>`，終わりの音に `<glissando type="stop" number="1"/>`
- 宙で終わるグリッサンド（行き先の音符が無いもの）は，始まりの音に，行き先の高さを次の形で書く（このプロジェクトで決めた書き方．`number` は対応する `<glissando>` と同じにする）

  ```xml
  <glissando type="start" number="2" line-type="wavy"/>
  <other-notation type="single" number="2">gliss-end:G3</other-notation>
  ```

## 検査で見つからない誤り (What the Checks Miss)

`musicxml-tool.py check` とアプリでの読み込み確認が通っても，次は残りうる．画像と見比べて確かめる．

- 8va の区間の音の高さ（1 オクターブのずれ）
- 音の高さ・臨時記号の誤り（高さの違いは `check-arcs.py` が見つけるが，臨時記号は見ない）
- 拍の中での位置の誤り（長さの合計は合っているが，順番や長さの配分が違う）
- 両手に同じだけ抜けた音
- タイ・スラーの抜けと余分（弧の照合が使えない PDF のとき）
- 繰り返しの範囲の誤り（再生順は表示されるが，正しいかどうかは楽譜と見比べないと分からない）

なお `check` のタイの検査は，同じ高さの音が続けて鳴ることを時間の位置で確かめている．繰り返しをまたいで 2 番かっこへ続くタイは「続きが無い」と出ることがある（楽譜どおりならそのままでよい．記録に書く）．
