"""ピアノ音源（Salamander Grand Piano）を取得して public/audio/piano/ に置く.

Tone.js の公式の配布元から，短 3 度おき（A・C・D#・F#）に間引いたサンプル（A0〜C8 の 30 個）を取得する．
間の音は Tone.js の Sampler が近い音から作る（SPEC_02「ピアノ音源」）．
音源のファイル名の一覧は src/features/playback/piano-samples.ts と合わせる．

Salamander Grand Piano（作者: Alexander Holm）は CC BY 3.0．クレジットは README.md に書く．

実行: python3 scripts/download-piano-samples.py
"""

import sys
import urllib.request
from pathlib import Path

SOURCE_URL = "https://tonejs.github.io/audio/salamander/"
OUTPUT_DIR = Path(__file__).resolve().parent.parent / "public" / "audio" / "piano"

# 1 オクターブの中で取得する音（ファイル名での書き方．D# は Ds，F# は Fs）
PITCHES_IN_OCTAVE = ["C", "Ds", "Fs", "A"]
LOWEST = ("A", 0)
HIGHEST = ("C", 8)


def sample_names() -> list[str]:
    """取得するファイル名を，低い音から順に返す."""
    names = []
    for octave in range(LOWEST[1], HIGHEST[1] + 1):
        for pitch in PITCHES_IN_OCTAVE:
            if octave == LOWEST[1] and PITCHES_IN_OCTAVE.index(pitch) < PITCHES_IN_OCTAVE.index(
                LOWEST[0]
            ):
                continue
            if octave == HIGHEST[1] and PITCHES_IN_OCTAVE.index(pitch) > PITCHES_IN_OCTAVE.index(
                HIGHEST[0]
            ):
                continue
            names.append(f"{pitch}{octave}.mp3")
    return names


def main() -> int:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    total = 0
    for name in sample_names():
        with urllib.request.urlopen(SOURCE_URL + name, timeout=60) as response:
            data = response.read()
        (OUTPUT_DIR / name).write_bytes(data)
        total += len(data)
        print(f"{name}: {len(data):,} bytes")
    print(f"合計: {total:,} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
