#!/usr/bin/env python3
"""PDF の楽譜を，段ごと・小節ごとの大きな画像に切り出す（変換した楽譜と見比べるため）．

使い方:
  python3 -I scripts/omr/crop-bars.py <samples/ の PDF> <出力フォルダ>

出力:
  <出力フォルダ>/systems/p<ページ>-s<段>.png            段 1 つ分（全体の並びを見る用）
  <出力フォルダ>/bars/n<通し番号>-p<ページ>-s<段>-b<段の中の順>.png  小節 1 つ分（音を読む用）
  <出力フォルダ>/index.txt                              切り出した画像の一覧

ページ全体の画像（110 dpi）では，加線の上の和音の高さが 1 音ずれていても見分けられない．
小節 1 つを大きく切り出すと見分けられる（きらりの 54 小節目で，C#4 と D4 の読み違いが残った）．

小節の区切りは，段の一番下の 2 つの譜表（ピアノの右手・左手）を上から下まで貫く縦線で見つける．
通し番号は切り出した順で，楽譜の小節の数と合うとは限らない（複縦線の間などが 1 つに数えられると合わなくなる）．
段の頭に印刷された小節番号で確かめること．縦線が見つからない段は，横に 3 枚に分けた画像（bars/p<ページ>-s<段>-t<順>.png）を出す．
"""

import subprocess
import sys
import tempfile
from pathlib import Path
from statistics import median

# 解析に使う画像の解像度（dpi）と，これより暗い画素を「黒」とみなす境目
ANALYSIS_DPI = 150
DARK_THRESHOLD = 160
# 五線とみなす行: 黒い画素がページの幅のこの割合を超える
STAFF_LINE_RATIO = 0.35
# 小節線とみなす列: 上の譜表の一番上の線から下の譜表の一番下の線までの，この割合以上が黒い
BARLINE_RATIO = 0.92
# 同じ段の譜表とみなす列: 上の譜表の一番下の線から下の譜表の一番上の線までの，この割合以上が黒い（段の左端の線・小節線）
SYSTEM_LINE_RATIO = 0.98
# これより狭い区切り（インチ）は小節とみなさず，隣とまとめる（複縦線・繰り返し記号・終止線）
MIN_BAR_WIDTH_INCH = 0.3
# 小節の画像の左右に足す余白（インチ．小節線の近くの臨時記号やタイを入れるため）
BAR_MARGIN_INCH = 0.12
# 段の画像の上下に足す余白（インチ）
SYSTEM_MARGIN_INCH = 0.08
# 間に空白の行が無い段どうしで，画像を境目の向こうまで重ねる幅（インチ．境目をまたぐ音符が切れないようにするため）
JOINED_OVERLAP_INCH = 0.2
# 切り出す画像の長い辺の上限（画素）と，解像度の上限（dpi）
MAX_EDGE_PIXELS = 1500
MAX_DPI = 600
SYSTEM_DPI = 300
# 小節線が見つからない段を横に分ける枚数と，1 枚の幅（ページの幅に対する割合．隣と重ねる）
TILE_COUNT = 3
TILE_WIDTH_RATIO = 0.42


def read_pgm(path: Path) -> tuple[int, int, bytes]:
    """pdftoppm -gray が出す PGM（P5）を読み，(幅, 高さ, 画素) を返す"""
    data = path.read_bytes()
    fields: list[bytes] = []
    position = 0
    while len(fields) < 4:
        while data[position : position + 1].isspace():
            position += 1
        if data[position : position + 1] == b"#":
            position = data.index(b"\n", position) + 1
            continue
        end = position
        while not data[end : end + 1].isspace():
            end += 1
        fields.append(data[position:end])
        position = end
    if fields[0] != b"P5" or fields[3] != b"255":
        raise SystemExit(f"{path}: 読めない画像の形式です")
    width, height = int(fields[1]), int(fields[2])
    return width, height, data[position + 1 : position + 1 + width * height]


def group_runs(flags: list[bool]) -> list[tuple[int, int]]:
    """True が続く区間を [(始まり, 終わりの次)] で返す"""
    runs: list[tuple[int, int]] = []
    start: int | None = None
    for index, flag in enumerate(flags):
        if flag and start is None:
            start = index
        elif not flag and start is not None:
            runs.append((start, index))
            start = None
    if start is not None:
        runs.append((start, len(flags)))
    return runs


def find_staves(line_centers: list[float]) -> list[tuple[float, float]]:
    """五線の線の位置から，譜表（線 5 本の組）の (一番上の線, 一番下の線) を返す"""
    if len(line_centers) < 5:
        return []
    spacing = median(b - a for a, b in zip(line_centers, line_centers[1:]))
    staves: list[tuple[float, float]] = []
    group = [line_centers[0]]
    for center in line_centers[1:]:
        if center - group[-1] <= spacing * 1.6:
            group.append(center)
        else:
            if len(group) == 5:
                staves.append((group[0], group[-1]))
            group = [center]
    if len(group) == 5:
        staves.append((group[0], group[-1]))
    return staves


def split_joined_systems(
    band: tuple[int, int], staves: list[tuple[float, float]], rows: list[bytes], row_counts: list[int]
) -> list[dict]:
    """1 つの範囲に入った譜表を，縦線でつながっている組（段）ごとに分け，段ごとの {band, staves} を返す

    段と段の間に書かれた音符や記号が上下に重なると，間に空白の行が無く，2 つの段が 1 つの範囲に入る．
    """
    systems: list[dict] = []
    start = band[0]
    group = [staves[0]]
    for upper, lower in zip(staves, staves[1:]):
        gap_top, gap_bottom = round(upper[1]), round(lower[0]) + 1
        gap_rows = rows[gap_top:gap_bottom]
        needed = len(gap_rows) * SYSTEM_LINE_RATIO
        if any(sum(column) >= needed for column in zip(*gap_rows)):
            group.append(lower)
            continue
        # 書かれたものが一番少ない行（続く場合は一番広い所の真ん中）で分ける
        counts = row_counts[gap_top:gap_bottom]
        fewest = min(counts)
        run_start, run_end = max(group_runs([count == fewest for count in counts]), key=lambda run: run[1] - run[0])
        cut = gap_top + (run_start + run_end) // 2
        systems.append({"band": (start, cut), "staves": group})
        start = cut
        group = [lower]
    systems.append({"band": (start, band[1]), "staves": group})
    return systems


def analyze_page(width: int, height: int, pixels: bytes) -> list[dict]:
    """ページの中の段を見つけ，段ごとの {top, bottom, bars: [(左, 右)]} を返す（単位は解析画像の画素）"""
    dark = bytes(1 if value < DARK_THRESHOLD else 0 for value in range(256))
    rows = [pixels[y * width : (y + 1) * width].translate(dark) for y in range(height)]
    row_counts = [row.count(1) for row in rows]

    line_centers = [
        (start + end - 1) / 2 for start, end in group_runs([count > width * STAFF_LINE_RATIO for count in row_counts])
    ]
    staves = find_staves(line_centers)
    # 何か書かれている行が続く範囲．段は左端の線でつながっているので，段の譜表は 1 つの範囲に入る
    # （段と段の間の音符や記号が上下に重なると，2 つ以上の段が 1 つの範囲に入ることもある）
    bands = group_runs([count > 0 for count in row_counts])
    systems: list[dict] = []
    for band_start, band_end in bands:
        inside = [staff for staff in staves if band_start <= staff[0] and staff[1] < band_end]
        if inside:
            systems.extend(split_joined_systems((band_start, band_end), inside, rows, row_counts))

    # 段と段の境目は，間にある一番広い空白の真ん中にする（コード名は下の段に，ペダルの記号は上の段に入る）
    cuts = [0]
    for upper, lower in zip(systems, systems[1:]):
        blank = group_runs([count == 0 for count in row_counts[upper["band"][1] : lower["band"][0]]])
        if blank:
            start, end = max(blank, key=lambda run: run[1] - run[0])
            cuts.append(upper["band"][1] + (start + end) // 2)
        else:
            cuts.append((upper["band"][1] + lower["band"][0]) // 2)
    cuts.append(height)

    margin = round(SYSTEM_MARGIN_INCH * ANALYSIS_DPI)
    overlap = round(JOINED_OVERLAP_INCH * ANALYSIS_DPI)
    result: list[dict] = []
    for index, system in enumerate(systems):
        upper_limit, lower_limit = cuts[index], cuts[index + 1]
        # 1 つの範囲を分けた段は，隣の段と範囲の端が接している
        if index > 0 and systems[index - 1]["band"][1] == system["band"][0]:
            upper_limit -= overlap
        if index + 1 < len(systems) and system["band"][1] == systems[index + 1]["band"][0]:
            lower_limit += overlap
        used = [y for y in range(upper_limit, lower_limit) if row_counts[y] > 0]
        top = max(upper_limit, used[0] - margin)
        bottom = min(lower_limit, used[-1] + 1 + margin)
        # 最初のページの題名などを段の画像に入れない（段より上に離れて書かれたものを外す）
        top = max(top, system["band"][0] - round(1.2 * ANALYSIS_DPI))

        bars: list[tuple[int, int]] = []
        if len(system["staves"]) >= 2:
            span_top = round(system["staves"][-2][0])
            span_bottom = round(system["staves"][-1][1]) + 1
            span_rows = rows[span_top:span_bottom]
            needed = len(span_rows) * BARLINE_RATIO
            columns = [sum(row[x] for row in span_rows) >= needed for x in range(width)]
            lines = [(start + end) // 2 for start, end in group_runs(columns)]
            minimum = MIN_BAR_WIDTH_INCH * ANALYSIS_DPI
            for left, right in zip(lines, lines[1:]):
                if right - left < minimum:
                    continue
                bars.append((left, right))
        result.append({"top": top, "bottom": bottom, "bars": bars})
    return result


def crop(pdf: Path, page: int, box: tuple[float, float, float, float], dpi: int, destination: Path) -> None:
    """PDF の 1 ページから，box（左・上・右・下．インチ）の範囲を dpi で切り出す"""
    left, top, right, bottom = box
    subprocess.run(
        [
            "pdftoppm", "-q", "-r", str(dpi), "-png", "-singlefile", "-f", str(page), "-l", str(page),
            "-x", str(round(left * dpi)), "-y", str(round(top * dpi)),
            "-W", str(round((right - left) * dpi)), "-H", str(round((bottom - top) * dpi)),
            str(pdf), str(destination.with_suffix("")),
        ],
        check=True,
    )  # fmt: skip


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    pdf = Path(sys.argv[1]).resolve()
    output = Path(sys.argv[2]).resolve()
    samples = Path(__file__).resolve().parents[2] / "samples"
    # 楽譜は samples/ の外に置かない（市販の楽譜を含むため）
    if samples not in pdf.parents or samples not in output.parents:
        print("PDF と出力フォルダは samples/ の中にしてください", file=sys.stderr)
        return 2
    (output / "systems").mkdir(parents=True, exist_ok=True)
    (output / "bars").mkdir(parents=True, exist_ok=True)
    for old in [*(output / "systems").glob("*.png"), *(output / "bars").glob("*.png")]:
        old.unlink()

    index_lines: list[str] = []
    bar_number = 0
    with tempfile.TemporaryDirectory(dir=output) as temporary:
        subprocess.run(
            ["pdftoppm", "-q", "-gray", "-r", str(ANALYSIS_DPI), str(pdf), str(Path(temporary) / "page")], check=True
        )
        pages = sorted(Path(temporary).glob("page-*.pgm"), key=lambda path: int(path.stem.split("-")[-1]))
        for page_path in pages:
            page = int(page_path.stem.split("-")[-1])
            width, height, pixels = read_pgm(page_path)
            for system_index, system in enumerate(analyze_page(width, height, pixels), start=1):
                top = system["top"] / ANALYSIS_DPI
                bottom = system["bottom"] / ANALYSIS_DPI
                name = f"p{page}-s{system_index}"
                crop(pdf, page, (0, top, width / ANALYSIS_DPI, bottom), SYSTEM_DPI, output / "systems" / f"{name}.png")
                if not system["bars"]:
                    # 小節線が見つからない段は，重なりのある 3 枚に横に分けて大きく切り出す
                    page_width = width / ANALYSIS_DPI
                    for tile in range(TILE_COUNT):
                        left = page_width * tile * (1 - TILE_WIDTH_RATIO) / (TILE_COUNT - 1)
                        right = left + page_width * TILE_WIDTH_RATIO
                        dpi = min(MAX_DPI, int(MAX_EDGE_PIXELS / max(right - left, bottom - top)))
                        crop(pdf, page, (left, top, right, bottom), dpi, output / "bars" / f"{name}-t{tile + 1}.png")
                    index_lines.append(
                        f"systems/{name}.png  小節線が見つからない（bars/{name}-t1〜t{TILE_COUNT}.png に横に分けた画像）"
                    )
                    continue
                first = bar_number + 1
                for bar_index, (bar_left, bar_right) in enumerate(system["bars"], start=1):
                    bar_number += 1
                    left = max(0.0, bar_left / ANALYSIS_DPI - BAR_MARGIN_INCH)
                    right = min(width / ANALYSIS_DPI, bar_right / ANALYSIS_DPI + BAR_MARGIN_INCH)
                    dpi = min(MAX_DPI, int(MAX_EDGE_PIXELS / max(right - left, bottom - top)))
                    bar_name = f"n{bar_number:03d}-{name}-b{bar_index}.png"
                    crop(pdf, page, (left, top, right, bottom), dpi, output / "bars" / bar_name)
                index_lines.append(f"systems/{name}.png  小節の画像 {len(system['bars'])} 枚（通し番号 {first}〜{bar_number}）")
    (output / "index.txt").write_text("\n".join(index_lines) + "\n", encoding="utf-8")
    print("\n".join(index_lines))
    print(f"段 {len(index_lines)}，小節の画像 {bar_number} 枚: {output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
