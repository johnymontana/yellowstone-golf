#!/usr/bin/env python3
"""Fetch the open fonts of the interface and cut them down to what the game sets.

  python tools/maps/fonts.py          (needs fonttools and brotli)

Writes public/fonts/: woff2 files with Latin letters only, fonts.css, and each family's licence (SIL OFL 1.1).
"""
from __future__ import annotations

import io
import sys
from pathlib import Path

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "geo"))
from common import CACHE, ROOT, get  # noqa: E402

BASE = "https://raw.githubusercontent.com/google/fonts/main/ofl/"
OUT = ROOT / "public" / "fonts"
# family, folder, file, output, style, axes kept. Noto Sans is narrowed to 95 %: with that, its labels are as
# long as the ones on the official map (docs/research/patterson-cartography.md, 6.1).
FONTS = [
    ("Noto Sans", "notosans", "NotoSans[wdth,wght].ttf", "noto-sans", "normal", dict(wdth=95, wght=(300, 800))),
    ("Noto Sans", "notosans", "NotoSans-Italic[wdth,wght].ttf", "noto-sans-italic", "italic", dict(wdth=95, wght=(300, 800))),
    ("National Park", "nationalpark", "NationalPark[wght].ttf", "national-park", "normal", dict(wght=(400, 800))),
    ("Source Serif 4", "sourceserif4", "SourceSerif4[opsz,wght].ttf", "source-serif-4", "normal", dict(opsz=14, wght=(400, 700))),
    ("Source Serif 4", "sourceserif4", "SourceSerif4-Italic[opsz,wght].ttf", "source-serif-4-italic", "italic", dict(opsz=14, wght=(400, 700))),
]
TEXT = "".join(map(chr, [*range(0x20, 0x7F), *range(0xA0, 0x180)])) + "\u2013\u2014\u2018\u2019\u201c\u201d\u2026\u2022\u2032\u2033\u2190\u2191\u2192\u2193\u2212\u00d7\u2248\u2264\u2265\u00bd\u00bc\u00be\u2009\u200a\u202f"


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    keep = CACHE / "_fonts"
    keep.mkdir(parents=True, exist_ok=True)
    css = ["/* Built by tools/maps/fonts.py. SIL Open Font License 1.1: see the *-OFL.txt files. */"]
    for family, folder, file, name, style, axes in FONTS:
        src = keep / file
        if not src.exists():
            src.write_bytes(get(BASE + folder + "/" + file.replace("[", "%5B").replace("]", "%5D").replace(",", "%2C")).content)
        (OUT / f"{folder}-OFL.txt").write_bytes(get(BASE + folder + "/OFL.txt").content)
        f = instancer.instantiateVariableFont(TTFont(io.BytesIO(src.read_bytes())), axes)
        # Write and read back: the subsetter expects tables as a file holds them.
        whole = io.BytesIO()
        f.save(whole)
        f = TTFont(whole)
        o = Options()
        o.layout_features = ["kern", "liga", "mark", "mkmk", "tnum", "lnum", "pnum", "onum", "locl", "ccmp"]
        o.flavor, o.hinting, o.notdef_outline = "woff2", False, True
        s = Subsetter(o)
        s.populate(text=TEXT)
        s.subset(f)
        f.flavor = "woff2"
        f.save(OUT / f"{name}.woff2")
        lo, hi = axes["wght"]
        css.append(f'@font-face {{\n  font-family: "{family}";\n  font-style: {style};\n  font-weight: {lo} {hi};\n  font-display: swap;\n  src: url("{name}.woff2") format("woff2");\n}}')
        print(name, (OUT / f"{name}.woff2").stat().st_size // 1024, "KB")
    (OUT / "fonts.css").write_text("\n".join(css) + "\n")


if __name__ == "__main__":
    main()
