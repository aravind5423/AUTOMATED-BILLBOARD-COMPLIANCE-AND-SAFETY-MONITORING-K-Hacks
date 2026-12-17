"""Background map of Chennai, from OpenFreeMap.

City level pieces are stored in data/tiles, so the map works with no internet. Street level
pieces are fetched the first time someone zooms in and then kept.
"""
import gzip
from math import asinh, pi, radians, tan
from pathlib import Path

import httpx

STORED = Path(__file__).parent / "data" / "tiles"
SOURCE = "https://tiles.openfreemap.org/planet"
WEST, SOUTH, EAST, NORTH = 79.8, 12.6, 80.6, 13.5  # nothing outside this is ever fetched
MAX_ZOOM = 14


def _in_area(z: int, x: int, y: int) -> bool:
    n = 2**z

    def row(lat):
        return (1 - asinh(tan(radians(lat))) / pi) / 2 * n

    return ((WEST + 180) / 360 * n - 1 < x <= (EAST + 180) / 360 * n) and (row(NORTH) - 1 < y <= row(SOUTH))


class Tiles:
    def __init__(self, cache: Path):
        self.cache = cache
        self._template: str | None = None

    def get(self, z: int, x: int, y: int) -> bytes | None:
        """The gzipped tile, or None if we do not have it and cannot get it."""
        if not (0 <= z <= MAX_ZOOM and _in_area(z, x, y)):
            return None
        for folder in (STORED, self.cache):
            path = folder / str(z) / str(x) / f"{y}.pbf.gz"
            if path.exists():
                return path.read_bytes()
        try:
            if self._template is None:
                self._template = httpx.get(SOURCE, timeout=10).raise_for_status().json()["tiles"][0]
            url = self._template.replace("{z}", str(z)).replace("{x}", str(x)).replace("{y}", str(y))
            body = gzip.compress(httpx.get(url, timeout=15).raise_for_status().content)
        except (httpx.HTTPError, KeyError, ValueError):
            return None
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(body)
        return body
