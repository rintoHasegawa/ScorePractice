#!/usr/bin/env python3
"""変換した MusicXML を扱う道具（.mxl の展開・圧縮と，機械的な検査）．

使い方:
  python3 scripts/omr/musicxml-tool.py unpack <入力.mxl> <出力.musicxml>
  python3 scripts/omr/musicxml-tool.py pack <入力.musicxml> <出力.mxl>
  python3 scripts/omr/musicxml-tool.py check <入力.musicxml または .mxl>

check は，楽譜の画像を見なくても分かる誤りを探す（小節の長さ，タイの対応，和音のトレモロ等）．
見つけた問題は「問題:」の行に出し，1 つでもあれば終了コード 1 で終わる．
8va のずれや抜けた音のように，長さが合っていても起きる誤りは見つけられない
（.claude/skills/convert-score/reference.md の確認項目を画像と見比べて確かめる）．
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


def pitch_name(note: ElementTree.Element) -> str | None:
    """音の高さを「C#4」のような名前で返す（休符は None）"""
    pitch = note.find("pitch")
    if pitch is None:
        return None
    alter = {"-2": "bb", "-1": "b", "1": "#", "2": "##"}.get(text_of(pitch, "alter") or "", "")
    return f"{text_of(pitch, 'step')}{alter}{text_of(pitch, 'octave')}"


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
    if len(arguments) == 2 and arguments[0] == "check":
        return check(Path(arguments[1]))
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
