"""convert.sh のテスト．

convert.sh は自分の場所からリポジトリの場所を決めるため，一時フォルダに写して，
偽の Audiveris・pdftoppm と一緒に動かす（本物の samples/・.tools/ には触れない）．

実行: python3 -m unittest discover -s scripts/omr/tests
"""

import os
import shutil
import subprocess
import tempfile
import unittest
import zipfile
from pathlib import Path

OMR = Path(__file__).resolve().parent.parent

# 最後の引数を出力先の接頭辞として，画像の代わりの空のファイルを作る
FAKE_PDFTOPPM = """#!/usr/bin/env bash
touch "${@: -1}-1.png"
"""

# 1 回目（-playlist）は book.omr を，2 回目（-export）は用意した .mxl を，-output の先に置く
FAKE_AUDIVERIS = """#!/usr/bin/env bash
set -eu
mode=""
while (($# > 0)); do
  case "$1" in
    -output) out="$2"; shift ;;
    -playlist | -export) mode="$1" ;;
  esac
  shift
done
if [[ "$mode" == "-playlist" ]]; then
  touch "$out/book.omr"
else
  cp "$FAKE_MXL" "$out/book.mxl"
  printf '%s' "$FAKE_LOG"
  if [[ -n "${FAKE_REMOVE_LOG:-}" ]]; then rm "$out/../audiveris.log"; fi
fi
"""

CONTAINER = '<container><rootfiles><rootfile full-path="book.xml"/></rootfiles></container>'
MUSICXML = '<score-partwise><part id="P1"><measure number="1"/></part></score-partwise>'


def write_executable(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    path.chmod(0o755)


class ConvertTest(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve() / "repo"
        self.script = self.root / "scripts/omr/convert.sh"
        self.script.parent.mkdir(parents=True)
        for name in ("convert.sh", "env.sh", "musicxml-tool.py"):
            shutil.copy(OMR / name, self.script.parent / name)
        write_executable(self.root / "bin/pdftoppm", FAKE_PDFTOPPM)
        write_executable(self.root / ".tools/audiveris/app/opt/audiveris/bin/Audiveris", FAKE_AUDIVERIS)
        self.mxl = self.root / "fake.mxl"
        with zipfile.ZipFile(self.mxl, "w") as archive:
            archive.writestr("META-INF/container.xml", CONTAINER)
            archive.writestr("book.xml", MUSICXML)
        self.pdf = self.root / "samples/song.pdf"
        self.pdf.parent.mkdir()
        self.pdf.touch()

    def convert(self, log: str, **extra: str) -> subprocess.CompletedProcess[str]:
        """偽の Audiveris に log を記録させて，convert.sh を動かす"""
        environment = {
            **os.environ,
            "PATH": f"{self.root / 'bin'}{os.pathsep}{os.environ['PATH']}",
            "FAKE_MXL": str(self.mxl),
            "FAKE_LOG": log,
            **extra,
        }
        return subprocess.run(
            ["bash", str(self.script), str(self.pdf)], capture_output=True, encoding="utf-8", env=environment
        )

    def test_記録に警告が無くても成功で終わり_0_件と出す(self) -> None:
        result = self.convert("INFO  done\n")
        self.assertEqual((self.root / "samples/work/song/audiveris.musicxml").read_text(encoding="utf-8"), MUSICXML)
        self.assertIn("Audiveris の警告の数: 0\n", result.stdout)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_警告のある行の数を出す(self) -> None:
        result = self.convert("WARN  a\nINFO  b\nWARN  c\n")
        self.assertIn("Audiveris の警告の数: 2\n", result.stdout)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_記録を読めないときは失敗で終わる(self) -> None:
        result = self.convert("INFO  done\n", FAKE_REMOVE_LOG="1")
        self.assertNotEqual(result.returncode, 0)


if __name__ == "__main__":
    unittest.main()
