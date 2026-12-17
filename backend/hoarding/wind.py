"""Wind over Chennai, and which boards it puts at risk.

Every 15 minutes we fetch the gust forecast for the next two days and compare it with the
speed each board is expected to fail at. Nobody has to press anything.

A practice storm uses the same comparison with made up wind, so staff can rehearse.
"""
import threading
import time
from datetime import date, datetime, timedelta

import httpx

from . import inspect
from .chennai import IST
from .inspect import Problem
from .store import Store, now

FORECAST = "https://api.open-meteo.com/v1/forecast"
EVERY_S = 15 * 60
AHEAD_H = 48
PRACTICE_S = 30 * 60  # a practice ends by itself, so nobody mistakes it for a real storm later

# A board is called at risk before the wind reaches its failure speed, because that speed is
# an estimate. At 80% of the speed the load is 64% of what the base was certified for.
AT_RISK = 0.8
WATCH = 0.6
# The India Meteorological Department calls a storm a cyclone from 62 km/h. From here on we
# flag boards that are damaged or whose strength nobody knows.
GALE_KMH = 62
WEAKENING = {Problem.LOOSE: "it has parts hanging loose", Problem.LEANING: "it is leaning", Problem.RUSTED: "it has a rusted frame"}

STORMS = {
    "squall": {"name": "Strong squall", "gust": 70, "about": "A hard thunderstorm gust"},
    # https://rsmcnewdelhi.imd.gov.in/uploads/report/26/26_af079d_vardah.pdf
    "vardah": {"name": "Cyclone Vardah, 2016", "gust": 125, "about": "The gust recorded as it reached Chennai"},
    "severe": {"name": "Very severe cyclone", "gust": 160, "about": "Stronger than Vardah, close to design wind"},
}


PAST = "https://archive-api.open-meteo.com/v1/archive"
PATIENCE_S = 6  # someone is waiting for the answer to their visit


def strongest_gust(lat: float, lon: float, start: date, end: date, get=httpx.get) -> dict | None:
    """The strongest gust between two days, or None when the weather record cannot be read.

    The record runs a few days behind, so the last week comes from the forecast service.
    """
    days: dict[str, float] = {}
    asks = [(PAST, {"start_date": start.isoformat(), "end_date": end.isoformat()})]
    if end >= datetime.now(IST).date() - timedelta(days=7):
        asks.append((FORECAST, {"past_days": 7, "forecast_days": 1}))
    for url, when in asks:
        try:
            reply = get(url, timeout=PATIENCE_S, params=when | {
                "latitude": lat, "longitude": lon, "daily": "wind_gusts_10m_max",
                "wind_speed_unit": "kmh", "timezone": "Asia/Kolkata"})
            reply.raise_for_status()
            daily = reply.json()["daily"]
            days |= {d: g for d, g in zip(daily["time"], daily["wind_gusts_10m_max"])
                     if g is not None and start.isoformat() <= d <= end.isoformat()}
        except (httpx.HTTPError, KeyError, ValueError):
            continue
    if not days:
        return None
    worst = max(days, key=days.get)
    return {"kmh": round(days[worst]), "on": worst}


def cell(lat: float, lon: float) -> tuple[float, float]:
    """Boards within about 10 km share a forecast, which is as fine as the forecast is."""
    return round(lat, 1), round(lon, 1)


def fetch(cells: list[tuple[float, float]]) -> dict[tuple, list[dict]]:
    """Hourly gusts for each cell. Raises httpx.HTTPError or ValueError if there is no answer."""
    reply = httpx.get(FORECAST, timeout=20, params={
        "latitude": ",".join(str(c[0]) for c in cells), "longitude": ",".join(str(c[1]) for c in cells),
        "hourly": "wind_gusts_10m,wind_direction_10m,precipitation", "forecast_hours": AHEAD_H,
        "wind_speed_unit": "kmh", "timezone": "Asia/Kolkata"})
    reply.raise_for_status()
    return read(reply.json(), cells)


def read(body, cells) -> dict[tuple, list[dict]]:
    places = body if isinstance(body, list) else [body]
    if len(places) != len(cells):
        raise ValueError("The forecast does not cover every place we asked for")
    out = {}
    for c, place in zip(cells, places):
        h = place["hourly"]
        wet = h.get("precipitation", [])
        out[c] = [{"at": f"{at}:00+05:30", "gust": gust, "from": way,
                   "precipitation_mm": wet[i] if i < len(wet) else None}
                  for i, (at, gust, way) in enumerate(zip(h["time"], h["wind_gusts_10m"], h["wind_direction_10m"]))
                  if gust is not None]
    return out


def storm_hours(gust: float) -> list[dict]:
    """A practice storm that peaks in six hours. Only the peak matters. The shape is invented."""
    start = datetime.now(IST).replace(minute=0, second=0, microsecond=0)
    return [{"at": (start + timedelta(hours=h)).isoformat(), "gust": round(gust * max(0.25, 1 - abs(h - 6) * 0.13)), "from": None}
            for h in range(13)]


def judge(gust: float, fails: float | None, weak: set[Problem], standing: bool = True) -> tuple[str, str]:
    """(level, why) for one board. Levels are at_risk, watch and fine."""
    if not standing:
        return "fine", ""
    if fails and gust >= AT_RISK * fails:
        return "at_risk", f"Gusts up to {gust:.0f} km/h. It may fail at about {fails:.0f} km/h"
    if gust >= GALE_KMH:
        bad = [text for p, text in WEAKENING.items() if p in weak]
        if bad:
            return "at_risk", f"Gusts up to {gust:.0f} km/h and {bad[0]}"
        if fails is None:
            return "at_risk", f"Gusts up to {gust:.0f} km/h and nobody knows how strong it is"
    if fails and gust >= WATCH * fails:
        return "watch", f"Gusts up to {gust:.0f} km/h. It may fail at about {fails:.0f} km/h"
    return "fine", ""


class Watch:
    """Keeps the latest wind and raises alerts from it."""

    def __init__(self, store: Store, get=fetch):
        self.store, self._get = store, get
        self.hours: dict[tuple, list[dict]] = {}
        self.updated_at: str | None = None
        self.problem: str | None = None
        self._practice: tuple[str, float] | None = None
        self._stop = threading.Event()

    # Running by itself
    def start(self) -> None:
        threading.Thread(target=self._run, daemon=True, name="wind").start()

    def stop(self) -> None:
        self._stop.set()

    def _run(self) -> None:
        while not self._stop.is_set():
            self.update()
            # Try again sooner while there is no forecast at all.
            self._stop.wait(EVERY_S if self.hours and not self.problem else 60)

    def update(self) -> None:
        cells = sorted({cell(b["lat"], b["lon"]) for b in self.store.boards()})
        if not cells:
            return
        try:
            self.hours = self._get(cells)
            self.updated_at, self.problem = now(), None
        except (httpx.HTTPError, KeyError, ValueError):
            self.problem = "The forecast could not be fetched"
            return
        self._raise_alerts()

    def _raise_alerts(self) -> None:
        """Write real alerts into each board's log when they begin and end."""
        risks = self._risks(None)
        for board in self.store.boards():
            if board["id"] not in risks:
                continue  # added or restored after the last risk snapshot
            at_risk, open_alert = risks[board["id"]]["level"] == "at_risk", self.store.open_alert(board["id"])
            if at_risk and not open_alert:
                self.store.begin_alert(board["id"], risks[board["id"]]["why"])
                self.store.add_log(board["id"], "Wind alert", risks[board["id"]]["why"])
            elif open_alert and not at_risk:
                self.store.end_alert(board["id"])
                self.store.add_log(board["id"], "Wind alert", "The strong wind has passed. Inspect the board before calling it fine")

    # Practice
    def practise(self, storm: str | None) -> None:
        if storm is not None and storm not in STORMS:
            raise KeyError(storm)
        self._practice = (storm, time.monotonic() + PRACTICE_S) if storm else None

    @property
    def practice(self) -> str | None:
        if self._practice and time.monotonic() > self._practice[1]:
            self._practice = None
        return self._practice[0] if self._practice else None

    # Answers
    def _coming(self, board: dict, storm: str | None) -> list[dict]:
        if storm:
            return storm_hours(STORMS[storm]["gust"])
        since = (datetime.now(IST) - timedelta(hours=1)).isoformat()
        return [h for h in self.hours.get(cell(board["lat"], board["lon"]), []) if h["at"] > since]

    def forecast_for(self, board: dict) -> dict:
        """Return only the selected cell's cached forecast, even during a practice storm."""
        return {"hours": self._coming(board, None), "updated_at": self.updated_at, "problem": self.problem}

    def _risks(self, storm: str | None) -> dict[str, dict]:
        out = {}
        for b in self.store.boards():
            fails = inspect.failure_wind_of(self.store, b)
            hours = self._coming(b, storm)
            peak = max(hours, key=lambda h: h["gust"], default=None)
            level, why = judge(peak["gust"], fails, inspect.open_problems(self.store, b),
                               b["state"] != "removed") if peak else ("unknown", "")
            out[b["id"]] = {"level": level, "why": why, "fails": round(fails) if fails else None,
                            "gust": round(peak["gust"]) if peak else None, "at": peak["at"] if peak else None}
        return out

    def report(self) -> dict:
        """Everything the dashboard needs in one answer."""
        storm = self.practice
        boards, risks = self.store.boards(), self._risks(storm)
        every = [storm_hours(STORMS[storm]["gust"])] if storm else [self._coming(b, None) for b in boards]
        hours = {}
        for h in (h for series in every for h in series):
            if h["at"] not in hours or h["gust"] > hours[h["at"]]["gust"]:
                hours[h["at"]] = h
        line = [hours[k] for k in sorted(hours)]
        return {
            "mode": "practice" if storm else "forecast" if line else "none",
            "storm": storm, "name": STORMS[storm]["name"] if storm else None,
            "updated_at": self.updated_at, "problem": self.problem,
            "now": line[0] if line else None, "peak": max(line, key=lambda h: h["gust"], default=None),
            "hours": line, "risks": risks, "at_risk": sum(r["level"] == "at_risk" for r in risks.values()),
            "watch": sum(r["level"] == "watch" for r in risks.values()),
            "storms": [{"id": k} | v for k, v in STORMS.items()]}
