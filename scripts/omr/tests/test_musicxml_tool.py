"""musicxml-tool.py の gaps・rests・beam・dump のテスト．

実行: python3 -m unittest discover -s scripts/omr/tests
"""

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from xml.etree import ElementTree

SCRIPT = Path(__file__).resolve().parent.parent / "musicxml-tool.py"


def attributes(staves: int | None = None) -> str:
    """divisions 1・4/4 拍子の <attributes>．staves を省くと <staves> を書かない"""
    staves_text = "" if staves is None else f"<staves>{staves}</staves>"
    return f"<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time>{staves_text}</attributes>"


def note(duration: int, staff: int | None = None, voice: int = 1) -> str:
    staff_text = "" if staff is None else f"<staff>{staff}</staff>"
    return (
        "<note><pitch><step>C</step><octave>4</octave></pitch>"
        f"<duration>{duration}</duration><voice>{voice}</voice>{staff_text}</note>"
    )


def backup(duration: int) -> str:
    return f"<backup><duration>{duration}</duration></backup>"


def eighths(count: int) -> str:
    """8 分音符の並び（divisions 4）"""
    return (
        "<note><pitch><step>C</step><octave>4</octave></pitch>"
        "<duration>2</duration><voice>1</voice><type>eighth</type></note>"
    ) * count


def score(*parts: list[str]) -> str:
    """パートごとの小節の中身から，楽譜を組み立てる"""
    body = ""
    for part_index, measures in enumerate(parts, start=1):
        inner = "".join(f'<measure number="{number}">{content}</measure>' for number, content in enumerate(measures, start=1))
        body += f'<part id="P{part_index}">{inner}</part>'
    return f"<score-partwise>{body}</score-partwise>"


class MusicXmlToolTest(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.source = Path(folder.name) / "source.musicxml"
        self.output = Path(folder.name) / "output.musicxml"

    def run_tool(self, *arguments: str) -> list[str]:
        result = subprocess.run(
            [sys.executable, "-I", str(SCRIPT), *arguments], capture_output=True, encoding="utf-8", check=True
        )
        return result.stdout.splitlines()

    def gaps(self, xml: str) -> list[str]:
        self.source.write_text(xml, encoding="utf-8")
        return self.run_tool("gaps", str(self.source))

    def rests(self, xml: str) -> list[str]:
        self.source.write_text(xml, encoding="utf-8")
        return self.run_tool("rests", str(self.source), str(self.output))


class GapsTest(MusicXmlToolTest):
    def test_音符も休符も無い譜表は小節全体を空きとして出す(self) -> None:
        self.assertEqual(
            self.gaps(score([attributes(2) + note(4, staff=1)])),
            ["空き: 添字0（印刷1） 譜表2 1 拍目から 4 拍分", "空き 1 件"],
        )

    def test_上の段が丸ごと抜けた小節も出す(self) -> None:
        self.assertEqual(
            self.gaps(score([attributes(2) + note(4, staff=2)])),
            ["空き: 添字0（印刷1） 譜表1 1 拍目から 4 拍分", "空き 1 件"],
        )

    def test_譜表の数は次の小節に引き継ぎ途中の変更にも従う(self) -> None:
        measures = [
            attributes() + note(4),
            attributes(2) + note(4, staff=1) + backup(4) + note(4, staff=2, voice=5),
            note(4, staff=1),
            attributes(1) + note(4, staff=1),
        ]
        self.assertEqual(
            self.gaps(score(measures)), ["空き: 添字2（印刷3） 譜表2 1 拍目から 4 拍分", "空き 1 件"]
        )

    def test_譜表の数を次のパートに持ち越さない(self) -> None:
        two_staves = [attributes(2) + note(4, staff=1) + backup(4) + note(4, staff=2, voice=5)]
        self.assertEqual(self.gaps(score(two_staves, [attributes() + note(4)])), ["空き 0 件"])

    def test_一部だけ空いた譜表は空いた時間だけを出す(self) -> None:
        measure = attributes(2) + note(4, staff=1) + backup(4) + note(2, staff=2, voice=5)
        self.assertEqual(
            self.gaps(score([measure])), ["空き: 添字0（印刷1） 譜表2 3 拍目から 2 拍分", "空き 1 件"]
        )


class RestsTest(MusicXmlToolTest):
    def test_音符も休符も無い譜表は足せなかった空きに数える(self) -> None:
        self.assertEqual(
            self.rests(score([attributes(2) + note(4, staff=1)])),
            ["休符を足した空き: 0，足せなかった空き: 1"],
        )
        self.assertEqual(len(ElementTree.parse(self.output).findall(".//note")), 1)

    def test_一部だけ空いた譜表は隣の音符と同じ声部の休符で埋める(self) -> None:
        measure = attributes(2) + note(4, staff=1) + backup(4) + note(2, staff=2, voice=5)
        self.assertEqual(self.rests(score([measure])), ["休符を足した空き: 1，足せなかった空き: 0"])
        rest = ElementTree.parse(self.output).find(".//note[rest]")
        assert rest is not None
        self.assertEqual(
            [rest.findtext(tag) for tag in ("duration", "voice", "type", "staff")], ["2", "5", "half", "2"]
        )


class BeamTest(MusicXmlToolTest):
    """連桁の向き（<beam number="1"> の値．無ければ None）を，小節ごとの音符の並びで確かめる"""

    def beams(self, beats: int, beat_type: int, *measures: str) -> list[list[str | None]]:
        time = f"<time><beats>{beats}</beats><beat-type>{beat_type}</beat-type></time>"
        first = f"<attributes><divisions>4</divisions>{time}</attributes>{measures[0]}"
        self.source.write_text(score([first, *measures[1:]]), encoding="utf-8")
        self.run_tool("beam", str(self.source), str(self.output))
        return [
            [element.findtext("beam[@number='1']") for element in measure.findall("note")]
            for measure in ElementTree.parse(self.output).getroot().iter("measure")
        ]

    def test_弱起の小節は小節の終わりから拍を数える(self) -> None:
        self.assertEqual(self.beams(3, 4, eighths(3)), [[None, "begin", "end"]])

    def test_8分の6拍子の弱起は付点4分の拍を小節の終わりから数える(self) -> None:
        self.assertEqual(self.beams(6, 8, eighths(4)), [[None, "begin", "continue", "end"]])

    def test_4分の4拍子の弱起は小節の半分の区切りも終わりから数える(self) -> None:
        self.assertEqual(self.beams(4, 4, eighths(5)), [[None, "begin", "continue", "continue", "end"]])

    def test_弱起の長さはいちばん長い声部で決める(self) -> None:
        # 上の声部は 1 拍目の裏の 8 分音符 3 つで終わるが，下の声部は 2 拍ある
        lower = backup(6) + note(8, voice=2)
        self.assertEqual(self.beams(3, 4, eighths(3) + lower), [["begin", "end", None, None]])

    def test_拍子どおりの最初の小節は小節の頭から数える(self) -> None:
        self.assertEqual(self.beams(3, 4, eighths(6)), [["begin", "end"] * 3])

    def test_途中や最後の短い小節は小節の頭から数える(self) -> None:
        self.assertEqual(self.beams(3, 4, eighths(6), eighths(3)), [["begin", "end"] * 3, ["begin", "end", None]])

    def test_拍でちょうど割り切れない拍子の弱起は小節の頭から数える(self) -> None:
        # 3/8 拍子は 4 分音符の拍で割り切れず，終わりから数えると 2 つの 8 分音符が離れてしまう
        self.assertEqual(self.beams(3, 8, eighths(2)), [["begin", "end"]])


class DumpTest(MusicXmlToolTest):
    """記号とコード名の表示．画像と見比べる人が，別の記号と取り違えない書き方で出す"""

    def dump_line(self, label: str, content: str) -> str:
        """1 小節の楽譜を dump で出し，「記号」「コード」の行の中身を返す"""
        self.source.write_text(score([content + note(4)]), encoding="utf-8")
        prefix = f"  {label}: "
        lines = [line for line in self.run_tool("dump", str(self.source)) if line.startswith(prefix)]
        self.assertEqual(len(lines), 1)
        return lines[0].removeprefix(prefix)

    def direction(self, content: str) -> str:
        return self.dump_line("記号", f"<direction><direction-type>{content}</direction-type></direction>")

    def metronome(self, content: str) -> str:
        return self.direction(f"<metronome>{content}</metronome>")

    def harmony(self, kind: str) -> str:
        return self.dump_line("コード", f"<harmony><root><root-step>C</root-step></root>{kind}</harmony>")

    def test_2オクターブの記号は15maと15mbとして出す(self) -> None:
        for shift_type, expected in (
            ("down", "15ma の始まり"), ("up", "15mb の始まり"), ("stop", "15ma・15mb の終わり"),
        ):  # fmt: skip
            with self.subTest(shift_type):
                shown = self.direction(f'<octave-shift type="{shift_type}" size="15"/>')
                self.assertEqual(shown, f"{expected}（譜表 1）（1 拍）")

    def test_1オクターブの記号はsizeが無くても8vaと8vbとして出す(self) -> None:
        for size in ("", ' size="8"'):
            for shift_type, expected in (
                ("down", "8va の始まり"), ("up", "8vb の始まり"), ("stop", "8va・8vb の終わり"),
            ):  # fmt: skip
                with self.subTest(shift_type, size=size):
                    shown = self.direction(f'<octave-shift type="{shift_type}"{size}/>')
                    self.assertEqual(shown, f"{expected}（譜表 1）（1 拍）")

    def test_4分音符でないテンポは拍の単位を付けて出す(self) -> None:
        for unit, expected in (
            ("<beat-unit>half</beat-unit>", "2分音符"),
            ("<beat-unit>quarter</beat-unit><beat-unit-dot/>", "付点4分音符"),
            ("<beat-unit>eighth</beat-unit>", "8分音符"),
        ):
            with self.subTest(expected):
                shown = self.metronome(f"{unit}<per-minute>60</per-minute>")
                self.assertEqual(shown, f"テンポ {expected} = 60（1 拍）")

    def test_4分音符のテンポは数字だけを出す(self) -> None:
        shown = self.metronome("<beat-unit>quarter</beat-unit><per-minute>145</per-minute>")
        self.assertEqual(shown, "テンポ 145（1 拍）")

    def test_コード無しはtextが無くてもNCと出す(self) -> None:
        for kind in ("<kind>none</kind>", '<kind text="">none</kind>', '<kind text="N.C.">none</kind>'):
            with self.subTest(kind):
                self.assertEqual(self.harmony(kind), "1 拍 N.C.")

    def test_コード名はtextの表記で出す(self) -> None:
        for kind, expected in (('<kind text="m7">minor-seventh</kind>', "Cm7"), ('<kind text="">major</kind>', "C")):
            with self.subTest(kind):
                self.assertEqual(self.harmony(kind), f"1 拍 {expected}")


if __name__ == "__main__":
    unittest.main()
