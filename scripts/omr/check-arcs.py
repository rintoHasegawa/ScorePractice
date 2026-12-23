#!/usr/bin/env python3
"""PDF の楽譜に描かれた弧（タイ・スラー）を 1 本ずつ取り出し，変換した MusicXML のタイ・スラーと突き合わせる．

使い方:
  python3 -I scripts/omr/check-arcs.py check <samples/ の PDF> <MusicXML または .mxl>
  python3 -I scripts/omr/check-arcs.py direct <samples/ の PDF> <入力.musicxml> <出力.musicxml>

check は，次の食い違いを「問題:」の行に出し，1 つでもあれば終了コード 1 で終わる．
  - 楽譜にあって MusicXML に無いタイ・スラーと，その逆
  - 楽譜にあって MusicXML に無い符頭と，その逆
direct は，タイの弧の向き（上・下）を楽譜に合わせた MusicXML を書き出す（音は変えない）．

作譜ソフトが出力した PDF（音符と線が図形として入っているもの）だけに使える．
紙を読み取った画像の PDF，小節の対応が取れない楽譜は，照合せずに終了コード 2 で終わる．
小節は通し番号（1 始まり．<measure> の並び順），拍は 1 始まり（4 分音符 = 1 拍）で表す．

弧は，両端がほぼ同じ高さで，近くに同じ高さの符頭が左右にあればタイ，そうでなければスラーと見なす．
両端の近くに同じ高さの音があるスラーや，行き先の音符が無い弧では判断を誤ることがある．
問題に出た所は，必ず小節の画像を見て決める（道具に合わせて楽譜を変えない）．
"""

import re
import subprocess
import sys
import tempfile
import zipfile
from collections import defaultdict
from dataclasses import dataclass, field
from fractions import Fraction
from pathlib import Path
from xml.etree import ElementTree

# 以下の寸法は，注記が無ければ五線の線の間隔（1 間）を単位とする
# 符頭とみなす字形の高さと幅（ふつうの符頭・装飾音の符頭）
HEAD_HEIGHT, HEAD_WIDTH = (0.95, 1.25), (1.1, 2.05)
GRACE_HEIGHT, GRACE_WIDTH = (0.55, 0.8), (0.7, 1.0)
# 同じ高さとみなす縦のずれ
SAME_HEIGHT = 0.2
# タイの両端の高さの差の上限
TIE_FLATNESS = 0.15
# タイの端と符頭の，横のすき間の範囲と，縦の距離の上限
TIE_GAP_MIN, TIE_GAP_MAX, TIE_RISE_MAX = -1.6, 2.0, 1.7
# タイの端と符頭のふつうの位置関係（符頭の横に付く弧と，符頭の真上・真下に付く弧）
GAP_BESIDE, GAP_ABOVE, RISE_BESIDE, RISE_ABOVE = 0.3, -0.7, 0.28, 0.75
# ピアノの弧とみなす，弧の端と一番近い符頭の距離の上限
MAX_ARC_DISTANCE = 8.0
# どの符頭にも割り当てない弧の費用（これより悪い割り当ては選ばれない）
UNASSIGNED_COST = 5.0
# 連結した弧の組がこの本数を超えたら，全部の組み合わせを試さず，費用の小さい順に決める
MAX_EXHAUSTIVE_ARCS = 12
# スラーの端に近い音の位置を，近い順にいくつまで候補にするか
SLUR_CANDIDATES = 3
# 小節線どうしの最小の間隔（pt．これより近い線は 1 本とみなす）
MIN_BARLINE_GAP = 12.0
# 音符の無い区切りを小節とみなす最小の幅（pt）と，すき間でありうる幅の上限（同じ段の一番広い小節に対する割合）
MIN_EMPTY_BAR_WIDTH = 25.0
MAX_BLANK_RATIO = 0.5

STEPS = "CDEFGAB"
ALTERS = {-2: "bb", -1: "b", 0: "", 1: "#", 2: "##"}
# 音部記号の基準の音（音階の段数 = オクターブ × 7 + 音名の番号）
CLEF_BASES = {"G": 32, "F": 24, "C": 28}
NUMBER = r"-?\d+(?:\.\d+)?"


class CannotCompare(Exception):
    """この PDF・MusicXML の組では照合できない"""


@dataclass(eq=False)
class Note:
    """MusicXML の音符 1 つ"""

    element: ElementTree.Element
    measure: int
    onset: Fraction
    staff: int
    grace: bool
    order: int
    name: str
    # 五線の一番下の線を 0 とした，書かれる高さ（線と間を 1 つずつ数える）
    position: int = 0

    def has_tie(self, kind: str) -> bool:
        return any(tie.get("type") == kind for tie in self.element.findall("tie"))

    @property
    def moment(self) -> tuple[int, int, Fraction, bool]:
        return self.staff, self.measure, self.onset, self.grace


@dataclass(eq=False)
class Head:
    """PDF の符頭 1 つ"""

    left: float
    right: float
    y: float
    grace: bool
    notes: list[Note] = field(default_factory=list)
    # 同じ音符を指しうる符頭（同じ高さの音が同時に 2 つあるとき，どちらかを区別できない）
    twins: list["Head"] = field(default_factory=list)


@dataclass(eq=False)
class Arc:
    """PDF の弧 1 本．tie_from・tie_to はタイと判断したときの両端（段をまたぐ側は None）"""

    x0: float
    x1: float
    y0: float
    y1: float
    up: bool
    system: "System"
    is_tie: bool = False
    tie_from: Head | None = None
    tie_to: Head | None = None


@dataclass(eq=False)
class Bar:
    """PDF の小節 1 つ"""

    heads: list[Head]
    system: "System"
    width: float


@dataclass(eq=False)
class System:
    """PDF の段 1 つ（ピアノの 2 段）"""

    page: int
    index: int
    upper: list[float]
    lower: list[float]
    spacing: float
    barlines: list[float]
    heads: list[Head] = field(default_factory=list)

    @property
    def label(self) -> str:
        return f"p{self.page}-s{self.index}"


# ---- PDF を読む ----


def merge_vertical_lines(lines: list[tuple[float, float, float]]) -> list[tuple[float, float, float]]:
    """譜表ごとに分けて描かれた小節線を継ぎ足す．(x, 上, 下) の一覧を，継ぎ足したものを加えて返す"""
    merged: list[tuple[float, float, float]] = []
    for x, top, bottom in sorted(lines, key=lambda line: line[1]):
        for index, (other_x, other_top, other_bottom) in enumerate(merged):
            if abs(other_x - x) < 0.6 and other_bottom - 3 <= top <= other_bottom + 0.8 and bottom > other_bottom:
                merged[index] = (other_x, other_top, bottom)
                break
        else:
            merged.append((x, top, bottom))
    return lines + merged


def read_shapes(svg: str) -> dict:
    """pdftocairo の SVG から，字形の大きさ・横線・縦線・弧・字の位置を取り出す（単位は pt）"""
    glyphs: dict[str, tuple[float, float, float, float]] = {}
    for match in re.finditer(r'<g id="(glyph-\d+-\d+)">\s*<path d="([^"]*)"', svg):
        values = [float(value) for value in re.findall(NUMBER, match[2])]
        if values:
            glyphs[match[1]] = (min(values[::2]), min(values[1::2]), max(values[::2]), max(values[1::2]))

    horizontals: list[tuple[float, float, float]] = []
    verticals: list[tuple[float, float, float]] = []
    arcs: list[tuple[tuple[float, float], ...]] = []
    for match in re.finditer(r'<path ([^>]*?)d="([^"]*)"([^>]*)>', svg):
        attributes, path = match[1], match[2]
        if "fill=" not in attributes:
            continue
        transform = re.search(r'transform="matrix\(([^)]*)\)', match[3])
        a, _, _, d, e, f = [float(v) for v in transform[1].split(",")] if transform else (1, 0, 0, 1, 0, 0)
        values = [float(value) for value in re.findall(NUMBER, path)]
        points = [(a * x + e, d * y + f) for x, y in zip(values[::2], values[1::2])]
        commands = "".join(re.findall("[A-Za-z]", path))
        # 弧は，太さのある 2 本の曲線で囲んだ形で描かれる
        if re.fullmatch(r"MCLCL?Z?M?|MCCZ?M?", commands):
            start, control, end = points[0], points[1], points[3]
            width, height = abs(end[0] - start[0]), abs(end[1] - start[1])
            # 縦に長いものは，段の左の大かっこ
            if width > 0.35 * height and width > 2 and not any(
                all(abs(p - q) < 0.8 for pair in ((start, arc[0]), (end, arc[2])) for p, q in zip(*pair))
                for arc in arcs
            ):
                arcs.append((start, control, end))
        elif commands == "ML" and 'fill="none"' in attributes:
            (x1, y1), (x2, y2) = points
            if abs(y1 - y2) < 0.05:
                horizontals.append((y1, min(x1, x2), max(x1, x2)))
            elif abs(x1 - x2) < 0.05:
                verticals.append((x1, min(y1, y2), max(y1, y2)))
    uses = [
        (match[1], float(match[2]), float(match[3]))
        for match in re.finditer(r'<use xlink:href="#(glyph-\d+-\d+)" x="([^"]*)" y="([^"]*)"', svg)
    ]
    return {
        "glyphs": glyphs,
        "horizontals": horizontals,
        "verticals": merge_vertical_lines(verticals),
        "arcs": arcs,
        "uses": uses,
    }


def find_staves(horizontals: list[tuple[float, float, float]]) -> list[list[float]]:
    """五線（等しい間隔で並ぶ 5 本の長い横線）の y の一覧を，上から順に返す"""
    covers: dict[float, set[tuple[int, int]]] = defaultdict(set)
    for y, left, right in horizontals:
        if right - left > 15:
            covers[round(y, 1)].add((round(left), round(right)))
    lines: list[float] = []
    for y in sorted(covers):
        if sum(right - left for left, right in covers[y]) > 150 and (not lines or y - lines[-1] > 0.5):
            lines.append(y)
    staves: list[list[float]] = []
    index = 0
    while index + 4 < len(lines):
        group = lines[index : index + 5]
        gaps = [lower - upper for upper, lower in zip(group, group[1:])]
        if max(gaps) - min(gaps) < 0.35:
            staves.append(group)
            index += 5
        else:
            index += 1
    return staves


def find_heads(shapes: dict, spacing: float) -> list[Head]:
    """符頭を，字形の大きさと「書く位置の上下に対称」なことで見分ける"""

    def within(value: float, limits: tuple[float, float]) -> bool:
        return limits[0] < value < limits[1]

    heads: list[Head] = []
    for glyph, x, y in shapes["uses"]:
        if glyph not in shapes["glyphs"]:
            continue
        left, top, right, bottom = shapes["glyphs"][glyph]
        width, height = (right - left) / spacing, (bottom - top) / spacing
        if abs(top + bottom) >= 0.12 * spacing or abs(left) >= 0.15 * spacing:
            continue
        if within(height, HEAD_HEIGHT) and within(width, HEAD_WIDTH):
            heads.append(Head(x + left, x + right, y, False))
        elif within(height, GRACE_HEIGHT) and within(width, GRACE_WIDTH):
            # 16 分休符の玉と区別するため，装飾音の符頭には棒が付いていることを確かめる
            has_stem = any(
                x + left - 1 < stem_x < x + right + 1 and stem_top < y + spacing and stem_bottom > y - spacing
                for stem_x, stem_top, stem_bottom in shapes["verticals"]
            )
            if not has_stem:
                continue
            heads.append(Head(x + left, x + right, y, True))
    return heads


def read_page(svg: str, page: int, bars: list[Bar], arcs: list[Arc]) -> None:
    """1 ページ分の小節と弧を，bars・arcs の後ろに足す"""
    shapes = read_shapes(svg)
    staves = find_staves(shapes["horizontals"])
    if not staves:
        return
    spacing = (staves[0][4] - staves[0][0]) / 4

    # 縦線でつながった譜表を 1 つの段にまとめる．ピアノは，段の一番下の 2 つの譜表
    groups = [[staves[0]]]
    for upper, lower in zip(staves, staves[1:]):
        joined = any(top <= upper[4] + 1 and bottom >= lower[0] - 1 for _, top, bottom in shapes["verticals"])
        if joined:
            groups[-1].append(lower)
        else:
            groups.append([lower])
    if any(len(group) < 2 for group in groups):
        raise CannotCompare(f"{page} ページ目に，2 段の譜表（ピアノ）になっていない段があります")

    heads = find_heads(shapes, spacing)
    systems: list[System] = []
    for index, group in enumerate(groups):
        upper, lower = group[-2], group[-1]
        # 段の範囲．上は，歌の段があればその段との，無ければ前の段との真ん中まで
        above = group[-3][4] if len(group) > 2 else (groups[index - 1][-1][4] if index > 0 else None)
        top = (above + upper[0]) / 2 if above is not None else float("-inf")
        bottom = (lower[4] + groups[index + 1][0][0]) / 2 if index + 1 < len(groups) else float("inf")

        columns = sorted(
            {round(x, 1) for x, y0, y1 in shapes["verticals"] if y0 < upper[0] + 1 and y1 > lower[4] - 1}
        )
        barlines: list[float] = []
        for x in columns:
            if not barlines or x - barlines[-1] > MIN_BARLINE_GAP:
                barlines.append(x)
        if len(barlines) < 2:
            raise CannotCompare(f"p{page}-s{index + 1} の小節線が見つかりません")

        system = System(page, index + 1, upper, lower, spacing, barlines)
        inside = [head for head in heads if top < head.y <= bottom]
        for left, right in zip(barlines, barlines[1:]):
            bar_heads = [head for head in inside if left - 2 < head.left <= right - 2]
            # 段の頭の線と繰り返しの線のすき間は小節ではない
            if not bar_heads and right - left < MIN_EMPTY_BAR_WIDTH:
                continue
            bars.append(Bar(bar_heads, system, right - left))
            system.heads += bar_heads
        if system.heads:
            systems.append(system)

    # 高い音の弧は，前の段の近くまで上がることがある．位置で分けず，端に一番近い音符のある段の弧とする
    def distance(system: System, points: tuple[tuple[float, float], ...]) -> float:
        return min(
            abs((head.left + head.right) / 2 - x) + abs(head.y - y) for head in system.heads for x, y in points
        )

    for start, control, end in shapes["arcs"]:
        if not systems:
            break
        nearest = min(systems, key=lambda system: distance(system, (start, end)))
        # 歌の段の弧を除く
        if distance(nearest, (start, end)) < MAX_ARC_DISTANCE * spacing:
            arcs.append(Arc(start[0], end[0], start[1], end[1], control[1] < start[1], nearest))


def read_pdf(pdf: Path) -> tuple[list[Bar], list[Arc]]:
    """PDF の全ページから，小節（符頭の一覧）と弧を取り出す"""
    bars: list[Bar] = []
    arcs: list[Arc] = []
    information = subprocess.run(["pdfinfo", str(pdf)], check=True, capture_output=True, text=True).stdout
    pages = re.search(r"^Pages:\s*(\d+)", information, re.MULTILINE)
    if pages is None:
        raise CannotCompare("PDF のページ数が分かりません")
    # 楽譜の中身を samples/ の外に置かないよう，一時ファイルも PDF と同じフォルダの中に作る
    with tempfile.TemporaryDirectory(dir=pdf.parent, prefix=".check-arcs-") as temporary:
        for page in range(1, int(pages[1]) + 1):
            target = Path(temporary) / f"{page}.svg"
            subprocess.run(
                ["pdftocairo", "-svg", "-f", str(page), "-l", str(page), str(pdf), str(target)],
                check=True,
                stderr=subprocess.DEVNULL,
            )
            read_page(target.read_text(encoding="utf-8"), page, bars, arcs)
    if not any(bar.heads for bar in bars):
        raise CannotCompare("PDF から音符を取り出せません（画像の PDF か，未対応の作譜ソフトの PDF です）")
    return bars, arcs


def drop_blanks(bars: list[Bar], expected: int) -> list[Bar]:
    """小節が多すぎるとき，コーダの前などのすき間（音符の無い狭い区切り）を，多い数だけ除く"""
    widest: dict[System, float] = {}
    for bar in bars:
        widest[bar.system] = max(widest.get(bar.system, 0.0), bar.width)
    blanks = [bar for bar in bars if not bar.heads and bar.width < MAX_BLANK_RATIO * widest[bar.system]]
    # 候補の数がちょうど合うときだけ除く（合わなければ，どれがすき間か決められない）
    return [bar for bar in bars if bar not in blanks] if len(bars) - len(blanks) == expected else bars


# ---- MusicXML を読む ----


def read_musicxml(path: Path) -> str:
    """.musicxml はそのまま，.mxl は中の楽譜を取り出して返す"""
    if path.suffix.lower() != ".mxl":
        return path.read_text(encoding="utf-8")
    with zipfile.ZipFile(path) as archive:
        container = ElementTree.fromstring(archive.read("META-INF/container.xml"))
        rootfile = container.find(".//{*}rootfile")
        if rootfile is None:
            raise CannotCompare(f"{path}: container.xml に rootfile がありません")
        return archive.read(rootfile.attrib["full-path"]).decode("utf-8")


def read_measures(root: ElementTree.Element) -> list[list[Note]]:
    """ピアノのパートの音符を小節ごとに返す（書かれる高さも決める）"""
    parts = [part for part in root.findall("part") if part.find("measure/attributes/staves") is not None]
    if len(parts) != 1:
        raise CannotCompare("2 段の譜表のパート（ピアノ）が 1 つに決まりません")
    divisions = 1
    # 譜表ごとの，音部記号の一番下の線の高さと，8va・15ma で書かれる高さが下がる段数
    bases = {1: 30, 2: 18}
    shifts = {1: 0, 2: 0}
    measures: list[list[Note]] = []
    for number, measure in enumerate(parts[0].findall("measure"), start=1):
        cursor = onset = Fraction(0)
        notes: list[Note] = []
        changes: list[tuple[Fraction, dict[int, int], int, int]] = []
        for order, child in enumerate(measure):
            if child.tag == "attributes":
                divisions = int(child.findtext("divisions") or divisions)
                for clef in child.findall("clef"):
                    sign = clef.findtext("sign") or "G"
                    octave = int(clef.findtext("clef-octave-change") or 0)
                    line = int(clef.findtext("line") or 2)
                    base = CLEF_BASES.get(sign, CLEF_BASES["G"]) + 7 * octave - 2 * (line - 1)
                    changes.append((cursor, bases, int(clef.get("number", "1")), base))
            elif child.tag == "backup":
                cursor -= Fraction(int(child.findtext("duration") or 0), divisions)
            elif child.tag == "forward":
                cursor += Fraction(int(child.findtext("duration") or 0), divisions)
            elif child.tag == "direction":
                mark = child.find("direction-type/octave-shift")
                if mark is not None and mark.get("type") != "continue":
                    size = 14 if mark.get("size") == "15" else 7
                    shift = {"down": size, "up": -size}.get(mark.get("type", ""), 0)
                    changes.append((cursor, shifts, int(child.findtext("staff") or 1), shift))
            elif child.tag == "note":
                grace = child.find("grace") is not None
                if child.find("chord") is None:
                    onset = cursor
                    if not grace:
                        cursor += Fraction(int(child.findtext("duration") or 0), divisions)
                pitch = child.find("pitch")
                if pitch is None:
                    continue
                step, octave = pitch.findtext("step") or "C", int(pitch.findtext("octave") or 0)
                name = f"{step}{ALTERS.get(round(float(pitch.findtext('alter') or 0)), '')}{octave}"
                note = Note(child, number, onset, int(child.findtext("staff") or 1), grace, order, name)
                note.position = STEPS.index(step) + 7 * octave
                notes.append(note)
        # 音部記号と 8va は，書かれた順ではなく時刻で効かせる（声部を戻って書かれるため）
        changes.sort(key=lambda change: change[0])
        for note in notes:
            base, shift = bases[note.staff], shifts[note.staff]
            for moment, target, staff, value in changes:
                if staff == note.staff and moment <= note.onset:
                    if target is bases:
                        base = value
                    else:
                        shift = value
            note.position -= base + shift
        for _, target, staff, value in changes:
            target[staff] = value
        measures.append(notes)
    return measures


# ---- 符頭と音符，弧と符頭を対応付ける ----


def describe_moment(moment: tuple[int, int, Fraction, bool]) -> str:
    staff, measure, onset, grace = moment
    return f"小節 {measure} {'右手' if staff == 1 else '左手'} {float(onset + 1):g} 拍{'（装飾音）' if grace else ''}"


def describe_note(note: Note) -> str:
    return f"{describe_moment(note.moment)} {note.name}"


def assign_notes(measures: list[list[Note]], bars: list[Bar]) -> list[str]:
    """小節ごとに，書かれる高さと左からの順で，符頭と音符を対応付ける．合わない所を返す"""
    problems: list[str] = []
    for number, (notes, bar) in enumerate(zip(measures, bars), start=1):
        system = bar.system
        rows: dict[tuple[float, bool], list[Note]] = defaultdict(list)
        for note in notes:
            staff = system.upper if note.staff == 1 else system.lower
            rows[round(staff[4] - note.position * system.spacing / 2, 1), note.grace].append(note)
        used: set[Head] = set()
        for (y, grace), row in rows.items():
            heads = [h for h in bar.heads if h.grace == grace and abs(h.y - y) < SAME_HEIGHT * system.spacing]
            heads.sort(key=lambda head: head.left)
            used.update(heads)
            row.sort(key=lambda note: (note.onset, note.order))
            # 同時に鳴る同じ高さの音は，符頭 1 つを 2 つの声部で共有することがある
            chords: list[list[Note]] = []
            for note in row:
                if chords and not grace and chords[-1][0].onset == note.onset:
                    chords[-1].append(note)
                else:
                    chords.append([note])
            stacks: list[list[Head]] = []
            for head in heads:
                if stacks and head.left - stacks[-1][0].left < 1:
                    stacks[-1].append(head)
                else:
                    stacks.append([head])
            if len(heads) == len(row):
                pairs = [([head], [note]) for head, note in zip(heads, row)]
            elif len(heads) == len(chords):
                pairs = [([head], chord) for head, chord in zip(heads, chords)]
            elif len(stacks) == len(chords):
                pairs = list(zip(stacks, chords))
            else:
                names = "，".join(describe_note(note) for note in row)
                problems.append(f"符頭の数が合わない: 楽譜 {len(heads)}，ファイル {len(row)}（{names}）")
                continue
            for stack, chord in pairs:
                for head in stack:
                    head.notes, head.twins = chord, stack
        for head in bar.heads:
            if head in used:
                continue
            middle = (system.upper[4] + system.lower[0]) / 2
            staff, hand = (system.upper, "右手") if head.y < middle else (system.lower, "左手")
            position = round((staff[4] - head.y) / system.spacing * 2)
            problems.append(
                f"ファイルに無い符頭: 小節 {number} {hand}の段 下の線から {position} 段目"
                f"{'（装飾音）' if head.grace else ''}（{system.label}）"
            )
    return problems


def tie_options(arc: Arc) -> list[tuple[float, Head | None, Head | None]]:
    """弧をタイと見たときの (費用, 始まりの符頭, 終わりの符頭) の候補．無ければスラー"""
    system, spacing = arc.system, arc.system.spacing
    if abs(arc.y0 - arc.y1) >= TIE_FLATNESS * spacing:
        return []

    def rise(head: Head) -> float:
        return abs(arc.y0 - head.y) / spacing

    def cost(head: Head, gaps: list[float]) -> float:
        # 端が符頭の横にあるか，真上・真下にあるかで，ふつうの高さが違う
        sideways = sum(min(abs(gap - GAP_BESIDE), abs(gap - GAP_ABOVE) + 0.02) for gap in gaps)
        expected = RISE_ABOVE if min(gaps) < -0.4 else RISE_BESIDE
        return sideways + abs(rise(head) - expected) * 1.5

    options: list[tuple[float, Head | None, Head | None]] = []
    for head in system.heads:
        gap = (arc.x0 - head.right) / spacing
        if not TIE_GAP_MIN < gap < TIE_GAP_MAX or rise(head) > TIE_RISE_MAX:
            continue
        followers = sorted(
            (h for h in system.heads if h.left > head.right + 0.2 and abs(h.y - head.y) < SAME_HEIGHT * spacing),
            key=lambda other: other.left,
        )
        for follower in followers[:2]:
            end_gap = (follower.left - arc.x1) / spacing
            if TIE_GAP_MIN < end_gap < TIE_GAP_MAX:
                options.append((cost(head, [gap, end_gap]), head, follower))
        if not followers and system.barlines[-1] - arc.x1 < 2.5 * spacing:
            options.append((cost(head, [gap]), head, None))
    if arc.x0 < min(head.left for head in system.heads) + 0.5 * spacing:
        for head in system.heads:
            gap = (head.left - arc.x1) / spacing
            if TIE_GAP_MIN < gap < TIE_GAP_MAX and rise(head) < TIE_RISE_MAX:
                options.append((cost(head, [gap]), None, head))
    return sorted(options, key=lambda option: option[0])


def option_ends(option: tuple[float, Head | None, Head | None]) -> set[tuple[str, Head]]:
    _, start, end = option
    return {(side, head) for side, head in (("start", start), ("end", end)) if head is not None}


def choose_ties(arcs: list[Arc]) -> None:
    """1 つの符頭から出る（入る）タイは 1 本として，費用の合計が最小になるように弧を割り当てる"""
    options = {arc: found for arc in arcs if (found := tie_options(arc))}
    # 符頭を取り合う弧どうしをまとめる
    groups: list[tuple[set[tuple[str, Head]], list[Arc]]] = []
    for arc, found in options.items():
        ends = set().union(*(option_ends(option) for option in found))
        members = [arc]
        rest = []
        for group in groups:
            if group[0] & ends:
                ends |= group[0]
                members += group[1]
            else:
                rest.append(group)
        groups = [*rest, (ends, members)]

    for _, members in groups:
        members.sort(key=lambda arc: options[arc][0][0])
        best_cost = float("inf")
        best: list = []

        def search(index: int, used: frozenset, total: float, chosen: list) -> None:
            nonlocal best_cost, best
            if total >= best_cost:
                return
            if index == len(members):
                best_cost, best = total, chosen
                return
            free = [option for option in options[members[index]] if not option_ends(option) & used]
            if len(members) > MAX_EXHAUSTIVE_ARCS:
                free = free[:1]
            for option in free:
                search(index + 1, used | option_ends(option), total + option[0], [*chosen, option])
            if not free or len(members) <= MAX_EXHAUSTIVE_ARCS:
                search(index + 1, used, total + UNASSIGNED_COST, [*chosen, None])

        search(0, frozenset(), 0.0, [])
        for arc, option in zip(members, best):
            if option is not None:
                arc.is_tie, arc.tie_from, arc.tie_to = True, option[1], option[2]


# ---- 突き合わせる ----


def compare_ties(bars: list[Bar], arcs: list[Arc]) -> list[str]:
    """符頭ごとに，タイの始まり・終わりの有無を比べる"""
    problems: list[str] = []
    drawn = {
        "start": {twin for arc in arcs if arc.tie_from for twin in arc.tie_from.twins},
        "stop": {twin for arc in arcs if arc.tie_to for twin in arc.tie_to.twins},
    }
    seen: set[tuple[str, Note]] = set()
    for bar in bars:
        for head in bar.heads:
            if not head.notes:
                continue
            for kind, word in (("start", "始まり"), ("stop", "終わり")):
                written = any(note.has_tie(kind) for note in head.notes)
                if (head in drawn[kind]) == written or (kind, head.notes[0]) in seen:
                    continue
                seen.add((kind, head.notes[0]))
                place = f"{describe_note(head.notes[0])}（{bar.system.label}）"
                state = "ファイルにあって楽譜に無い" if written else "楽譜にあってファイルに無い"
                problems.append(f"タイの{word}が{state}: {place}")
    return problems


def near_moments(arc: Arc, at_start: bool) -> list[tuple[int, int, Fraction, bool]]:
    """スラーの端に近い音の位置を，近い順に返す"""
    x, y = (arc.x0, arc.y0) if at_start else (arc.x1, arc.y1)
    distances: dict[tuple[int, int, Fraction, bool], float] = {}
    for head in arc.system.heads:
        distance = abs((head.left + head.right) / 2 - x) + 0.25 * abs(head.y - y)
        for note in head.notes:
            distances[note.moment] = min(distance, distances.get(note.moment, float("inf")))
    return sorted(distances, key=lambda moment: distances[moment])[:SLUR_CANDIDATES]


@dataclass(eq=False)
class Slur:
    """楽譜のスラー 1 本．両端は，近い順の音の位置の候補"""

    starts: list[tuple[int, int, Fraction, bool]]
    ends: list[tuple[int, int, Fraction, bool]]
    label: str


def drawn_slurs(arcs: list[Arc]) -> list[Slur]:
    """タイでない弧をスラーとして返す．段をまたいで 2 つに分かれた弧は，高さの順に 1 本につなぐ"""
    slurs: list[Slur] = []
    open_slurs: list[tuple[System, Slur]] = []
    systems: list[System] = list(dict.fromkeys(arc.system for arc in arcs))
    rest = [arc for arc in arcs if not arc.is_tie]
    for system in systems:
        own = sorted((arc for arc in rest if arc.system is system), key=lambda arc: arc.y0)
        first = min(head.left for head in system.heads)
        last = max(head.right for head in system.heads)
        waiting = [slur for owner, slur in open_slurs]
        open_slurs = []
        for arc in own:
            from_previous = arc.x0 < first - 0.6 * system.spacing
            to_next = arc.x1 > max(last, system.barlines[-1] - 1.2 * system.spacing)
            if from_previous and waiting:
                slur = waiting.pop(0)
                slur.ends = near_moments(arc, False)
                slur.label += f"→{system.label}"
            else:
                slur = Slur([] if from_previous else near_moments(arc, True), near_moments(arc, False), system.label)
                slurs.append(slur)
            if to_next:
                slur.ends = []
                open_slurs.append((system, slur))
    return slurs


def take_stop(stops: list[Note], start: Note) -> Note | None:
    """先に書かれていた終わりの印のうち，start より後の時刻で一番早いものを，一覧から取り出して返す"""

    def moment(note: Note) -> tuple[Fraction, bool]:
        # 装飾音は，同じ拍のふつうの音符より前に鳴る
        return note.onset, not note.grace

    stop = min((stop for stop in stops if moment(stop) > moment(start)), key=moment, default=None)
    if stop is not None:
        stops.remove(stop)
    return stop


def written_slurs(measures: list[list[Note]]) -> tuple[list[tuple[Note, Note]], list[str]]:
    """MusicXML のスラーを (始まりの音, 終わりの音) で返す．対にならない印は問題として返す"""
    pairs: list[tuple[Note, Note]] = []
    problems: list[str] = []
    waiting: dict[str, Note] = {}
    for notes in measures:
        # 始まりより先に書かれた終わりの印（左手から右手へのスラーは，声部を戻って書かれるためこの順になる）
        early: dict[str, list[Note]] = defaultdict(list)
        for note in sorted(notes, key=lambda note: note.order):
            marks = note.element.findall("notations/slur")
            for mark in sorted(marks, key=lambda mark: mark.get("type") != "stop"):
                number = mark.get("number", "1")
                if mark.get("type") == "stop":
                    start = waiting.pop(number, None)
                    if start is None:
                        early[number].append(note)
                    else:
                        pairs.append((start, note))
                elif mark.get("type") == "start":
                    previous = waiting.get(number)
                    if previous is not None:
                        # 同じ番号の始まりが 2 つ残るので，どちらかを先に書かれた終わりと組にする
                        if (stop := take_stop(early[number], previous)) is not None:
                            pairs.append((previous, stop))
                        elif (stop := take_stop(early[number], note)) is not None:
                            pairs.append((note, stop))
                            continue
                        else:
                            problems.append(f"スラーの終わりが無い: {describe_note(previous)}")
                    waiting[number] = note
        for number, stops in early.items():
            if number in waiting and (stop := take_stop(stops, waiting[number])) is not None:
                pairs.append((waiting.pop(number), stop))
            problems += [f"スラーの始まりが無い: {describe_note(stop)}" for stop in stops]
    problems += [f"スラーの終わりが無い: {describe_note(note)}" for note in waiting.values()]
    return pairs, problems


def compare_slurs(measures: list[list[Note]], arcs: list[Arc]) -> tuple[list[str], int, int]:
    """楽譜のスラーとファイルのスラーを 1 対 1 で突き合わせる"""
    drawn = drawn_slurs(arcs)
    written, problems = written_slurs(measures)
    # 両端の候補の順位の合計が小さい組から決める
    ranked: list[tuple[int, int, int]] = []
    for i, slur in enumerate(drawn):
        for j, (start, end) in enumerate(written):
            # 段をまたいで片端が分からないときは，分かる側だけで比べる
            if (slur.starts and start.moment not in slur.starts) or (slur.ends and end.moment not in slur.ends):
                continue
            rank = slur.starts.index(start.moment) if slur.starts else 0
            rank += slur.ends.index(end.moment) if slur.ends else 0
            ranked.append((rank, i, j))
    left, right = set(range(len(drawn))), set(range(len(written)))
    for _, i, j in sorted(ranked):
        if i in left and j in right:
            left.remove(i)
            right.remove(j)
    for i in sorted(left):
        slur = drawn[i]
        start = describe_moment(slur.starts[0]) if slur.starts else "前の段"
        end = describe_moment(slur.ends[0]) if slur.ends else "次の段"
        problems.append(f"スラーが楽譜にあってファイルに無い: {start} → {end} の付近（{slur.label}）")
    for j in sorted(right):
        start, end = written[j]
        problems.append(f"スラーがファイルにあって楽譜に無い: {describe_note(start)} → {describe_note(end)}")
    return problems, len(drawn), len(written)


def load(pdf: Path, score: str) -> tuple[ElementTree.Element, list[list[Note]], list[Bar], list[Arc], list[str]]:
    """PDF と MusicXML を読み，対応付けまで済ませる"""
    root = ElementTree.fromstring(score)
    measures = read_measures(root)
    bars, arcs = read_pdf(pdf)
    bars = drop_blanks(bars, len(measures))
    if len(measures) != len(bars):
        ends: dict[str, int] = {}
        for number, bar in enumerate(bars, start=1):
            ends[bar.system.label] = number
        listing = "，".join(f"{label}: {number}" for label, number in ends.items())
        raise CannotCompare(
            f"小節の数が合いません（楽譜 {len(bars)}，ファイル {len(measures)}）．"
            f"各段の最後の小節の通し番号（楽譜）: {listing}"
        )
    problems = assign_notes(measures, bars)
    choose_ties(arcs)
    return root, measures, bars, arcs, problems


def check(pdf: Path, score_path: Path) -> int:
    _, measures, bars, arcs, problems = load(pdf, read_musicxml(score_path))
    problems += compare_ties(bars, arcs)
    slur_problems, drawn, written = compare_slurs(measures, arcs)
    problems += slur_problems
    for problem in problems:
        print(f"問題: {problem}")
    ties = sum(arc.is_tie and arc.tie_from is not None for arc in arcs)
    file_ties = sum(note.has_tie("start") for notes in measures for note in notes)
    print(f"小節 {len(bars)}．タイ: 楽譜 {ties}，ファイル {file_ties}．スラー: 楽譜 {drawn}，ファイル {written}")
    print(f"問題 {len(problems)} 件")
    return 1 if problems else 0


def direct(pdf: Path, source: Path, destination: Path) -> int:
    score = read_musicxml(source)
    root, _, _, arcs, _ = load(pdf, score)
    counts = {"over": 0, "under": 0}
    for arc in arcs:
        orientation = "over" if arc.up else "under"
        for note in arc.tie_from.notes if arc.tie_from else []:
            for tied in note.element.findall("notations/tied[@type='start']"):
                tied.set("orientation", orientation)
                counts[orientation] += 1
    # XML 宣言と DOCTYPE は元のまま残す
    header = score[: score.index("<score-partwise")]
    destination.write_text(header + ElementTree.tostring(root, encoding="unicode") + "\n", encoding="utf-8")
    print(f"タイの弧の向き: 上 {counts['over']}，下 {counts['under']}: {destination}")
    return 0


def main() -> int:
    arguments = sys.argv[1:]
    if not (len(arguments) == 3 and arguments[0] == "check" or len(arguments) == 4 and arguments[0] == "direct"):
        print(__doc__, file=sys.stderr)
        return 2
    paths = [Path(argument).resolve() for argument in arguments[1:]]
    samples = Path(__file__).resolve().parents[2] / "samples"
    # 楽譜は samples/ の外に置かない（市販の楽譜を含むため）
    if any(samples not in path.parents for path in paths):
        print("PDF と MusicXML は samples/ の中にしてください", file=sys.stderr)
        return 2
    try:
        return check(*paths) if arguments[0] == "check" else direct(*paths)
    except CannotCompare as error:
        print(f"照合できません: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
