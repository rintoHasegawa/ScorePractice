#!/usr/bin/env python3
"""変換した MusicXML を扱う道具（.mxl の展開・圧縮と，機械的な検査）．

使い方:
  python3 scripts/omr/musicxml-tool.py unpack <入力.mxl> <出力.musicxml>
  python3 scripts/omr/musicxml-tool.py pack <入力.musicxml> <出力.mxl>
  python3 scripts/omr/musicxml-tool.py check <入力.musicxml または .mxl>
  python3 scripts/omr/musicxml-tool.py beam <入力.musicxml> <出力.musicxml>
  python3 scripts/omr/musicxml-tool.py gaps <入力.musicxml または .mxl>
  python3 scripts/omr/musicxml-tool.py rests <入力.musicxml> <出力.musicxml>
  python3 scripts/omr/musicxml-tool.py dump <入力.musicxml または .mxl> [最初の小節 最後の小節]

check は，楽譜の画像を見なくても分かる誤りを探す（小節の長さ，タイの対応と印の重複，和音のトレモロ等）．
見つけた問題は「問題:」の行に出し，1 つでもあれば終了コード 1 で終わる．
8va のずれや抜けた音のように，長さが合っていても起きる誤りは見つけられない
（.claude/skills/convert-score/reference.md の確認項目を画像と見比べて確かめる）．
タイ・スラーが楽譜どおりかは，check-arcs.py で PDF の弧と突き合わせる．

beam は，連桁（<beam>）が 1 つも無い声部に，拍ごとの連桁を付ける（音は変えない）．
小節を書き直すと連桁が抜け，アプリの楽譜で 8 分・16 分音符が 1 つずつ旗で表示されるため．
連桁が 1 つでもある声部は，元の連桁を信用して触らない．

gaps は，譜表ごとに「音符も休符も書かれていない時間」を一覧にする．
rests は，その時間を休符で埋める（音は変えない．楽譜では休符が表示されるようになる）．
空いた時間は，休符の書き落としのほかに，音符の読み落としのこともある．
rests を使う前に，gaps が出した場所を楽譜の画像で見て，休符であることを確かめる．

dump は，小節ごとの内容（拍の位置・音の高さ・長さ・タイ・記号・コード名）を文字で出す．
楽譜の画像と 1 小節ずつ見比べるために使う（XML を直接読むより速く，読み違いが少ない）．
小節は通し番号（1 始まり．<measure> の並び順）で指定する．省くと全部を出す．
"""

import sys
import zipfile
from fractions import Fraction
from pathlib import Path
from xml.etree import ElementTree

# .mxl の中での楽譜のファイル名
ROOT_FILE_NAME = "score.musicxml"
CONTAINER_XML = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    "<container><rootfiles>"
    f'<rootfile full-path="{ROOT_FILE_NAME}" media-type="application/vnd.recordare.musicxml+xml"/>'
    "</rootfiles></container>\n"
)


def read_musicxml(path: Path) -> bytes:
    """.musicxml はそのまま，.mxl は中の楽譜を取り出して返す"""
    if path.suffix.lower() != ".mxl":
        return path.read_bytes()
    with zipfile.ZipFile(path) as archive:
        container = ElementTree.fromstring(archive.read("META-INF/container.xml"))
        rootfile = container.find(".//{*}rootfile")
        if rootfile is None:
            raise SystemExit(f"{path}: container.xml に rootfile がありません")
        return archive.read(rootfile.attrib["full-path"])


def unpack(source: Path, destination: Path) -> None:
    destination.write_bytes(read_musicxml(source))


def pack(source: Path, destination: Path) -> None:
    with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("META-INF/container.xml", CONTAINER_XML)
        archive.writestr(ROOT_FILE_NAME, source.read_bytes())


def text_of(element: ElementTree.Element, path: str) -> str | None:
    found = element.find(path)
    return found.text.strip() if found is not None and found.text else None


# 連桁の本数（音符の種類ごと）
BEAM_LEVELS = {"eighth": 1, "16th": 2, "32nd": 3, "64th": 4}
# <note> の中で，<beam> より後ろに来る要素（<beam> はこれらの前に入れる）
AFTER_BEAM = ("notations", "lyric", "play", "listen")


def beam_group_length(beats: int, beat_type: int) -> Fraction:
    """連桁をまとめる 1 拍の長さ（4 分音符 = 1）．8 分の 6・9・12 拍子は付点 4 分でまとめる"""
    if beat_type == 8 and beats % 3 == 0 and beats > 3:
        return Fraction(3, 2)
    return Fraction(1)


def pickup_shift(length: Fraction, nominal: Fraction, group_length: Fraction) -> Fraction:
    """最初の小節（長さ length）の頭が，拍子どおりの小節（長さ nominal）のどの位置に当たるかを返す（弱起でなければ 0）．

    弱起の拍は小節の終わりから数えるため．拍で割り切れない拍子（3/8・7/8 等）は，ずらすと区切りが合わないので 0 にする
    """
    if length < nominal and nominal % group_length == 0:
        return nominal - length
    return Fraction(0)


def add_beams_to_group(group: list[tuple[ElementTree.Element, Fraction, int]]) -> None:
    """1 つの連桁にまとめる音符（要素，小節内の位置，本数）に <beam> を書く"""
    for level in range(1, max(levels for _, _, levels in group) + 1):
        for index, (note, onset, levels) in enumerate(group):
            if levels < level:
                continue
            before = index > 0 and group[index - 1][2] >= level
            after = index < len(group) - 1 and group[index + 1][2] >= level
            if before and after:
                value = "continue"
            elif after:
                value = "begin"
            elif before:
                value = "end"
            else:
                # 片方にしかつながらない短い桁．その本数の音符 2 つ分の区切りの頭なら前向き，そうでなければ後ろ向き
                unit = Fraction(1, 2 ** (level - 1))
                starts_pair = onset % unit == 0
                if index == 0 or (starts_pair and index < len(group) - 1):
                    value = "forward hook"
                else:
                    value = "backward hook"
            beam = ElementTree.Element("beam", {"number": str(level)})
            beam.text = value
            position = len(note)
            for child_index, child in enumerate(note):
                if child.tag in AFTER_BEAM:
                    position = child_index
                    break
            note.insert(position, beam)


def beam(source: Path, destination: Path) -> None:
    root = ElementTree.fromstring(read_musicxml(source))
    added_voices = 0
    for part in root.findall("part"):
        divisions = Fraction(1)
        group_length = Fraction(1)
        wide_length = Fraction(2)  # 4/4 拍子で 8 分音符だけをまとめる長さ．ほかの拍子では group_length と同じ
        nominal = Fraction(0)  # 拍子どおりの小節の長さ（拍子が無い間は 0）
        for measure_index, measure in enumerate(part.findall("measure")):
            cursor = Fraction(0)
            length = Fraction(0)
            chord_onset = Fraction(0)
            # 声部ごとの音符の並び: (要素, 位置, 長さ, 連桁の本数．連桁にできない音は 0)
            voices: dict[str, list[tuple[ElementTree.Element, Fraction, Fraction, int]]] = {}
            has_beam: set[str] = set()
            for element in measure:
                if element.tag == "attributes":
                    divisions_text = text_of(element, "divisions")
                    if divisions_text:
                        divisions = Fraction(divisions_text)
                    beats_text = text_of(element, "time/beats")
                    beat_type_text = text_of(element, "time/beat-type")
                    if beats_text and beat_type_text and beats_text.isdigit() and beat_type_text.isdigit():
                        group_length = beam_group_length(int(beats_text), int(beat_type_text))
                        is_common_time = (int(beats_text), int(beat_type_text)) in ((4, 4), (2, 2))
                        wide_length = Fraction(2) if is_common_time else group_length
                        nominal = Fraction(int(beats_text) * 4, int(beat_type_text))
                elif element.tag in ("backup", "forward"):
                    amount = Fraction(text_of(element, "duration") or "0") / divisions
                    cursor += amount if element.tag == "forward" else -amount
                elif element.tag == "note":
                    voice = text_of(element, "voice") or "1"
                    if element.find("beam") is not None:
                        has_beam.add(voice)
                    if element.find("grace") is not None:
                        continue
                    duration = Fraction(text_of(element, "duration") or "0") / divisions
                    if element.find("chord") is not None:
                        continue  # 和音の 2 つ目以降は，1 つ目の音符の連桁に従う
                    chord_onset = cursor
                    levels = 0 if element.find("rest") is not None else BEAM_LEVELS.get(text_of(element, "type") or "", 0)
                    voices.setdefault(voice, []).append((element, chord_onset, duration, levels))
                    cursor += duration
                length = max(length, cursor)
            shift = pickup_shift(length, nominal, group_length) if measure_index == 0 else Fraction(0)
            for voice, notes in voices.items():
                if voice in has_beam:
                    continue
                # 1) 拍ごとに，途切れずに続く短い音符をまとめる（1 つだけのものも，次の段階のために残す）
                runs: list[list[tuple[ElementTree.Element, Fraction, Fraction, int]]] = []
                expected: Fraction | None = None
                for note, written_onset, duration, levels in notes:
                    onset = written_onset + shift
                    if levels > 0:
                        joins = (
                            bool(runs)
                            and onset == expected
                            and onset // group_length == runs[-1][0][1] // group_length
                        )
                        if joins:
                            runs[-1].append((note, onset, duration, levels))
                        else:
                            runs.append([(note, onset, duration, levels)])
                    expected = onset + duration if levels > 0 else None
                # 2) 付点の無い 8 分音符だけのまとまりが隣り合っていれば，4/4 拍子では 2 拍ごと（小節の半分）につなぐ
                merged: list[list[tuple[ElementTree.Element, Fraction, Fraction, int]]] = []
                for run in runs:
                    previous = merged[-1] if merged else None
                    plain = all(item[2] == Fraction(1, 2) and item[3] == 1 for item in run)
                    if (
                        previous is not None
                        and plain
                        and all(item[2] == Fraction(1, 2) and item[3] == 1 for item in previous)
                        and previous[-1][1] + previous[-1][2] == run[0][1]
                        and previous[0][1] // wide_length == run[0][1] // wide_length
                    ):
                        previous.extend(run)
                    else:
                        merged.append(list(run))
                groups = [[(note, onset, levels) for note, onset, _, levels in run] for run in merged if len(run) >= 2]
                for group in groups:
                    add_beams_to_group(group)
                if groups:
                    added_voices += 1
    ElementTree.indent(root)
    destination.write_bytes(
        b'<?xml version="1.0" encoding="UTF-8"?>\n' + ElementTree.tostring(root, encoding="utf-8") + b"\n"
    )
    print(f"連桁を付けた声部: {added_voices}")


# 休符の長さ（4 分音符 = 1）→ (音符の種類, 付点の数)
REST_TYPES = {
    Fraction(4): ("whole", 0),
    Fraction(3): ("half", 1),
    Fraction(2): ("half", 0),
    Fraction(3, 2): ("quarter", 1),
    Fraction(1): ("quarter", 0),
    Fraction(3, 4): ("eighth", 1),
    Fraction(1, 2): ("eighth", 0),
    Fraction(3, 8): ("16th", 1),
    Fraction(1, 4): ("16th", 0),
    Fraction(1, 8): ("32nd", 0),
}


def staff_gaps(measure: ElementTree.Element, divisions: Fraction, staves: int) -> tuple[Fraction, int, list[dict]]:
    """小節の中で，譜表ごとに音符も休符も無い時間を探す．(更新後の divisions, 更新後の譜表の数, 空きの一覧) を返す．

    空き 1 つは {staff, start, end, after, before}．after は空きの始まりでちょうど鳴り終わる音符（その和音の最後の要素），
    before は空きの終わりでちょうど鳴り始める音符（どちらも同じ譜表．無ければ None）
    """
    cursor = Fraction(0)
    onset = Fraction(0)
    length = Fraction(0)
    # 譜表 → [(始まり, 終わり, 和音の最初の要素, 和音の最後の要素)]
    spans: dict[str, list[list]] = {}
    for element in measure:
        if element.tag == "attributes":
            divisions_text = text_of(element, "divisions")
            if divisions_text:
                divisions = Fraction(divisions_text)
            staves_text = text_of(element, "staves")
            if staves_text:
                staves = int(staves_text)
        elif element.tag in ("backup", "forward"):
            amount = Fraction(text_of(element, "duration") or "0") / divisions
            cursor += amount if element.tag == "forward" else -amount
            length = max(length, cursor)
        elif element.tag == "note" and element.find("grace") is None:
            duration = Fraction(text_of(element, "duration") or "0") / divisions
            staff = text_of(element, "staff") or "1"
            if element.find("chord") is not None:
                staff_spans = spans.get(staff)
                if staff_spans and staff_spans[-1][0] == onset:
                    staff_spans[-1][3] = element
                else:
                    spans.setdefault(staff, []).append([onset, onset + duration, element, element])
                continue
            onset = cursor
            cursor += duration
            length = max(length, cursor)
            spans.setdefault(staff, []).append([onset, onset + duration, element, element])
    # 音符も休符も 1 つも無い譜表は，小節全体を空きにする
    for number in range(1, staves + 1):
        spans.setdefault(str(number), [])
    gaps: list[dict] = []
    for staff, staff_spans in spans.items():
        ordered = sorted(staff_spans, key=lambda span: (span[0], span[1]))
        covered = Fraction(0)
        edges = [(span[0], span[1]) for span in ordered] + [(length, length)]
        for start, end in edges:
            if start > covered:
                after = next((span[3] for span in staff_spans if span[1] == covered), None)
                before = next((span[2] for span in staff_spans if span[0] == start), None)
                gaps.append({"staff": staff, "start": covered, "end": start, "after": after, "before": before})
            covered = max(covered, end)
    return divisions, staves, gaps


def list_gaps(path: Path) -> int:
    root = ElementTree.fromstring(read_musicxml(path))
    count = 0
    for part in root.findall("part"):
        divisions = Fraction(1)
        staves = 1
        for index, measure in enumerate(part.findall("measure")):
            divisions, staves, gaps = staff_gaps(measure, divisions, staves)
            for gap in gaps:
                count += 1
                print(
                    f"空き: 添字{index}（印刷{measure.attrib.get('number', '?')}） 譜表{gap['staff']} "
                    f"{float(gap['start']) + 1:g} 拍目から {float(gap['end'] - gap['start']):g} 拍分"
                )
    print(f"空き {count} 件")
    return 0


def fill_rests(source: Path, destination: Path) -> None:
    root = ElementTree.fromstring(read_musicxml(source))
    filled = 0
    skipped = 0
    for part in root.findall("part"):
        divisions = Fraction(1)
        staves = 1
        for measure in part.findall("measure"):
            divisions, staves, gaps = staff_gaps(measure, divisions, staves)
            for gap in gaps:
                length = gap["end"] - gap["start"]
                anchor = gap["after"] if gap["after"] is not None else gap["before"]
                if length not in REST_TYPES or anchor is None:
                    skipped += 1
                    continue
                type_name, dots = REST_TYPES[length]
                ticks = str(int(length * divisions))
                rest = ElementTree.Element("note")
                ElementTree.SubElement(rest, "rest")
                ElementTree.SubElement(rest, "duration").text = ticks
                ElementTree.SubElement(rest, "voice").text = text_of(anchor, "voice") or "1"
                ElementTree.SubElement(rest, "type").text = type_name
                for _ in range(dots):
                    ElementTree.SubElement(rest, "dot")
                ElementTree.SubElement(rest, "staff").text = gap["staff"]
                back = ElementTree.Element("backup")
                ElementTree.SubElement(back, "duration").text = ticks
                children = list(measure)
                if gap["after"] is not None:
                    # 直前の音符の後ろに休符を書き，書いた分だけ位置を戻す（後ろの要素の位置を変えないため）
                    position = children.index(anchor) + 1
                    measure.insert(position, rest)
                    measure.insert(position + 1, back)
                else:
                    # 直後の音符の前で，空きの始まりまで戻ってから休符を書く
                    position = children.index(anchor)
                    measure.insert(position, back)
                    measure.insert(position + 1, rest)
                filled += 1
    ElementTree.indent(root)
    destination.write_bytes(
        b'<?xml version="1.0" encoding="UTF-8"?>\n' + ElementTree.tostring(root, encoding="utf-8") + b"\n"
    )
    print(f"休符を足した空き: {filled}，足せなかった空き: {skipped}")


def pitch_name(note: ElementTree.Element) -> str | None:
    """音の高さを「C#4」のような名前で返す（休符は None）"""
    pitch = note.find("pitch")
    if pitch is None:
        return None
    alter = {"-2": "bb", "-1": "b", "1": "#", "2": "##"}.get(text_of(pitch, "alter") or "", "")
    return f"{text_of(pitch, 'step')}{alter}{text_of(pitch, 'octave')}"


# dump で使う，音符の種類の呼び名
NOTE_TYPE_NAMES = {
    "whole": "全", "half": "2分", "quarter": "4分", "eighth": "8分",
    "16th": "16分", "32nd": "32分", "64th": "64分",
}  # fmt: skip
# dump で出す，音符に付く記号（<notations> の中の要素名 → 呼び名）
NOTATION_NAMES = {
    "staccato": "スタッカート", "accent": "アクセント", "tenuto": "テヌート", "fermata": "フェルマータ",
    "arpeggiate": "アルペジオ", "tremolo": "トレモロ", "trill-mark": "トリル",
}  # fmt: skip
HAND_NAMES = {"1": "右手", "2": "左手"}


def format_beat(position: Fraction) -> str:
    """小節の頭からの位置（4 分音符 = 1）を，「2.5」のような拍の番号（1 始まり）にする"""
    beat = position + 1
    if beat.denominator in (1, 2, 4, 8, 16, 32):
        return f"{float(beat):g}"
    whole = beat.numerator // beat.denominator
    return f"{whole}+{beat - whole}"


def describe_note(notes: list[ElementTree.Element]) -> str:
    """同じ位置で鳴る音符（和音）を 1 つの説明にする"""
    first = notes[0]
    parts: list[str] = []
    if first.find("rest") is not None:
        parts.append("休符")
    else:
        names = [pitch_name(note) or "?" for note in notes]
        parts.append(names[0] if len(names) == 1 else "[" + " ".join(names) + "]")
    if first.find("grace") is not None:
        parts.append("装飾音")
    type_text = text_of(first, "type")
    length = NOTE_TYPE_NAMES.get(type_text or "", type_text or "長さ不明")
    length = "付点" * len(first.findall("dot")) + length
    actual = text_of(first, "time-modification/actual-notes")
    if actual:
        length += f"（{actual}連符）"
    parts.append(length)
    # タイは和音の音ごとに違うことがあるので，付いている音の名前を添える
    for tie_type, label in (("stop", "前からタイ"), ("start", "次へタイ")):
        tied = [pitch_name(note) or "?" for note in notes if note.find(f"tie[@type='{tie_type}']") is not None]
        if tied and len(tied) == len(notes):
            parts.append(label)
        elif tied:
            parts.append(f"{label}（{' '.join(tied)} だけ）")
    marks: list[str] = []
    for note in notes:
        for element in note.iterfind("notations//*"):
            if element.tag in NOTATION_NAMES and NOTATION_NAMES[element.tag] not in marks:
                marks.append(NOTATION_NAMES[element.tag])
            elif element.tag == "glissando":
                mark = "グリッサンドの" + ("始まり" if element.get("type") == "start" else "終わり")
                if mark not in marks:
                    marks.append(mark)
            elif element.tag == "other-notation" and (element.text or "").startswith("gliss-end:"):
                # 宙で終わるグリッサンドの行き先（このプロジェクトで決めた書き方）
                marks.append(f"（行き先の音符は無く，{(element.text or '').split(':', 1)[1]} まで）")
    return " ".join(parts + marks)


def describe_harmony(harmony: ElementTree.Element) -> str:
    alters = {"-1": "b", "1": "#"}
    name = (text_of(harmony, "root/root-step") or "?") + alters.get(text_of(harmony, "root/root-alter") or "", "")
    kind = harmony.find("kind")
    kind_text = "" if kind is None else kind.get("text", kind.text or "")
    # コード無しの根音は仮のものなので，text の有無によらず出さない
    if kind_text == "N.C." or text_of(harmony, "kind") == "none":
        return "N.C."
    bass = text_of(harmony, "bass/bass-step")
    if bass:
        return f"{name}{kind_text}/{bass}{alters.get(text_of(harmony, 'bass/bass-alter') or '', '')}"
    return f"{name}{kind_text}"


def describe_direction(direction: ElementTree.Element) -> list[str]:
    """再生や読み方に関わる指示（文字・セーニョ・コーダ・8va・テンポ）を説明にする．ペダルと強弱は出さない"""
    found: list[str] = []
    for element in direction.iterfind("direction-type/*"):
        if element.tag == "words" and element.text and element.text.strip():
            found.append(f"文字「{element.text.strip()}」")
        elif element.tag == "segno":
            found.append("セーニョ")
        elif element.tag == "coda":
            found.append("コーダの印")
        elif element.tag == "octave-shift":
            up, down = ("15ma", "15mb") if element.get("size") == "15" else ("8va", "8vb")
            kind = {"down": f"{up} の始まり", "up": f"{down} の始まり", "stop": f"{up}・{down} の終わり"}
            found.append(kind.get(element.get("type", ""), "オクターブ記号") + f"（譜表 {text_of(direction, 'staff') or '1'}）")
        elif element.tag == "metronome":
            tempo = text_of(element, "per-minute")
            unit = text_of(element, "beat-unit") or "quarter"
            dots = len(element.findall("beat-unit-dot"))
            # 4 分音符のテンポは数字だけを出す．ほかの単位は，同じ数字でも速さが違うので単位を添える
            if tempo is not None and (unit != "quarter" or dots):
                tempo = f"{'付点' * dots}{NOTE_TYPE_NAMES.get(unit, unit)}音符 = {tempo}"
            found.append(f"テンポ {tempo}")
    return found


def dump(path: Path, first: int | None, last: int | None) -> int:
    root = ElementTree.fromstring(read_musicxml(path))
    for part in root.findall("part"):
        if len(root.findall("part")) > 1:
            print(f"=== パート {part.attrib['id']} ===")
        divisions = Fraction(1)
        for index, measure in enumerate(part.findall("measure")):
            # divisions は前の小節から引き継ぐので，出さない小節でも読む
            lines: list[str] = []
            cursor = Fraction(0)
            onset = Fraction(0)
            # (譜表, 声部) → [(位置, 和音の音符)]
            voices: dict[tuple[str, str], list[tuple[Fraction, list[ElementTree.Element]]]] = {}
            harmonies: list[str] = []
            marks: list[str] = []
            for element in measure:
                if element.tag == "attributes":
                    divisions = Fraction(text_of(element, "divisions") or str(divisions))
                    if element.find("key") is not None:
                        marks.append(f"調号 {text_of(element, 'key/fifths')}（♯ が正，♭ が負）")
                    if element.find("time") is not None:
                        marks.append(f"拍子 {text_of(element, 'time/beats')}/{text_of(element, 'time/beat-type')}")
                    for clef in element.findall("clef"):
                        marks.append(f"音部記号 {text_of(clef, 'sign')}（譜表 {clef.get('number', '1')}，{format_beat(cursor)} 拍）")
                elif element.tag in ("backup", "forward"):
                    amount = Fraction(text_of(element, "duration") or "0") / divisions
                    cursor += amount if element.tag == "forward" else -amount
                elif element.tag == "harmony":
                    harmonies.append(f"{format_beat(cursor)} 拍 {describe_harmony(element)}")
                elif element.tag == "direction":
                    marks.extend(f"{text}（{format_beat(cursor)} 拍）" for text in describe_direction(element))
                elif element.tag == "barline":
                    repeat = element.find("repeat")
                    if repeat is not None:
                        marks.append("繰り返しの" + ("始まり" if repeat.get("direction") == "forward" else "終わり（戻る）"))
                    ending = element.find("ending")
                    if ending is not None:
                        marks.append(f"{ending.get('number')} 番かっこの {ending.get('type')}")
                elif element.tag == "note":
                    key = (text_of(element, "staff") or "1", text_of(element, "voice") or "1")
                    if element.find("chord") is not None and voices.get(key):
                        voices[key][-1][1].append(element)
                        continue
                    if element.find("grace") is not None:
                        voices.setdefault(key, []).append((cursor, [element]))
                        continue
                    onset = cursor
                    cursor += Fraction(text_of(element, "duration") or "0") / divisions
                    voices.setdefault(key, []).append((onset, [element]))
            number = index + 1
            if (first is not None and number < first) or (last is not None and number > last):
                continue
            print(f"小節 {number}（添字 {index}，印刷 {measure.get('number', '?')}）")
            if marks:
                lines.append("記号: " + "，".join(marks))
            if harmonies:
                lines.append("コード: " + " / ".join(harmonies))
            for (staff, voice), chords in sorted(voices.items()):
                body = " | ".join(f"{format_beat(position)} 拍 {describe_note(notes)}" for position, notes in chords)
                lines.append(f"{HAND_NAMES.get(staff, '譜表 ' + staff)}（声部 {voice}）: {body}")
            for line in lines:
                print(f"  {line}")
    return 0


def check(path: Path) -> int:
    root = ElementTree.fromstring(read_musicxml(path))
    problems: list[str] = []
    notes_info: list[str] = []
    part_names = {
        score_part.attrib["id"]: text_of(score_part, "part-name") or ""
        for score_part in root.findall("part-list/score-part")
    }

    for part in root.findall("part"):
        part_id = part.attrib["id"]
        label = f"[{part_names.get(part_id) or part_id}]"
        divisions = Fraction(1)
        nominal: Fraction | None = None  # 拍子どおりの小節の長さ（4 分音符 = 1）
        staves = 1
        counts = {
            key: 0
            for key in ("harmony", "grace", "tremolo", "glissando", "octave-shift", "tuplet", "tempo")
        }
        structure: list[str] = []
        meters: list[str] = []
        # タイの始まり・終わりを，(音の高さ, 曲頭からの位置) で突き合わせるための表．
        # 声部や書かれた順では見ない（声部の番号は小節ごとに変わりうるし，書かれた順は時間の順ではない）
        tie_starts: dict[tuple[str, Fraction], str] = {}  # 始まりの音が鳴り終わる位置 → 場所
        tie_stops: dict[tuple[str, Fraction], str] = {}  # 終わりの音が鳴り始める位置 → 場所
        measure_start = Fraction(0)
        measures = part.findall("measure")

        for index, measure in enumerate(measures):
            number = measure.attrib.get("number", "?")
            where = f"{label} 添字{index}（印刷{number}）"
            cursor = Fraction(0)
            chord_onset = Fraction(0)
            length = Fraction(0)
            voice_totals: dict[tuple[str, str], Fraction] = {}
            chord_tremolo: list[bool] = []

            def close_chord() -> None:
                # 和音は，全部の音にトレモロの記号が無いと残りの音が打ち直されない
                if len(chord_tremolo) > 1 and any(chord_tremolo) and not all(chord_tremolo):
                    problems.append(f"{where}: 和音の一部の音にだけ tremolo が付いている")
                chord_tremolo.clear()

            for child in measure:
                if child.tag == "attributes":
                    if (value := text_of(child, "divisions")) is not None:
                        divisions = Fraction(value)
                    if (value := text_of(child, "staves")) is not None:
                        staves = int(value)
                    time = child.find("time")
                    if time is not None:
                        beats, beat_type = text_of(time, "beats"), text_of(time, "beat-type")
                        if beats and beat_type:
                            nominal = Fraction(int(beats) * 4, int(beat_type))
                            meters.append(f"{beats}/{beat_type}@印刷{number}")
                elif child.tag == "backup":
                    close_chord()
                    cursor -= Fraction(text_of(child, "duration") or "0") / divisions
                    if cursor < 0:
                        # 片方の譜表だけ短く直すと，戻る量が合わなくなり，もう片方の譜表がずれる
                        problems.append(f"{where}: backup が小節の頭より前まで戻っている")
                        cursor = Fraction(0)
                elif child.tag == "forward":
                    close_chord()
                    cursor += Fraction(text_of(child, "duration") or "0") / divisions
                elif child.tag == "harmony":
                    counts["harmony"] += 1
                    if child.find("root") is None:
                        problems.append(f"{where}: harmony に root が無い（OSMD が読まない）")
                elif child.tag == "direction":
                    if child.find(".//octave-shift") is not None:
                        counts["octave-shift"] += 1
                    sound = child.find("sound")
                    if child.find(".//metronome") is not None or (
                        sound is not None and "tempo" in sound.attrib
                    ):
                        counts["tempo"] += 1
                    for mark in ("segno", "coda"):
                        if child.find(f".//{mark}") is not None:
                            structure.append(f"{mark}@印刷{number}")
                    if sound is not None:
                        for jump in ("dacapo", "dalsegno", "tocoda", "fine"):
                            if jump in sound.attrib:
                                structure.append(f"{jump}@印刷{number}")
                elif child.tag == "barline":
                    repeat = child.find("repeat")
                    if repeat is not None:
                        structure.append(f"repeat-{repeat.attrib.get('direction')}@印刷{number}")
                    ending = child.find("ending")
                    if ending is not None:
                        structure.append(
                            f"ending{ending.attrib.get('number')}-{ending.attrib.get('type')}@印刷{number}"
                        )
                elif child.tag == "note":
                    is_chord = child.find("chord") is not None
                    if not is_chord:
                        close_chord()
                    if child.find("grace") is not None:
                        counts["grace"] += 1
                        continue
                    has_tremolo = child.find("notations/ornaments/tremolo") is not None
                    chord_tremolo.append(has_tremolo)
                    counts["tremolo"] += int(has_tremolo)
                    counts["glissando"] += len(child.findall("notations/glissando")) + len(
                        child.findall("notations/slide")
                    )
                    counts["tuplet"] += int(child.find("time-modification") is not None)
                    duration = Fraction(text_of(child, "duration") or "0") / divisions
                    staff = text_of(child, "staff") or "1"
                    voice_name = text_of(child, "voice") or "1"
                    name = pitch_name(child)
                    # 同じ向きの印が 2 つある音は，アプリ（OSMD）がタイとして読まず，打ち直しになる
                    for path, mark in (("tie", "tie"), ("notations/tied", "tied")):
                        types = [element.attrib.get("type") for element in child.findall(path)]
                        for tie_type in ("start", "stop"):
                            if types.count(tie_type) > 1:
                                problems.append(
                                    f"{where} 譜表{staff} {name}: <{mark} type=\"{tie_type}\"> が二重に付いている"
                                )
                    if name is not None:
                        # 和音の 2 音目以降は，直前の音と同じ位置で鳴る
                        onset = measure_start + (chord_onset if is_chord else cursor)
                        tie_types = {tie.attrib.get("type") for tie in child.findall("tie")}
                        spot = f"{where} 譜表{staff} {name}"
                        if "stop" in tie_types:
                            tie_stops[(name, onset)] = spot
                        if "start" in tie_types:
                            tie_starts[(name, onset + duration)] = spot
                    if not is_chord:
                        chord_onset = cursor
                        voice = (staff, voice_name)
                        voice_totals[voice] = voice_totals.get(voice, Fraction(0)) + duration
                        cursor += duration
                length = max(length, cursor)
            close_chord()
            measure_start += length

            if nominal is None:
                problems.append(f"{where}: 拍子が指定される前の小節")
                continue
            is_pickup = index == 0 or measure.attrib.get("implicit") == "yes"
            if length != nominal:
                message = f"{where}: 長さ {float(length):g} 拍（拍子どおりなら {float(nominal):g} 拍）"
                if is_pickup and length < nominal:
                    notes_info.append(f"{message}．弱起または分けた小節なら問題ない")
                else:
                    problems.append(message)
            for (staff, voice), total in sorted(voice_totals.items()):
                if total > nominal:
                    problems.append(
                        f"{where}: 譜表{staff} 声部{voice} の音の合計が {float(total):g} 拍で小節より長い"
                    )
            used_staves = {staff for staff, _ in voice_totals}
            for staff in range(1, staves + 1):
                if str(staff) not in used_staves:
                    notes_info.append(f"{where}: 譜表{staff} に音符も休符も無い（片手が抜けていないか確かめる）")

        for key, spot in sorted(tie_starts.items(), key=lambda item: item[0][1]):
            if key not in tie_stops:
                problems.append(f"{spot}: タイの続き（同じ高さで，直後に鳴る音の tie stop）が無い")
        for key, spot in sorted(tie_stops.items(), key=lambda item: item[0][1]):
            if key not in tie_starts:
                problems.append(f"{spot}: タイの始まり（同じ高さで，直前まで鳴る音の tie start）が無い")

        print(f"{label} 小節 {len(measures)}，譜表 {staves}")
        print(f"  拍子: {', '.join(meters) or 'なし'}")
        print(f"  構造: {', '.join(structure) or 'なし（繰り返し・かっこ・D.S. 等が無い）'}")
        print("  数: " + "，".join(f"{key} {value}" for key, value in counts.items()))
        if counts["tempo"] == 0:
            notes_info.append(f"{label} テンポの指定が無い（アプリは ♩= 120 で再生する）")
        if staves != 2:
            notes_info.append(f"{label} 譜表が {staves} 段（ピアノは 2 段のはず）")

    if len(root.findall("part")) != 1:
        notes_info.append(
            f"パートが {len(root.findall('part'))} つある（アプリの右手・左手は，ピアノ 1 パートの上の段・下の段）"
        )
    for line in notes_info:
        print(f"確認: {line}")
    for line in problems:
        print(f"問題: {line}")
    print(f"問題 {len(problems)} 件，確認 {len(notes_info)} 件")
    return 1 if problems else 0


def main() -> int:
    arguments = sys.argv[1:]
    if len(arguments) == 3 and arguments[0] == "unpack":
        unpack(Path(arguments[1]), Path(arguments[2]))
        return 0
    if len(arguments) == 3 and arguments[0] == "pack":
        pack(Path(arguments[1]), Path(arguments[2]))
        return 0
    if len(arguments) == 3 and arguments[0] == "beam":
        beam(Path(arguments[1]), Path(arguments[2]))
        return 0
    if len(arguments) == 2 and arguments[0] == "gaps":
        return list_gaps(Path(arguments[1]))
    if len(arguments) == 3 and arguments[0] == "rests":
        fill_rests(Path(arguments[1]), Path(arguments[2]))
        return 0
    if len(arguments) == 2 and arguments[0] == "check":
        return check(Path(arguments[1]))
    if len(arguments) in (2, 4) and arguments[0] == "dump":
        if len(arguments) == 2:
            return dump(Path(arguments[1]), None, None)
        return dump(Path(arguments[1]), int(arguments[2]), int(arguments[3]))
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
