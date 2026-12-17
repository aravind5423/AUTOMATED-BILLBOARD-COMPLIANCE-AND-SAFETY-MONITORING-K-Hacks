"""Suggested limits and wind tests for a place, before anyone builds there.

Three kinds of number are mixed here, and each is labelled so nobody confuses them:
the law (rulebooks/hoarding.yaml), what the weather has done in that zone
(data/zone_climate.json), and our own assumptions, which are written out below.
"""
import json
import re
from functools import lru_cache
from math import cos, hypot, radians, sin
from pathlib import Path

from . import rules
from .chennai import Place
from .flat import inside
from .streets import MAIN_ROADS, nearest_point
from .wind import STORMS

CLIMATE = Path(__file__).parent / "data" / "zone_climate.json"
DESIGN_WIND_KMH = 180  # IS 875 Part 3 gives Chennai a basic wind speed of 50 m/s
VARDAH_KMH = STORMS["vardah"]["gust"]
TOP_M = next(r["limit"] for r in rules.load_book("hoarding")["rules"] if r["id"] == "top-height")

# Our assumptions, not law. The applicant's engineer decides.
WALK_UNDER_M = 2.5  # room for a tall person with an umbrella
LEAST_HEIGHT_M = 2  # below this a large display makes little sense
KG_PER_SQ_M = 40  # face and frame together
SAME_ROAD_M = 45  # the two halves of a divided road are at most this far apart


@lru_cache
def climate() -> dict:
    return json.loads(CLIMATE.read_text(encoding="utf-8"))


def frame_for(width: float, height: float) -> str:
    """More posts for a bigger face."""
    area = width * height
    return "pole" if area <= 12 else "twin" if area <= 40 else "truss"


def mass_for(width: float, height: float) -> int:
    return max(200, round(width * height * KG_PER_SQ_M / 100) * 100)


def band_for(road_width: float | None) -> dict | None:
    bands = next(r["bands"] for r in rules.load_book("hoarding")["rules"] if r["id"] == "size-by-road")
    return next((b for b in bands if road_width and road_width > b["over"]
                 and (b["upto"] is None or road_width <= b["upto"])), None)


def _plain(name: str | None) -> str | None:
    """Map names without the extra parts, such as 'Anna Salai (Mount Road)'."""
    return re.sub(r"\s+-\s+", " ", re.sub(r"\s*\(.*?\)", "", name)).strip() if name else None


def _to_line(line: list) -> tuple[float, tuple[float, float]]:
    return min(((hypot(*p), p) for p in (nearest_point(a, b) for a, b in zip(line, line[1:]))), default=(1e9, (0, 0)))


def road_by(street: dict) -> dict | None:
    """The main road nearest to the spot: its name, full width and how far its edge is.

    A divided road is drawn as two lines with the same name, so we measure across both.
    """
    roads = [(*_to_line(r["p"]), r) for r in street["roads"]
             if r["kind"] in MAIN_ROADS and not r.get("tunnel") and not r.get("bridge")]
    if not roads:
        return None
    away, spot, road = min(roads, key=lambda r: r[0] - r[2]["width"] / 2)
    near, far = away - road["width"] / 2, away + road["width"] / 2
    if road.get("oneway") and road.get("name") and away:
        for d, p, r in roads:
            along = (p[0] * spot[0] + p[1] * spot[1]) / away  # distance in the direction of the road
            if r.get("name") == road["name"] and r.get("oneway") and abs(d - along) < 6 and d < away + SAME_ROAD_M:
                near, far = min(near, along - r["width"] / 2), max(far, along + r["width"] / 2)
    return {"name": _plain(road.get("name")), "width_m": round(far - near, 1), "edge_m": round(away - road["width"] / 2, 1)}


def spot_problem(street: dict) -> tuple[str, str | None] | None:
    """Why nothing can stand exactly here, with the kind of site the rulebook knows."""
    for r in street["roads"]:
        if not r.get("tunnel") and not r.get("bridge") and r["kind"] != "rail" and _to_line(r["p"])[0] < r["width"] / 2:
            return ("This spot is on a footpath", "footpath") if r["kind"] in ("footway", "path", "pedestrian", "steps") \
                else ("This spot is on the road", "diverging_carriageway")
    if any(inside(0, 0, b["p"]) for b in street["buildings"]):
        return "This spot is on a building. Rooftop boards follow other rules that are not covered here", None
    if any(a["k"] == "water" and inside(0, 0, a["p"]) for a in street["areas"]):
        return "This spot is in a water body", "water_body"
    return None


def clear_to_fall(street: dict) -> dict | None:
    """How far a falling board could reach in any direction before it meets a road, building or bus stop."""
    things = [(_to_line(r["p"])[0] - r["width"] / 2, "the road" if r["kind"] in MAIN_ROADS else "a path or lane")
              for r in street["roads"] if not r.get("tunnel") and not r.get("bridge")]
    things += [(_to_line([*b["p"], b["p"][0]])[0], "a building") for b in street["buildings"]]
    things += [(hypot(s[0], s[1]), "a bus stop") for s in street["stops"]]
    if not things:
        return None
    room, what = min(things)
    return {"room_m": round(max(0.0, room), 1), "what": what}


def hangs_over_road(street: dict, width: float, facing: float) -> bool:
    """Does any part of the face reach over a road or footpath?"""
    x, y = cos(radians(facing)), -sin(radians(facing))  # along the face
    steps = [width * (i / 12 - 0.5) for i in range(13)]
    for r in street["roads"]:
        if r.get("tunnel") or r.get("bridge") or r["kind"] == "rail":
            continue
        for s in steps:
            moved = [[px - x * s, py - y * s] for px, py in r["p"]]
            if _to_line(moved)[0] < r["width"] / 2:
                return True
    return False


def tests_for(zone: int) -> list[dict]:
    """Storms worth trying on a new board in this zone. No direction means the worst side."""
    z, rain = climate()["zones"][str(zone)], climate()["zones"][str(zone)]["rain_hour"]
    top = z["strongest"]
    return [
        {"id": "cyclone", "name": "Cyclone test", "gust": test_gust(zone), "from": None, "rain": rain["mm"], "main": True,
         "why": f"Cyclone Vardah reached {VARDAH_KMH} km/h in 2016. Windier zones are tested a little harder."},
        {"id": "record", "name": "Strongest since 2017", "gust": top["gust"], "from": top["from"], "rain": rain["mm"],
         "why": "The strongest gust in the weather record for this zone, from the main wind direction that day, with the heaviest hour of rain on record."},
        {"id": "yearly", "name": "A usual year", "gust": z["yearly_peak"], "from": None, "rain": z["rain_yearly"],
         "why": "The strongest gust in an average year, from the worst side."},
    ]


def test_gust(zone: int) -> int:
    """Vardah's gust, raised for zones windier than the middle one, in steps of 5 km/h."""
    zones = climate()["zones"]
    middle = sorted(z["yearly_peak"] for z in zones.values())[len(zones) // 2]
    return max(VARDAH_KMH, 5 * round(VARDAH_KMH * zones[str(zone)]["yearly_peak"] / middle / 5))


def suggest(place: Place, street: dict | None, road_width: float | None = None) -> dict:
    """Everything worth knowing about a spot before choosing a board for it."""
    road = road_by(street) if street else None
    road_width = road_width or (road and road["width_m"])
    band, room = band_for(road_width), clear_to_fall(street) if street else None
    problem = spot_problem(street) if street else None
    board = safer = None
    if band:
        w, h = band["width"], band["height"]
        shape = lambda h: {"width_m": w, "height_m": h, "clear_m": WALK_UNDER_M, "frame": frame_for(w, h),  # noqa: E731
                           "mass_kg": mass_for(w, h), "design_wind_kmh": DESIGN_WIND_KMH,
                           "facing": street["facing"] if street else None}
        board = shape(h)
        low = round(room["room_m"] - WALK_UNDER_M - 0.05, 1) if room else 0
        safer = shape(min(h, low)) if low >= LEAST_HEIGHT_M else None
    return {
        "place": place.model_dump(), "street_known": street is not None, "road": road, "road_width_m": road_width,
        "problem": problem and problem[0], "problem_site": problem and problem[1],
        "limits": band and {"width_m": band["width"], "height_m": band["height"], "top_m": TOP_M},
        "room": room, "suggested": board, "safer": safer,
        "tests": tests_for(place.zone), "climate": climate()["zones"][str(place.zone)],
    }


def areas() -> dict:
    """The same advice for whole zones, and the size table every zone shares."""
    bands = next(r["bands"] for r in rules.load_book("hoarding")["rules"] if r["id"] == "size-by-road")
    return {
        "zones": [{"zone": int(k), **z, "test_gust": test_gust(int(k))} for k, z in climate()["zones"].items()],
        "city": climate()["city"], "source": climate()["source"], "design_wind_kmh": DESIGN_WIND_KMH, "top_m": TOP_M,
        "sizes": [{"over": b["over"], "upto": b["upto"], "width_m": b["width"], "height_m": b["height"],
                   "frame": frame_for(b["width"], b["height"]), "mass_kg": mass_for(b["width"], b["height"]),
                   "most_gap_m": round(TOP_M - b["height"], 1)} for b in bands],
    }
