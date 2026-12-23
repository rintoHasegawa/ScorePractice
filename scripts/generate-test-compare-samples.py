"""比較ページ（compare.html）の e2e 用の楽譜（src/test-fixtures/compare-samples/）を生成する．

samples/ と同じ形（開発サーバーの samplesServer が読む形）で，次のものを書き出す．
すべて自作で，市販の楽譜は使わない．

- claude/compare-systems.musicxml: 2 段譜・4/4・32 小節（右手は 4 分音符，左手は全音符）・テンポ 240（1 小節 1 秒）．
  MusicXML には段の改行を書かない（右の楽譜の改行が，左の段の画像から決まることを確かめるため）．
  2 段譜にするのは，右の楽譜が表示部品の高さを超え，スクロールの追従を確かめられるようにするため
- work/compare-systems/crops/index.txt: 段の画像 16 枚（すべて 1 ページ目）．段ごとの小節の画像の枚数は
  2・3・1・2 の繰り返し（段に当たる小節は，枚数を数えて推す）
- work/compare-systems/crops/systems/p1-s<段>.png: 段の画像．五線と，小節の数だけの小節線を引いただけの無地の画像

外部のライブラリを使わず，PNG は zlib で直接書き出す．
実行: python3 scripts/generate-test-compare-samples.py
"""

import importlib.util
import struct
import sys
import zlib
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent
OUTPUT_DIR = SCRIPTS_DIR.parent / "src" / "test-fixtures" / "compare-samples"

# 曲の名前（MusicXML のファイル名と作業フォルダの名前．名前で対応付けられるよう同じにする）
SCORE_NAME = "compare-systems"
# 段ごとの小節の数（この並びを繰り返す）
BARS_PER_SYSTEM_PATTERN = [2, 3, 1, 2]
# 段の数
SYSTEM_COUNT = 16
# テンポ（4 分音符の数．4/4 で 1 小節 1 秒）
TEMPO_BPM = 240
# 1 小節の音（右手は 4 分音符 4 つ，左手は全音符）
RIGHT_NOTES = ["C4/4", "D4/4", "E4/4", "F4/4"]
LEFT_NOTES = ["C3/16"]

# 段の画像の大きさ（px）
IMAGE_WIDTH = 380
IMAGE_HEIGHT = 240
# 五線の上端・線の間隔・左右の余白（px）
STAFF_TOP = 90
STAFF_GAP = 12
STAFF_MARGIN = 10
WHITE = 255
BLACK = 0


def load_musicxml_generator():
    """MusicXML を書く関数を generate-test-musicxml.py から読み込む（ファイル名にハイフンがあるため import できない）."""
    # 読み込んだときに scripts/__pycache__/ を作らない
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location(
        "generate_test_musicxml", SCRIPTS_DIR / "generate-test-musicxml.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def bars_per_system() -> list[int]:
    return [BARS_PER_SYSTEM_PATTERN[index % len(BARS_PER_SYSTEM_PATTERN)]
            for index in range(SYSTEM_COUNT)]


def score_musicxml(generator) -> str:
    measure_count = sum(bars_per_system())
    measures: list[dict] = []
    for index in range(measure_count):
        measure: dict = {"right": RIGHT_NOTES, "left": LEFT_NOTES}
        if index == 0:
            measure["time"] = (4, 4)
            measure["before"] = [generator.tempo_direction(TEMPO_BPM)]
        if index == measure_count - 1:
            measure["right_barline"] = generator.FINAL_BARLINE
        measures.append(measure)
    return generator.score_xml("Compare Systems", measures)


def crop_index() -> str:
    """crop-bars.py の index.txt と同じ形の段の一覧."""
    lines = []
    next_image = 1
    for system, count in enumerate(bars_per_system(), start=1):
        last_image = next_image + count - 1
        lines.append(
            f"systems/p1-s{system}.png  小節の画像 {count} 枚（通し番号 {next_image}〜{last_image}）")
        next_image = last_image + 1
    return "\n".join(lines) + "\n"


def png_chunk(kind: bytes, data: bytes) -> bytes:
    return (struct.pack(">I", len(data)) + kind + data
            + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF))


def system_png(bar_count: int) -> bytes:
    """五線と小節線だけの段の画像（8 ビットのグレースケール）."""
    staff_rows = {STAFF_TOP + line * STAFF_GAP for line in range(5)}
    staff_bottom = STAFF_TOP + 4 * STAFF_GAP
    staff_width = IMAGE_WIDTH - 2 * STAFF_MARGIN
    bar_columns = {STAFF_MARGIN + staff_width * bar // bar_count for bar in range(bar_count + 1)}
    bar_columns = {min(column, IMAGE_WIDTH - STAFF_MARGIN - 1) for column in bar_columns}
    rows = []
    for y in range(IMAGE_HEIGHT):
        row = bytearray([WHITE] * IMAGE_WIDTH)
        if y in staff_rows:
            for x in range(STAFF_MARGIN, IMAGE_WIDTH - STAFF_MARGIN):
                row[x] = BLACK
        if STAFF_TOP <= y <= staff_bottom:
            for x in bar_columns:
                row[x] = BLACK
        # 各行の頭に，行の絞り込みの種類（0: なし）を置く
        rows.append(b"\x00" + bytes(row))
    header = struct.pack(">IIBBBBB", IMAGE_WIDTH, IMAGE_HEIGHT, 8, 0, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", header)
            + png_chunk(b"IDAT", zlib.compress(b"".join(rows), 9)) + png_chunk(b"IEND", b""))


def write(path: Path, content: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    print(f"wrote {path}")


def main() -> None:
    generator = load_musicxml_generator()
    write(OUTPUT_DIR / "claude" / f"{SCORE_NAME}.musicxml",
          score_musicxml(generator).encode("utf-8"))
    crops_dir = OUTPUT_DIR / "work" / SCORE_NAME / "crops"
    write(crops_dir / "index.txt", crop_index().encode("utf-8"))
    for system, count in enumerate(bars_per_system(), start=1):
        write(crops_dir / "systems" / f"p1-s{system}.png", system_png(count))


if __name__ == "__main__":
    main()
