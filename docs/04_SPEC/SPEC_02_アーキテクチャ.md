# アーキテクチャ (Architecture)

[SPEC_01_画面と操作](SPEC_01_画面と操作.md) を実現するための，アプリ内部の構成・データの形・再生の仕組みを定める．採用技術とその理由は [ENV_01_技術スタック](../02_ENV/ENV_01_技術スタック.md) を参照．

ディレクトリ構成やコードの書き方の細かな決まりは，規約整備で `.claude/rules/` に定める．本書はその前提となる設計を扱う．

## 設計の方針 (Design Principles)

- **計算と部品を分ける**: 「いつ・どの音を鳴らすか」「ループの範囲はどこか」といった計算は，外部ライブラリ（OSMD・Tone.js・PDF.js）に触れない純粋な関数として書く．ライブラリを呼ぶ部分は薄く保つ
  - 理由: 計算の部分は単体テストで確かめられる．ライブラリを呼ぶ部分はブラウザと音が無いと確かめられないため，実機での確認に回す
- **再生の時刻は「拍」で持つ**: 音符の位置と長さは，秒ではなく拍数（4 分音符 = 1）で持つ．テンポを変えても音符のデータは作り直さず，再生側の速さだけを変える
- **楽譜の解釈は OSMD に任せる**: MusicXML を自前で解釈せず，OSMD が読み込んだ結果から再生用のデータを取り出す．表示と再生が同じ解釈に基づくため，カーソルと音がずれない
  - 例外: OSMD が読まない記号（スウィング・宙で終わるグリッサンド）と，速度標語と並ぶと OSMD が捨てる速度の数字（`<metronome>`）だけは，MusicXML の文字列を直接読む．記号は小節・段・位置で OSMD の音符と対応づけ，速度の数字は OSMD に渡す前に `<sound tempo>` として書き足す（下記「奏法の取り出しと展開」）．宙で終わるグリッサンドは，表示でも OSMD が描かないため，同じく直接読んだものから線を描き足す．終わりの音がある波線のグリッサンドは，OSMD が描いた直線を波線に描き替える（下記「楽譜表示（練習モード）」）
- **状態管理のライブラリは入れない**: React の標準機能（`useState`・`useReducer`・Context）で始める

## 全体の構成 (Overall Structure)

```text
┌──────────────────────────────────────────────────────┐
│ 画面（React）                                         │
│   ホーム画面 / 楽譜画面（見るだけモード・練習モード）   │
└───────┬──────────────┬──────────────┬────────────────┘
        │              │              │
┌───────▼─────┐ ┌──────▼──────┐ ┌─────▼──────┐ ┌──────────────┐
│ PDF 表示     │ │ 楽譜表示     │ │ 再生        │ │ 保存          │
│ （PDF.js）   │ │ （OSMD）     │ │ （Tone.js） │ │ （IndexedDB） │
└─────────────┘ └──────┬──────┘ └─────▲──────┘ └──────────────┘
                       │ 再生用データ   │
                       └──────▶ 計算（純粋な関数）
```

| 部分 | 役割 | 置き場所（案） |
| --- | --- | --- |
| 画面 | 画面の組み立てと，利用者の操作の受け付け | `src/screens/` |
| PDF 表示 | PDF のページを描く．ページ送り・拡大 | `src/features/pdf-view/` |
| 楽譜表示 | MusicXML を OSMD で描く．カーソル・小節のタップ・ループ範囲の色付け．再生用データの取り出し | `src/features/notation/` |
| 再生 | 音源の読み込み，発音，メトロノーム，再生状態の管理 | `src/features/playback/` |
| 保存 | 楽譜ファイルと設定の読み書き | `src/features/library/` |
| 落ちる音符の表示 | 鍵盤と，鍵盤に向かって落ちる音符の帯を canvas に描く．指のドラッグで再生位置を動かす（外部ライブラリは使わない） | `src/features/piano-roll/` |
| 画面の点灯 | 楽譜画面を開いている間，画面の自動消灯を止める（Screen Wake Lock API） | `src/features/wake-lock/` |
| ドライブとの同期 | Google へのログイン（Google Identity Services）と，Drive API での一覧の取得・ダウンロード（外部との通信はここだけ） | `src/features/drive-sync/` |
| 計算 | 再生用データの型と，それを扱う純粋な関数 | `src/domain/` |

- `src/domain/` は React にも外部ライブラリにも依存しない
- `features` 同士は直接呼び合わず，画面がつなぐ（例: 再生から「今ここ」を受け取り，楽譜表示のカーソルを動かす）
- 画面は 2 つしか無いため，ルーティングのライブラリは使わない．表示する画面はアプリの状態で切り替え，Android の「戻る」には History API で対応する

## 再生用データ (Playback Data)

MusicXML を OSMD に読み込ませた後，曲の頭から終わりまでを 1 度たどって，次の形のデータを作る．練習モードの再生・カーソル・ループはすべてこのデータを基に動く．

```ts
/**
 * 音の受け持ち．MusicXML のパートと譜表で決める（下記「パートの役割の決め方」）．
 * right・left はピアノの右手・左手，melody はピアノ以外のパート（歌の段等）の音
 */
type Hand = 'right' | 'left' | 'melody'

/** 鳴らす音 1 つ */
interface NoteEvent {
  /** 鳴り始める位置．再生順での曲頭からの拍数（4 分音符 = 1） */
  time: number
  /** 音の長さ（拍数）．タイでつながった音は 1 つにまとめる */
  duration: number
  /** 音の高さ（MIDI ノート番号．中央のド = 60） */
  midi: number
  hand: Hand
  /** 強さ（ふつうの音に対する割合．0〜1）．省略はふつうの強さ．装飾音・グリッサンドの途中の音・トレモロの 2 打目以降で使う */
  velocity?: number
  /** 柔らかい音色で鳴らすか．省略はふつうの音色．トレモロの打ち直し（各組の最初の 1 打を除く）・グリッサンドの途中の音に付ける */
  isSoft?: true
}

/** カーソルが止まる位置 1 つ（どれかの譜表（メロディの段を含む）に音符か休符がある時点） */
interface CursorStep {
  time: number
  /** この位置が属する小節（measures の添字） */
  measureIndex: number
}

/** 再生順に並べた小節 1 つ．繰り返しで 2 度通る小節は 2 つ入る */
interface MeasureInfo {
  /** 楽譜上の小節の通し番号（0 始まり）．タップされた小節との対応に使う */
  sourceIndex: number
  /** 小節の頭の位置（拍数） */
  startTime: number
  /** 小節の長さ（拍数） */
  duration: number
  /** 拍子（メトロノームとカウントに使う） */
  beatsPerMeasure: number
  beatUnit: number
}

/** テンポの指定 1 つ */
interface TempoMark {
  time: number
  /** 1 分あたりの 4 分音符の数 */
  bpm: number
}

/** コードの種類（MusicXML の <kind> の値．none は N.C.）．全種類は src/domain/playback-score.ts */
type ChordKind = 'major' | 'minor' | 'dominant' | 'minor-seventh' | /* … */ 'none'

/** コード名 1 つ（MusicXML の <harmony>）．テンション（<degree>）は持たない */
interface ChordEvent {
  /** コードが変わる位置（拍数）．次のコードまで，このコードが効いている */
  time: number
  /** 根音の音名（0 = C … 11 = B） */
  rootPitchClass: number
  kind: ChordKind
  /** 分数コードのベース音の音名（0〜11）．分数コードでなければ null */
  bassPitchClass: number | null
}

/** 1 曲分の再生用データ */
interface PlaybackScore {
  notes: NoteEvent[]
  steps: CursorStep[]
  measures: MeasureInfo[]
  /** 先頭は必ず time = 0．MusicXML にテンポが無ければ 120 を入れる */
  tempos: TempoMark[]
  /** コード名（位置の順．同じ位置には 1 つだけ）．楽譜にコード名が 1 つも無ければ省略する */
  chords?: ChordEvent[]
}
```

- すべて再生順（繰り返し記号を展開した後の順）に並べる
- 譜表が 1 段しか無い MusicXML は，すべて右手として扱う．パートの役割は次節のとおり
- 弱起（最初の小節が短い曲）は，`MeasureInfo.duration` が拍子より短い小節として表す

### パートの役割の決め方 (Assigning Part Roles)

- 楽譜にパートが 2 つ以上あり，その中に譜表が 2 段のパートがあれば，最初のそのパートをピアノとし，上の段を右手，下の段を左手，それ以外のパートの譜表をすべてメロディ（`hand: 'melody'`）とする
- それ以外（パートが 1 つ，または 2 段のパートが無い）は，楽譜全体の譜表を上から通しで数え，1 段目を右手，それ以外を左手とする（ピアノの 2 段譜を前提とするため，深追いしない．メロディは無い）
- パートごとの譜表の数は，楽譜をたどる部分（`src/features/notation/score-walk.ts`）が OSMD の `MusicSheet.Instruments` の各 `Staves` の数から取り，`ScoreWalk.partStaffCounts` に入れる（合計が `MusicSheet.Staves` の数と合わないときは入れない）．譜表ごとの受け持ちを決める計算は `src/domain/playback-score-builder.ts` の `handsOfStaves`（`partStaffCounts` が無いときは `handOfStaff` で譜表の番号だけから決める）
- 装飾音の手も，書かれた譜表で同じように決める．トレモロの手の間の交互は同じ位置に右手と左手の両方のトレモロがあるときに行い，そのときメロディのトレモロの音は右手と同じ組として扱う（メロディのトレモロが同じ位置のピアノのトレモロとまとめて打たれるのは，深追いしない）
- メロディの音の有無は `src/domain/melody.ts` の `hasMelody` で調べる．カーソルの止まる位置（`steps`）は，メロディの段の音符・休符の位置も含めて作る（メロディのオン・オフでは変えない）

### コード名の取り出し (Extracting Chord Symbols)

- OSMD は `<harmony>` を，読んだ時点の小節の中の位置（直後の音符の位置）の，その段の `SourceStaffEntry.ChordContainers`（`ChordSymbolContainer`）に入れる．その位置に音符が無い段でも，音符の無い `SourceStaffEntry` を作って入れる．カーソルの反復子は音符の無い位置に止まらないため，再生順にたどる中で小節に入るたびに，その小節（`SourceMeasure.VerticalSourceStaffEntryContainers`）のコード名を位置（`Timestamp`．小節の頭から）ごとに集める（`src/features/notation/score-walk.ts`）．繰り返しで 2 度通る小節のコード名は 2 度入る
- 根音は `RootPitch`，ベース音は `BassPitch`（音名 `FundamentalNote` と変化記号の半音の数 `AccidentalHalfTones` から 0〜11 にする），種類は `ChordKind`（OSMD の `ChordSymbolEnum`．`'minorseventh'` のような名前を MusicXML の `kind` の値にそろえる．`src/domain/chords.ts` の `chordKindOf`）
- 同じ位置に 2 つ以上あるときは上の段のものを使う．拍数への変換と並べ方は `src/domain/playback-score-builder.ts` の `collectChords`
- OSMD から取れない・OSMD の読み方による制約
  - `<offset>` は読まれない（`<harmony>` を置いた場所の位置になる）
  - `<degree>`（テンション）は `ChordDegrees` に入るが，最初の版では鳴らさない
  - `<kind>` の `text` 属性が `aug`・`dim` のときは，`<kind>` の値より優先して augmented・diminished として読まれる（例: `<kind text="dim">diminished-seventh</kind>` は dim として表示・再生される）
  - OSMD の知らない `<kind>` の値は種類が読めず（表示は根音だけ），長三和音として鳴らす
  - `<root>` の無い `<harmony>`（N.C. を `<root>` 無しで書いたもの等）は OSMD が読まない（表示も再生もされない）．N.C. は MuseScore の書き出しと同じく `<root>` を置き `<kind>none</kind>` とする．ローマ数字（`<numeral>`）のコードは根音が無いため鳴らさない

### 奏法の取り出しと展開 (Extracting and Expanding Techniques)

装飾音・スウィング・トレモロ・グリッサンド（SPEC_01「奏法の再生」）は，再生用データを作る段階で鳴らす音に展開して `notes` に入れる．再生の仕組み（片手再生・ループ・途中からの再生）は変えない．`steps` は増やさない（スウィングでは時刻だけ動かす）．

| 奏法 | 取り出し方 | 理由 |
| --- | --- | --- |
| 装飾音 | OSMD．カーソルの反復子が，本来の音と同じ位置の `CurrentVoiceEntries` に `VoiceEntry.IsGrace` のものとして返す（1 つの `VoiceEntry` が同時に鳴らすまとまり 1 つ．順に並ぶ）．`GraceAfterMainNote` のものは鳴らさない | OSMD がすべて読む |
| トレモロ | OSMD．`Note.TremoloInfo.tremoloStrokes`（斜線の本数）．`tremoloBetweenNotes`・`tremoloBetweenNotesStart`/`Stop`・`tremoloUnmeasured` のものは扱わない | OSMD が読む |
| スウィング | MusicXML を直接読む．`<direction>`・小節直下の `<sound>` の `<swing>` | OSMD は `<sound><swing>` を読まない |
| グリッサンド | MusicXML を直接読む．`<glissando>` の start・stop と number，同じ `<notations>` の `<other-notation>` の `gliss-end:音名` | OSMD は stop の無い（宙で終わる）ものを捨て，1 つの音符が stop と start を兼ねると片方しか持てない（`Note.NoteGlissando` が 1 つ） |

- MusicXML の文字列は，OSMD の `onXMLRead`（`.mxl` は展開した後の XML が渡される）で控えを取り，`DOMParser` で読む（`src/features/notation/score-marks.ts`）．`<divisions>`・`<backup>`・`<forward>`・`<chord/>`・装飾音（長さを持たない）をたどって小節の中の位置を求め，段はパートの順に `<staves>` を積み上げて数える．最初のパートの小節の数が OSMD の小節の数と違うときは使わない
- 速度の数字（`<metronome>`）と速度標語（Adagio 等）が同じ位置にあると，OSMD は標語の既定の速さを使い，数字を捨てる．そのため `onXMLRead` で OSMD に渡す前に，数字から求めた `<sound tempo>` を，その `<direction>` の直後に独立した要素として書き足す（`src/features/notation/written-tempos.ts`．4 分音符の速さへの換算は `src/domain/tempo.ts` の `quarterBpmOf`）．同じ位置に `<sound tempo>` が既にあれば足さない．上記の控えは，書き足す前の元の XML のままとする
- 対応づけ（`src/features/notation/score-walk.ts`）: スウィングは，再生順にたどりながら，小節の中の位置までの切り替えを効かせる（繰り返しで戻っても再生順の状態になる）．グリッサンドは，同じ小節・同じ段・同じ位置の音のうち，書かれた高さに最も近い音に付ける
- 展開（`src/domain/playback-score-builder.ts` の `buildPlaybackScore`）: スウィング（`swing.ts`）→ トレモロ（`tremolo.ts`．同じ位置のトレモロの音をまとめ，両手にあれば左手・右手，片手なら一番低い音・残りの音の 2 組に交互に割り当てる．タイを結ぶ前に打ち直しへ分け，各音の最後の 1 打だけがタイを引き継ぐ．タイで続くまとまりは，同じ手を含む前のまとまりの続きとして弱めに打ち，手の組み合わせが同じなら最後の組から交互の順を続ける．タイの先もトレモロなら，最後の 1 打を続きの最初の打と重ねるまで伸ばす）→ タイを結ぶ（`mergeTiedNotesWithIndex`．2 つの声部が同じ高さの音を持つことがあるため，続きを待つ音を手と高さごとに複数持ち，終わりの位置が合う音につなぐ）→ グリッサンド（`glissando.ts`．再生順に，同じパートの中で，同じ番号の start と次の stop を組にする．段はまたいでよい．パートの区別が取れないときは，全部を同じパートとみなす．始まりの音は滑らせ始めた後まで伸ばし，途中の音を足す）→ 装飾音（`grace-notes.ts`）の順に行う．スウィングを先に掛け，グリッサンドと装飾音の位置をスウィング後の音に合わせる
- 実時間の値（トレモロの間隔 0.07〜0.08 秒・グリッサンドの滑らせる時間 0.2〜0.7 秒と間隔の下限 0.01 秒）は，その位置の楽譜のテンポで拍数に直す（テンポの割合・基準テンポの上書きは考えない）
- トレモロとグリッサンドの間隔と強さの揺らぎは乱数を使わず，打の順と位置（拍数）から整数のハッシュで決める（`deterministicJitter`）．同じ楽譜からは毎回同じ再生用データができる
- トレモロの打ち直しは，同じ高さの次の打と 0.11 秒だけ重ねる．Sampler は同じ高さの音をまとめて止めるため，柔らかい音色の Sampler を 3 つ用意し，高さごとに順に使い回す（重ねた前の打の鳴り終わりで，次の打まで止まらないようにする．下記「再生の仕組み」）
- 装飾音は小節の頭より前に出さない．区間ループと途中からの再生は音を鳴り始める位置の小節で選ぶため，前の小節にはみ出すと，装飾音だけが取り残されたり鳴らなかったりするため

### 区間ループの扱い (Section Loop Handling)

ループの範囲は楽譜上の小節（`sourceIndex`）の開始と終了で持つ．繰り返し記号を含む範囲でも楽譜の並び順どおりに 1 回ずつ再生する（SPEC_01）ため，ループ中は，範囲内の小節を楽譜の順に並べ直した再生用データを別に作って使う．この並べ直しは `src/domain/` の純粋な関数として書く（`src/domain/loop-playback.ts`）．

- 範囲内の各小節は，元の再生順でその小節を最初に通ったときの音・カーソルの位置・テンポを使う（1 番かっこ・2 番かっこが両方範囲に入る場合は，どちらも楽譜の順に 1 回ずつ鳴る）
- ループ用の再生用データは範囲の頭を 0 拍とし，範囲の終わりを曲の終わりとする
- 音は鳴り始める位置の小節に属する．範囲の外（または並べ直しで直前に来ない小節）からタイで続いてくる音は鳴らさない．次の小節へ続く音は，ループ用の並びでも元の再生順でも次に同じ小節が続く間だけ伸ばし，そうでなければ小節の終わり（範囲の外へ続く音は範囲の終わり）で切る
- ループ用の steps の添字と元の steps の添字の対応も作る．カーソル（OSMD）は元の steps の添字で動かすため，ループ用の位置を元の添字に直して渡す（範囲の頭に戻るときは後ろへ飛ぶ）．再生エンジンが画面に知らせる再生位置も，元の steps の添字とする
- 元の再生位置からループ用の位置へは，範囲内の小節を最初に通る位置ならそのまま，2 度目以降に通る位置なら同じ小節の同じ位置に対応させる．範囲の外なら範囲の頭から始める
- コード名は，各小節の中のものを引き継ぐ．範囲の頭と，ループ用の並びで元の再生順の次の小節が続かないところ（1 番かっこの後の 2 番かっこ等）では，小節の頭に，元の再生順でその位置に効いているコード（それより前で最後に指定されたコード）を置く．これで，ループの頭に戻ったときもその位置のコードが鳴る

## 再生の仕組み (Playback Engine)

Tone.js の Transport（再生位置を管理する時計）の上に組み立てる．

| 機能 | 実現方法 |
| --- | --- |
| 発音 | `Tone.Sampler` にピアノのサンプル音源を読み込み，`NoteEvent` を 1 つずつ時刻を指定して鳴らす．`isSoft` の音は柔らかい音色の経路で鳴らす（下記） |
| 柔らかい音色 | 読み込んだ音源を共有する `Tone.Sampler` を 3 つ（立ち上がり 0.02 秒・余韻 1 秒）作り，`Tone.Filter`（ローパス 4.5 kHz）を通して出力へつなぐ．同じ高さの音は 3 つを順に使い（高さごとに数える），止めるときは鳴らした Sampler で止める．停止・一時停止・手の切り替え・ループの頭へ戻るときも，両手の音と同じく止める |
| 時刻の指定 | 拍数を Transport の位置に変換して予約する．秒には直さない |
| テンポ変更 | Transport のテンポを「楽譜のテンポ × 倍率」にする（倍率 = 割合 × 基準テンポの上書きの比．計算は `src/domain/tempo.ts`）．予約済みの音は拍の位置で持たれているため，再生中でもすぐ反映される．Transport は先読みして予約を呼ぶため，倍率を変えた時点でまだ効いていないテンポの切り替えは，新しい倍率で入れ直す |
| 途中のテンポ変化 | `tempos` に従って Transport のテンポを切り替える予約を入れる |
| 片手再生 | 両手の音をすべて予約しておき，鳴らす直前に「この手は鳴らす設定か」を見て，鳴らさない側は飛ばす．再生中の切り替えがすぐ効く |
| メロディ | メロディの音も両手の音と同じ Sampler で予約しておき，鳴らす直前にメロディがオンかを見る（手の切り替えとは別の値．`TonePlayer.setMelodyEnabled`）．再生中にオフにしたら鳴っているメロディの音をすぐ止め，オンにしたらその位置で鳴っているメロディの音（`src/domain/melody.ts` の `melodyNoteIndicesSoundingAt`）をその時刻から鳴らす．鳴り終わりはその音のもとの予約で止まる |
| 区間ループ | ループ用の再生用データを予約し，Transport のループ機能に，その頭と終わりの位置を渡す．範囲の終わりで鳴り終わる音の予約は Transport が頭へ戻るときに呼ばれないため，頭へ戻る知らせ（`loop`）を受けた時刻に鳴っている音を止める（鳴っている音が次の周回に残らない） |
| カーソル | `CursorStep` ごとに画面更新の予約を入れる（`Tone.Draw` を使い，音が実際に鳴る時刻に合わせて画面を動かす）．`Tone.Draw` は既定で，描画が 0.25 秒より遅れた予約を捨てる．カーソルが前の音に取り残されるため，遅れても捨てない設定（`expiration` を無限大）にする |
| メトロノーム | 小節と拍子から拍の位置を求め（`src/domain/metronome.ts`），短いクリック音を予約する．音は合成音（サンプル不要）．オフでも予約しておき，鳴らす直前にオンかを見る（再生中の切り替えがすぐ効く） |
| カウント | 再生の前に 1 小節分のクリック音を鳴らし，鳴り終わる時刻に Transport を始める．クリック音はカウントごとに作る音源で鳴らし，一時停止・停止のときは音源ごと捨てて，予約済みのクリック音も鳴らさない |
| コード | 下記「コードの再生」 |

同じ高さの音が重なるときの止め方は次のとおり（Sampler は同じ高さの音をまとめて止めるため）．

- 音の鳴り終わりの予約では，同じ Sampler・同じ高さの別の音（別の声部・別の手の長い音）がまだ鳴っていれば止めず，最後に鳴り終わる音の予約で一緒に止める（`tone-player.ts` の `#releaseNote`）
- 既知の制約: 手の切り替え・メロディのオフで鳴っている音を止めるときは，この確認をしない．鳴らす側が同じ Sampler で同じ高さの音を鳴らしていれば，それも止まる

### コードの再生 (Chord Playback)

- 鳴らす位置と長さ・鳴らす音は `src/domain/chords.ts` で求める．`chordStrikes` が，コードが変わる位置と小節の頭（最初のコード以降）を鳴らす位置とし，各位置で効いているコードを次の位置（N.C.・曲の終わりを含む）まで鳴らす 1 回の並びを作る．N.C. の間は鳴らさない．小節の頭の直前 1 拍以内（`ANTICIPATION_BEATS`．ちょうど 1 拍前を含む）にコードが変わっていれば，その小節の頭は鳴らす位置にしない（先取りのコード）．鳴らす音は `chordVoicing`（ベース音を C2〜B2 に 1 つ，構成音を C3〜B3 に音名ごとに 1 つ）
- 両手の音とは別の `Tone.Sampler` で鳴らす（Sampler は同じ高さの音をまとめて止めるため，同じ Sampler だとコードを止めたときに同じ高さの両手の音まで止まる）．ピアノ音源は 1 度だけ読み込み（`Tone.ToneAudioBuffers`），読み込んだ音を，両手用・コード用と，柔らかい音色用の 3 つの計 5 つの Sampler で共有する．強さは両手の音より控えめにする
- 1 回ごとに鳴り始めと鳴り終わりを Transport に予約する（鳴り終わりを先に入れる）．オフでも予約しておき，鳴らす直前にオンかを見る．鳴らすときは鳴っているコードを先に止め，鳴り終わりの予約は，その 1 回が鳴っているときだけ止める
- 途中の位置から始めるとき，その位置がある 1 回の途中なら（`chordStrikeIndexToResume`），始める位置にその 1 回を鳴らす予約を 1 度きり（`scheduleOnce`）入れる．鳴り終わりはその 1 回のもとの予約で止まる．ループの頭は，ループ用の再生用データの頭にコードが置かれるため，ふだんの予約で鳴る
- 再生中にオンにしたときは，その位置の 1 回をすぐ鳴らし，オフにしたときは鳴っているコードをすぐ止める．ループで頭に戻るとき（`loop`）と停止のときも止める

### 再生エンジンと画面の関係 (Engine and UI)

再生エンジンは React の外に置く 1 つのオブジェクトとし，画面からは次の形で使う．

- 操作: 読み込み（`PlaybackScore` を渡す），再生，一時停止，停止，位置の移動，テンポ・手・ループ・メトロノーム・コード・メロディの設定
- 通知: 再生状態と現在の位置が変わったら，登録された関数を呼ぶ．画面はこれを受けて表示を更新する

再生状態は次の 5 つ．

| 状態 | 意味 |
| --- | --- |
| `loading` | 音源を読み込んでいる |
| `stopped` | 止まっている（位置は先頭またはループの頭．小節のタップで先頭以外へ移したときは `paused` にする） |
| `counting` | カウントを鳴らしている |
| `playing` | 再生している |
| `paused` | 途中で止まっている |

※ Tone.js の Transport は，止まっている時計をもう一度止めると前の停止を取り消すため，前の再生の位置で少しの間だけ予約が呼ばれることがある．音を鳴らす部分は，今の再生で Transport が動き始める時刻より前の呼び出しを捨てる．

※ ブラウザは，利用者が画面を操作するまで音を鳴らせない．音源の読み込みと音の開始は，最初に再生ボタンが押されたときに行う．

### e2e のテストのための口（再生） (E2E Test Hooks: Playback)

- 開発時だけ `window.__scorePracticePlayback`（`src/features/playback/tone-player.ts` の `PlaybackDebugLog`）に，鳴らした音・カーソルの移動・クリック音・コード・ループで頭に戻った時刻を記録する．本番のビルドには含めない
  - 鳴らした音（`notes`）の `hand` は受け持ち（`right`・`left`・`melody`）．メロディの音は `melody` で見分ける．再生中にメロディをオンにして途中から鳴らした音は，オンにした時刻（`audioTime`）で記録する
- `practice-mode` の `data-melody`（メロディを鳴らす設定か），`data-has-melody`（楽譜にメロディの音があるか），`data-melody-note-count`（メロディの音の数．`data-note-count` はメロディを含めた全部の音の数）．後の 2 つは楽譜を読み込む前は出さない
- 再生パネルの「メロディ」のボタンは `data-testid="melody-button"`（`aria-pressed`）

### ピアノ音源 (Piano Samples)

- Salamander Grand Piano のサンプルを，短 3 度おき（ラ・ド・レ♯・ファ♯）に間引いて同梱する．間の音は Tone.js が近い音から作る
- 置き場所は `public/audio/piano/`．Service Worker の保存対象に含め，オフラインでも鳴るようにする
- ファイル形式と音質（サイズとの兼ね合い）は，実装時にタブレット実機で聴いて決める
- Salamander Grand Piano は CC BY 3.0（作者: Alexander Holm）で配布されている．リポジトリは公開のため，README にクレジットを書く

## 楽譜表示（練習モード） (Notation View)

- OSMD で SVG として描く．ページの区切りを作らず，縦に長い 1 枚にする
- OSMD は大きいため，練習モードを開いたときに初めて読み込む（動的 import．Service Worker の保存対象には入る）
- OSMD に触れるのは「楽譜を再生順にたどって材料を集める」部分だけにし，拍数への変換・小節の位置の積み上げ・タイの結合・テンポの整理は `src/domain/` の純粋な関数で行う
- カーソルは OSMD のカーソル機能を使い，`CursorStep` と同じ順で 1 つずつ進める
- 小節のタップ: OSMD が持つ各小節の表示位置（四角形の範囲）と，タップされた座標を突き合わせて，どの小節かを求める
  - 表示位置は，楽譜上の小節ごとに，すべての段の小節（`GraphicSheet.MeasureList`）の左右の端と，上の段の五線の上端から下の段の五線の下端までをまとめた四角形とする（楽譜を描いている要素の左上からの px）
  - OSMD は既定で，全部の段が休みの小節が続くと 1 つの長休符にまとめ，2 小節目以降の表示位置が無くなる．`EngravingRules.RenderMultipleRestMeasures` を false にして，まとめずに描く（`<multiple-rest>` がある場合と，OSMD が自動でまとめる場合の両方に効く．`AutoGenerateMultipleRestMeasuresFromRestMeasures` だけを false にしても，前者はまとめられたまま）
  - 座標から小節を求める計算は `src/domain/measure-hit.ts`，小節から再生位置を求める計算は `src/domain/start-position.ts`
- ループ範囲の色付け: 同じ表示位置の情報を使い，楽譜の上に半透明の四角形を重ねる．四角形は，範囲内の小節の表示位置を段ごとにまとめたものとする（段をまたぐ範囲は段ごとに分かれる）．計算は `src/domain/loop-range.ts`
- 手のスクロールと自動スクロールの見分け: 最後の手の操作が，最後の自動スクロールの開始より前なら，自動スクロールとみなす（`src/features/notation/use-user-scroll.ts`）
  - `touchend` は手の操作に数えず，指を離した後の慣性の判定だけに使う．小節のタップは `pointerup` で自動スクロールを始め，その直後に `touchend` が届くため，数えると再開した自動スクロールがすぐ止まる
  - 目標の位置に着いたかどうかでは見分けない．目標まで 1 px 未満になった後にも，残りの端数のスクロールが届くため
  - 例外: ホイール・指の移動の後，画面を 2 コマ描くまでに届いたスクロールは，間に自動スクロールが始まっていても手の操作とみなし，始まった自動スクロールを打ち切る．画面の処理が重いときや，次の段へ移る瞬間に，手で動かしたことを見落とさないため
  - e2e では，自動スクロールが終わってから `data-following` を確かめる．タップの直後は，すぐ止まる不具合があっても一瞬だけ `true` になる
- 画面の幅が変わったら描き直す（位置の情報も取り直す）
- 宙で終わるグリッサンドの波線（SPEC_01「楽譜の表示」）: OSMD は stop の無いグリッサンドを捨てるため描かない．OSMD が描き終えるたび（`onRender`．描き直しを含む）に，OSMD が描いた SVG に `path` を描き足す（`src/features/notation/glissando-lines.ts`．OSMD は描き直すときに SVG の中身を消すため，毎回描き直す）
  - 始まりの音符は，MusicXML から直接読んだグリッサンド（`score-marks.ts`）を，小節・段・小節の中の位置・書かれた高さ（最も近い音）で OSMD の描いた音符（`GraphicalNote`）と対応づける（再生用の対応づけと同じ決め方）
  - 位置は OSMD の長さの単位（五線の間隔 = 1）で求める．線の左端は，OSMD が組になるグリッサンドの線を始める位置と同じ（音符の x + 0.5 + `EngravingRules.GlissandoNoteOffset`），高さは音符の y．右端の x は，同じ段の小節で次に置かれた段の要素（`GraphicalStaffEntry`）の記号の左の端（`PositionAndShape` の `AbsolutePosition.x + BorderLeft`．`AbsolutePosition.x` だけでは記号の中ほどになる）の 0.5 手前，次が無ければ小節の右端の 0.5 手前．右端の高さは，始まりの音符の y から，`<pitch>` と `gliss-end` の五線上の段の差（白鍵の数え方．1 段 = 0.5）だけずらす．8va・15ma の区間では OSMD が始まりの音符をずらした高さで描いており，終わりの高さも同じだけずれるため，段の差をそのまま使えば書かれた高さになる
  - 段の位置（`staffStepOf`・`staffStepOfPitchName`）は `src/domain/glissando.ts`，線の右端と波線の形（SVG の `path` の `d`）は `src/domain/glissando-line.ts` で求める
- 終わりの音がある波線のグリッサンド（SPEC_01「楽譜の表示」）: OSMD は `GraphicalGlissando.calculateLine` → `drawLine` で，`line-type` によらず直線を描く．宙で終わるものと同じく `onRender` のたびに，OSMD が描いた直線を波線に描き替える（`glissando-lines.ts` の `drawWavyGlissandos`）
  - 対象は，各段（`GraphicSheet.MusicPages` → `MusicSystems` → `StaffLines`）の `GraphicalGlissandi` のうち `Glissando.LineType` が `wavy` のもの（OSMD は start の `line-type`，無ければ stop の `line-type` を入れる．無ければ `solid`）．タブ譜の段は VexFlow が別の形で描くため除く
  - 両端は，OSMD が描いた直線（`GraphicalGlissando.Line`．x は段の左端から，y は楽譜全体での値）に段の `AbsolutePosition.x` を足したもの（OSMD の `VexFlowMusicSheetDrawer.drawGlissando` と同じ）．OSMD が段をまたぐものを段ごとの `GraphicalGlissando` に分けて描くため，波線も段ごとに描く．OSMD が線を描かなかったもの（`Line` か `Line.SVGElement` が無い）は描かない
  - OSMD が描いた直線の要素（`Line.SVGElement`．`g.vf-glissando` の中の `g.vf-line`）は SVG から外し，二重に描かない．描き足した波線の `path` には `notation-wavy-glissando` の class を付ける（宙で終わるものの `notation-floating-glissando` と数え分ける）
  - 1 つの音符が前のグリッサンドの終わりと次の始まりを兼ねるときも，OSMD は 2 つの `GraphicalGlissando` を作るため，それぞれを描き替える

### e2e のテストのための口（楽譜表示） (E2E Test Hooks: Notation)

- 開発時だけ `window.__scorePracticeNotation.measureBoxes()`（`src/features/notation/NotationViewer.tsx` の `NotationDebugHandle`）が，小節ごとの表示位置（`MeasureBox`: 楽譜上の小節の通し番号と，`data-testid="notation-sheet"` の要素の左上からの px の四角形）を返す．e2e のテストで小節をタップする座標を求めるのに使う．本番のビルドには含めない

## 落ちる音符の表示（練習モード） (Piano Roll)

SPEC_01「練習モードの表示の切り替え」「落ちる音符の表示」を実現する．

### 部品の分け方 (Components)

| 部分 | 置き場所 | 役割 |
| --- | --- | --- |
| 表示の種類 | `src/domain/practice-view.ts` | `PracticeView`（`'score' \| 'roll' \| 'split'`）と既定値（`'score'`），保存されていた値の検査 |
| 鍵盤の計算 | `src/domain/piano-keyboard.ts` | 鍵盤の範囲，各鍵の四角形（白鍵・黒鍵），帯を置く横の範囲 |
| 落ちる音符の計算 | `src/domain/piano-roll.ts` | 表示する並び，再生位置，縦の縮尺，画面に出す帯・小節線・拍の線・ループの線，今鳴っている音，ドラッグ・ホイールの量から拍数への変換と小節の頭への吸い付け |
| 描画と指の操作 | `src/features/piano-roll/` | canvas（2D）への描画（`draw-piano-roll.ts`），アニメーションとドラッグ・ホイール（`PianoRoll.tsx`）．外部ライブラリは使わない |
| つなぎ | `src/screens/score/PracticeRollPane.tsx` | 再生エンジンの再生位置・設定を落ちる音符の表示に渡し，ドラッグを終えた位置を再生エンジンの位置の移動（`seek`）に直す |

### 設定の保存 (Settings Storage)

- 表示は曲ごとの設定 `PracticeSettings` の `view?: PracticeView` に持つ（`ScoreSettings` は `PracticeSettings` を `extends` するため，そのまま保存される）
- 省略されていれば既定値（楽譜）とする（`practiceViewOf`）．`normalizeScoreSettings` は，保存されていた値が知っている値なら残し，無い・知らない値なら項目を省く（既定値に直すのと同じ）．表示の項目が無い既存の保存データは，そのまま楽譜の表示で開く

### 表示の組み立て (Layout)

- 楽譜の表示部品（OSMD）は，どの表示でも作ったままにする（作り直すと再生用データが作り直され，再生が止まるため）．落ちる音符だけの表示では，楽譜を同じ幅のまま後ろに隠す（幅が変わらないため描き直しも起きない）
- 半々は，楽譜と落ちる音符の領域を同じ高さで上下に並べる（CSS の flex で 1:1）
- 楽譜の表示（既定）では，画面の作り（DOM の構造・大きさ）は落ちる音符の表示を足す前と同じ（落ちる音符の領域を置かない）

### 位置と時刻 (Position and Time)

- 表示する並びは，ループなしなら読み込んだ再生用データ，ループ中は再生エンジンと同じループ用の再生用データ（`buildLoopPlayback`．範囲の頭 = 0 拍）とする（鳴る順のとおりに見せるため）．小節番号は楽譜上の小節の通し番号に，弱起があれば 0，無ければ 1 を足す
- 帯の位置は拍数から求める: 位置 t（拍数）の音の帯の下端は，鍵盤の上端から (t − 再生位置) × 縮尺 だけ上
- 帯の高さは，どの音も 音の長さ × 縮尺 から続く音とのすき間（2.5 px）を引いたもの（最小 3 px）．短い音を帯の幅まで伸ばす方式は採らない（白鍵と黒鍵で幅が違うため同じ長さの音の高さがそろわず，次の音の時間に食い込んで同時に鳴るように見えるため）．短い音の見やすさは縮尺で確保する
- 重なる帯は，白鍵の音 → 黒鍵の音の順に描く（鍵盤と同じく黒鍵を手前にする）．帯の周りに背景と同じ暗い縁を付け，黒鍵の帯は後ろが透けないよう先に塗りつぶす
- 縮尺（1 拍あたりの px）は `pixelsPerBeatOf(基準テンポ, 落ちる速さ)`: 落ちる速さの px/秒（`ROLL_FALL_SPEED_PX_PER_SECOND`．速い 450・標準 300（`FALL_SPEED_PX_PER_SECOND`）・ゆっくり 200・とてもゆっくり 120）× 60 ÷ 基準テンポ を `MIN_PX_PER_BEAT`〜`MAX_PX_PER_BEAT` に収める（「速い」のときの上限は `FAST_MAX_PX_PER_BEAT`（360）．標準と同じ上限では，♩= 75 以下の曲で標準との差が無くなるため）
  - 落ちる速さはアプリ全体の設定 `AppSettings.rollFallSpeed` で，`ScoreScreen` → `PracticeMode` → `PracticeRollPane` → `PianoRoll` と渡し，`pianoRollFrameOf` の `fallSpeed`（省略なら標準）に入れる
  - 縮尺は，帯の落ちる領域の高さには依らない（半々の表示では見える先が短くなる）
  - 基準テンポは `effectiveBaseBpm`（`src/domain/tempo.ts`．上書きしていればその値，していなければ曲の最初のテンポ）で，`PracticeRollPane` が元の曲の再生用データから求めて `pianoRollFrameOf` の `baseBpm` に渡す（ループ中もループ用の再生用データの頭のテンポは使わない）
  - 縮尺は，途中のテンポの変化とテンポの割合には依らない
  - 落ちる速さを固定する理由: 同様のアプリでは，Synthesia は領域に見せる時間で，Neothesia は落ちる速さ（400 px/秒）で縮尺を決める．見せる時間で決めると，半々の表示のように領域が低いときに帯が縮んで詰まって見えるため，Neothesia と同じく速さを固定した．300 px/秒は，縦向き（800 × 1280）の落ちる音符だけの表示で帯の落ちる領域（実測 約 890 px）にほぼ 3 秒分が見える値を切りのよい数に丸めたもの
  - 速さを選べるようにした理由: 300 px/秒の固定では，横向きで落ちる音符だけなら約 1.6 秒，半々なら約 0.8 秒しか先が見えない．領域の高さで縮尺を変えると帯が詰まって見える問題に戻るため，速さを固定したまま，利用者が段階（今は 4 段階）から選ぶ形にした．向きや端末の大きさに合わせて選ぶものなので，曲ごとではなく端末ごと（`appSettings`）に保存する
- 鳴らす受け持ちは `audiblePartsOf`（`src/domain/practice-settings.ts`．手の切り替えで選んだ手と，メロディがオンなら `melody`）で渡す．`pianoRollFrameOf` は，`melody` を含まないときメロディの音の帯を出さず，鍵も光らせない．鍵盤の範囲（`keyboardRangeOf`）はメロディの音も含めた曲全体の音域から決める
- 止まっている間（カウント中を含む）の再生位置は，再生エンジンの再生位置（steps の添字）を次に再生を始める位置に直したもの（ループ中に範囲の外なら範囲の頭）
- 再生中は，`requestAnimationFrame` で 1 フレームごとに再生エンジンの `getPositionBeats()` を読んで描く（React の state は更新しない）．`getPositionBeats()` は，音を鳴らす部分（`tone-player.ts` の `currentBeat()`）が，再生の時計（Transport）の今耳に届いている時刻（AudioContext の `currentTime`）での位置を拍数で返したもの．予約した音と同じ時刻の物差しで読むため，帯が鍵盤に届く時刻と音が鳴る時刻がそろう．ループ中は範囲の終わりを越えた値を頭からの位置に直す
- 端末の画素密度（`devicePixelRatio`）に合わせた画素数で描く．領域の大きさの変化（`ResizeObserver`）で描き直す

### ドラッグ・ホイールでの位置の移動 (Drag / Scroll to Seek)

- 指の移動量（px）を縮尺で割って拍数に直し，0〜並びの終わりに収める（`positionAfterDrag`）．指を離したら一番近い小節の頭に吸い付け，その小節で最初にカーソルが止まる位置（steps の添字．ループ中は元の steps の添字に直す）を再生エンジンの `seek` に渡す（`rollSeekTargetOf`）
- 再生中・カウント中は，動きが 6 px を超えた時点で再生エンジンを `pause` し，その時点の再生位置と指の位置を起点にする（帯が跳ばないようにするため）
- ホイールは，回している最中も移り先の小節が変わるたびに `seek` し，滑らかに動く見た目の位置だけを `PianoRoll` の中で持つ（落ち着く前に「再生」を押しても，移り先の小節から始まるようにするため）

### e2e のテストのための口（落ちる音符） (E2E Test Hooks: Piano Roll)

- `practice-mode` の `data-view`（`score`・`roll`・`split`）
- 落ちる音符の領域 `data-testid="piano-roll"`: `data-lowest-midi`・`data-highest-midi`（鍵盤の範囲），`data-position-beats`（今の再生位置．表示する並びの拍数．再生中は 0.1 秒に 1 回だけ書き換える），`data-active-midis`（今色を付けている鍵．カンマ区切り），`data-active-melody-midis`（そのうちメロディの色で光らせている鍵．カンマ区切り）．canvas は `data-testid="piano-roll-canvas"`
- `snapshot()` の帯（`bars`）と鍵（`keys`）の `hand`・`activeHand` は，メロディの音なら `'melody'`
- 開発時だけ `window.__scorePracticePianoRoll.snapshot()` が，最後に描いた内容（`PianoRollFrame`: 帯・鍵・小節線・拍の線・ループの線の位置と大きさ（canvas の左上からの CSS の px），再生位置，縮尺）を返す．本番のビルドには含めない
- 設定画面の項目 `data-testid="practice-view-setting"`（`data-view`）．ボタンの名前は「表示 楽譜」「表示 落ちる音符」「表示 半々」（`aria-pressed`）
- 落ちる速さ: `practice-mode` の `data-roll-fall-speed`（`fast`・`standard`・`slow`・`very-slow`），設定画面の項目 `data-testid="roll-fall-speed-setting"`（`data-roll-fall-speed`）．ボタンの名前は「落ちる速さ 速い」「落ちる速さ 標準」「落ちる速さ ゆっくり」「落ちる速さ とてもゆっくり」（`aria-pressed`）

## PDF 表示（見るだけモード） (PDF View)

- PDF.js でページを `canvas` に描く．解析は Web Worker で行い，画面の操作を止めない（Worker のファイル `pdf.worker.min-*.mjs` も Service Worker の保存対象に入れ，オフラインでも PDF を開けるようにする）
- 画面の解像度（`devicePixelRatio`）に合わせて描き，文字や線がぼやけないようにする
- 表示中のページに加えて前後のページも先に描いておき，ページ送りで待たせない
- ピンチ中は描いた画像をそのまま拡大して見せ，指を離した後にその倍率で描き直す
- 拡大率は「ページ全体が収まる大きさ = 1」として 1〜4 倍．描く画素数には上限を設ける（大きすぎる canvas は端末で描けなくなるため）
- 見開き（SPEC_01「見開き表示」）では，ページごとに canvas を 1 枚ずつ描き，並べた全体を 1 枚のページとして拡大・移動する（拡大率 1 は「並べた全体が収まる大きさ」）．見開きにするかの判定・並べ方・ページ番号の表示の計算は `src/domain/page-spread.ts`．2 ページの canvas がそろってから表示を入れ替える．前後の画面のページは，その画面の並べ方の倍率で先に描いておく
- 画面の向きの切り替えは，表示領域の大きさの変化（`ResizeObserver`）で知る．向きを変えても表示中のページが残るよう，ページ送りで移ったページを持ち続け，見開きではそのページを含む組を表示する
- PDF.js が使うデータ（日本語の PDF に必要な cMap，標準フォント等）は，CDN から読まずビルドに含める（`vite.config.ts` のプラグインが `pdfjs/` として配信し，Service Worker の保存対象にも入れる）

## 画面の点灯 (Screen Wake Lock)

- 楽譜画面（`ScoreScreen`）が `src/features/wake-lock/use-screen-wake-lock.ts` のフックを使い，表示している間 `navigator.wakeLock.request('screen')` で消灯を止める．画面を離れると解除する
- 画面が隠れるとブラウザが自動で解除するため，`visibilitychange` で `visible` に戻ったときに取り直す
- API が無い・拒否されたときは `console.warn` に記録するだけで，画面には出さない
- 状態は楽譜画面の `data-wake-lock` 属性（`active`・`released`・`failed`・`unsupported`）に出し，e2e のテストから確かめられるようにする

## 保存 (Storage)

IndexedDB に，データベース名 `score-practice` で保存する．ライブラリ（優先度 B）で導入する．

| ストア | キー | 内容 |
| --- | --- | --- |
| `scores` | `id` | 楽譜 1 曲の情報と設定（下記の `ScoreRecord`） |
| `files` | `[scoreId, kind]` | 楽譜ファイルの中身（`Blob`）．`kind` は `'pdf'` または `'musicxml'` |
| `appSettings` | 設定名 | アプリ全体の設定（カウントのオン・オフ，楽譜の大きさ，落ちる音符の落ちる速さ） |

一覧の表示でファイルの中身まで読み込まないよう，曲の情報（`scores`）とファイルの中身（`files`）を分ける．

```ts
interface ScoreRecord {
  /** 取り込み時に作る一意な ID（crypto.randomUUID()） */
  id: string
  title: string
  hasPdf: boolean
  hasMusicXml: boolean
  addedAt: number
  lastOpenedAt: number
  settings: ScoreSettings
}

interface ScoreSettings {
  lastMode: 'view' | 'practice'
  lastPdfPage: number
  /** テンポの割合（0.5〜1.0） */
  tempoRate: number
  /** 基準テンポを変更した場合の値．null なら MusicXML のテンポを使う */
  baseBpmOverride: number | null
  hands: 'both' | 'right' | 'left' | 'none'
  metronome: boolean
  /** コードを鳴らすか．省略ならオフ（後から足した項目のため，それより前に保存されたデータには無い） */
  chords?: boolean
  /** メロディ（ピアノ以外のパートの音）を鳴らすか．省略ならオン（後から足した項目のため，それより前に保存されたデータには無い） */
  melody?: boolean
  /** ループの範囲（楽譜上の小節の通し番号）．null ならループなし */
  loop: { start: number; end: number } | null
  /** 練習モードの表示（楽譜／落ちる音符／半々）．省略なら楽譜（後から足した項目のため，それより前に保存されたデータには無い） */
  view?: 'score' | 'roll' | 'split'
}
```

- 型は `src/domain/score-library.ts`（`ScoreRecord`）と `src/domain/score-settings.ts`（`ScoreSettings`・`AppSettings`）に置く．`ScoreSettings` は，練習モードの再生の設定 `PracticeSettings`（`src/domain/practice-settings.ts`．`hands`・`tempoRate`・`baseBpmOverride`・`metronome`・`chords`・`melody`・`loop`・`view`）に `lastMode`・`lastPdfPage` を足したもの（`extends`）とし，項目を二重に定義しない
- `files` の値は `{ scoreId, kind, name, type, blob, sizeBytes?, sha256? }`（`name` は取り込んだときのファイル名，`type` は MIME タイプ，`sizeBytes` は大きさ（バイト），`sha256` は中身の SHA-256（16 進の小文字））．読み出すときは `File` に戻して表示の部品に渡す
  - `sizeBytes`・`sha256` は，取り込み時に同じファイルかを比べるために，保存するとき（`createScore`・`saveScoreFile`）に記録する（`crypto.subtle.digest`．`src/features/library/file-hash.ts`）．後から足した項目のため，それより前に保存されたファイルには無い．無いときは `sizeBytes` は `blob.size` を使い，`sha256` は比べるとき（`compareWithStoredFile`）に保存してある中身から計算して書き足す（移行の処理は別に走らせない．構造の版は上げない）
- `appSettings` は設定名ごとに値を 1 つ持つ
  - `countIn`: カウントのオン・オフ
  - `notationSize`: 楽譜の大きさ `'small' | 'medium' | 'large'`
  - `rollFallSpeed`: 落ちる音符の落ちる速さ `'fast' | 'standard' | 'slow' | 'very-slow'`（`RollFallSpeed`．`src/domain/piano-roll.ts`．保存されていない・知らない値なら `'standard'`．後から足した項目のため，それより前に保存されたデータには無い．構造の版は上げない）
  - `driveSync`: Google ドライブとの同期の設定 `{ clientId, folderId }`（`DriveSyncSettings`．`src/domain/drive-sync.ts`．読み出すときに `parseDriveSyncSettings` で形を確かめ，壊れていれば設定していないものとして扱う．クライアント ID がアプリに組み込まれていれば，保存されている `clientId` は見ずに組み込みのものに置き換える）
- 保存されていた値は形を確かめてから使う（`parseScoreRecord`・`normalizeScoreSettings`・`normalizeAppSettings`）．欠かせない項目の壊れた曲は一覧に出さず，設定の壊れた項目は既定値に直す
- 保存先の読み書きは `src/features/library/score-library-store.ts` だけが行い（`idb` を使ってよいのはここだけ），受け付けた順に 1 つずつ行う（楽譜画面を離れるときの設定の書き込みと，ホーム画面の一覧の読み出しが入れ替わらないように）
- 曲ごとの設定は，変わるたびに `ScoreSettingsSaver`（`src/features/library/score-settings-saver.ts`）に渡す．少し（0.4 秒）待って最後の値だけを書き，楽譜画面を離れるとき・`pagehide`・画面が隠れたときは待たずに書く
- 曲ごとの設定とアプリ全体の設定は，ページが閉じる直前でも保存されるよう，開いてある接続で**その場で（同期的に）書き込みの要求まで出す**（読み直しや受け付け順の待ちを挟むと，要求を出す前にページが閉じる）．曲ごとの設定は，開いた曲の情報を手元に持ち（読み出した後，書き込みを始めるたびに同じ変更を当てる），それに設定を重ねて書く．IndexedDB は範囲の重なる書き込みを始めた順に行うため，受け付け順の待ちを通らなくても順序は入れ替わらない
  - 手元の情報が別のタブでの変更より古いことがあるため，曲ごとの設定を書くときは，同じ書き込みの中で上書きする直前の値も読み，書いた後で直す（先に読み直さないのは，書く前にページが閉じうるため）．曲名・ファイルの有無等が変わっていれば，設定以外を元に戻す．曲が削除されていれば，復活した記録を消し，「この楽譜はライブラリから削除されています」と知らせる
  - 既知の制約: 書いた後，直す前にページが閉じると，古い情報（削除した曲の記録を含む）が残りうる
- 初回の保存時に，ブラウザへデータの永続化を要求する（`navigator.storage.persist()`）．ブラウザの判断で消されにくくなる
- データベースの構造を変えるときは，バージョン番号を上げて移行の処理を書く（`score-library-store.ts` の `DB_VERSION` と `MIGRATIONS`．版 n から n + 1 への処理を配列の n 番目に足す．今の版は 1）
- MusicXML を差し替えたときは，小節の番号がずれうるため，その曲のループの範囲を消す

### 取り込みの計画 (Import Planning)

「楽譜を追加」「フォルダから追加」（SPEC_01「ホーム画面 > ライブラリ」）で，何を追加し，何を上書きし，何を飛ばすかの計画は，`src/domain/` の純粋な関数で作る．ハッシュの計算と IndexedDB は `src/features/library/` の中だけで行い，画面（`HomeScreen`）がつなぐ．

1. フォルダからのときは `selectFolderScoreFiles`（`src/domain/score-import.ts`）で，各ファイルの相対パス（`File.webkitRelativePath`）から，目印のファイル（直下の `ScorePractice.txt`）の有無を確かめ，隠しファイル・楽譜以外を除き，同じ曲名・同じ種類が複数あるものを重複として外す
2. `planScoreImport`（`src/domain/score-library.ts`）で，ファイルを曲にまとめ，ライブラリの今の状態と照らして，新しい曲・既にある曲に足すもの・既にある種類のもの（比べる対象）に分ける
3. 既にある種類のものは `compareWithStoredFile`（`score-library-store.ts`）で保存済みのファイルと比べる．比べ方は `compareFileFingerprints`（大きさが違えば変更あり．同じならハッシュで決める）
4. `reviewScoreImport` で確認の一覧（新しく追加・変更あり・同じ・重複）にまとめ，`importNextStepOf` で次に行うこと（確認を出す・そのまま取り込む・「すべて最新です」と知らせる・何もしない）を決める．追加も変更も無く，保存済みのものと比べられなかったファイルがあるとき（`not-compared`）は，「すべて最新です」とも「取り込めるファイルが無い」とも言えないため，失敗のメッセージだけを出す

### Google ドライブとの同期 (Google Drive Sync)

「ドライブと同期」（SPEC_01「ホーム画面 > ライブラリ」）は，サーバーを置かず，ブラウザから Google の API を直接呼ぶ．npm の依存パッケージは増やさない．

| 部分 | 置き場所 | 内容 |
| --- | --- | --- |
| ログイン | `src/features/drive-sync/google-identity.ts` | Google Identity Services（GIS）のトークン方式．`https://accounts.google.com/gsi/client` を使う時点で script 要素で読み込み，`google.accounts.oauth2.initTokenClient`（スコープは `https://www.googleapis.com/auth/drive.readonly` だけ）→ `requestAccessToken({ prompt: '' })` でアクセストークンを取る．トークンはモジュールの変数（メモリ）にだけ持ち，期限の 5 分前を過ぎたら取り直す．GIS に触れるのはこのファイルだけ |
| Drive API | `src/features/drive-sync/drive-api.ts` | Drive API v3 を `fetch` で呼ぶ（`Authorization: Bearer`）．`files.get`（`fields=id, name, mimeType`）で楽譜のフォルダがあり，フォルダであることを確かめ，`files.list`（`q='<ID>' in parents and trashed = false`，`fields=nextPageToken, files(id, name, mimeType, size, sha256Checksum, modifiedTime)`，`pageSize=1000`，`nextPageToken` でページ送り）でサブフォルダを全階層たどる．ダウンロードは `files.get?alt=media` |
| 計算 | `src/domain/drive-sync.ts` | フォルダの URL から ID を取り出す（`parseDriveFolderId`），組み込みのクライアント ID を決める（`embeddedDriveClientIdOf`），設定の検査，MIME タイプでの振り分け（フォルダ・ファイル・無視），`size`・`sha256Checksum` の検査，一覧から取り込みの計画を作る（`planDriveSync`．`selectFolderScoreFiles` → `planScoreImport`） |
| 流れ | `src/screens/home/drive-sync-flow.ts` | 一覧（drive-sync）と保存済みのもの（library）をつなぐ．比べる対象は `compareFingerprintWithStoredFile`（`score-library-store.ts`．ドライブの大きさ・ハッシュと保存済みの記録を比べる．保存済み側にハッシュの記録が無ければ計算して書き足す）で比べ，ドライブがハッシュを返さないものだけダウンロードして `compareWithStoredFile` で比べる．確認の後，`importFileIndicesOf` で要るものだけダウンロードし，失敗したものを `excludeImportFiles` で除いて `importPlanned`（`src/screens/home/import-flow.ts`．「楽譜を追加」「フォルダから追加」と共通）で保存する |

- `requestAccessToken` は，ポップアップがブロックされないよう，ボタンを押した操作の中で（保存等を待たずに）呼び始める．GIS の読み込みが初回の押下の中で済まず，ポップアップを開けなかったときは，もう一度押すよう知らせる
- Drive API が 401 を返したら，トークンを取り直して 1 度だけやり直す（それでも 401 なら，もう一度押すよう知らせる）
- 失敗は `AppError` の `drive-sign-in-failed`（ログイン）と `drive-request-failed`（フォルダが無い・権限が無い（404・403）・Drive API が有効でない（403 の `accessNotConfigured`）・混み合っている（429・5xx）・通信できない（`fetch` が投げる））に包み直す．ファイル 1 件のダウンロードの失敗はそのファイルだけを飛ばす（ログインの失敗だけは，同期をやめる）
- フォルダ・ファイルの名前に含まれる「/」「\」は，相対パスの区切りと紛れないよう，全角の「／」「＼」に置き換える（`driveRelativePathOf`）．名前が `.` で始まるフォルダの中はたどらない
- `sha256Checksum` は 16 進の小文字 64 文字にそろえて比べる．形が違えば，返らなかったものとして扱う（ダウンロードして比べる）
- Service Worker（`vite-plugin-pwa` が生成）は，保存したアプリのファイルと同じオリジンの画面の移動しか扱わず，`runtimeCaching` も無いため，`accounts.google.com`・`www.googleapis.com` への通信には手を出さない（`vite.config.ts` に注記）
- クライアント ID は，ビルド時の環境変数 `VITE_GOOGLE_CLIENT_ID` でアプリに組み込む（公開用のビルドでは，GitHub の Variables の `GOOGLE_CLIENT_ID` を `deploy.yml` が渡す）．値は `HomeScreen` が `embeddedDriveClientIdOf` に通し，設定の読み出し（`loadDriveSyncSettings`）と設定のダイアログに渡す
  - 前後の空白を除く．未設定・空文字と，クライアント ID の形（`.apps.googleusercontent.com` で終わり，空白を含まない）でない値は「組み込みなし」とし，設定のダイアログで利用者が入れる（値を誤っても，アプリのほかの機能は使えるように）
  - 組み込みありのときに設定を保存すると，`driveSync` の `clientId` には組み込みの ID が入る（保存の形は変えないため，構造の版は上げない）
- クライアント ID・フォルダ ID は，ソースコード・ドキュメント・設定ファイルに書かない（リポジトリに入れない）．組み込んだクライアント ID はビルド結果（配信する JavaScript）から見えるが，秘密の情報ではない（使える場所は Google Cloud の「承認済みの JavaScript 生成元」で，ログインできる人はテストユーザーで制限する）．フォルダ ID は組み込まず，利用者が設定のダイアログで入れる

### e2e のテストのための口（ドライブとの同期） (E2E Test Hooks: Drive Sync)

- ボタンは `data-testid="drive-sync-button"`（「ドライブと同期」）と `data-testid="drive-settings-button"`（「ドライブの設定」）
- 設定のダイアログは `data-testid="drive-settings-dialog"`．入力は `drive-settings-client-id`（クライアント ID が組み込まれているときは出ない）・`drive-settings-folder`，検査のメッセージは `drive-settings-client-id-error`・`drive-settings-folder-error`，ボタンは `drive-settings-save`（「保存して同期」または「保存」）・`drive-settings-cancel`
- 進み具合は `data-testid="drive-sync-progress"`（`data-phase`: `signing-in`・`listing`・`comparing`・`downloading`）
- 確認の一覧・結果のメッセージ・`data-import-count` は「フォルダから追加」と同じ（下の「e2e のテストのための口（ライブラリ）」）
- e2e 用の開発サーバーは，`playwright.config.ts` が `VITE_GOOGLE_CLIENT_ID` を空にして起動する（手元の `.env.local` に値があっても，組み込みなしで動かす）
- Google への通信は Playwright の `page.route` で差し替える．`https://accounts.google.com/gsi/client` に，`window.google.accounts.oauth2`（`initTokenClient(config)` が `requestAccessToken()` を持つものを返し，`config.callback({ access_token, expires_in, scope })` か `config.error_callback({ type })` を呼ぶ．`hasGrantedAllScopes(response, scope)`）を置く JavaScript を返す．`https://www.googleapis.com/drive/v3/files**` に Drive API の応答（JSON・ファイルの中身）を返す

### e2e のテストのための口（ライブラリ） (E2E Test Hooks: Library)

- 「samples から追加」（開発サーバーだけ）のボタンは `data-testid="add-samples-button"`．開発サーバーの `/__samples/`（`index.json` とファイル）を Playwright の `page.route` で差し替え，`src/test-fixtures/` の自作の楽譜を返す（`e2e/samples-import.spec.ts`）．取り込めなかったときも `data-import-count` を増やす
- 「フォルダから追加」のボタンは `data-testid="add-folder-button"`，フォルダを選ぶ入力欄（隠れている `<input type="file" webkitdirectory>`）は `data-testid="add-folder-input"`（Playwright の `setInputFiles` にフォルダのパスを渡す）
- 取り込みの確認の一覧は `data-testid="import-review-dialog"`．区分ごとに `data-testid="import-review-section-<区分>"` と件数 `data-testid="import-review-count-<区分>"`（`data-count`）を置く（区分は `new`・`changed`・`unchanged`・`duplicate`）
- 一覧の各行は `data-testid="import-review-item"`（`data-status`: 区分，`data-title`: 曲名，`data-kind`: `pdf`／`musicxml`）．「変更あり」の上書きのチェックは `data-testid="import-review-overwrite"`（名前は「「曲名」の MusicXML を上書きする」）
- ボタンは `data-testid="import-review-confirm"`（「取り込む」）と `data-testid="import-review-cancel"`（「キャンセル」）
- 結果のメッセージは，これまでどおりホーム画面の `data-testid="home-error"`（失敗・重複・目印が無い）と `data-testid="home-notice"`（結果・「すべて最新です」）に出す．取り込みの処理を終えるたびに（確認を出したときと，それに答えたとき）`data-import-count` が増える

## エラーの扱い (Error Handling)

詳細な決まりは規約整備で定める．設計上の方針は次のとおり．

| 起こること | 扱い |
| --- | --- |
| ファイルが読み込めない（形式が違う・中身が空） | ファイル名と理由をホーム画面に表示し，ホーム画面にとどまる |
| ファイルの中身が壊れている | 楽譜画面の，そのモードの場所にファイル名と理由を表示する |
| 音源が読み込めない | 再生パネルにメッセージを出し，再生ボタンをもう一度押せば読み込み直す．楽譜の表示は続ける |
| Google ドライブとの同期に失敗する（ログインできない・フォルダが無い・通信できない等） | 理由とどうすればよいかをホーム画面の一覧の上に出し，何も取り込まない（`drive-sign-in-failed`・`drive-request-failed`）．ファイル 1 件のダウンロードの失敗は，そのファイルだけを飛ばして最後にまとめて出す |
| 保存に失敗する（容量不足等） | メッセージを出す（`AppError` の `storage-failed`．ホーム画面では一覧の上，楽譜画面では上部の下）．開いている楽譜はそのまま使える |
| 想定していない例外 | 画面全体が白くならないよう，「問題が起きました．ホーム画面に戻る」の表示に切り替える |

## テストの方針 (Testing Approach)

詳細な決まりは規約整備で定める．

- `src/domain/` の純粋な関数は，単体テスト（Vitest）で確かめる．ループ範囲の並べ直し，拍の位置の計算，設定値の範囲の制限など
- OSMD から再生用データを取り出す部分は，自作の小さな MusicXML（リポジトリに含める）を使って確かめる．`samples/` の楽譜は市販のものを含むため，テストには使わない
- 音が実際に鳴ること，カーソルと音が合うこと，タッチ操作の感触は，タブレット実機で人が確かめる
- e2e の待ち方: 機械が混むと，数十秒ほど画面が動かないことがある．待つ時間の上限は `playwright.config.ts` の `expect.timeout` で 30 秒にし（Playwright の既定は 5 秒），個々のテストには書かない（条件が満たされればすぐ進むため，成功するテストは遅くならない）
  - 再生するテストのファイルは，上限が 5 秒の `expectWhilePlaying`（`e2e/helpers/playback.ts`）を `expect` として読み込む．再生は時間とともに進むため，長く待つと，操作が効いていなくても曲の終わり等で条件が満たされて通ってしまう
  - 楽譜や PDF を開く・一覧を読む・描き直すのを待つときは，どのテストからでも 30 秒待つ `e2e/helpers/` の `waitForNotation`・`waitForPdfOpen`・`waitForListLoaded`・`waitForRedraw` を使う（上限は `OPEN_TIMEOUT_MS`）
  - 再生中の決まった位置で操作するテストは，再生位置をテストの側から見張って押すと，機械が重いときに間に合わない．ページの中に仕掛けて押す（例: `e2e/melody.spec.ts` の `toggleMelodyAtStep`）
  - 時間で判定する指の操作（スワイプ・ダブルタップ）は，イベントを 1 つずつ処理の完了を待って送ると，機械が重いときに判定の上限を超える．続けて送る `e2e/helpers/` の `swipe`・`doubleTapAt` を使う（`tapAt` を 2 回呼ばない）
  - 再生中のカーソルや帯の位置のずれは，時間や拍数の許容差でなく，画面のコマ数で確かめる（`recordFrameTimes`・`CURSOR_DRAW_MAX_FRAMES`）．機械が重いとカーソルが動くのが遅れ，その間に再生が進むため，ずれていなくても時間では離れて見える

## 実装時に確かめること (To Verify During Implementation)

| 事項 | 確かめ方 |
| --- | --- |
| OSMD から，繰り返しを展開した順で音符を取り出せるか（D.C.，D.S.，コーダを含む） | 確認済み．リピート・1 番かっこ・2 番かっこ・D.C. al Fine・D.S. al Coda のいずれも，OSMD の反復子が展開した順でたどる（自作の MusicXML で確かめた） |
| Audiveris の出力を OSMD が問題なく読めるか | 確認済み．そのままでは誤りが多くて使えないが，`/convert-score` で直したものは読み込んで再生できる（ENV_01 のリスク） |
| 長い曲で OSMD の描画とカーソルの移動が重くないか | タブレット実機で，手持ちの最も長い曲を開く |
| 音とカーソルのずれ，発音の遅れ | タブレット実機で再生する．Tone.js の先読み時間を調整する |
| Android の Chrome でフォルダを選べるか（`webkitdirectory`），Google ドライブのフォルダを選べるか | タブレット実機で「フォルダから追加」を押し，目印のファイルを置いたフォルダを選ぶ |
| 音源のサイズと音質の釣り合い | ファイル形式と音質を変えて，実機で聴き比べる |
