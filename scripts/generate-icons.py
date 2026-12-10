"""PWA 用の仮アイコン（PNG）を生成する．

外部ライブラリを使わず，標準ライブラリだけで 8 分音符の図柄を描く．
本番用のアイコンに差し替えるまでの仮のもの．

使い方: python3 scripts/generate-icons.py
"""

import struct
import zlib
from pathlib import Path

BG = (31, 41, 55)  # 背景色（濃い紺）
FG = (255, 255, 255)  # 音符の色（白）


def is_note(x: float, y: float) -> bool:
    """座標 (x, y)（0〜1 に正規化）が音符の図柄の内側かどうかを返す．"""
    # 符頭（傾いた楕円）
    dx, dy = x - 0.40, y - 0.70
    rx, ry = dx * 0.94 + dy * 0.34, -dx * 0.34 + dy * 0.94
    if (rx / 0.13) ** 2 + (ry / 0.095) ** 2 <= 1:
        return True
    # 符幹（縦の棒）
    if 0.50 <= x <= 0.54 and 0.22 <= y <= 0.70:
        return True
    # 符尾（旗）
    if 0.54 <= x <= 0.70 and 0.22 + (x - 0.54) * 1.1 <= y <= 0.32 + (x - 0.54) * 1.1:
        return True
    return False


def make_png(size: int) -> bytes:
    """一辺 size ピクセルの PNG データを作る．"""
    rows = bytearray()
    for py in range(size):
        rows.append(0)  # 各行の先頭にフィルタ種別（0 = なし）を置く
        for px in range(size):
            color = FG if is_note((px + 0.5) / size, (py + 0.5) / size) else BG
            rows.extend(color)

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    header = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(bytes(rows), 9))
        + chunk(b"IEND", b"")
    )


def main() -> None:
    out_dir = Path(__file__).resolve().parent.parent / "public" / "icons"
    out_dir.mkdir(parents=True, exist_ok=True)
    for size in (192, 512):
        (out_dir / f"icon-{size}.png").write_bytes(make_png(size))
        print(f"icon-{size}.png を生成しました")


if __name__ == "__main__":
    main()
