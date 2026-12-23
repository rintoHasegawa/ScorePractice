"""check-arcs.py の，MusicXML のスラーを組にする処理のテスト（PDF は使わない）．

実行: python3 -m unittest discover -s scripts/omr/tests
"""

import importlib.util
import sys
import unittest
from pathlib import Path
from xml.etree import ElementTree

SCRIPT = Path(__file__).resolve().parent.parent / "check-arcs.py"


def load_script():
    """名前にハイフンがあり import 文では読めないため，ファイルから読み込む"""
    spec = importlib.util.spec_from_file_location("check_arcs", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    # dataclass が型の注釈を調べるときに，モジュールが登録されている必要がある
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


check_arcs = load_script()


def note(name: str, staff: int, *slurs: str, duration: int = 1, grace: bool = False) -> str:
    """音符 1 つ．slurs は "start"（number は 1）または "start2" のように書く"""
    marks = "".join(f'<slur type="{slur.rstrip("0123456789")}" number="{slur.lstrip("startop") or 1}"/>' for slur in slurs)
    length = "<grace/>" if grace else ""
    time = "" if grace else f"<duration>{duration}</duration>"
    return (
        f"<note>{length}<pitch><step>{name[0]}</step><octave>{name[1]}</octave></pitch>{time}"
        f"<voice>{staff}</voice><staff>{staff}</staff><notations>{marks}</notations></note>"
    )


BACKUP = "<backup><duration>4</duration></backup>"


def pair_slurs(*measures: str) -> tuple[list[tuple[str, str]], list[str]]:
    """4/4 拍子の小節の中身から，組になったスラー（音名@小節:拍）と問題を返す"""
    head = "<attributes><divisions>1</divisions><staves>2</staves></attributes>"
    body = "".join(f"<measure>{head if index == 0 else ''}{content}</measure>" for index, content in enumerate(measures))
    root = ElementTree.fromstring(f"<score-partwise><part>{body}</part></score-partwise>")
    pairs, problems = check_arcs.written_slurs(check_arcs.read_measures(root))

    def label(item) -> str:
        return f"{item.name}@{item.measure}:{item.onset + 1}"

    return sorted((label(start), label(end)) for start, end in pairs), problems


class CrossStaffSlurTest(unittest.TestCase):
    """左手で始まり，同じ小節の右手で終わるスラー（終わりの印が先に書かれる）"""

    def test_stop_written_before_start(self):
        right = note("C5", 1, duration=2) + note("E5", 1, "stop", duration=2)
        left = note("C3", 2, "start", duration=4)
        self.assertEqual(pair_slurs(right + BACKUP + left), ([("C3@1:1", "E5@1:3")], []))

    def test_two_slurs_with_the_same_number(self):
        right = note("C5", 1) + note("D5", 1, "stop") + note("E5", 1) + note("F5", 1, "stop")
        left = note("C3", 2, "start", duration=2) + note("D3", 2, "start", duration=2)
        self.assertEqual(pair_slurs(right + BACKUP + left), ([("C3@1:1", "D5@1:2"), ("D3@1:3", "F5@1:4")], []))

    def test_number_reused_by_a_slur_into_the_next_measure(self):
        right = note("C5", 1) + note("D5", 1, "stop") + note("E5", 1, "start", duration=2)
        left = note("C3", 2, "start", duration=4)
        following = note("G5", 1, "stop", duration=4)
        self.assertEqual(pair_slurs(right + BACKUP + left, following), ([("C3@1:1", "D5@1:2"), ("E5@1:3", "G5@2:1")], []))

    def test_grace_start_at_the_same_time_as_the_stop(self):
        right = note("E5", 1, "stop", duration=4)
        left = note("C3", 2, "start", grace=True) + note("D3", 2, duration=4)
        self.assertEqual(pair_slurs(right + BACKUP + left), ([("C3@1:1", "E5@1:1")], []))


class SlurInWrittenOrderTest(unittest.TestCase):
    """書かれた順に組になるスラーと，対にならない印"""

    def test_same_number_in_each_hand(self):
        right = note("C5", 1, "start", duration=3) + note("D5", 1, "stop")
        left = note("C3", 2, duration=1) + note("D3", 2, "start") + note("E3", 2, "stop", duration=2)
        self.assertEqual(pair_slurs(right + BACKUP + left), ([("C5@1:1", "D5@1:4"), ("D3@1:2", "E3@1:3")], []))

    def test_slur_across_measures_and_chained_slurs(self):
        first = note("C5", 1, "start", duration=4)
        second = note("D5", 1, "stop", "start", duration=2) + note("E5", 1, "stop", duration=2)
        self.assertEqual(pair_slurs(first, second), ([("C5@1:1", "D5@2:1"), ("D5@2:1", "E5@2:3")], []))

    def test_stop_before_the_start_in_time_is_not_paired(self):
        right = note("C5", 1, "stop", duration=4)
        left = note("C3", 2, duration=2) + note("D3", 2, "start", duration=2)
        pairs, problems = pair_slurs(right + BACKUP + left)
        self.assertEqual(pairs, [])
        self.assertEqual([problem.split(":")[0] for problem in problems], ["スラーの始まりが無い", "スラーの終わりが無い"])

    def test_stop_is_not_paired_with_a_start_in_a_later_measure(self):
        pairs, problems = pair_slurs(note("C5", 1, "stop", duration=4), note("D5", 1, "start", duration=4))
        self.assertEqual(pairs, [])
        self.assertEqual([problem.split(":")[0] for problem in problems], ["スラーの始まりが無い", "スラーの終わりが無い"])

    def test_different_numbers_are_not_paired(self):
        right = note("C5", 1, duration=2) + note("E5", 1, "stop2", duration=2)
        pairs, problems = pair_slurs(right + BACKUP + note("C3", 2, "start", duration=4))
        self.assertEqual((pairs, len(problems)), ([], 2))

    def test_start_repeated_without_a_stop(self):
        content = note("C5", 1, "start", duration=2) + note("D5", 1, "start") + note("E5", 1, "stop")
        pairs, problems = pair_slurs(content)
        self.assertEqual(pairs, [("D5@1:3", "E5@1:4")])
        self.assertEqual([problem.split(":")[0] for problem in problems], ["スラーの終わりが無い"])


if __name__ == "__main__":
    unittest.main()
