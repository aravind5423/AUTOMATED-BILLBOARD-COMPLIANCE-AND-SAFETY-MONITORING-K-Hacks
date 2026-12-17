"""Greenery around a board, seen from space.

Free Sentinel 2 images from Microsoft's Planetary Computer. No account, no key, no payment.
One point covers 10 m, about one large crown, so this can see a clearing but not one small tree.
It is a hint that asks for a photo. It never opens a review and never says who did it.

How it decides: the same months are compared year against year, each point is compared with the
rest of the square on the same day, and a loss only counts if it is still there in every later
group of images. Weather, seasons and haze change the whole square. A clearing changes one patch.
"""
import base64
import io
import json
import threading
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from math import cos, hypot, radians
from pathlib import Path

import httpx
import numpy as np

from .chennai import IST
from .store import Store, now

SEARCH = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
CROP = "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/{box}/{n}x{n}.npy"
STORED = Path(__file__).parent / "data" / "greenery"

SIDE = 61           # points across the square, so the board sits in the middle one
POINT_M = 10
NEAR_M = 100        # how close to the board a loss has to come
YEARS = 5
DRY = range(1, 6)   # January to May has the most clear days over Chennai
CLOUDY_PCT = 25
EVERY_DAYS = 30
REST_S = 3          # be gentle with a free service
# Cloud, cloud shadow, haze and missing data in the classes that come with each image.
HIDDEN = (0, 1, 3, 8, 9, 10, 11)

# Tested on Panagal Park, cleared for the metro in 2022, with Natesan Park as the one left alone.
WAS_GREEN = 0.35
LOST = 0.15
SMALLEST = 10       # points, so 1,000 square metres. Smaller patches came and went on quiet streets


class NoImages(RuntimeError):
    pass


@dataclass(frozen=True)
class Scene:
    id: str
    on: str
    cloud: float
    offset: int


def scenes(lat: float, lon: float, start: date, end: date, cloud: float = CLOUDY_PCT, post=httpx.post) -> list[Scene]:
    """Every image of this place in the period, one for each day."""
    reply = post(SEARCH, timeout=40, json={
        "collections": ["sentinel-2-l2a"], "limit": 500,
        "intersects": {"type": "Point", "coordinates": [lon, lat]},
        "datetime": f"{start}T00:00:00Z/{end}T23:59:59Z", "query": {"eo:cloud_cover": {"lt": cloud}},
        "fields": {"include": ["id", "properties.datetime", "properties.eo:cloud_cover",
                               "properties.s2:processing_baseline"], "exclude": ["assets", "links", "geometry"]}})
    reply.raise_for_status()
    days: dict[str, tuple[float, Scene]] = {}
    for f in reply.json()["features"]:
        p = f["properties"]
        version = float(p.get("s2:processing_baseline") or 0)
        # From version 4 the numbers carry an extra 1000. Without this every old image looks greener.
        scene = Scene(f["id"], p["datetime"][:10], float(p["eo:cloud_cover"]), 1000 if version >= 4 else 0)
        if scene.on not in days or days[scene.on][0] < version:
            days[scene.on] = version, scene
    return [days[d][1] for d in sorted(days)]


def choose(found: list[Scene]) -> list[Scene]:
    """The three clearest dry season images of each year, and the three newest of all."""
    picked = set(found[-3:])
    for year in {s.on[:4] for s in found}:
        dry = [s for s in found if s.on[:4] == year and int(s.on[5:7]) in DRY]
        picked.update(sorted(dry, key=lambda s: s.cloud)[:3])
    return sorted(picked, key=lambda s: s.on)


def square(lat: float, lon: float) -> tuple[float, float, float, float]:
    half = SIDE * POINT_M / 2
    dy, dx = half / 110_600, half / (111_320 * cos(radians(lat)))
    return lon - dx, lat - dy, lon + dx, lat + dy


def crop(scene: Scene, lat: float, lon: float, get=httpx.get) -> np.ndarray:
    """How green each point is, from about 0 for roofs and roads to 0.9 for thick leaves."""
    reply = get(CROP.format(box=",".join(f"{v:.6f}" for v in square(lat, lon)), n=SIDE), timeout=60, params={
        "collection": "sentinel-2-l2a", "item": scene.id, "assets": ["B04", "B08", "SCL"],
        "asset_as_band": "true", "nodata": 0})
    reply.raise_for_status()
    return green(np.load(io.BytesIO(reply.content), allow_pickle=False), scene.offset)


def green(bands: np.ndarray, offset: int) -> np.ndarray:
    red, infrared = (bands[i].astype(np.float32) - offset for i in (0, 1))
    out = (infrared - red) / np.maximum(1, infrared + red)
    out[(bands[0] == 0) | np.isin(bands[2], HIDDEN)] = np.nan
    return np.clip(out, -0.1, 0.9)


def _middle(images: list[np.ndarray]) -> np.ndarray:
    stack = np.stack(images)
    blank = np.isnan(stack).all(axis=0)
    stack[:, blank] = 0
    out = np.nanmedian(stack, axis=0)
    out[blank] = np.nan
    return out


def _patches(mask: np.ndarray) -> list[np.ndarray]:
    import cv2
    count, labels = cv2.connectedComponents(mask.astype(np.uint8), connectivity=8)
    return [np.argwhere(labels == i) for i in range(1, count)]


def _away(points: np.ndarray) -> float:
    """Metres from the board to the closest of these points."""
    mid = (SIDE - 1) / 2
    return min(hypot(y - mid, x - mid) for y, x in points) * POINT_M


def seasons(images: dict[str, np.ndarray]) -> list[tuple[list[str], np.ndarray]]:
    """One picture for each dry season, then one for the newest images after it."""
    groups: list[list[str]] = []
    days = sorted(images)
    for year in sorted({d[:4] for d in days}):
        dry = [d for d in days if d[:4] == year and int(d[5:7]) in DRY]
        if len(dry) >= 2:
            groups.append(dry)
    late = [d for d in days if groups and d > groups[-1][-1]][-3:]
    if len(late) >= 2:
        groups.append(late)
    out = []
    for g in groups:
        picture = _middle([images[d] for d in g])
        if np.isfinite(picture).mean() > 0.7:
            # Against the rest of the square on the same days, so haze and season drop out.
            out.append((g, picture - np.nanmedian(picture)))
    return out


def usual_green(images: dict[str, np.ndarray]) -> float:
    return float(np.median([np.nanmedian(i) for i in images.values()]))


def find_loss(groups: list, usual: float) -> dict | None:
    """The largest patch near the board that was green, went, and has stayed gone."""
    if len(groups) < 2:
        raise NoImages("Not enough clear images yet")
    best = None
    for i in range(1, len(groups)):
        before = _middle([p for _, p in groups[max(0, i - 3):i]])
        after = np.stack([p for _, p in groups[i:]])
        seen = np.isfinite(after).all(axis=0) & np.isfinite(before)
        drop = np.where(seen, before - np.nan_to_num(after, nan=9).max(axis=0), 0)
        gone = (drop >= LOST) & (before + usual >= WAS_GREEN)
        for patch in _patches(gone):
            away = _away(patch)
            if len(patch) < SMALLEST or away > NEAR_M:
                continue
            size = float(drop[tuple(patch.T)].sum())
            if best is None or size > best["size"]:
                best = {"size": size, "patch": patch, "away": away}
    if not best:
        return None
    # Date it by its biggest single fall. The patch itself can show up from either side of that.
    patch = best["patch"]
    levels = [float(np.nanmean(p[tuple(patch.T)])) for _, p in groups]
    i = max(range(1, len(groups)), key=lambda k: np.nan_to_num(levels[k - 1] - levels[k], nan=-9))
    return {"after": groups[i - 1][0][-1], "before": groups[i][0][0], "area_m2": len(patch) * POINT_M ** 2,
            "away_m": round(best["away"]), "points": patch.tolist(), "seasons_since": len(groups) - i}


def narrow(loss: dict, images: dict[str, np.ndarray]) -> dict:
    """Use extra images between the two dates to say more closely when the patch went."""
    at = tuple(np.array(loss["points"]).T)

    def level(day):
        near, all_of_it = images[day][at], images[day]
        if np.isfinite(near).mean() < 0.8 or np.isfinite(all_of_it).mean() < 0.5:
            return None
        return float(np.nanmean(near) - np.nanmedian(all_of_it))
    levels = {d: v for d in sorted(images) if (v := level(d)) is not None}
    high = np.median([v for d, v in levels.items() if d <= loss["after"]] or [np.nan])
    low = np.median([v for d, v in levels.items() if d >= loss["before"]] or [np.nan])
    if not np.isfinite([high, low]).all():
        return loss
    half, between = (high + low) / 2, [d for d in levels if loss["after"] < d < loss["before"]]
    green_days = [d for d in between if levels[d] >= half]
    last = max(green_days, default=loss["after"])
    first = min((d for d in between if d > last), default=loss["before"])
    return loss | {"after": last, "before": first}


def line(groups: list, points: list | None) -> list[dict]:
    """One reading for each season: the lost patch, or all land near the board, against the rest."""
    mid = (SIDE - 1) / 2
    y, x = np.indices((SIDE, SIDE))
    far = np.hypot(y - mid, x - mid) * POINT_M
    near = far <= NEAR_M
    if points:
        near = np.zeros((SIDE, SIDE), bool)
        near[tuple(np.array(points).T)] = True
    rest = (far > NEAR_M) & ~near
    out = []
    for days, picture in groups:
        if np.isfinite(picture[near]).mean() >= 0.7 and np.isfinite(picture[rest]).mean() >= 0.5:
            out.append({"from": days[0], "to": days[-1], "images": len(days),
                        "here": round(float(np.nanmean(picture[near])), 3),
                        "around": round(float(np.nanmean(picture[rest])), 3)})
    return out


def summary(groups: list, usual: float, loss: dict | None, images: int, lat: float, lon: float) -> dict:
    """What the dashboard shows and what we keep. The pictures are the seasons either side of the loss."""
    if loss:
        at = next(i for i, (days, _) in enumerate(groups) if days[0] >= loss["before"])
        pair = groups[at - 1], groups[-1]
    else:
        pair = groups[0], groups[-1]
    state = "steady" if not loss else "gone" if loss["seasons_since"] >= 2 else "early"
    return {"state": state, "images": images, "since": groups[0][0][0], "until": groups[-1][0][-1],
            "loss": loss, "line": line(groups, loss and loss["points"]), "box": square(lat, lon),
            "lat": lat, "lon": lon,
            "pictures": [{"from": d[0], "to": d[-1], "green": _pack(p + usual)} for d, p in pair]}


def _pack(picture: np.ndarray) -> str:
    """One byte for each point. 0 means hidden by cloud."""
    return base64.b64encode(np.where(np.isfinite(picture), 1 + np.clip(np.nan_to_num(picture) + 0.1, 0, 1) * 250, 0)
                            .round().astype(np.uint8).tobytes()).decode()


def key(lat: float, lon: float) -> str:
    return f"{lat:.5f}_{lon:.5f}"


class Sky:
    """Looks at each board about once a month, slowly, and remembers every image it has seen."""

    def __init__(self, store: Store, folder: Path):
        self.store, self.folder = store, folder
        self.problem: str | None = None
        self._stop = threading.Event()

    def start(self) -> None:
        threading.Thread(target=self._run, daemon=True, name="satellite").start()

    def stop(self) -> None:
        self._stop.set()

    def _run(self) -> None:
        self._stop.wait(30)  # let the pages open first
        while not self._stop.is_set():
            board = self.next_due()
            if board:
                try:
                    self.check(board)
                    self.problem = None
                except (httpx.HTTPError, NoImages, ValueError, KeyError) as e:
                    self.problem = str(e) if isinstance(e, NoImages) else "The satellite service did not answer"
                    self._save(board, {"tried_at": now()} | (self._own(board) or {}) | {"tried_at": now()})
            self._stop.wait(REST_S if board else 3600)

    def next_due(self) -> dict | None:
        """The board waiting longest. A failed try rests for a day."""
        def last(b):
            return (self.about(b) or {}).get("checked_at", ""), (self._own(b) or {}).get("tried_at", "")
        today = datetime.now(timezone.utc)
        for b in sorted(self.store.boards(), key=last):
            checked, tried = last(b)
            fresh = checked and today - datetime.fromisoformat(checked) < timedelta(days=EVERY_DAYS)
            resting = tried and today - datetime.fromisoformat(tried) < timedelta(days=1)
            if b["state"] != "removed" and not fresh and not resting:
                return b
        return None

    def check(self, board: dict) -> dict:
        lat, lon, end = board["lat"], board["lon"], datetime.now(IST).date()
        start = date(end.year - YEARS, 1, 1)
        found = scenes(lat, lon, start, end)
        images = self._images(choose(found), lat, lon)
        groups, usual = seasons(images), usual_green(images) if images else 0
        loss = find_loss(groups, usual)
        if loss:
            first, last = (date.fromisoformat(loss[k]) for k in ("after", "before"))
            between = [s for s in scenes(lat, lon, first + timedelta(1), last - timedelta(1), 70)]
            extra = self._images(between[::max(1, len(between) // 12)], lat, lon)
            loss = narrow(loss, images | extra)
        result = summary(groups, usual, loss, len(images), lat, lon) | {"checked_at": now()}
        before = self.about(board)
        self._save(board, result)
        if loss and result["state"] == "gone" and not (before and before.get("loss")):
            self.store.add_log(board["id"], "Satellite", "A green patch near this board is gone. A photo is needed to say more")
        return result

    def _images(self, wanted: list[Scene], lat: float, lon: float) -> dict[str, np.ndarray]:
        folder, out, failed = self.folder / key(lat, lon), {}, 0
        folder.mkdir(parents=True, exist_ok=True)
        for s in wanted:
            path = folder / f"{s.on}.npy"
            if path.exists():
                out[s.on] = np.load(path, allow_pickle=False).astype(np.float32)
                continue
            if failed >= 3 or self._stop.is_set():
                raise NoImages("The satellite service is busy. What we have is saved and we will carry on later")
            try:
                out[s.on] = crop(s, lat, lon)
                np.save(path, out[s.on].astype(np.float16))
            except (httpx.HTTPError, ValueError):
                failed += 1
            self._stop.wait(REST_S)
        return {d: i for d, i in out.items() if np.isfinite(i).mean() > 0.5}

    def _own(self, board: dict) -> dict | None:
        path = self.folder / f"{key(board['lat'], board['lon'])}.json"
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None

    def _save(self, board: dict, data: dict) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        (self.folder / f"{key(board['lat'], board['lon'])}.json").write_text(json.dumps(data), encoding="utf-8")

    def about(self, board: dict) -> dict | None:
        """The newest finished check, from this computer or the one that comes with the app."""
        own = self._own(board)
        if own and "state" in own:
            return own
        path = STORED / f"{key(board['lat'], board['lon'])}.json"
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None

    def open_hint(self, board: dict) -> bool:
        """Greenery near this board has gone and nobody has explained it yet."""
        found = self.for_page(board)
        return found["state"] == "gone" and not found["reason"]

    def for_page(self, board: dict) -> dict:
        found = self.about(board)
        if not found:
            return {"state": "waiting", "problem": self.problem}
        note = self.store.green_note(board["id"])
        same = note and found["loss"] and note["since"] == found["loss"]["after"]
        return {k: v for k, v in found.items() if k not in ("lat", "lon")} | {"reason": note if same else None}
