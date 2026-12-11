"""テスト用の小さな MusicXML（src/test-fixtures/）を生成する．

確かめたい点ごとに 1 ファイルとする（.claude/rules/testing.md「テスト用のデータ」）．
すべて自作の音型で，市販の楽譜は使わない．

- basic-two-hands.musicxml / .mxl: 2 段譜・4/4・4 小節・両手に音・テンポ記号あり（.mxl は同じ内容の圧縮形式）
- repeat-with-volta.musicxml: リピート記号と 1 番かっこ・2 番かっこ
- pickup.musicxml: 弱起（3/4 で 1 拍だけの最初の小節）
- ties.musicxml: タイ（小節内・小節をまたぐもの・和音の一部・2 つの小節線をまたぐもの）
- time-and-tempo-change.musicxml: 拍子の変化（4/4 → 3/4 → 6/8）と途中のテンポの変化（小節の途中を含む）
- no-tempo.musicxml: テンポ記号なし
- single-staff.musicxml: 譜表 1 段だけ
- rests-and-chords.musicxml: 片方の手が休符だけの小節・両手とも休符の小節・和音
- da-capo-al-fine.musicxml: D.C. al Fine（調査用）
- dal-segno-al-coda.musicxml: D.S. al Coda（調査用）
- long-score.musicxml: 同じ音型を繰り返す長い楽譜（自動スクロール・描画の重さの確認用）
- chords.musicxml: コード名（<harmony>）付き．コードの無い最初の小節・小節の頭のコード・小節の途中（3 拍目）のコード・
  分数コード・同じコードが 2 小節続く所・マイナー・セブンス・N.C.（右手に音の無い位置に置いたもの）
- chords-repeat.musicxml: コード名付きで，リピート記号を含むもの（繰り返しで同じコードを 2 度通る・小節の途中のコードが次の小節に続く）

外部のライブラリを使わず，MusicXML の文字列を直接書き出す．
実行: python3 scripts/generate-test-musicxml.py
"""

import zipfile
from pathlib import Path
from xml.dom import minidom

FIXTURE_DIR = Path(__file__).resolve().parent.parent / "src" / "test-fixtures"

# 4 分音符 1 つの divisions（16 分音符 = 1）
DIVISIONS = 4
# 右手（上の段）と左手（下の段）の声部番号（MuseScore の書き出しに合わせる）
RIGHT_VOICE = 1
LEFT_VOICE = 5

# divisions → (音符の種類, 付点の数)
NOTE_TYPES = {
    16: ("whole", 0),
    12: ("half", 1),
    8: ("half", 0),
    6: ("quarter", 1),
    4: ("quarter", 0),
    3: ("eighth", 1),
    2: ("eighth", 0),
    1: ("16th", 0),
}


def pitch_xml(pitch: str) -> str:
    """「C4」「F#3」「Bb2」のような音名を <pitch> にする."""
    step = pitch[0]
    rest = pitch[1:]
    alter = 0
    if rest.startswith("#"):
        alter, rest = 1, rest[1:]
    elif rest.startswith("b"):
        alter, rest = -1, rest[1:]
    alter_xml = f"<alter>{alter}</alter>" if alter != 0 else ""
    return f"<pitch><step>{step}</step>{alter_xml}<octave>{rest}</octave></pitch>"


def tempo_direction(bpm: int, staff: int = 1, beat_unit: str = "quarter", dotted: bool = False,
                    per_minute: int | None = None) -> str:
    """テンポ記号．bpm は 4 分音符の数（<sound tempo>），per_minute は記号に書く数."""
    dot = "<beat-unit-dot/>" if dotted else ""
    shown = per_minute if per_minute is not None else bpm
    return (
        '<direction placement="above"><direction-type><metronome>'
        f"<beat-unit>{beat_unit}</beat-unit>{dot}<per-minute>{shown}</per-minute>"
        f"</metronome></direction-type><staff>{staff}</staff><sound tempo=\"{bpm}\"/></direction>"
    )


def words_direction(text: str, sound_attrs: str, placement: str = "above") -> str:
    """文字の指示（Fine，D.C. 等）と，再生用の <sound>."""
    return (
        f'<direction placement="{placement}"><direction-type><words>{text}</words></direction-type>'
        f"<staff>1</staff><sound {sound_attrs}/></direction>"
    )


def symbol_direction(symbol: str, sound_attrs: str) -> str:
    """記号の指示（セーニョ・コーダ）と，再生用の <sound>."""
    return (
        f'<direction placement="above"><direction-type><{symbol}/></direction-type>'
        f"<staff>1</staff><sound {sound_attrs}/></direction>"
    )


def notes_xml(items: list[str], voice: int, staff: int, measure_divisions: int) -> tuple[str, int]:
    """音符の並びを XML にする．戻り値は (XML, 進んだ divisions).

    items の書き方:
    - "C4/4": 音名/長さ（divisions）．"C4+E4+G4/8" は和音
    - 音名の前の "~" はタイの終わり，後ろの "~" はタイの始まり（"~C4~/16" は両方）
    - "R/4": 休符．"R/16!" は小節全体の休符
    - "@<xml>": その位置に置く <direction> 等をそのまま出す
    """
    parts: list[str] = []
    elapsed = 0
    for item in items:
        if item.startswith("@"):
            parts.append(item[1:])
            continue
        body, duration_text = item.rsplit("/", 1)
        is_measure_rest = duration_text.endswith("!")
        duration = int(duration_text.rstrip("!"))
        if body == "R":
            if is_measure_rest:
                parts.append(
                    f'<note><rest measure="yes"/><duration>{measure_divisions}</duration>'
                    f"<voice>{voice}</voice><staff>{staff}</staff></note>"
                )
            else:
                note_type, dots = NOTE_TYPES[duration]
                parts.append(
                    f"<note><rest/><duration>{duration}</duration><voice>{voice}</voice>"
                    f"<type>{note_type}</type>{'<dot/>' * dots}<staff>{staff}</staff></note>"
                )
            elapsed += duration
            continue
        note_type, dots = NOTE_TYPES[duration]
        for index, pitch_spec in enumerate(body.split("+")):
            tie_stop = pitch_spec.startswith("~")
            tie_start = pitch_spec.endswith("~")
            pitch = pitch_spec.strip("~")
            chord = "<chord/>" if index > 0 else ""
            ties = ""
            tied = ""
            if tie_stop:
                ties += '<tie type="stop"/>'
                tied += '<tied type="stop"/>'
            if tie_start:
                ties += '<tie type="start"/>'
                tied += '<tied type="start"/>'
            notations = f"<notations>{tied}</notations>" if tied else ""
            parts.append(
                f"<note>{chord}{pitch_xml(pitch)}<duration>{duration}</duration>{ties}"
                f"<voice>{voice}</voice><type>{note_type}</type>{'<dot/>' * dots}"
                f"<staff>{staff}</staff>{notations}</note>"
            )
        elapsed += duration
    return "".join(parts), elapsed


def attributes_xml(time: tuple[int, int] | None, staves: int, is_first: bool) -> str:
    """<attributes>．最初の小節では divisions・調・譜表・音部記号も書く."""
    parts = []
    if is_first:
        parts.append(f"<divisions>{DIVISIONS}</divisions><key><fifths>0</fifths></key>")
    if time is not None:
        parts.append(f"<time><beats>{time[0]}</beats><beat-type>{time[1]}</beat-type></time>")
    if is_first:
        if staves == 2:
            parts.append(
                "<staves>2</staves>"
                '<clef number="1"><sign>G</sign><line>2</line></clef>'
                '<clef number="2"><sign>F</sign><line>4</line></clef>'
            )
        else:
            parts.append("<clef><sign>G</sign><line>2</line></clef>")
    if not parts:
        return ""
    return f"<attributes>{''.join(parts)}</attributes>"


def measure_xml(measure: dict, number: str, staves: int, is_first: bool,
                measure_divisions: int) -> str:
    """小節 1 つ.

    measure の項目:
    - right / left: 右手・左手の音符の並び（notes_xml の書き方）
    - time: 拍子（変わるときだけ）
    - before: 小節の頭に置く <direction> の並び
    - after: 小節の終わりに置く <direction> の並び
    - left_barline / right_barline: <barline> の XML
    - implicit: 弱起等で小節番号を数えない小節か
    """
    implicit = ' implicit="yes"' if measure.get("implicit") else ""
    parts = [f'<measure number="{number}"{implicit}>']
    if "left_barline" in measure:
        parts.append(measure["left_barline"])
    parts.append(attributes_xml(measure.get("time"), staves, is_first))
    parts.extend(measure.get("before", []))
    right, right_elapsed = notes_xml(measure["right"], RIGHT_VOICE, 1, measure_divisions)
    parts.append(right)
    if staves == 2:
        parts.append(f"<backup><duration>{right_elapsed}</duration></backup>")
        left, left_elapsed = notes_xml(measure["left"], LEFT_VOICE, 2, measure_divisions)
        if left_elapsed != right_elapsed:
            raise ValueError(f"小節 {number} の右手と左手の長さが違います")
        parts.append(left)
    parts.extend(measure.get("after", []))
    if "right_barline" in measure:
        parts.append(measure["right_barline"])
    parts.append("</measure>")
    return "".join(parts)


def pretty(xml_text: str) -> str:
    """人が読んで中身を確かめられるよう，字下げして 1 要素 1 行にする."""
    document = minidom.parseString(xml_text)
    lines = document.toprettyxml(indent="  ", encoding="UTF-8").decode("utf-8").splitlines()
    return "\n".join(line for line in lines if line.strip()) + "\n"


def score_xml(title: str, measures: list[dict], staves: int = 2) -> str:
    """1 曲分の MusicXML（パートはピアノ 1 つ）."""
    body = []
    time = (4, 4)
    number = 0 if measures[0].get("implicit") else 1
    for index, measure in enumerate(measures):
        time = measure.get("time", time)
        measure_divisions = DIVISIONS * 4 * time[0] // time[1]
        if measure.get("implicit") and index == 0:
            label = "0"
        else:
            label = str(number)
        body.append(measure_xml(measure, label, staves, index == 0, measure_divisions))
        number += 1
    measures_text = "\n".join(body)
    return pretty(
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n'
        '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" '
        '"http://www.musicxml.org/dtds/partwise.dtd">\n'
        '<score-partwise version="4.0">\n'
        f"<work><work-title>{title}</work-title></work>\n"
        '<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>\n'
        f'<part id="P1">\n{measures_text}\n</part>\n'
        "</score-partwise>\n"
    )


def harmony(root: str, kind: str, bass: str | None = None) -> str:
    """コード名（<harmony>）．root・bass は「C」「F#」「Bb」のような音名，kind は MusicXML の <kind> の値.

    音符の並びの "@" に入れて，次の音符と同じ位置に置く（OSMD は <offset> を読まないため，位置は置いた場所で決める）.
    """

    def step_xml(prefix: str, name: str) -> str:
        alter = {"#": 1, "b": -1}.get(name[1:], 0)
        alter_xml = f"<{prefix}-alter>{alter}</{prefix}-alter>" if alter != 0 else ""
        return f"<{prefix}-step>{name[0]}</{prefix}-step>{alter_xml}"

    bass_xml = f"<bass>{step_xml('bass', bass)}</bass>" if bass is not None else ""
    return f"<harmony><root>{step_xml('root', root)}</root><kind>{kind}</kind>{bass_xml}</harmony>"


# N.C.（コードなし）．MuseScore の書き出しと同じく，<root> を置き kind を none にする（OSMD は <root> の無い <harmony> を読まない）
NO_CHORD = '<harmony><root><root-step text="">C</root-step></root><kind text="N.C.">none</kind></harmony>'

FORWARD_REPEAT = '<barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>'
FINAL_BARLINE = '<barline location="right"><bar-style>light-heavy</bar-style></barline>'
DOUBLE_BARLINE = '<barline location="right"><bar-style>light-light</bar-style></barline>'


def basic_two_hands() -> str:
    return score_xml("Basic Two Hands", [
        {"time": (4, 4), "before": [tempo_direction(100)],
         "right": ["C4/4", "D4/4", "E4/4", "F4/4"], "left": ["C3/8", "G3/8"]},
        {"right": ["G4/8", "E4/8"], "left": ["E3/8", "C3/8"]},
        {"right": ["F4/4", "A4/4", "G4/4", "F4/4"], "left": ["F3/16"]},
        {"right": ["C4/16"], "left": ["C3/16"], "right_barline": FINAL_BARLINE},
    ])


def repeat_with_volta() -> str:
    return score_xml("Repeat With Volta", [
        {"time": (4, 4), "before": [tempo_direction(120)], "right": ["C4/16"], "left": ["C3/16"]},
        {"left_barline": FORWARD_REPEAT, "right": ["D4/8", "E4/8"], "left": ["G2/16"]},
        {"right": ["F4/16"], "left": ["F2/16"]},
        {"left_barline": '<barline location="left"><ending number="1" type="start">1.</ending></barline>',
         "right": ["G4/16"], "left": ["G2/16"],
         "right_barline": '<barline location="right"><bar-style>light-heavy</bar-style>'
                          '<ending number="1" type="stop"/><repeat direction="backward"/></barline>'},
        {"left_barline": '<barline location="left"><ending number="2" type="start">2.</ending></barline>',
         "right": ["C5/16"], "left": ["C3/16"],
         "right_barline": '<barline location="right"><ending number="2" type="discontinue"/></barline>'},
        {"right": ["C4/16"], "left": ["C3/16"], "right_barline": FINAL_BARLINE},
    ])


def pickup() -> str:
    return score_xml("Pickup", [
        {"implicit": True, "time": (3, 4), "before": [tempo_direction(90)],
         "right": ["G4/4"], "left": ["R/4"]},
        {"right": ["C5/12"], "left": ["C3/12"]},
        {"right": ["E5/4", "D5/4", "C5/4"], "left": ["G2/12"]},
        {"right": ["C5/12"], "left": ["C3/12"], "right_barline": FINAL_BARLINE},
    ])


def ties() -> str:
    return score_xml("Ties", [
        {"time": (4, 4), "before": [tempo_direction(80)],
         "right": ["C4~/8", "~C4/4", "E4/4"], "left": ["C3~/16"]},
        {"right": ["E4+G4~/16"], "left": ["~C3/8", "G2/8"]},
        {"right": ["~G4+C5/8", "D5/8"], "left": ["C3~/16"]},
        {"right": ["C4/16"], "left": ["~C3/16"], "right_barline": FINAL_BARLINE},
    ])


def time_and_tempo_change() -> str:
    return score_xml("Time And Tempo Change", [
        {"time": (4, 4), "before": [tempo_direction(120)],
         "right": ["C4/4", "D4/4", "E4/4", "F4/4"], "left": ["C3/16"]},
        {"right": ["G4/8", "@" + tempo_direction(100), "A4/8"], "left": ["C3/16"]},
        {"time": (3, 4), "before": [tempo_direction(80)], "right": ["B4/12"], "left": ["G2/12"]},
        {"time": (6, 8), "right": ["C5/6", "G4/6"], "left": ["C3/12"]},
        {"before": [tempo_direction(60, beat_unit="quarter", dotted=True, per_minute=40)],
         "right": ["C5/12"], "left": ["C3/12"], "right_barline": FINAL_BARLINE},
    ])


def no_tempo() -> str:
    return score_xml("No Tempo", [
        {"time": (4, 4), "right": ["C4/8", "D4/8"], "left": ["C3/16"]},
        {"right": ["E4/16"], "left": ["G2/16"], "right_barline": FINAL_BARLINE},
    ])


def single_staff() -> str:
    return score_xml("Single Staff", [
        {"time": (4, 4), "before": [tempo_direction(100)], "right": ["E4/4", "E4/4", "F4/4", "G4/4"]},
        {"right": ["G4/4", "F4/4", "E4/4", "D4/4"], "right_barline": FINAL_BARLINE},
    ], staves=1)


def rests_and_chords() -> str:
    return score_xml("Rests And Chords", [
        {"time": (4, 4), "before": [tempo_direction(100)],
         "right": ["C4+E4+G4/8", "R/8"], "left": ["R/16!"]},
        {"right": ["R/16!"], "left": ["C3+G3/8", "R/8"]},
        {"right": ["R/16!"], "left": ["R/16!"]},
        {"right": ["E4/4", "G4/4", "C5/8"], "left": ["C3+G3/16"], "right_barline": FINAL_BARLINE},
    ])


def da_capo_al_fine() -> str:
    return score_xml("Da Capo Al Fine", [
        {"time": (4, 4), "before": [tempo_direction(100)], "right": ["C4/16"], "left": ["C3/16"]},
        {"right": ["D4/16"], "left": ["G2/16"],
         "after": [words_direction("Fine", 'fine="yes"')], "right_barline": DOUBLE_BARLINE},
        {"right": ["E4/16"], "left": ["C3/16"]},
        {"right": ["F4/16"], "left": ["F2/16"],
         "after": [words_direction("D.C. al Fine", 'dacapo="yes"')], "right_barline": FINAL_BARLINE},
    ])


def dal_segno_al_coda() -> str:
    return score_xml("Dal Segno Al Coda", [
        {"time": (4, 4), "before": [tempo_direction(100)], "right": ["C4/16"], "left": ["C3/16"]},
        {"before": [symbol_direction("segno", 'segno="segno"')], "right": ["D4/16"], "left": ["G2/16"]},
        {"right": ["E4/16"], "left": ["C3/16"],
         "after": [words_direction("To Coda", 'tocoda="coda"')]},
        {"right": ["F4/16"], "left": ["F2/16"]},
        {"right": ["G4/16"], "left": ["G2/16"],
         "after": [words_direction("D.S. al Coda", 'dalsegno="segno"')], "right_barline": DOUBLE_BARLINE},
        {"before": [symbol_direction("coda", 'coda="coda"')], "right": ["C5/16"], "left": ["C3/16"],
         "right_barline": FINAL_BARLINE},
    ])


LONG_SCORE_MEASURES = 120


def long_score() -> str:
    pattern = ["C4/2", "E4/2", "G4/2", "C5/2", "G4/2", "E4/2", "C4/2", "E4/2"]
    measures: list[dict] = []
    for index in range(LONG_SCORE_MEASURES):
        measure: dict = {"right": pattern, "left": ["C3/8", "G2/8"]}
        if index == 0:
            measure["time"] = (4, 4)
            measure["before"] = [tempo_direction(120)]
        if index == LONG_SCORE_MEASURES - 1:
            measure["right_barline"] = FINAL_BARLINE
        measures.append(measure)
    return score_xml("Long Score", measures)


def chords() -> str:
    return score_xml("Chords", [
        {"time": (4, 4), "before": [tempo_direction(100)],
         "right": ["C4/4", "D4/4", "E4/4", "F4/4"], "left": ["C3/8", "G3/8"]},
        {"right": ["@" + harmony("E", "minor"), "G4/8", "@" + harmony("C", "major"), "E4/8"],
         "left": ["E3/8", "C3/8"]},
        {"right": ["@" + harmony("D", "major", bass="F#"), "F#4/4", "A4/4", "D5/8"], "left": ["F#2/16"]},
        {"right": ["@" + harmony("A", "minor-seventh"), "C5/8", "E5/8"], "left": ["A2/16"]},
        {"right": ["G4/8", "E4/8"], "left": ["A2/8", "E3/8"]},
        {"right": ["@" + harmony("B", "dominant"), "D#5/16"], "left": ["B2/8", "@" + NO_CHORD, "B2/8"],
         "right_barline": FINAL_BARLINE},
    ])


def chords_repeat() -> str:
    return score_xml("Chords Repeat", [
        {"time": (4, 4), "before": [tempo_direction(120)],
         "right": ["@" + harmony("C", "major"), "E4/16"], "left": ["C3/16"]},
        {"left_barline": FORWARD_REPEAT,
         "right": ["@" + harmony("F", "major"), "A4/8", "@" + harmony("G", "major"), "B4/8"],
         "left": ["F2/8", "G2/8"]},
        {"right": ["D5/16"], "left": ["G2/16"],
         "right_barline": '<barline location="right"><bar-style>light-heavy</bar-style>'
                          '<repeat direction="backward"/></barline>'},
        {"right": ["@" + harmony("A", "minor"), "C5/16"], "left": ["A2/16"],
         "right_barline": FINAL_BARLINE},
    ])


MXL_CONTAINER = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    "<container><rootfiles>"
    '<rootfile full-path="score.musicxml" media-type="application/vnd.recordare.musicxml+xml"/>'
    "</rootfiles></container>\n"
)


def write_mxl(path: Path, musicxml: str) -> None:
    """圧縮形式（.mxl）で書き出す．mimetype は先頭に無圧縮で置く（MusicXML の仕様）."""
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr(zipfile.ZipInfo("mimetype"), "application/vnd.recordare.musicxml",
                         compress_type=zipfile.ZIP_STORED)
        archive.writestr("META-INF/container.xml", MXL_CONTAINER, compress_type=zipfile.ZIP_DEFLATED)
        archive.writestr("score.musicxml", musicxml, compress_type=zipfile.ZIP_DEFLATED)


def main() -> None:
    FIXTURE_DIR.mkdir(parents=True, exist_ok=True)
    fixtures = {
        "basic-two-hands.musicxml": basic_two_hands(),
        "repeat-with-volta.musicxml": repeat_with_volta(),
        "pickup.musicxml": pickup(),
        "ties.musicxml": ties(),
        "time-and-tempo-change.musicxml": time_and_tempo_change(),
        "no-tempo.musicxml": no_tempo(),
        "single-staff.musicxml": single_staff(),
        "rests-and-chords.musicxml": rests_and_chords(),
        "da-capo-al-fine.musicxml": da_capo_al_fine(),
        "dal-segno-al-coda.musicxml": dal_segno_al_coda(),
        "long-score.musicxml": long_score(),
        "chords.musicxml": chords(),
        "chords-repeat.musicxml": chords_repeat(),
    }
    for name, content in fixtures.items():
        (FIXTURE_DIR / name).write_text(content, encoding="utf-8")
        print(f"wrote {FIXTURE_DIR / name}")
    mxl_path = FIXTURE_DIR / "basic-two-hands.mxl"
    write_mxl(mxl_path, fixtures["basic-two-hands.musicxml"])
    print(f"wrote {mxl_path}")


if __name__ == "__main__":
    main()
