"""musicxml-tool.py の gaps・rests のテスト．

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


if __name__ == "__main__":
    unittest.main()
