"""テスト用の小さな PDF（src/test-fixtures/）を生成する．

- four-pages.pdf: A4 縦の 4 ページ．各ページの中央に「Page 1」〜「Page 4」の大きな文字と，
  ページの縁の枠線，5 本の横線（五線の代わり）を描く
- three-pages.pdf: four-pages.pdf と同じ描き方の A4 縦の 3 ページ（見開きで最後の画面が 1 ページだけになる確認用）
- one-page.pdf: four-pages.pdf と同じ描き方の A4 縦の 1 ページ（横向きでも見開きにしない確認用）
- mixed-sizes.pdf: 1 ページ目が A4 縦，2 ページ目が A4 横の 2 ページ（見開きで大きさの違うページの高さがそろう確認用）
- broken.pdf: 拡張子は .pdf だが中身が PDF ではないファイル（読み込めない場合の確認用）

外部のライブラリを使わず，PDF の文法を直接書き出す．
実行: python3 scripts/generate-test-pdf.py
"""

from pathlib import Path

FIXTURE_DIR = Path(__file__).resolve().parent.parent / "src" / "test-fixtures"
PAGE_COUNT = 4
# A4 縦（pt）
PAGE_WIDTH = 595
PAGE_HEIGHT = 842


# A4 横（pt）
A4_PORTRAIT = (PAGE_WIDTH, PAGE_HEIGHT)
A4_LANDSCAPE = (PAGE_HEIGHT, PAGE_WIDTH)


def page_content(page_number: int, width: int = PAGE_WIDTH, height: int = PAGE_HEIGHT) -> bytes:
    """1 ページ分の描画命令."""
    lines = [
        # ページの縁の枠線
        f"2 w 20 20 {width - 40} {height - 40} re S",
        # 五線の代わりの横線
        "0.5 w",
    ]
    for index in range(5):
        y = height - 142 - index * 8
        lines.append(f"60 {y} m {width - 60} {y} l S")
    lines += [
        "BT /F1 72 Tf",
        f"{width / 2 - 130:.0f} {height / 2 - 24:.0f} Td",
        f"(Page {page_number}) Tj",
        "ET",
    ]
    return "\n".join(lines).encode("ascii")


def build_pdf(page_sizes: list[tuple[int, int]] | None = None) -> bytes:
    """PDF を組み立てる（オブジェクトの位置の表 xref も書く）.

    page_sizes はページごとの大きさ（pt）．省略すると A4 縦の PAGE_COUNT ページ（four-pages.pdf）
    """
    sizes = page_sizes if page_sizes is not None else [A4_PORTRAIT] * PAGE_COUNT
    page_count = len(sizes)
    objects: list[bytes] = []
    # 1: カタログ，2: ページの一覧，3: フォント，4 以降: ページと描画命令の組
    page_ids = [4 + index * 2 for index in range(page_count)]
    objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    kids = " ".join(f"{page_id} 0 R" for page_id in page_ids)
    objects.append(f"<< /Type /Pages /Kids [{kids}] /Count {page_count} >>".encode("ascii"))
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    for index, page_id in enumerate(page_ids):
        width, height = sizes[index]
        content = page_content(index + 1, width, height)
        objects.append(
            (
                f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {width} {height}] "
                f"/Resources << /Font << /F1 3 0 R >> >> /Contents {page_id + 1} 0 R >>"
            ).encode("ascii")
        )
        objects.append(
            f"<< /Length {len(content)} >>\nstream\n".encode("ascii") + content + b"\nendstream"
        )

    output = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(output))
        output += f"{number} 0 obj\n".encode("ascii") + body + b"\nendobj\n"
    xref_offset = len(output)
    output += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode("ascii")
    for offset in offsets:
        output += f"{offset:010d} 00000 n \n".encode("ascii")
    output += (
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
        f"startxref\n{xref_offset}\n%%EOF\n"
    ).encode("ascii")
    return bytes(output)


def main() -> None:
    FIXTURE_DIR.mkdir(parents=True, exist_ok=True)
    (FIXTURE_DIR / "four-pages.pdf").write_bytes(build_pdf())
    (FIXTURE_DIR / "three-pages.pdf").write_bytes(build_pdf([A4_PORTRAIT] * 3))
    (FIXTURE_DIR / "one-page.pdf").write_bytes(build_pdf([A4_PORTRAIT]))
    (FIXTURE_DIR / "mixed-sizes.pdf").write_bytes(build_pdf([A4_PORTRAIT, A4_LANDSCAPE]))
    (FIXTURE_DIR / "broken.pdf").write_bytes(b"This is not a PDF file.\n")


if __name__ == "__main__":
    main()
