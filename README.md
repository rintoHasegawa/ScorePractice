# ScorePractice

PDF の楽譜を表示し，MusicXML による再生（片手再生・テンポ変更・区間ループ等）でピアノ練習を助ける，個人用の楽譜アプリ．
Android タブレットのブラウザで PWA として使う（ストアには公開しない）．

- 見るだけモード: 元の PDF をそのまま表示する
- 練習モード: MusicXML から描いた楽譜を表示し，ピアノの音で再生する（再生位置のカーソルと自動スクロール付き）

開発の手順は [docs/02_ENV/ENV_02_環境構築手順.md](docs/02_ENV/ENV_02_環境構築手順.md)，コマンドは [docs/02_ENV/ENV_04_開発コマンド.md](docs/02_ENV/ENV_04_開発コマンド.md) を参照．

## クレジット (Credits)

### ピアノ音源 (Piano Samples)

`public/audio/piano/` のピアノ音源は，次の音源を使っている．

- 名称: Salamander Grand Piano
- 作者: Alexander Holm
- ライセンス: [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)
- 出どころ: Tone.js が配布している MP3 版（<https://tonejs.github.io/audio/salamander/>）
- 改変: 88 鍵のうち，短 3 度おき（ラ・ド・レ♯・ファ♯．A0〜C8 の 30 音）だけを間引いて同梱している．間の音は再生時に近い音の高さを変えて作る

取得し直すときは `python3 scripts/download-piano-samples.py` を実行する．
