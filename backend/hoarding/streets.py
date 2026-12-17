"""The real street around a board: buildings, roads, bridges, trees, as flat shapes in metres.

Every sample board's street is stored in data/streets. For any other place we ask
OpenStreetMap once and keep the answer, so the second visit works offline.

All positions are metres from the board: x to the east, y to the north.
"""
import json
import re
from math import atan2, cos, degrees, hypot, radians
from pathlib import Path

import httpx

STORED = Path(__file__).parent / "data" / "streets"
OSM = "https://api.openstreetmap.org/api/0.6/map.json"
REACH_M = 170  # the simulation shows 150 m, a little more hides the edge
M_PER_DEG = 110574
FLOOR_M = 3.5  # checked against four Chennai buildings with known floors and measured heights
GUESS_M = 7  # the middle height of 1,113 measured buildings near the sample boards
# Width in metres where OpenStreetMap gives neither a width nor a number of lanes.
WIDTHS = {"motorway": 14, "trunk": 12, "primary": 10, "secondary": 9, "tertiary": 8, "residential": 6,
          "unclassified": 6, "living_street": 5, "service": 4, "trunk_link": 6, "primary_link": 6,
          "secondary_link": 6, "tertiary_link": 6, "pedestrian": 5, "footway": 2, "path": 2, "steps": 2, "rail": 3}
MAIN_ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary", "residential", "unclassified", "living_street"}


class NoStreet(RuntimeError):
    """We have no map of this place and cannot fetch one."""


class Streets:
    def __init__(self, cache: Path):
        self.cache = cache
        cache.mkdir(parents=True, exist_ok=True)

    def around(self, lat: float, lon: float) -> dict:
        name = f"{lat:.5f}_{lon:.5f}.json"
        for folder in (STORED, self.cache):
            if (folder / name).exists():
                return json.loads((folder / name).read_text(encoding="utf-8"))
        dy = (REACH_M + 30) / M_PER_DEG
        dx = dy / cos(radians(lat))
        try:
            reply = httpx.get(OSM, params={"bbox": f"{lon - dx:.5f},{lat - dy:.5f},{lon + dx:.5f},{lat + dy:.5f}"},
                              headers={"User-Agent": "chennai-billboards (student project)"}, timeout=25)
            reply.raise_for_status()
            street = from_osm(reply.json()["elements"], lat, lon)
        except (httpx.HTTPError, KeyError, ValueError) as e:
            raise NoStreet("The map of this street is not saved yet and could not be fetched. "
                           "Check the internet connection and try again") from e
        (self.cache / name).write_text(json.dumps(street, ensure_ascii=False), encoding="utf-8")
        return street


def _number(text: str | None) -> float | None:
    found = re.match(r"\s*(\d+(\.\d+)?)", text or "")
    return float(found[1]) if found else None


def nearest_point(a, b) -> tuple[float, float]:
    """The point on the line a to b that is closest to the board."""
    ex, ey = b[0] - a[0], b[1] - a[1]
    length = ex * ex + ey * ey
    t = max(0.0, min(1.0, -(a[0] * ex + a[1] * ey) / length)) if length else 0.0
    return a[0] + t * ex, a[1] + t * ey


def _distance(line: list) -> float:
    return min((hypot(*nearest_point(a, b)) for a, b in zip(line, line[1:])), default=hypot(*line[0]) if line else 1e9)


def _clip(line: list) -> list:
    """Drop the far ends of a long road."""
    near = [i for i, (a, b) in enumerate(zip(line, line[1:])) if hypot(*nearest_point(a, b)) < REACH_M]
    return line[near[0]:near[-1] + 2] if near else []


def from_osm(elements: list[dict], lat: float, lon: float) -> dict:
    """Turn raw OpenStreetMap elements into the shapes the simulation draws."""
    nodes = {e["id"]: e for e in elements if e["type"] == "node"}
    ways = {e["id"]: e for e in elements if e["type"] == "way"}
    across = 111320 * cos(radians(lat))

    def xy(n):
        return [round((n["lon"] - lon) * across, 1), round((n["lat"] - lat) * M_PER_DEG, 1)]

    def line(way):
        return [xy(nodes[i]) for i in way["nodes"] if i in nodes]

    def clean(**values):
        return {k: v for k, v in values.items() if v is not None}

    out = {"lat": lat, "lon": lon, "buildings": [], "roads": [], "areas": [], "trees": [], "stops": []}

    def building(shape, tags):
        if len(shape) < 4 or _distance(shape) > REACH_M:
            return
        height, floors = _number(tags.get("height")), _number(tags.get("building:levels"))
        source = "map" if height else "floors" if floors else "guess"
        out["buildings"].append(clean(p=shape[:-1], h=max(2.5, height or (floors or 0) * FLOOR_M or GUESS_M),
                                      name=tags.get("name:en") or tags.get("name"), floors=floors, **{"from": source}))

    for e in elements:
        tags = e.get("tags") or {}
        name = tags.get("name:en") or tags.get("name")
        if e["type"] == "node":
            if hypot(*xy(e)) < REACH_M and tags.get("natural") == "tree":
                out["trees"].append(xy(e))
            elif hypot(*xy(e)) < REACH_M and tags.get("highway") == "bus_stop":
                out["stops"].append([*xy(e), name or ""])
        elif e["type"] == "relation" and tags.get("building"):
            for m in e["members"]:
                if m["role"] == "outer" and m["ref"] in ways:
                    building(line(ways[m["ref"]]), tags)
        elif e["type"] != "way":
            continue
        elif tags.get("building", "no") != "no":
            building(line(e), tags)
        elif ((road := tags.get("highway")) and road not in ("proposed", "platform", "corridor")
              or tags.get("railway") in ("rail", "subway", "light_rail", "construction")):
            shape = _clip(line(e))
            if len(shape) < 2:
                continue
            kind = (tags.get("construction") or "secondary") if road == "construction" else road or "rail"
            lanes, layer = _number(tags.get("lanes")), tags.get("layer", "0")
            out["roads"].append(clean(
                p=shape, kind=kind, name=name, lanes=lanes,
                width=_number(tags.get("width")) or (round(lanes * 3.4, 1) if lanes else WIDTHS.get(kind, 5)),
                bridge=1 if tags.get("bridge", "no") != "no" else None,
                tunnel=1 if tags.get("tunnel", "no") != "no" or layer.startswith("-") else None,
                layer=int(layer) if layer.lstrip("-").isdigit() and layer != "0" else None,
                oneway=1 if tags.get("oneway") == "yes" else None, being_built=1 if road == "construction" else None))
        else:
            kind = ("green" if tags.get("leisure") in ("park", "garden", "pitch", "playground", "sports_centre")
                    or tags.get("landuse") in ("grass", "forest", "cemetery", "recreation_ground")
                    or tags.get("natural") in ("wood", "scrub", "grassland")
                    else "water" if tags.get("natural") == "water" else "stream" if tags.get("waterway") else None)
            shape = line(e)
            if kind and len(shape) > 1 and _distance(shape) < REACH_M:
                out["areas"].append(clean(p=shape, k=kind, name=name))
    out["facing"] = facing(out["roads"])
    return out


def facing(roads: list[dict]) -> int:
    """Which way a board here most likely faces, as a compass bearing.

    Nobody records this. We assume it is turned 30 degrees from the nearest road, towards the
    traffic coming along its own side. India drives on the left.
    """
    best = (1e9, (0.0, 1.0), (0.0, -1.0))
    for road in roads:
        if road["kind"] not in MAIN_ROADS or road.get("tunnel") or road.get("bridge"):
            continue
        for a, b in zip(road["p"], road["p"][1:]):
            spot, length = nearest_point(a, b), hypot(b[0] - a[0], b[1] - a[1])
            if length and hypot(*spot) < best[0]:
                best = hypot(*spot), ((b[0] - a[0]) / length, (b[1] - a[1]) / length), spot
    _, along, spot = best
    # Traffic on the board's side keeps the board on its left.
    if along[0] * -spot[1] - along[1] * -spot[0] < 0:
        along = (-along[0], -along[1])
    right = (along[1], -along[0])
    turn = radians(30)
    return round(degrees(atan2(-along[0] * cos(turn) + right[0] * 0.5, -along[1] * cos(turn) + right[1] * 0.5))) % 360
