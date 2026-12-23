#!/usr/bin/env bash
# PDF の楽譜を Audiveris で読み取り，直す前の MusicXML と，見比べるためのページ画像を作る．
# 実行: bash scripts/omr/convert.sh <samples/ の PDF> [作業フォルダの名前]
# 出力: samples/work/<名前>/
#   pages/p-N.png            見比べる用のページ画像（110 dpi）
#   audiveris.musicxml       Audiveris の出力（直す前）
#   audiveris.log            Audiveris の記録
#
# PDF を直接渡さず 300 dpi の画像にしてから渡す．PDF を直接渡すと，楽譜に無い記号の誤検出で
# 内部エラーになり出力されない曲があった（docs/PROGRESS.md「ステップ 0」）．
set -euo pipefail
# shellcheck source=scripts/omr/env.sh
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

if (($# < 1)); then
  echo "使い方: bash scripts/omr/convert.sh <PDF> [作業フォルダの名前]" >&2
  exit 2
fi
pdf="$(realpath "$1")"
name="${2:-$(basename "$pdf" .pdf)}"
samples="$OMR_REPO_ROOT/samples"
# 楽譜は samples/ の外に置かない（市販の楽譜を含むため）
if [[ "$pdf" != "$samples"/* ]]; then
  echo "PDF は samples/ の中に置いてください: $pdf" >&2
  exit 2
fi
if [[ ! -x "$AUDIVERIS_BIN" ]]; then
  echo "Audiveris がありません．先に bash scripts/omr/setup.sh を実行してください" >&2
  exit 2
fi

work="$samples/work/$name"
rm -rf "$work/pages" "$work/scan" "$work/out"
mkdir -p "$work/pages" "$work/scan" "$work/out"

pdftoppm -r 110 -png "$pdf" "$work/pages/p"
pdftoppm -r 300 -png "$pdf" "$work/scan/s"

# 複数の画像を 1 冊の楽譜として読ませるための一覧（Audiveris の playlist）
playlist="$work/scan/book.xml"
{
  echo '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  echo '<play-list>'
  for image in "$work"/scan/s-*.png; do
    # パスには PDF のファイル名が入るため，XML の特別な文字を置き換える（& を最初に）．
    # bash 5.2 からは置き換え後の文字列の & が一致した文字列になるため，\& と書く
    image_xml=${image//&/\&amp;}
    image_xml=${image_xml//</\&lt;}
    image_xml=${image_xml//>/\&gt;}
    echo "  <excerpt><path>$image_xml</path></excerpt>"
  done
  echo '</play-list>'
} >"$playlist"

log="$work/audiveris.log"
# 1 回目で一覧から 1 冊（book.omr）にまとめ，2 回目で読み取って書き出す
"$AUDIVERIS_BIN" -batch -output "$work/out" -playlist "$playlist" >"$log" 2>&1 || true
book="$(find "$work/scan" "$work/out" -name '*.omr' | head -n 1)"
if [[ -z "$book" ]]; then
  echo "Audiveris が楽譜をまとめられませんでした．記録: $log" >&2
  exit 1
fi
"$AUDIVERIS_BIN" -batch -export -output "$work/out" -- "$book" >>"$log" 2>&1 || true

# 書き出し先は Audiveris の版や入力によって，-output の先か，まとめた 1 冊の隣になる
mxl="$(find "$work/out" "$work/scan" -name '*.mxl' | head -n 1)"
if [[ -z "$mxl" ]]; then
  echo "Audiveris が MusicXML を出力しませんでした．記録: $log" >&2
  grep -E "Error processing|Exception" "$log" | cut -c1-200 | head -n 10 >&2 || true
  exit 1
fi
python3 "$OMR_REPO_ROOT/scripts/omr/musicxml-tool.py" unpack "$mxl" "$work/audiveris.musicxml"
rm -rf "$work/scan" "$work/out"

echo "ページ画像: $work/pages/ ($(find "$work/pages" -name '*.png' | wc -l) 枚)"
echo "直す前の MusicXML: $work/audiveris.musicxml"
# grep は 1 行も無いと 1 を返す．警告が無いだけで失敗にしないよう，1 だけを成功とみなす（2 以上は本当のエラー）
{ grep -cE "WARN" "$log" || (($? == 1)); } | sed 's/^/Audiveris の警告の数: /'
