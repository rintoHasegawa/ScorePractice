"""テスト用の小さな MusicXML（src/test-fixtures/）を生成する．

確かめたい点ごとに 1 ファイルとする（.claude/rules/testing.md「テスト用のデータ」）．
すべて自作の音型で，市販の楽譜は使わない．

- basic-two-hands.musicxml / .mxl: 2 段譜・4/4・4 小節・両手に音・テンポ記号あり（.mxl は同じ内容の圧縮形式）
- repeat-with-volta.musicxml: リピート記号と 1 番かっこ・2 番かっこ
- pickup.musicxml: 弱起（3/4 で 1 拍だけの最初の小節）
- ties.musicxml: タイ（小節内・小節をまたぐもの・和音の一部・2 つの小節線をまたぐもの）
- time-and-tempo-change.musicxml: 拍子の変化（4/4 → 3/4 → 6/8）と途中のテンポの変化（小節の途中を含む）
- tempo-words-and-number.musicxml: 速度標語と数字（♩=60 等）が同じ位置にあり，再生用の <sound tempo> が無いもの（曲の頭・
  繰り返しの中・拍の単位が付点 4 分音符と 2 分音符のもの）と，標語の側に数字と違う <sound tempo> があるもの
- tempo-words-only.musicxml: 曲の途中に，数字も <sound tempo> も無い速度標語（Adagio）と，その後の a tempo・Tempo I・Tempo primo があるもの
- no-tempo.musicxml: テンポ記号なし
- single-staff.musicxml: 譜表 1 段だけ
- rests-and-chords.musicxml: 片方の手が休符だけの小節・両手とも休符の小節・和音
- consecutive-rests.musicxml: 両手とも休符の小節が 3 つ続くもの（1 つの長休符にまとめずに描くことの確認用）
- consecutive-rests-multiple-rest.musicxml: 上と同じ中身で，続く休みの最初の小節に <multiple-rest> を書いたもの
- da-capo-al-fine.musicxml: D.C. al Fine（調査用）
- dal-segno-al-coda.musicxml: D.S. al Coda（調査用）
- long-score.musicxml: 同じ音型を繰り返す長い楽譜（自動スクロール・描画の重さの確認用）
- chords.musicxml: コード名（<harmony>）付き．コードの無い最初の小節・小節の頭のコード・小節の途中（3 拍目）のコード・
  分数コード・同じコードが 2 小節続く所・マイナー・セブンス・N.C.（右手に音の無い位置に置いたもの）
- chords-repeat.musicxml: コード名付きで，リピート記号を含むもの（繰り返しで同じコードを 2 度通る・小節の途中のコードが次の小節に続く）
- chords-no-chord-only.musicxml: コード名が N.C. だけのもの（コードのボタンを押せないことの確認用）
- grace-notes.musicxml: 装飾音（小節の途中・2 つ続く・小節の頭・和音の装飾音・左手・本来の音の後に付くもの）
- swing.musicxml: スウィング（8 分の 2:1．3 連符の小節・<straight/> での解除）
- tremolo.musicxml: トレモロ（片手のオクターブ・片手の 3 音・両手・タイで続くもの・2 音の間のトレモロ）
- glissando.musicxml: グリッサンド（終わりの音あり・宙で終わる下行・終わりと始まりを兼ねる音・組にならない start）
- glissando-octave-shift.musicxml: 宙で終わるグリッサンドの波線の表示（15ma の中の下行・8va の中の上行（終わりは変化記号付き）・
  記号の無い所の下行（小節の最後の音符））
- glissando-accidental.musicxml: 宙で終わるグリッサンドの直後（4 分音符の間）に，臨時記号（♯・♭・♮）の付いた音符を置く小節
- glissando-line-types.musicxml: 終わりの音があるグリッサンドの線の種類（line-type 無し・solid・wavy・
  start に無く stop が wavy・start が solid で stop が wavy）
- glissando-across-systems.musicxml: 段をまたぐ波線のグリッサンド（1 段目の最後の音から 2 段目の最初の音へ）
- triplets.musicxml: 3 連符（8 分・4 分・16 分）を含む小節（再生順の小節が重複しないことの確認用）
- melody-and-piano.musicxml: 歌（1 段）＋ピアノ（2 段）の 2 パート．メロディ（C5〜A5）・右手（C4〜B4）・左手（C3 以下）で
  音の高さと数を分け，メロディだけが鳴る位置（1 小節目）とピアノだけが鳴る位置（2 小節目）を含む
- piano-and-melody.musicxml: 上と同じ中身で，パートの並びをピアノ（2 段）→ 歌（1 段）にしたもの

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


def printed_tempo(words: str | None, per_minute: int | None, beat_unit: str = "quarter",
                  dotted: bool = False, sound_tempo: int | None = None) -> str:
    """速度標語・数字だけの <direction>．sound_tempo を渡したときだけ，再生用の <sound tempo> を付ける."""
    types = ""
    if words is not None:
        types += f"<direction-type><words>{words}</words></direction-type>"
    if per_minute is not None:
        dot = "<beat-unit-dot/>" if dotted else ""
        types += (
            f"<direction-type><metronome><beat-unit>{beat_unit}</beat-unit>{dot}"
            f"<per-minute>{per_minute}</per-minute></metronome></direction-type>"
        )
    sound = f'<sound tempo="{sound_tempo}"/>' if sound_tempo is not None else ""
    return f'<direction placement="above">{types}<staff>1</staff>{sound}</direction>'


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


def attributes_xml(time: tuple[int, int] | None, staves: int, is_first: bool,
                   multiple_rest: int | None = None) -> str:
    """<attributes>．最初の小節では divisions・調・譜表・音部記号も書く．multiple_rest は長休符にまとめる小節の数."""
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
    if multiple_rest is not None:
        parts.append(f"<measure-style><multiple-rest>{multiple_rest}</multiple-rest></measure-style>")
    if not parts:
        return ""
    return f"<attributes>{''.join(parts)}</attributes>"


def measure_xml(measure: dict, number: str, staves: int, is_first: bool,
                measure_divisions: int) -> str:
    """小節 1 つ.

    measure の項目:
    - right / left: 右手・左手の音符の並び（notes_xml の書き方）
    - time: 拍子（変わるときだけ）
    - multiple_rest: この小節から続く休みの小節の数（<multiple-rest> を書くときだけ）
    - before: 小節の頭に置く <direction> の並び
    - after: 小節の終わりに置く <direction> の並び
    - left_barline / right_barline: <barline> の XML
    - implicit: 弱起等で小節番号を数えない小節か
    """
    implicit = ' implicit="yes"' if measure.get("implicit") else ""
    parts = [f'<measure number="{number}"{implicit}>']
    if "left_barline" in measure:
        parts.append(measure["left_barline"])
    parts.append(attributes_xml(measure.get("time"), staves, is_first, measure.get("multiple_rest")))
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


def tempo_words_and_number() -> str:
    return score_xml("Tempo Words And Number", [
        {"time": (4, 4), "before": [printed_tempo("Allegro", 132)], "right": ["C4/16"], "left": ["C3/16"]},
        {"left_barline": FORWARD_REPEAT,
         "before": [printed_tempo("Adagio", None), printed_tempo(None, 60)],
         "right": ["D4/16"], "left": ["C3/16"]},
        {"before": [printed_tempo(None, 66, dotted=True), printed_tempo("Andante", None)],
         "right": ["E4/16"], "left": ["C3/16"],
         "right_barline": '<barline location="right"><repeat direction="backward"/></barline>'},
        {"right": ["F4/8", "@" + printed_tempo("Largo", 27, beat_unit="half"), "G4/8"],
         "left": ["C3/16"]},
        {"before": [printed_tempo("Presto", None, sound_tempo=170), printed_tempo(None, 160)],
         "right": ["C4/16"], "left": ["C3/16"], "right_barline": FINAL_BARLINE},
    ])


def tempo_words_only() -> str:
    return score_xml("Tempo Words Only", [
        {"time": (4, 4), "before": [tempo_direction(145)], "right": ["C4/16"], "left": ["C3/16"]},
        {"right": ["D4/8", "@" + printed_tempo("Adagio", None), "E4/8"], "left": ["C3/16"]},
        {"before": [printed_tempo("a tempo", None)], "right": ["F4/16"], "left": ["C3/16"]},
        {"before": [printed_tempo("Tempo I", None)], "right": ["G4/16"], "left": ["C3/16"]},
        {"before": [printed_tempo("Adagio", None)], "right": ["E4/16"], "left": ["C3/16"]},
        {"before": [printed_tempo("Tempo primo", None)],
         "right": ["C4/16"], "left": ["C3/16"], "right_barline": FINAL_BARLINE},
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


def consecutive_rests(title: str, multiple_rest: int | None = None) -> str:
    """両手とも休符の小節が 3 つ続く楽譜．multiple_rest を渡したときだけ，続く休みの最初の小節に <multiple-rest> を書く."""
    first_rest: dict = {"right": ["R/16!"], "left": ["R/16!"]}
    if multiple_rest is not None:
        first_rest["multiple_rest"] = multiple_rest
    return score_xml(title, [
        {"time": (4, 4), "before": [tempo_direction(100)], "right": ["C4/8", "E4/8"], "left": ["C3/16"]},
        first_rest,
        {"right": ["R/16!"], "left": ["R/16!"]},
        {"right": ["R/16!"], "left": ["R/16!"]},
        {"right": ["G4/8", "C4/8"], "left": ["C3/16"], "right_barline": FINAL_BARLINE},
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


# ---- 奏法（装飾音・スウィング・トレモロ・グリッサンド）と 3 連符の楽譜 ----
# 3 連符を書けるよう，4 分音符 1 つを 12 に分ける（16 分音符 = 3，8 分の 3 連符 = 4）．
# 音符は 1 つずつ XML の文字列として組み立て，(XML, 進む長さ) の組で並べる

TECH_DIVISIONS = 12

# divisions → (音符の種類, 付点の数)
TECH_NOTE_TYPES = {
    48: ("whole", 0),
    36: ("half", 1),
    24: ("half", 0),
    12: ("quarter", 0),
    6: ("eighth", 0),
    3: ("16th", 0),
}

# 3 連符の divisions → 音符の種類（3:2 の time-modification を付ける）
TECH_TRIPLET_TYPES = {8: "quarter", 4: "eighth", 2: "16th"}


def tech_note(pitches: str, duration: int, staff: int = 1, notations: str = "",
              first_notations: str = "") -> tuple[str, int]:
    """音符（"C5+C6" は和音）．notations は和音のすべての音に，first_notations は最初の音にだけ付ける.

    音名の後ろの "~" はタイの始まり，前の "~" はタイの終わり.
    """
    voice = RIGHT_VOICE if staff == 1 else LEFT_VOICE
    if duration in TECH_TRIPLET_TYPES:
        note_type, dots = TECH_TRIPLET_TYPES[duration], 0
        time_modification = "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>"
    else:
        note_type, dots = TECH_NOTE_TYPES[duration]
        time_modification = ""
    parts = []
    for index, pitch_spec in enumerate(pitches.split("+")):
        tie_stop = pitch_spec.startswith("~")
        tie_start = pitch_spec.endswith("~")
        pitch = pitch_spec.strip("~")
        ties = ('<tie type="stop"/>' if tie_stop else "") + ('<tie type="start"/>' if tie_start else "")
        tied = ('<tied type="stop"/>' if tie_stop else "") + ('<tied type="start"/>' if tie_start else "")
        inner = tied + notations + (first_notations if index == 0 else "")
        parts.append(
            f"<note>{'<chord/>' if index > 0 else ''}{pitch_xml(pitch)}<duration>{duration}</duration>{ties}"
            f"<voice>{voice}</voice><type>{note_type}</type>{'<dot/>' * dots}{time_modification}"
            f"<staff>{staff}</staff>{f'<notations>{inner}</notations>' if inner else ''}</note>"
        )
    return "".join(parts), duration


def tech_rest(duration: int, staff: int = 1) -> tuple[str, int]:
    """休符."""
    voice = RIGHT_VOICE if staff == 1 else LEFT_VOICE
    note_type, dots = TECH_NOTE_TYPES[duration]
    return (
        f"<note><rest/><duration>{duration}</duration><voice>{voice}</voice>"
        f"<type>{note_type}</type>{'<dot/>' * dots}<staff>{staff}</staff></note>",
        duration,
    )


def tech_grace(pitches: str, staff: int = 1, slash: bool = False) -> tuple[str, int]:
    """前打音（長さを持たない．"E4+G4" は和音の装飾音）."""
    voice = RIGHT_VOICE if staff == 1 else LEFT_VOICE
    grace = '<grace slash="yes"/>' if slash else "<grace/>"
    parts = [
        f"<note>{grace}{'<chord/>' if index > 0 else ''}{pitch_xml(pitch)}<voice>{voice}</voice>"
        f"<type>eighth</type><staff>{staff}</staff></note>"
        for index, pitch in enumerate(pitches.split("+"))
    ]
    return "".join(parts), 0


def tech_raw(xml: str) -> tuple[str, int]:
    """そのまま置く要素（<direction> 等．長さを持たない）."""
    return xml, 0


def tremolo(strokes: int, tremolo_type: str = "single") -> str:
    """トレモロの記号（<ornaments> の中の <tremolo>）."""
    return f'<ornaments><tremolo type="{tremolo_type}">{strokes}</tremolo></ornaments>'


def glissando(glissando_type: str, number: int, end: str | None = None,
              line_type: str | None = "wavy") -> str:
    """グリッサンドの記号．end は宙で終わるものの終わりの高さ（このプロジェクトで決めた <other-notation> の書き方）.

    line_type が None なら line-type の属性を書かない.
    """
    end_xml = (f'<other-notation type="single" number="{number}">gliss-end:{end}</other-notation>'
               if end is not None else "")
    line_type_xml = f' line-type="{line_type}"' if line_type is not None else ""
    return f'<glissando type="{glissando_type}" number="{number}"{line_type_xml}/>{end_xml}'


def swing_direction(first: int | None, second: int | None = None, swing_type: str = "eighth") -> str:
    """スウィングの指定（<sound><swing>）．first が None なら解除（<straight/>）."""
    if first is None:
        swing = "<swing><straight/></swing>"
        words = "Straight"
    else:
        swing = (f"<swing><first>{first}</first><second>{second}</second>"
                 f"<swing-type>{swing_type}</swing-type></swing>")
        words = "Swing"
    return (f'<direction placement="above"><direction-type><words>{words}</words></direction-type>'
            f"<staff>1</staff><sound>{swing}</sound></direction>")


def tech_score_xml(title: str, bpm: int, measures: list[dict]) -> str:
    """奏法の楽譜（4/4・2 段・パートはピアノ 1 つ）.

    measure の項目: right / left（(XML, 長さ) の並び），before（小節の頭に置く XML の並び），right_barline
    """
    measure_divisions = TECH_DIVISIONS * 4
    body = []
    for index, measure in enumerate(measures):
        parts = [f'<measure number="{index + 1}">']
        if index == 0:
            parts.append(
                f"<attributes><divisions>{TECH_DIVISIONS}</divisions><key><fifths>0</fifths></key>"
                "<time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves>"
                '<clef number="1"><sign>G</sign><line>2</line></clef>'
                '<clef number="2"><sign>F</sign><line>4</line></clef></attributes>'
            )
            parts.append(tempo_direction(bpm))
        parts.extend(measure.get("before", []))
        right_elapsed = 0
        for xml, duration in measure["right"]:
            parts.append(xml)
            right_elapsed += duration
        parts.append(f"<backup><duration>{right_elapsed}</duration></backup>")
        left_elapsed = 0
        for xml, duration in measure["left"]:
            parts.append(xml)
            left_elapsed += duration
        if right_elapsed != measure_divisions or left_elapsed != measure_divisions:
            raise ValueError(f"{title} の小節 {index + 1} の長さが違います: {right_elapsed}・{left_elapsed}")
        if "right_barline" in measure:
            parts.append(measure["right_barline"])
        parts.append("</measure>")
        body.append("".join(parts))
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


def whole_left(pitch: str = "C3") -> list[tuple[str, int]]:
    """左手の全音符 1 つ."""
    return [tech_note(pitch, 48, staff=2)]


def rest_left() -> list[tuple[str, int]]:
    """左手の全休符."""
    return [tech_rest(48, staff=2)]


def grace_notes() -> str:
    return tech_score_xml("Grace Notes", 120, [
        # 小節の途中の装飾音（斜線あり 1 つ・続けて 2 つ）
        {"right": [tech_note("C4", 12), tech_grace("E4", slash=True), tech_note("D4", 12),
                   tech_grace("F4"), tech_grace("G4"), tech_note("E4", 12), tech_note("F4", 12)],
         "left": whole_left()},
        # 小節の頭の装飾音（右手は和音の装飾音，左手にも装飾音）と，本来の音の後に付く装飾音（小節の終わり）
        {"right": [tech_grace("E4+G4"), tech_note("C5", 24), tech_note("D5", 24), tech_grace("B4")],
         "left": [tech_grace("A2", staff=2), tech_note("G2", 48, staff=2)],
         "right_barline": FINAL_BARLINE},
    ])


def eighths(pitches: list[str]) -> list[tuple[str, int]]:
    """8 分音符の並び."""
    return [tech_note(pitch, 6) for pitch in pitches]


def swing() -> str:
    scale = ["C4", "D4", "E4", "F4", "G4", "A4", "B4", "C5"]
    return tech_score_xml("Swing", 120, [
        {"before": [swing_direction(2, 1)], "right": eighths(scale), "left": whole_left()},
        # 3 連符（動かさない）と 8 分音符（動かす）
        {"right": [tech_note("C5", 4), tech_note("D5", 4), tech_note("E5", 4),
                   tech_note("F5", 6), tech_note("G5", 6), tech_note("E5", 24)],
         "left": whole_left()},
        # 解除（<straight/>）
        {"before": [swing_direction(None)], "right": eighths(scale), "left": whole_left(),
         "right_barline": FINAL_BARLINE},
    ])


def tremolo_score() -> str:
    return tech_score_xml("Tremolo", 120, [
        # 片手のオクターブ（C5・C6）
        {"right": [tech_note("C5+C6", 24, notations=tremolo(1)), tech_rest(24)], "left": rest_left()},
        # 片手の 3 音（C2 と G2+C3）
        {"right": [tech_rest(48)],
         "left": [tech_note("C2+G2+C3", 24, staff=2, notations=tremolo(1)), tech_rest(24, staff=2)]},
        # 両手（左手 → 右手の交互）
        {"right": [tech_note("C5", 24, notations=tremolo(1)), tech_rest(24)],
         "left": [tech_note("C3", 24, staff=2, notations=tremolo(1)), tech_rest(24, staff=2)]},
        # タイで続くトレモロ（斜線 2 本）
        {"right": [tech_note("C5~", 48, notations=tremolo(2))], "left": rest_left()},
        # タイの続きと，2 音の間のトレモロ（start・stop．書かれた音のとおりに鳴らす）
        {"right": [tech_note("~C5", 24, notations=tremolo(2)),
                   tech_note("D5", 12, notations=tremolo(2, "start")),
                   tech_note("E5", 12, notations=tremolo(2, "stop"))],
         "left": rest_left(), "right_barline": FINAL_BARLINE},
    ])


def glissando_score() -> str:
    return tech_score_xml("Glissando", 120, [
        # 終わりの音があるもの（C4 → C5）
        {"right": [tech_note("C4", 24, notations=glissando("start", 1)),
                   tech_note("C5", 24, notations=glissando("stop", 1))],
         "left": whole_left()},
        # 宙で終わる下行（C6 → C5）
        {"right": [tech_note("C6", 24, notations=glissando("start", 1, end="C5")), tech_rest(24)],
         "left": whole_left()},
        # 前のグリッサンドの終わりと次の始まりを兼ねる音（C4 → G4 → C4）
        {"right": [tech_note("C4", 12, notations=glissando("start", 1)),
                   tech_note("G4", 12, notations=glissando("stop", 1) + glissando("start", 2)),
                   tech_note("C4", 24, notations=glissando("stop", 2))],
         "left": whole_left()},
        # 組にならない start（鳴らし方を変えない）
        {"right": [tech_note("G4", 24, notations=glissando("start", 3)), tech_note("A4", 24)],
         "left": whole_left(), "right_barline": FINAL_BARLINE},
    ])


def octave_shift(shift_type: str, size: int) -> str:
    """オクターブ記号（8va・15ma 等）．type="down" は，楽譜に鳴る高さより低く書く（音符の上に 8va・15ma を付ける）."""
    return (f'<direction placement="above"><direction-type><octave-shift type="{shift_type}" '
            f'size="{size}" number="1"/></direction-type><staff>1</staff></direction>')


def glissando_octave_shift() -> str:
    return tech_score_xml("Glissando Octave Shift", 120, [
        # 15ma の中の宙で終わる下行（鳴る高さ E7 → D6．書かれた高さ E5 → D4）
        {"right": [tech_raw(octave_shift("down", 15)),
                   tech_note("E7", 24, notations=glissando("start", 1, end="D6")),
                   tech_raw(octave_shift("stop", 15)), tech_rest(24)],
         "left": rest_left()},
        # 8va の中の宙で終わる上行（鳴る高さ C6 → Bb6．書かれた高さ C5 → B5）
        {"right": [tech_raw(octave_shift("down", 8)),
                   tech_note("C6", 24, notations=glissando("start", 1, end="Bb6")),
                   tech_raw(octave_shift("stop", 8)), tech_rest(24)],
         "left": rest_left()},
        # オクターブ記号の無い所の宙で終わる下行（G4 → C4．小節の最後の音符）
        {"right": [tech_note("G4", 48, notations=glissando("start", 1, end="C4"))], "left": rest_left()},
        {"right": [tech_note("C5", 48)], "left": rest_left(), "right_barline": FINAL_BARLINE},
    ])


def glissando_accidental() -> str:
    return tech_score_xml("Glissando Accidental", 120, [
        # 宙で終わる下行の直後に ♯ の付いた音符（E5 → B4 の次に F#5）
        {"right": [tech_note("E5", 12, notations=glissando("start", 1, end="B4")), tech_note("F#5", 12),
                   tech_note("G5", 24)],
         "left": rest_left()},
        # 宙で終わる下行の直後に ♭ の付いた音符（E5 → B4 の次に Bb4）
        {"right": [tech_note("E5", 24, notations=glissando("start", 1, end="B4")), tech_note("Bb4", 12),
                   tech_note("C5", 12)],
         "left": rest_left()},
        # 宙で終わる下行の直後に ♮ の付いた音符（同じ小節の F#5 の後の F5）
        {"right": [tech_note("F#5", 12), tech_note("E5", 24, notations=glissando("start", 1, end="B4")),
                   tech_note("F5", 12)],
         "left": rest_left()},
        {"right": [tech_note("C5", 48)], "left": rest_left(), "right_barline": FINAL_BARLINE},
    ])


def glissando_line_types() -> str:
    return tech_score_xml("Glissando Line Types", 120, [
        # line-type の無い組（直線）
        {"right": [tech_note("C4", 24, notations=glissando("start", 1, line_type=None)),
                   tech_note("C5", 24, notations=glissando("stop", 1, line_type=None))],
         "left": whole_left()},
        # line-type="solid" の組（直線）
        {"right": [tech_note("C4", 24, notations=glissando("start", 1, line_type="solid")),
                   tech_note("C5", 24, notations=glissando("stop", 1, line_type="solid"))],
         "left": whole_left()},
        # line-type="wavy" の組（波線）
        {"right": [tech_note("C4", 24, notations=glissando("start", 1)),
                   tech_note("C5", 24, notations=glissando("stop", 1))],
         "left": whole_left()},
        # start に line-type が無く，stop が wavy（stop のものを使い，波線）
        {"right": [tech_note("C5", 24, notations=glissando("start", 1, line_type=None)),
                   tech_note("C4", 24, notations=glissando("stop", 1))],
         "left": whole_left()},
        # start が solid，stop が wavy（start のものを使い，直線）
        {"right": [tech_note("C5", 24, notations=glissando("start", 1, line_type="solid")),
                   tech_note("C4", 24, notations=glissando("stop", 1))],
         "left": whole_left(), "right_barline": FINAL_BARLINE},
    ])


# 段をまたぐ波線のグリッサンドの楽譜の小節の数と，グリッサンドを始める小節（1 始まり）．
# 画面の幅 800px（e2e の既定）・楽譜の大きさ「中」で，この小節が 1 段目の最後になる
GLISSANDO_ACROSS_SYSTEMS_MEASURES = 16
GLISSANDO_ACROSS_SYSTEMS_START = 4


def glissando_across_systems() -> str:
    pattern = ["C4", "E4", "G4", "C5"]
    measures: list[dict] = []
    for index in range(GLISSANDO_ACROSS_SYSTEMS_MEASURES):
        number = index + 1
        right = [tech_note(pitch, 12) for pitch in pattern]
        if number == GLISSANDO_ACROSS_SYSTEMS_START:
            # 小節の最後の音から，次の小節（次の段）の最初の音へ
            right[-1] = tech_note("C5", 12, notations=glissando("start", 1))
        if number == GLISSANDO_ACROSS_SYSTEMS_START + 1:
            right[0] = tech_note("C4", 12, notations=glissando("stop", 1))
        measure: dict = {"right": right, "left": whole_left()}
        if number == GLISSANDO_ACROSS_SYSTEMS_MEASURES:
            measure["right_barline"] = FINAL_BARLINE
        measures.append(measure)
    return tech_score_xml("Glissando Across Systems", 120, measures)


def triplets() -> str:
    return tech_score_xml("Triplets", 120, [
        # 8 分の 3 連符を 4 拍分
        {"right": [tech_note(p, 4) for p in ["C4", "D4", "E4"] * 4], "left": whole_left()},
        # 4 分の 3 連符を 4 拍分
        {"right": [tech_note(p, 8) for p in ["G4", "F4", "E4"] * 2], "left": whole_left("G2")},
        # 16 分の 3 連符・8 分の 3 連符・2 分音符
        {"right": [tech_note(p, 2) for p in ["C5", "B4", "A4"] * 2]
                  + [tech_note(p, 4) for p in ["G4", "F4", "E4"]] + [tech_note("D4", 24)],
         "left": whole_left("F2")},
        {"right": [tech_note("C4", 48)], "left": whole_left(), "right_barline": FINAL_BARLINE},
    ])


def chords_no_chord_only() -> str:
    return score_xml("Chords No Chord Only", [
        {"time": (4, 4), "before": [tempo_direction(120)],
         "right": ["@" + NO_CHORD, "C4/16"], "left": ["C3/16"]},
        {"right": ["@" + NO_CHORD, "E4/16"], "left": ["C3/16"], "right_barline": FINAL_BARLINE},
    ])


def multi_part_score_xml(title: str, parts: list[tuple[str, int, list[dict]]]) -> str:
    """複数のパートの MusicXML．parts は (パート名, 譜表の数, 小節の並び) の並び（上のパートから）.

    小節の書き方は measure_xml と同じ（1 段のパートは right だけ）．拍子は 4/4 で変えない.
    """
    measure_divisions = DIVISIONS * 4
    part_list = []
    part_bodies = []
    for part_index, (name, staves, measures) in enumerate(parts):
        part_id = f"P{part_index + 1}"
        part_list.append(f'<score-part id="{part_id}"><part-name>{name}</part-name></score-part>')
        body = [
            measure_xml(measure, str(index + 1), staves, index == 0, measure_divisions)
            for index, measure in enumerate(measures)
        ]
        part_bodies.append(f'<part id="{part_id}">\n' + "\n".join(body) + "\n</part>")
    return pretty(
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n'
        '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" '
        '"http://www.musicxml.org/dtds/partwise.dtd">\n'
        '<score-partwise version="4.0">\n'
        f"<work><work-title>{title}</work-title></work>\n"
        f"<part-list>{''.join(part_list)}</part-list>\n"
        + "\n".join(part_bodies)
        + "\n</score-partwise>\n"
    )


# 歌のパート（1 段）．1 小節目は 4 分音符 4 つ（ピアノは 1・2 拍目が休み），2 小節目は全休符（ピアノだけが鳴る）
MELODY_VOICE_MEASURES = [
    {"time": (4, 4), "before": [tempo_direction(100)], "right": ["C5/4", "D5/4", "E5/4", "F5/4"]},
    {"right": ["R/16!"]},
    {"right": ["G5/8", "A5/8"]},
    {"right": ["C5/16"], "right_barline": FINAL_BARLINE},
]

# ピアノのパート（2 段）
MELODY_PIANO_MEASURES = [
    {"time": (4, 4), "right": ["R/8", "E4/8"], "left": ["R/8", "C3/8"]},
    {"right": ["G4/4", "A4/4", "B4/4", "G4/4"], "left": ["G2/16"]},
    {"right": ["E4/8", "G4/8"], "left": ["C3/16"]},
    {"right": ["C4/16"], "left": ["C2/16"], "right_barline": FINAL_BARLINE},
]


def melody_and_piano() -> str:
    return multi_part_score_xml("Melody And Piano", [
        ("Voice", 1, MELODY_VOICE_MEASURES),
        ("Piano", 2, MELODY_PIANO_MEASURES),
    ])


def piano_and_melody() -> str:
    # テンポ記号は上のパートに置く
    voice = [dict(m) for m in MELODY_VOICE_MEASURES]
    piano = [dict(m) for m in MELODY_PIANO_MEASURES]
    del voice[0]["before"]
    piano[0]["before"] = [tempo_direction(100)]
    return multi_part_score_xml("Piano And Melody", [
        ("Piano", 2, piano),
        ("Voice", 1, voice),
    ])


MXL_CONTAINER = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    "<container><rootfiles>"
    '<rootfile full-path="score.musicxml" media-type="application/vnd.recordare.musicxml+xml"/>'
    "</rootfiles></container>\n"
)

# zip に書く各ファイルの時刻．実行した時刻にすると，中身が同じでも毎回 git の差分になるため固定する
MXL_ENTRY_DATE_TIME = (1980, 1, 1, 0, 0, 0)
# zip に書く各ファイルの権限（rw-r--r--）．時刻と同じく，実行する環境によって変わらないよう固定する
MXL_ENTRY_MODE = 0o644


def mxl_entry(name: str, compress_type: int) -> zipfile.ZipInfo:
    """時刻と権限を固定した，.mxl の中のファイルの情報を作る."""
    info = zipfile.ZipInfo(name, date_time=MXL_ENTRY_DATE_TIME)
    info.compress_type = compress_type
    info.external_attr = MXL_ENTRY_MODE << 16
    return info


def write_mxl(path: Path, musicxml: str) -> None:
    """圧縮形式（.mxl）で書き出す．mimetype は先頭に無圧縮で置く（MusicXML の仕様）.

    同じ内容なら同じバイト列になるよう，各ファイルの時刻と権限を固定する．
    """
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr(mxl_entry("mimetype", zipfile.ZIP_STORED), "application/vnd.recordare.musicxml")
        archive.writestr(mxl_entry("META-INF/container.xml", zipfile.ZIP_DEFLATED), MXL_CONTAINER)
        archive.writestr(mxl_entry("score.musicxml", zipfile.ZIP_DEFLATED), musicxml)


def main() -> None:
    FIXTURE_DIR.mkdir(parents=True, exist_ok=True)
    fixtures = {
        "basic-two-hands.musicxml": basic_two_hands(),
        "repeat-with-volta.musicxml": repeat_with_volta(),
        "pickup.musicxml": pickup(),
        "ties.musicxml": ties(),
        "time-and-tempo-change.musicxml": time_and_tempo_change(),
        "tempo-words-and-number.musicxml": tempo_words_and_number(),
        "tempo-words-only.musicxml": tempo_words_only(),
        "no-tempo.musicxml": no_tempo(),
        "single-staff.musicxml": single_staff(),
        "rests-and-chords.musicxml": rests_and_chords(),
        "consecutive-rests.musicxml": consecutive_rests("Consecutive Rests"),
        "consecutive-rests-multiple-rest.musicxml": consecutive_rests(
            "Consecutive Rests Multiple Rest", multiple_rest=3),
        "da-capo-al-fine.musicxml": da_capo_al_fine(),
        "dal-segno-al-coda.musicxml": dal_segno_al_coda(),
        "long-score.musicxml": long_score(),
        "chords.musicxml": chords(),
        "chords-repeat.musicxml": chords_repeat(),
        "chords-no-chord-only.musicxml": chords_no_chord_only(),
        "grace-notes.musicxml": grace_notes(),
        "swing.musicxml": swing(),
        "tremolo.musicxml": tremolo_score(),
        "glissando.musicxml": glissando_score(),
        "glissando-octave-shift.musicxml": glissando_octave_shift(),
        "glissando-accidental.musicxml": glissando_accidental(),
        "glissando-line-types.musicxml": glissando_line_types(),
        "glissando-across-systems.musicxml": glissando_across_systems(),
        "triplets.musicxml": triplets(),
        "melody-and-piano.musicxml": melody_and_piano(),
        "piano-and-melody.musicxml": piano_and_melody(),
    }
    for name, content in fixtures.items():
        (FIXTURE_DIR / name).write_text(content, encoding="utf-8")
        print(f"wrote {FIXTURE_DIR / name}")
    mxl_path = FIXTURE_DIR / "basic-two-hands.mxl"
    write_mxl(mxl_path, fixtures["basic-two-hands.musicxml"])
    print(f"wrote {mxl_path}")


if __name__ == "__main__":
    main()
