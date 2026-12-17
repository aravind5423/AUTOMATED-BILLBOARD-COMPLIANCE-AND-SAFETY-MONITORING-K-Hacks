"""Check an Observation against the rulebook for its zone.

Plain code gives every verdict, so the same board always gets the same answer.
"""
from functools import lru_cache
from math import erf, hypot, sqrt
from pathlib import Path

import yaml

from .models import Finding, Kind, Measured, Observation, Status, Zone

BOOKS = Path(__file__).parent / "rulebooks"

# Call a violation only when we are this sure. Below it, ask for a closer look.
SURE = 0.95
# Legal boards are usually built right up to the limit, so half of them measure slightly over.
# Asking for a closer look below this would send technicians to boards with nothing wrong.
LIKELY = 0.85
# Hand measurements are not exact either: ignore excess smaller than 1 cm.
TOLERANCE_M = 0.01


@lru_cache
def load_book(name: str) -> dict:
    return yaml.safe_load((BOOKS / f"{name}.yaml").read_text(encoding="utf-8"))


def book_for(o: Observation) -> str:
    """Highway land has one rulebook. Elsewhere it depends on the kind of board."""
    return "highway" if o.zone is Zone.HIGHWAY else o.kind.value


def chance_over(m: Measured, limit: float) -> float:
    """Probability that the true length is above the limit, assuming normal error."""
    excess = m.value - limit - TOLERANCE_M
    if m.sigma == 0:
        return 1.0 if excess > 0 else 0.0
    return 0.5 * (1 + erf(excess / (m.sigma * sqrt(2))))


def _compare(name: str, m: Measured, limit: float) -> tuple[Status, str]:
    p = chance_over(m, limit)
    status = Status.VIOLATION if p >= SURE else Status.REVIEW if p >= LIKELY else Status.PASS
    margin = f" ± {m.sigma:.1f}" if m.sigma else ""
    return status, f"{name} {m.value:.1f}{margin} m, limit {limit:g} m, {p:.0%} likely over"


NOT_MEASURED = Status.UNKNOWN, "The board has not been measured"


def _size_by_road(rule: dict, o: Observation) -> tuple[Status, str]:
    if o.width_m is None or o.height_m is None:
        return NOT_MEASURED
    if o.road_width_m is None:
        return Status.UNKNOWN, "Road width is needed to pick the size limit"
    for b in rule["bands"]:
        if o.road_width_m > b["over"] and (b["upto"] is None or o.road_width_m <= b["upto"]):
            results = [_compare("Width", o.width_m, b["width"]),
                       _compare("Height", o.height_m, b["height"])]
            order = [Status.VIOLATION, Status.REVIEW, Status.PASS]
            worst = min((s for s, _ in results), key=order.index)
            return worst, "; ".join(d for _, d in results)
    # Outside the table. That does not say boards are banned there, so a person decides.
    return Status.REVIEW, f"The table lists no size for a {o.road_width_m:g} m road"


def _max_top(rule: dict, o: Observation) -> tuple[Status, str]:
    if o.clear_m is None or o.height_m is None:
        return NOT_MEASURED
    # Independent errors add as the square root of the sum of squares.
    top = Measured(value=o.clear_m.value + o.height_m.value,
                   sigma=hypot(o.clear_m.sigma, o.height_m.sigma))
    return _compare("Top", top, rule["limit"])


def _max_area(rule: dict, o: Observation) -> tuple[Status, str]:
    w, h = o.width_m, o.height_m
    if w is None or h is None:
        return NOT_MEASURED
    area = Measured(value=w.value * h.value, sigma=hypot(w.sigma * h.value, h.sigma * w.value))
    p = chance_over(area, rule["limit"])
    # Being bigger only ends the exemption. It does not prove there is no licence.
    status = Status.REVIEW if p >= LIKELY else Status.PASS
    return status, f"Area {area.value:.1f} sq m, exempt up to {rule['limit']:g} sq m"


def _banned_site(rule: dict, o: Observation) -> tuple[Status, str]:
    if o.site is None:
        return Status.UNKNOWN, "Site type not recorded"
    where = o.site.replace("_", " ")
    if o.site in rule["sites"]:
        return Status.VIOLATION, f"Stands on a banned site: {where}"
    return Status.PASS, f"Site: {where}"


def _fact(rule: dict, o: Observation, wanted: bool) -> tuple[Status, str]:
    got = o.facts.get(rule["fact"])
    label = rule["fact"].replace("_", " ")
    if got is None:
        return Status.UNKNOWN, f"Not checked: {label}"
    return (Status.PASS if got is wanted else Status.VIOLATION), f"{label}: {'yes' if got else 'no'}"


CHECKS = {
    "size_by_road": _size_by_road,
    "max_top": _max_top,
    "max_area": _max_area,
    "banned_site": _banned_site,
    "must_be_true": lambda r, o: _fact(r, o, True),
    "must_be_false": lambda r, o: _fact(r, o, False),
}


def check(o: Observation) -> list[Finding]:
    """Return one finding per rule, worst first."""
    book = load_book(book_for(o))
    out = []
    for rule in book["rules"]:
        status, detail = CHECKS[rule["kind"]](rule, o)
        out.append(Finding(rule_id=rule["id"], clause=rule["clause"], summary=rule["summary"],
                           status=status, detail=detail, source=book["source"]))
    return sorted(out, key=lambda f: list(Status).index(f.status))
