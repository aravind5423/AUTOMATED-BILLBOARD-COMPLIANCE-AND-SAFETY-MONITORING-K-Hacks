"""Turn our font into the small pictures of letters that the map draws its labels with.

Run it again only if web/shared/fonts/anek-latin.woff2 changes:

    pip install fonttools brotli pillow numpy scipy
    python scripts/make_glyphs.py

Each letter is stored as a distance field: every pixel says how far it is from the edge of
the letter, so the map can draw it sharply at any size. The file layout is the glyph format
of MapLibre, https://maplibre.org/maplibre-style-spec/glyphs/
"""
import io
from pathlib import Path

import numpy as np
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import distance_transform_edt

WEB = Path(__file__).resolve().parents[1] / "web" / "shared"
WEIGHTS = {"medium": 500, "bold": 650}
RANGES = (0, 256, 7680, 8192)
SIZE, BORDER, RADIUS, CUTOFF = 24, 3, 8, 0.25  # pixels, as MapLibre expects them
FINE = 16  # how many times larger we draw before measuring distances
# MapLibre measures a letter's top from a line this far above the baseline, and centres text
# on capitals 17 px high. Ours are a little shorter, so cap_shift keeps them centred.
TOP_LINE, USUAL_CAPITAL = 26, 17


def number(n: int) -> bytes:
    out = bytearray()
    while n > 127:
        out.append(n & 127 | 128)
        n >>= 7
    return bytes(out + bytes([n]))


def field(key: int, value) -> bytes:
    """One protobuf field: text and bytes carry their length, numbers do not."""
    if isinstance(value, int):
        return number(key << 3) + number(value)
    value = value.encode() if isinstance(value, str) else value
    return number(key << 3 | 2) + number(len(value)) + value


def signed(n: int) -> int:
    return n * 2 if n >= 0 else -n * 2 - 1


def distances(font, char: str):
    """(field, width, height, left, top) of one letter, or None if it has no ink."""
    x0, y0, x1, y1 = font.getbbox(char, anchor="ls")
    if x1 <= x0 or y1 <= y0:
        return None
    # Line the box up with whole pixels of the final size.
    left, top = int(np.floor(x0 / FINE)), int(np.floor(y0 / FINE))
    width, height = int(np.ceil(x1 / FINE)) - left, int(np.ceil(y1 / FINE)) - top
    page = Image.new("L", ((width + 2 * BORDER) * FINE, (height + 2 * BORDER) * FINE))
    ImageDraw.Draw(page).text(((BORDER - left) * FINE, (BORDER - top) * FINE), char, 255, font, anchor="ls")
    ink = np.asarray(page) > 127
    if not ink.any():
        return None
    away = (distance_transform_edt(~ink) - distance_transform_edt(ink)) / FINE
    middle = FINE // 2
    away = (away[middle - 1::FINE, middle - 1::FINE] + away[middle::FINE, middle::FINE]) / 2
    return np.clip(np.round(255 * (1 - CUTOFF - away / RADIUS)), 0, 255).astype(np.uint8), width, height, left, -top


def main() -> None:
    for name, weight in WEIGHTS.items():
        face = instantiateVariableFont(TTFont(WEB / "fonts" / "anek-latin.woff2"), {"wght": weight, "wdth": 100})
        face.flavor = None
        plain = io.BytesIO()
        face.save(plain)
        have, units = face.getBestCmap(), face["head"].unitsPerEm
        font = ImageFont.truetype(io.BytesIO(plain.getvalue()), SIZE * FINE, layout_engine=ImageFont.Layout.BASIC)
        cap_shift = round((USUAL_CAPITAL - distances(font, "H")[4]) / 2)
        for start in RANGES:
            letters = b""
            for code in range(start, start + 256):
                if code not in have:
                    continue
                drawn = distances(font, chr(code))
                advance = round(face["hmtx"][have[code]][0] / units * SIZE)
                body = field(1, code)
                if drawn:
                    bitmap, width, height, left, top = drawn
                    body += (field(2, bitmap.tobytes()) + field(3, width) + field(4, height)
                             + field(5, signed(left)) + field(6, signed(top - TOP_LINE + cap_shift)))
                else:
                    body += field(3, 0) + field(4, 0) + field(5, 0) + field(6, 0)
                letters += field(3, body + field(7, advance))
            path = WEB / "map" / "glyphs" / name / f"{start}-{start + 255}.pbf"
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(field(1, field(1, name) + field(2, f"{start}-{start + 255}") + letters))
            print(path.relative_to(WEB), path.stat().st_size)


if __name__ == "__main__":
    main()
