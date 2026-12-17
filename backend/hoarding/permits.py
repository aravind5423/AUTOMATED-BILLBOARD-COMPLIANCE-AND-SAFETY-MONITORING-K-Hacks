"""Requests for a new billboard: sent by anyone, tested by the corporation, answered with the test report."""
from datetime import datetime
from enum import Enum
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from . import advice, fees, rules
from .chennai import IST, distance_m, locate
from .models import Certificate, Finding, Measured, Observation, Status
from .store import Store, now
from .streets import NoStreet, Streets

NEAR_M = 150
REPORTS_KEPT = 5
LICENCE_YEARS = 3  # Rule 323
# Rules about a board that already stands. They say nothing about a plan.
LATER = {"licence-shown", "covers-sign", "double-decker"}


class RequestState(str, Enum):
    NEW = "new"  # waiting for the corporation
    CHANGES = "changes"  # waiting for the applicant
    GRANTED = "granted"
    REFUSED = "refused"


class Proposal(BaseModel):
    """The planned board. Every length is in metres."""

    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    road_width_m: float | None = Field(default=None, gt=0, le=120)
    site: Literal["private_land", "public_land", "footpath", "median"] = "private_land"
    width_m: float | None = Field(default=None, ge=1, le=30)
    height_m: float | None = Field(default=None, ge=0.5, le=15)
    clear_m: float | None = Field(default=None, ge=0, le=20)
    frame: Literal["pole", "twin", "truss"] = "twin"
    facing: int | None = Field(default=None, ge=0, lt=360)
    mass_kg: int | None = Field(default=None, ge=10, le=100_000)
    design_wind_kmh: int | None = Field(default=None, ge=50, le=350)


class NewRequest(Proposal):
    """Everything the corporation needs to look at one."""

    width_m: float = Field(ge=1, le=30)
    height_m: float = Field(ge=0.5, le=15)
    clear_m: float = Field(ge=0, le=20)
    road_width_m: float = Field(gt=0, le=120)
    facing: int = Field(ge=0, lt=360)
    mass_kg: int = Field(ge=10, le=100_000)
    design_wind_kmh: int = Field(ge=50, le=350)
    applicant: Literal["person", "agency", "organisation"]
    name: str = Field(max_length=100)
    contact: str = Field(default="", max_length=100)
    purpose: str = Field(default="", max_length=500)
    has_certificate: bool = False
    has_consent: bool = False  # the land owner agrees in writing

    @field_validator("name")
    @classmethod
    def _named(cls, v: str) -> str:
        if len(v.strip()) < 2:
            raise ValueError("Enter the name of the person or organisation applying")
        return v.strip()


class Row(BaseModel):
    name: str = Field(max_length=60)
    value: str = Field(max_length=200)


class SimulationReport(BaseModel):
    """What a simulation found, as plain words and numbers. Pages build their own layout from it."""

    gust: float = Field(ge=0, le=400)
    load: float = Field(ge=0, le=100)  # share of what the base can take, 1 or more means it falls
    stands: bool
    width_m: float
    height_m: float
    clear_m: float
    headline: str = Field(max_length=200)
    summary: str = Field(max_length=300)
    when: str = Field(max_length=40)
    intro: str = Field(max_length=300)
    stats: list[Row] = Field(max_length=6)
    story: list[str] = Field(max_length=6)
    hazards: list[str] = Field(max_length=10)
    weather: list[Row] = Field(max_length=12)
    board: list[Row] = Field(max_length=12)
    notes: list[str] = Field(max_length=6)

    @model_validator(mode="after")
    def _short_lines(self):
        if any(len(line) > 900 for line in [*self.story, *self.hazards, *self.notes]):
            raise ValueError("This report is too long")
        return self


class Answer(BaseModel):
    action: Literal["grant", "refuse", "ask_changes"]
    note: str = Field(default="", max_length=1000)
    papers_checked: bool = False


class Check(BaseModel):
    """One line the applicant and the officer both see."""

    state: Literal["ok", "warn", "bad"]
    title: str
    detail: str


def _street(streets: Streets, lat: float, lon: float) -> dict | None:
    try:
        return streets.around(lat, lon)
    except NoStreet:
        return None


def _rows(p: Proposal, tips: dict, street: dict | None) -> list[Check]:
    """Compare a plan with the law first, then with our own suggestions."""
    site = tips["problem_site"] or p.site
    pole_over = (advice.hangs_over_road(street, p.width_m, p.facing)
                 if street and p.frame == "pole" and p.facing is not None and p.width_m else None)
    seen = Observation(
        width_m=p.width_m and Measured(value=p.width_m), height_m=p.height_m and Measured(value=p.height_m),
        clear_m=Measured(value=max(p.clear_m, 0.001)) if p.clear_m is not None else None,
        road_width_m=tips["road_width_m"], site=site,
        facts={"unipole_overhangs_road": pole_over if p.frame == "pole" else False,
               "has_stability_certificate": getattr(p, "has_certificate", None)})
    found = {f.rule_id: f for f in rules.check(seen) if f.rule_id not in LATER}
    out = []

    def law(rule_id: str, ok: str, bad: str, detail: str, unknown: str | None = None) -> None:
        f: Finding = found[rule_id]
        if f.status is Status.UNKNOWN:
            if unknown:
                out.append(Check(state="warn", title=unknown, detail=f.clause))
            return
        state = {Status.PASS: "ok", Status.REVIEW: "warn"}.get(f.status, "bad")
        out.append(Check(state=state, title=ok if state == "ok" else bad, detail=f"{detail} {f.clause}".strip()))

    if tips["problem"]:
        out.append(Check(state="bad", title=tips["problem"], detail="Move the pin to open land beside the road."))
    else:
        law("site-road", "The site is allowed", "No large boards on footpaths, medians or islands", "")
    limits = tips["limits"]
    road = tips["road_width_m"]
    law("size-by-road", "The size fits the road", "Too big for this road" if limits else "No size is listed for a road this narrow",
        f"Up to {limits['width_m']:g} × {limits['height_m']:g} m on a {road:g} m road." if limits
        else "Large boards are listed for roads over 9 m wide. The corporation decides.", "Enter the road width to check the size")
    law("top-height", "The top is low enough", "The top is too high", f"At most {advice.TOP_M:g} m above the ground.")
    if p.frame == "pole":
        law("unipole-overhang", "The pole board stays off the road", "The pole board hangs over a road or footpath",
            "Turn it, move it back or make it narrower." if pole_over else "", "Check that the pole board does not hang over a road")
    if p.design_wind_kmh:
        fine = p.design_wind_kmh >= advice.DESIGN_WIND_KMH
        out.append(Check(state="ok" if fine else "warn", title="Built for Chennai wind" if fine else "Built for less wind than Chennai needs",
                         detail=f"IS 875 starts from {advice.DESIGN_WIND_KMH} km/h here."))
        gust = next(t for t in tips["tests"] if t.get("main"))["gust"]
        share = (gust / p.design_wind_kmh) ** 2
        out.append(Check(state="ok" if share < 0.64 else "warn" if share < 1 else "bad",
                         title=f"A {gust} km/h cyclone gust uses {share:.0%} of its strength",
                         detail="A first estimate. The corporation runs the full street simulation."))
    room = tips["room"]
    if room and p.height_m is not None and p.clear_m is not None:
        top, fine = p.clear_m + p.height_m, p.clear_m + p.height_m <= room["room_m"]
        out.append(Check(state="ok" if fine else "warn", title="A fall would stay on open ground" if fine else f"A fall could reach {room['what']}",
                         detail=f"It is {top:g} m tall and {room['what']} is {room['room_m']:g} m away."))
    if isinstance(p, NewRequest):
        law("stability-certificate", "Stability certificate ready", "No stability certificate yet",
            "A structural engineer must sign one.")
        out.append(Check(state="ok" if p.has_consent else "warn",
                         title="The land owner agrees" if p.has_consent else "No letter from the land owner yet",
                         detail="The corporation checks the letter before it decides."))
    return out


def look(store: Store, streets: Streets, p: Proposal, but: str | None = None) -> dict:
    """Advice for a spot and, once there is a size, how the plan compares with it."""
    place = locate(p.lat, p.lon)
    if place is None:
        raise ValueError("This spot is outside the Greater Chennai Corporation")
    street = _street(streets, p.lat, p.lon)
    tips = advice.suggest(place, street, p.road_width_m)
    near = [{"id": b["id"], "distance_m": round(d)} for b in store.boards()
            if b["state"] != "removed" and b["id"] != but and (d := distance_m(p.lat, p.lon, b["lat"], b["lon"])) <= NEAR_M]
    sized = p.width_m and p.height_m and p.clear_m is not None
    return tips | {
        "near": sorted(near, key=lambda n: n["distance_m"]),
        "checks": [c.model_dump() for c in _rows(p, tips, street)] if sized else [],
        "fee_rs": round(p.width_m * p.height_m * fees.RATE["chennai"]) if sized else None,
    }


# Sending and changing a request

def send(store: Store, streets: Streets, r: NewRequest, code: str | None = None) -> dict:
    """Save a request, or with a code, replace the plan the corporation asked to have changed."""
    if code is None and len(r.contact.strip()) < 5:
        raise ValueError("Enter a phone number or email so the corporation can reach you")
    tips = look(store, streets, r)
    place, data = tips["place"], r.model_dump(mode="json", exclude={"contact"})
    common = {"lat": r.lat, "lon": r.lon, "zone_name": place["zone_name"], "zone_code": place["zone_code"], "ward": place["ward"],
              "street": tips["road"] and tips["road"]["name"], "name": r.name, "data": data, "state": RequestState.NEW.value}
    with store.transaction():
        if code is None:
            code = store.add_request(contact=r.contact.strip(), **common)
            store.add_request_log(code, "Request sent")
        else:
            old = store.request(code)
            if old is None:
                raise KeyError(code)
            if old["state"] != RequestState.CHANGES.value:
                raise ValueError("This request cannot be changed right now")
            store.update_request(code, **common, revision=old["revision"] + 1, note="", at=now(),
                                 contact=r.contact.strip() or old["contact"])
            store.add_request_log(code, "Changed plan sent")
    return store.request(code)


def attach(store: Store, code: str, report: SimulationReport) -> None:
    """Keep a simulation with the request. The newest few are enough."""
    r = store.request(code)
    if r is None:
        raise KeyError(code)
    if r["state"] != RequestState.NEW.value:
        raise ValueError("This request is not waiting for a decision")
    store.add_request_report(code, r["revision"], report.model_dump(mode="json"), REPORTS_KEPT)


def _tests_this_plan(r: dict, report: dict) -> bool:
    same = all(abs(report["data"][k] - r["data"][k]) < 0.05 for k in ("width_m", "height_m", "clear_m"))
    return same and report["revision"] == r["revision"]


def objections(store: Store, streets: Streets, r: dict) -> list[str]:
    """Reasons an officer must answer in writing before granting this anyway."""
    out = [c["title"] for c in look(store, streets, NewRequest(**r["data"]), but=r["board_id"])["checks"] if c["state"] == "bad"]
    if any(_tests_this_plan(r, s) and not s["data"]["stands"] for s in store.request_reports(r["code"])):
        out.append("It fell in a simulation")
    return out


def answer(store: Store, streets: Streets, code: str, a: Answer) -> dict:
    """Grant, refuse or send back. Granting also puts the planned board in the register."""
    r, note = store.request(code), a.note.strip()
    if r is None:
        raise KeyError(code)
    if r["state"] != RequestState.NEW.value:
        raise ValueError("This request is not waiting for a decision")
    if a.action != "grant" and not note:
        raise ValueError("Write what is wrong, so the applicant knows what to do")
    objected = objections(store, streets, r) if a.action == "grant" else []  # may fetch a map, so before the lock
    with store.transaction():
        r = store.request(code)
        if r["state"] != RequestState.NEW.value:
            raise ValueError("Someone else has just answered this request")
        if a.action == "grant":
            if not any(_tests_this_plan(r, s) for s in store.request_reports(code)):
                raise ValueError("Run a simulation of this plan and attach its report first")
            if not a.papers_checked:
                raise ValueError("Confirm that you have checked the certificate and the land owner's letter")
            if objected and not note:
                raise ValueError(f"Write why you allow this. {'. '.join(objected)}")
            board_id = _register(store, r)
            store.update_request(code, state=RequestState.GRANTED.value, note=note, decided_at=now(), board_id=board_id)
            store.add_request_log(code, f"Permission granted as board {board_id}")
        else:
            state = RequestState.REFUSED if a.action == "refuse" else RequestState.CHANGES
            store.update_request(code, state=state.value, note=note, decided_at=now())
            store.add_request_log(code, "Permission refused" if a.action == "refuse" else "Changes asked for")
    return store.request(code)


def _years_on(years: int) -> str:
    today = datetime.now(IST).date()
    return (today.replace(year=today.year + years, day=min(today.day, 28))).isoformat()


def _register(store: Store, r: dict) -> str:
    d, board_id = r["data"], store.next_registered_id(r["zone_code"])
    store.add_board(
        id=board_id, registered=1, kind="hoarding", lat=r["lat"], lon=r["lon"], street=r["street"], zone_name=r["zone_name"],
        ward=r["ward"], road_width_m=d["road_width_m"], site=d["site"], licensee=r["name"], licence_no=r["code"], licence_until=_years_on(LICENCE_YEARS),
        certificate=Certificate(**{k: d[k] for k in ("width_m", "height_m", "clear_m", "design_wind_kmh")}).model_dump(),
        state="ok", state_why="Permission granted, not seen on site yet", sample=r["sample"], created_at=now())
    store.add_log(board_id, "Corporation", f"Permission granted for {d['width_m']:g} × {d['height_m']:g} m, request {r['code']}")
    return board_id


# Reading

def _age_key(r: dict) -> tuple:
    return (list(RequestState).index(RequestState(r["state"])), r["at"])


def listed(store: Store) -> list[dict]:
    """For the map and the list. Waiting ones first, longest wait first."""
    keep = ("code", "at", "lat", "lon", "street", "zone_name", "ward", "name", "state", "revision", "sample", "board_id", "decided_at")
    return [{k: r[k] for k in keep} | {k: r["data"][k] for k in ("applicant", "width_m", "height_m", "clear_m", "frame", "facing")}
            | {"reports": len([s for s in store.request_reports(r["code"]) if s["revision"] == r["revision"]])}
            for r in sorted(store.requests(), key=_age_key)]


def details(store: Store, streets: Streets, code: str) -> dict:
    """Everything the officer sees."""
    r = store.request(code)
    if r is None:
        raise KeyError(code)
    reports = store.request_reports(code)
    return r | {
        "advice": look(store, streets, NewRequest(**r["data"]), but=r["board_id"]),
        "reports": [s | {"fits": _tests_this_plan(r, s)} for s in reports], "log": store.request_log(code),
        "objections": objections(store, streets, r),
    }


def public(store: Store, code: str) -> dict:
    """What the applicant sees with their code. Reports arrive together with the answer."""
    r = store.request(code)
    if r is None:
        raise KeyError(code)
    answered = r["state"] != RequestState.NEW.value
    keep = ("code", "at", "lat", "lon", "street", "zone_name", "ward", "name", "data", "state", "note", "decided_at", "revision", "board_id")
    return {k: r[k] for k in keep} | {
        "reports": [{"at": s["at"], "data": s["data"]} for s in store.request_reports(code) if s["revision"] == r["revision"]] if answered else [],
        "log": store.request_log(code)}


def as_board(r: dict) -> dict:
    """A planned board in the shape the simulation reads."""
    d = r["data"]
    return {"id": r["code"], "street": r["street"], "zone_name": r["zone_name"], "ward": r["ward"], "lat": r["lat"], "lon": r["lon"],
            "state": "request", "sample": r["sample"], "measured": None, "planned": True, "open": r["state"] == "new",
            "certificate": {k: d[k] for k in ("width_m", "height_m", "clear_m", "design_wind_kmh")},
            "structure": {"frame": d["frame"], "facing": d["facing"], "mass_kg": d["mass_kg"]}}
