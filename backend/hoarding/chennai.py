"""Where a point falls inside the Greater Chennai Corporation."""
import json
from datetime import timedelta, timezone
from functools import lru_cache
from math import cos, hypot, radians
from pathlib import Path

from pydantic import BaseModel

DATA = Path(__file__).parent / "data" / "chennai_wards.json"
METRES_PER_DEGREE = 111_320
IST = timezone(timedelta(hours=5, minutes=30))


class Place(BaseModel):
    zone: int
    zone_name: str
    zone_code: str
    ward: int


@lru_cache
def _wards() -> list[dict]:
    wards = json.loads(DATA.read_text(encoding="utf-8"))
    for w in wards:
        xs = [p[0] for poly in w["polygons"] for p in poly[0]]
        ys = [p[1] for poly in w["polygons"] for p in poly[0]]
        w["box"] = min(xs), min(ys), max(xs), max(ys)
    return wards


def _inside(lon: float, lat: float, ring: list) -> bool:
    """Count how many edges a line going east crosses. An odd count means inside."""
    inside = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > lat) != (y2 > lat) and lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def locate(lat: float, lon: float) -> Place | None:
    """The ward and zone at a point, or None outside the corporation's area."""
    for w in _wards():
        x1, y1, x2, y2 = w["box"]
        if not (x1 <= lon <= x2 and y1 <= lat <= y2):
            continue  # quick reject before the slower test
        for outer, *holes in w["polygons"]:
            if _inside(lon, lat, outer) and not any(_inside(lon, lat, h) for h in holes):
                return Place(zone=w["zone"], zone_name=w["name"], zone_code=w["code"], ward=w["ward"])
    return None


def distance_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Distance in metres. A flat approximation, accurate at city scale."""
    dy = (lat2 - lat1) * METRES_PER_DEGREE
    dx = (lon2 - lon1) * METRES_PER_DEGREE * cos(radians((lat1 + lat2) / 2))
    return hypot(dx, dy)
