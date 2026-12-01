#!/usr/bin/env python3
"""Rasterise a full ANSI frame (as emitted by `herdquest --snapshot`) to PNG.

Development aid only - it is how the pixel art gets reviewed without a human
in front of the terminal. Block-drawing glyphs are painted as rectangles
rather than font glyphs so the result is pixel-identical to what a terminal
shows, with no font-dependent gaps between half blocks.

  herdquest --snapshot --cols 200 --rows 50 | tools/ansi2png.py out.png
  ... | tools/ansi2png.py out.png --crop 0,3,60,16 --cell 16x32
"""
import os, re, sys, argparse
from PIL import Image, ImageDraw, ImageFont

FONT_CANDIDATES = [
    "~/.local/share/fonts/JetBrainsMonoNerdFontMono-Regular.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
]
SGR = re.compile(r"\x1b\[([0-9;]*)m")

# Fraction-of-cell rectangles for block glyphs: (x0, y0, x1, y1) in 0..1.
BLOCKS = {
    "▀": (0, 0, 1, .5), "▄": (0, .5, 1, 1), "█": (0, 0, 1, 1),
    "▌": (0, 0, .5, 1), "▐": (.5, 0, 1, 1),
    "▁": (0, 7/8, 1, 1), "▂": (0, .75, 1, 1), "▃": (0, 5/8, 1, 1),
    "▅": (0, 3/8, 1, 1), "▆": (0, .25, 1, 1), "▇": (0, 1/8, 1, 1),
}
SHADE = {"░": .25, "▒": .5, "▓": .75}


def parse(text):
    """-> list of rows, each a list of (char, fg, bg, bold, dim)."""
    rows, fg, bg, bold, dim = [], (205, 214, 244), (30, 30, 46), False, False
    for line in text.split("\n"):
        row, i = [], 0
        while i < len(line):
            m = SGR.match(line, i)
            if m:
                parts = [p for p in m.group(1).split(";") if p != ""] or ["0"]
                k = 0
                while k < len(parts):
                    c = int(parts[k])
                    if c == 0:
                        fg, bg, bold, dim = (205, 214, 244), (30, 30, 46), False, False
                    elif c == 1: bold = True
                    elif c == 2: dim = True
                    elif c == 22: bold = dim = False
                    elif c in (38, 48) and k + 4 < len(parts) and parts[k + 1] == "2":
                        col = tuple(int(x) for x in parts[k + 2:k + 5])
                        if c == 38: fg = col
                        else: bg = col
                        k += 4
                    k += 1
                i = m.end()
                continue
            row.append((line[i], fg, bg, bold, dim))
            i += 1
        rows.append(row)
    while rows and not rows[-1]:
        rows.pop()
    return rows


def render(rows, cw, ch, scale=1):
    cols = max((len(r) for r in rows), default=0)
    img = Image.new("RGB", (max(1, cols * cw), max(1, len(rows) * ch)), (17, 17, 27))
    d = ImageDraw.Draw(img)
    font = None
    for p in FONT_CANDIDATES:
        try:
            font = ImageFont.truetype(os.path.expanduser(p), int(ch * 0.78))
            break
        except OSError:
            continue
    for y, row in enumerate(rows):
        for x, (c, fg, bg, bold, dim) in enumerate(row):
            x0, y0 = x * cw, y * ch
            d.rectangle([x0, y0, x0 + cw - 1, y0 + ch - 1], fill=bg)
            if c == " ":
                continue
            if dim:
                fg = tuple(int(a + (b - a) * .45) for a, b in zip(fg, bg))
            if c in BLOCKS:
                a, b, e, f = BLOCKS[c]
                d.rectangle([x0 + a * cw, y0 + b * ch, x0 + e * cw - 1, y0 + f * ch - 1], fill=fg)
            elif c in SHADE:
                t = SHADE[c]
                d.rectangle([x0, y0, x0 + cw - 1, y0 + ch - 1],
                            fill=tuple(int(b + (f - b) * t) for b, f in zip(bg, fg)))
            elif font:
                d.text((x0 + cw / 2, y0 + ch / 2), c, font=font, fill=fg, anchor="mm")
    if scale != 1:
        img = img.resize((img.width * scale, img.height * scale), Image.NEAREST)
    return img


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--cell", default="9x18", help="WxH pixels per terminal cell")
    ap.add_argument("--crop", default=None, help="col,row,cols,rows (in cells)")
    ap.add_argument("--scale", type=int, default=1)
    a = ap.parse_args()
    cw, chh = (int(v) for v in a.cell.lower().split("x"))
    rows = parse(sys.stdin.read())
    if a.crop:
        cx, cy, cc, cr = (int(v) for v in a.crop.split(","))
        rows = [r[cx:cx + cc] for r in rows[cy:cy + cr]]
    render(rows, cw, chh, a.scale).save(a.out)
    print(f"{a.out}: {len(rows)} rows x {max((len(r) for r in rows), default=0)} cols")


if __name__ == "__main__":
    main()
