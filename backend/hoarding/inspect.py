"""What happens when someone checks, reports, visits or decides on a board.

Everything that changes a board goes through here, so its log is always complete.
"""
from datetime import date, datetime, timedelta, timezone
from enum import Enum
from typing import Literal

import cv2
from pydantic import BaseModel, Field, FiniteFloat

from . import compare, fees, physics, rules, trees
from .chennai import IST, locate
from .match import Match, Outcome, match
from .measure import Measurement, MeasureRequest, measure
from .models import Certificate, Finding, Kind, Measured, Observation, Status
from .photos import Photos
from .store import Store, now
from .trees import MOST as MOST_TREES, Tree

OFFICER_NOTE = "Officer note"  # log entries the public never sees
NOT_A_CERTIFICATE = "A phone check is not a safety certificate."
LEAN_LIMIT_DEG = 3
LEAN_TRUST_DEG = 2  # ignore a lean reading less exact than this


class State(str, Enum):
    BREAKS_RULE = "breaks_rule"
    NEEDS_TECHNICIAN = "needs_technician"
    NOT_REGISTERED = "not_registered"
    UNKNOWN = "unknown"
    OK = "ok"


class Problem(str, Enum):
    TORN = "torn"
    RUSTED = "rusted"
    LEANING = "leaning"
    LOOSE = "loose"
    BLOCKS_VIEW = "blocks_view"
    TREE_CUT = "tree_cut"


PROBLEM_TEXT = {
    Problem.TORN: "torn sheet", Problem.RUSTED: "rusted frame", Problem.LEANING: "leaning",
    Problem.LOOSE: "parts hanging loose", Problem.BLOCKS_VIEW: "blocks a sign or the road view",
    Problem.TREE_CUT: "tree cut or damaged nearby",
}


class CheckRequest(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    kind: Kind = Kind.HOARDING
    photo_id: str | None = None
    points: MeasureRequest | None = None
    problems: list[Problem] = []
    licence_no: str | None = Field(default=None, max_length=60)


class Row(BaseModel):
    """One line of a result: size, place or health."""

    state: State
    title: str
    detail: str


class CheckResult(BaseModel):
    headline: str
    summary: str
    state: State
    danger: bool
    size: Row
    place: Row
    health: Row
    board_id: str | None
    street: str | None
    zone_name: str
    outcome: Outcome
    measured: Measurement | None
    licensed_width_m: float | None
    licensed_height_m: float | None
    reasons: list[str]  # why a technician should look, empty if no need
    findings: list[Finding]
    compliant: bool = False  # registered, measured, within its licence and with no visible damage
    sent: bool = False  # passed on to the corporation without anyone pressing report


class Structure(BaseModel):
    """Ground mounted supports observed on site. Never a strength rating."""
    frame: Literal["pole", "twin", "truss"]
    facing: int = Field(strict=True, ge=0, lt=360)
    mass_kg: int | None = Field(default=None, strict=True, ge=10, le=100000)


class VisitRequest(BaseModel):
    technician: str = Field(min_length=1, max_length=80)
    structure: Structure | None = None
    photo_id: str | None = None
    points: MeasureRequest | None = None
    problems: list[Problem] = []
    # Answers to the checklist. Missing means not checked.
    facts: dict[str, bool | None] = {}
    site: str | None = None
    road_width_m: float | None = Field(default=None, gt=0, le=200)
    notes: str = Field(default="", max_length=2000)
    green_permit: Literal["yes", "no", "unknown"] = "unknown"
    storm_damage: bool = False
    # The board and the trees in this photo, as fractions of it. They start the record if there is none.
    corners: list[tuple[FiniteFloat, FiniteFloat]] | None = Field(default=None, min_length=4, max_length=4)
    trees: list[Tree] | None = Field(default=None, max_length=MOST_TREES)
    # What the technician saw, by tree number. It decides over the photo.
    tree_answers: dict[int, Literal["there", "cut", "gone"]] = {}


class Decision(str, Enum):
    SEND_TECHNICIAN = "send_technician"
    NOTICE_SENT = "notice_sent"
    NOTICE_RECEIVED = "notice_received"
    RESOLVE_TREES = "resolve_trees"
    REMOVED = "removed"
    NO_ACTION = "no_action"


class OutsideChennai(ValueError):
    pass


def _size(m: Measurement) -> str:
    return f"{m.width_m.value:.1f} × {m.height_m.value:.1f} m"


def _size_with_margin(m: Measurement) -> str:
    return f"About {_size(m)}, give or take {max(m.width_m.sigma, m.height_m.sigma):.1f} m"


def against_licence(m: Measurement, cert: dict) -> Status:
    """Is the board bigger than its licence? Uses the same certainty as the legal limits."""
    chance = max(rules.chance_over(m.width_m, cert["width_m"]), rules.chance_over(m.height_m, cert["height_m"]))
    return Status.VIOLATION if chance >= rules.SURE else Status.REVIEW if chance >= rules.LIKELY else Status.PASS


def findings_for(m: Measurement | None, board: dict | None, kind: Kind,
                 facts: dict | None = None, site: str | None = None, road: float | None = None) -> list[Finding]:
    """Check every rule we can. Without a measurement the size rules come back as not checked."""
    sizes = {"width_m": m.width_m, "height_m": m.height_m, "clear_m": m.clear_m} if m else {}
    return rules.check(Observation(
        kind=kind, **sizes,
        road_width_m=road or (board or {}).get("road_width_m"),
        site=site or (board or {}).get("site"), facts=facts or {}))


def size_row(m: Measurement | None, board: dict | None, found: list[Finding]) -> Row:
    if m is None:
        return Row(state=State.UNKNOWN, title="Size not measured", detail="Tap the corners in a photo to measure it")
    cert = (board or {}).get("certificate")
    size_rules = [f for f in found if f.rule_id in ("size-by-road", "top-height", "exempt-area")]
    if cert:
        status = against_licence(m, cert)
        allowed = f"its licence allows {cert['width_m']:.1f} × {cert['height_m']:.1f} m"
        if status is Status.VIOLATION:
            return Row(state=State.BREAKS_RULE, title="Bigger than its licence", detail=f"Measured {_size(m)}, {allowed}")
        if status is Status.REVIEW:
            return Row(state=State.NEEDS_TECHNICIAN, title="May be bigger than its licence",
                       detail=f"{_size_with_margin(m)}. {allowed[0].upper()}{allowed[1:]}")
    broken = [f for f in size_rules if f.status is Status.VIOLATION]
    if broken:
        return Row(state=State.BREAKS_RULE, title="Over the legal size", detail=f"{broken[0].summary} {broken[0].detail}")
    if any(f.status is Status.REVIEW for f in size_rules):
        return Row(state=State.NEEDS_TECHNICIAN, title="Close to the legal limit", detail=_size_with_margin(m))
    if cert or any(f.status is Status.PASS for f in size_rules):
        rough = m.width_m.sigma > 0.05 * m.width_m.value
        return Row(state=State.OK, title="No sign it is too big" if rough else "Size is within limits",
                   detail=_size_with_margin(m))
    return Row(state=State.UNKNOWN, title="Size limit not known here", detail=_size_with_margin(m))


def place_row(found: Match, board: dict | None, kind: Kind) -> Row:
    where = f"Board {board['id']}, {board['street']}" if board and board["street"] else ""
    if found.outcome is Outcome.IDENTIFIED:
        return Row(state=State.OK, title="Registered here", detail=where)
    if found.outcome is Outcome.NUMBER_MISSING:
        return Row(state=State.OK, title="Matches a registered board", detail=where)
    if found.outcome is Outcome.AMBIGUOUS:
        return Row(state=State.NEEDS_TECHNICIAN, title="Two boards are registered here",
                   detail="A technician will work out which one this is")
    if found.outcome is Outcome.COPIED_NUMBER:
        return Row(state=State.BREAKS_RULE, title="Licence number belongs to another board",
                   detail=f"That number is registered for {found.number_belongs_to}")
    if found.outcome is Outcome.UNKNOWN_NUMBER:
        return Row(state=State.NEEDS_TECHNICIAN, title="Licence number not in the register",
                   detail="It may be old, misread or invented")
    if kind is Kind.SHOP_SIGN:
        return Row(state=State.UNKNOWN, title="Shop signs may not need a licence",
                   detail="A sign on its own shop front can be exempt")
    return Row(state=State.NOT_REGISTERED, title="No board registered here",
               detail="The corporation has no record within 30 m")


def health_row(problems: list[Problem], m: Measurement | None) -> Row:
    names = [PROBLEM_TEXT[p] for p in problems]
    leaning = (m is not None and m.lean_deg is not None and m.lean_sigma_deg <= LEAN_TRUST_DEG
               and m.lean_deg - m.lean_sigma_deg > LEAN_LIMIT_DEG)
    if leaning and Problem.LEANING not in problems:
        names.append(f"leaning about {m.lean_deg:.0f} degrees")
    if not names:
        return Row(state=State.OK, title="No visible problem", detail="Nothing was marked as damaged")
    text = ", ".join(names)
    return Row(state=State.NEEDS_TECHNICIAN, title="Damage or a hazard was marked", detail=text[0].upper() + text[1:])


def disagree(m: Measurement, store: Store, board_id: str) -> bool:
    """Does this size clash with the last report of the same board?"""
    for r in store.reports(board_id):
        old = r["result"].get("measured")
        if old:
            before = Measured(**old["width_m"])
            return abs(before.value - m.width_m.value) > 3 * (before.sigma**2 + m.width_m.sigma**2) ** 0.5
    return False


def check(store: Store, photos: Photos, r: CheckRequest) -> tuple[str, CheckResult]:
    here = locate(r.lat, r.lon)
    if here is None:
        raise OutsideChennai("This is outside the Greater Chennai Corporation area, so we cannot check it")
    m = measure(r.points) if r.points else None
    found = match(store.boards(), r.lat, r.lon, r.kind.value, m.width_m if m else None, r.licence_no)
    board = store.board(found.board_id) if found.board_id else None
    laws = findings_for(m, board, r.kind)
    # With two possible boards we cannot say whose licence applies.
    size = size_row(m, None if found.outcome is Outcome.AMBIGUOUS else board, laws)
    place, health = place_row(found, board, r.kind), health_row(r.problems, m)

    reasons = [row.title for row in (size, place, health)
               if row.state in (State.BREAKS_RULE, State.NEEDS_TECHNICIAN, State.NOT_REGISTERED)]
    if m and board and disagree(m, store, board["id"]):
        reasons.append("Reports give different sizes")

    danger = Problem.LOOSE in r.problems
    if danger:  # the technician must see this before anything else
        reasons = ["Parts hanging loose. Keep people away"] + [x for x in reasons if x != health.title]
    order = [State.BREAKS_RULE, State.NOT_REGISTERED, State.NEEDS_TECHNICIAN]
    worst = min((row for row in (size, place, health) if row.state in order),
                key=lambda row: order.index(row.state), default=None)
    if danger:
        headline, summary, state = "Keep away from this board", "Stand clear and call 1913 if anything could fall.", State.NEEDS_TECHNICIAN
    elif worst:
        headline, state = worst.title, worst.state
        summary = "Report it and the corporation will look into it."
    elif size.state is State.UNKNOWN or place.state is State.UNKNOWN:
        headline, summary, state = "Not enough to decide", "Nothing looks wrong, but not everything could be checked.", State.UNKNOWN
    else:
        headline, summary, state = "Looks compliant", NOT_A_CERTIFICATE, State.OK
        if board["state"] == State.BREAKS_RULE.value:
            # A technician's finding outranks a phone photo.
            headline, state = "Already found to break a rule", State.BREAKS_RULE
            summary = f"The corporation knows about this board and is dealing with it. On record: {board['state_why'].lower()}."

    cert = (board or {}).get("certificate") or {}
    result = CheckResult(
        headline=headline, summary=summary, state=state, danger=danger, size=size, place=place, health=health,
        board_id=board["id"] if board else None, street=board["street"] if board else None,
        zone_name=here.zone_name, outcome=found.outcome, measured=m,
        licensed_width_m=cert.get("width_m"), licensed_height_m=cert.get("height_m"), reasons=reasons, findings=laws)
    if r.photo_id:
        photos.blur_people(r.photo_id, _outline(r.points))
    result.compliant = state is State.OK
    check_id = store.add_check(result.board_id, r.model_dump(mode="json"), result.model_dump(mode="json"))
    if result.compliant:
        # The corporation hears about a compliant board once. Later checks only tell the person.
        result.sent = store.first_scan(board["id"], check_id)
        result.summary = (f"This is its first check, so we have told the corporation. {NOT_A_CERTIFICATE}" if result.sent
                          else f"It was checked before, so nothing was sent. {NOT_A_CERTIFICATE}")
        if result.sent:
            store.add_log(board["id"], "Citizen check", f"First check found it compliant. Measured {_size(m)}")
            if r.photo_id and not board["photo"]:
                store.update_board(board["id"], photo=r.photo_id)
    return check_id, result


def _outline(p: MeasureRequest | None) -> list[tuple[float, float]] | None:
    return [p.top_left, p.top_right, p.bottom_right, p.bottom_left] if p else None


def report(store: Store, check_id: str, note: str, contact: str) -> str:
    """Turn a check into a report. Sending the same check twice gives the same code."""
    before = store.report_for_check(check_id)
    if before:
        return before["code"]
    saved = store.check(check_id)
    if saved is None:
        raise KeyError(check_id)
    ask, result = CheckRequest(**saved["request"]), CheckResult(**saved["result"])

    board_id = result.board_id
    if board_id is None:
        # Someone may have reported it since this check, so look again before adding a record.
        again = match(store.boards(), ask.lat, ask.lon, ask.kind.value)
        board_id = again.board_id if again.outcome is Outcome.UNREGISTERED else None
    if board_id is None:
        here = locate(ask.lat, ask.lon)
        board_id = store.next_unregistered_id(here.zone_code)
        store.add_board(id=board_id, registered=0, kind=ask.kind.value, lat=ask.lat, lon=ask.lon,
                        zone_name=here.zone_name, ward=here.ward, photo=ask.photo_id,
                        state=State.NOT_REGISTERED.value, state_why=result.place.title)
        store.add_log(board_id, "System", "Record opened for a board that is not registered")
    code = store.add_report(board_id, check_id, note, contact)
    said = f"Reported: {result.headline.lower()}" + (f". Measured {_size(result.measured)}" if result.measured else "")
    store.add_log(board_id, "Citizen", said)
    if ask.photo_id:
        store.update_board(board_id, photo=ask.photo_id)

    board = store.board(board_id)
    if result.state is not State.OK:
        if not board["registered"]:
            # Opens the record again if it was closed or taken down.
            store.update_board(board_id, state=State.NOT_REGISTERED.value, state_why=result.place.title)
        elif board["state"] != State.BREAKS_RULE.value or result.state is State.BREAKS_RULE:
            # A public photo can raise an alarm but not lower one.
            store.update_board(board_id, state=result.state.value if result.state is not State.UNKNOWN
                               else State.NEEDS_TECHNICIAN.value, state_why=result.headline)
        if store.open_job(board_id) is None:
            store.add_log(board_id, "System", "Technician requested")
        store.add_job(board_id, result.reasons or ["A citizen asked for a closer look"])
    return code


TREE_JOB = "Check the trees and Green Committee permit"


def remember_trees(store: Store, finder, board_id: str) -> dict | None:
    """The first record of a board, with its trees found if nobody has marked them yet."""
    reference = store.reference(board_id)
    if reference and reference.get("trees") is None and finder is not None and finder.ready:
        found = finder.trees(reference["photo_id"], reference["corners"])
        store.set_reference_trees(board_id, trees.group(found, reference["corners"]))
        reference = store.reference(board_id)
    return reference


def look_at_trees(photos: Photos, reference: dict | None, photo_id: str | None) -> dict:
    """Compare a photo with the first record of the same board. Nothing is saved."""
    if not reference or not photo_id:
        return {"status": "unknown", "reason": "No earlier photo of the trees" if not reference else "No visit photo"}
    try:
        before = compare.read_photo(photos.path(reference["photo_id"]))
        after = compare.read_photo(photos.path(photo_id))
        if before.shape == after.shape and (before == after).all():
            raise compare.Unclear("The earlier photo was used again. Take a new photo")
        known = reference.get("trees")
        if known:
            return trees.examine(before, after, reference["corners"], known)
        if known == []:
            compare.align(before, after, reference["corners"])
            return {"status": "none"}
        # Nobody marked the trees and there is no model to find them, so compare the green areas.
        return compare.greenery(compare.align(before, after, reference["corners"]))
    except compare.Unclear as e:
        return {"status": "unknown", "reason": str(e)}


def lined_up(store: Store, photos: Photos, board_id: str, photo_id: str) -> bytes:
    """A later photo in the frame of the first one. Places it does not show stay plain."""
    reference, path = store.reference(board_id), photos.path(photo_id)
    if not reference or path is None:
        raise KeyError(photo_id)
    try:
        pair = compare.align(compare.read_photo(photos.path(reference["photo_id"])), compare.read_photo(path), reference["corners"])
    except compare.Unclear:
        raise KeyError(photo_id) from None
    picture = pair.after.copy()
    picture[~pair.visible] = (205, 226, 236)
    return cv2.imencode(".jpg", picture, [cv2.IMWRITE_JPEG_QUALITY, 88])[1].tobytes()


def trees_from_the_public(store: Store, photos: Photos, finder, board_id: str, photo_id: str) -> dict | None:
    """Every public photo that shows the same view is a free tree check. It can only ask for a visit."""
    reference = remember_trees(store, finder, board_id)
    if not reference or photo_id == reference["photo_id"]:
        return None
    found = look_at_trees(photos, reference, photo_id)
    if found["status"] == "unknown":
        return found  # most public photos show another side, and that is no news
    store.add_tree_check(board_id, "citizen", found | {"photo_id": photo_id})
    if found["status"] == "loss" and not store.tree_review(board_id):
        job = store.open_job(board_id)
        if not job or TREE_JOB not in job["reasons"]:
            store.add_job(board_id, [TREE_JOB])
            store.add_log(board_id, "System", "A public photo shows fewer trees close to the board. Technician requested")
    return found


def _start_record(store: Store, photos: Photos, board: dict, r: VisitRequest) -> None:
    """The first visit photo with the board and its trees marked becomes the record for later."""
    if store.reference(board["id"]) or not r.photo_id or not r.corners or r.trees is None:
        return
    try:
        marked = compare.Reference(photo_id=r.photo_id, corners=r.corners, by=r.technician)
        image = compare.read_photo(photos.path(r.photo_id))
        compare.align(image, image, marked.corners)
    except (ValueError, cv2.error):
        return  # the visit matters more than this
    known = trees.group([t.model_dump() for t in r.trees], marked.corners)
    store.add_reference(board["id"], marked.model_dump(mode="json") | {"trees": known})
    store.add_log(board["id"], f"Technician {r.technician}",
                  f"First record of the trees: {len(known)} in view" if known else "First record of the site: no trees in view")


# How often the trees are looked at. Any photo that shows the same view counts.
EVERY_DAYS = {"review": 30, "close": 60, "some": 180, "none": 365}
NEW_ADVERT_DAYS = 14
AFTER_REVIEW_DAYS = 183


def tree_plan(store: Store, board_id: str, today: date | None = None) -> dict:
    """When the trees at this board should next be looked at, and why."""
    reference, today = store.reference(board_id), today or datetime.now(IST).date()
    if not reference:
        return {"state": "no_record"}
    known = reference.get("trees") or []
    useful = [c for c in store.tree_checks(board_id) if c["data"]["status"] != "unknown"]
    last = _day(useful[0]["at"] if useful else reference["at"])
    review = store.past_tree_review(board_id)
    recent = review and (not review["resolved_at"] or (today - _day(review["resolved_at"])).days < AFTER_REVIEW_DAYS)
    why = "review" if recent else "close" if any(t["near"] for t in known) else "some" if known else "none"
    due = last + timedelta(days=EVERY_DAYS[why])
    if useful and useful[0]["data"].get("advert_changed") and last + timedelta(days=NEW_ADVERT_DAYS) < due:
        due, why = last + timedelta(days=NEW_ADVERT_DAYS), "new_advert"
    return {"state": "due" if today >= due else "planned", "why": why, "due_on": due.isoformat(), "last_on": last.isoformat(),
            "trees": len(known), "near": sum(t["near"] for t in known)}


def _day(iso: str) -> date:
    return datetime.fromisoformat(iso).astimezone(IST).date()


def _tree_review(store: Store, board_id: str, visit_id: int, data: dict) -> None:
    if data["greenery"]["status"] != "loss" and Problem.TREE_CUT not in data["problems"]:
        if data["greenery"]["status"] == "spread":
            store.add_log(board_id, "System", "Trees were lost along the whole street, so this is not treated as work for the board")
        return
    if data["green_permit"] == "yes" or data["storm_damage"]:
        store.add_log(board_id, "System", "Tree change recorded with a reported permit or storm")
        return
    status = "flagged" if data["green_permit"] == "no" else "check_permit"
    previous = store.tree_review(board_id)
    # A follow up is evidence for the same review. Never create a chain of repeat jobs.
    if previous:
        if previous["status"] == "flagged" or status == previous["status"]:
            return
        job_id = previous["job_id"]
    else:
        job_id = store.add_job(board_id, [TREE_JOB])["id"]
    store.open_tree_review(board_id, visit_id, status, job_id)
    store.add_log(board_id, "System", "Tree change needs review" if status == "flagged"
                  else "Check the Green Committee permit before judging the tree change")


def visit(store: Store, photos: Photos, job_id: int, r: VisitRequest, finder=None, gusts=None) -> dict:
    """Record a technician's visit and work out the board's new state from it.

    finder marks trees nobody has marked yet. gusts(lat, lon, start, end) looks up past wind.
    """
    job = next((j for j in store.open_jobs() if j["id"] == job_id), None)
    if job is None:
        raise KeyError(job_id)
    board = store.board(job["board_id"])
    kind = Kind(board["kind"])
    m = measure(r.points) if r.points else None
    laws = findings_for(m, board, kind, r.facts, r.site, r.road_width_m)
    # A tree observation is not evidence that the structure needs repair.
    size = size_row(m, board, laws)
    health = health_row([p for p in r.problems if p != Problem.TREE_CUT], m)
    broken = [f for f in laws if f.status is Status.VIOLATION]

    if not board["registered"]:
        state, why = State.NOT_REGISTERED, "Checked on site. No registration found"
    elif size.state is State.BREAKS_RULE or broken:
        state, why = State.BREAKS_RULE, size.title if size.state is State.BREAKS_RULE else broken[0].summary
    elif health.state is not State.OK:
        # A technician has been, so this now waits for the corporation.
        state, why = State.BREAKS_RULE, f"Needs repair: {health.detail[0].lower()}{health.detail[1:]}"
    elif m is None:
        # Never call a board fine when its size is still a guess.
        state, why = State.NEEDS_TECHNICIAN, "Visited, but not measured"
    elif size.state is State.NEEDS_TECHNICIAN:
        state, why = State.NEEDS_TECHNICIAN, size.title
    else:
        state, why = State.OK, "Checked on site, no problem found"

    # A follow up about trees alone cannot clear an existing structural warning.
    tree_only = job["reasons"] == [TREE_JOB] and m is None and not broken and health.state is State.OK
    if tree_only:
        state, why = board["state"], board["state_why"]
    if r.photo_id:
        if photos.path(r.photo_id) is None:
            raise ValueError("This photo is missing. Choose it again or continue without a photo")
        photos.blur_people(r.photo_id, _outline(r.points))
    reference = remember_trees(store, finder, board["id"])
    seen = trees.answered(look_at_trees(photos, reference, r.photo_id), r.tree_answers)
    if seen["status"] in ("loss", "spread") and gusts:
        seen["gust"] = gusts(board["lat"], board["lon"], _day(reference["at"]), datetime.now(IST).date())
    data = r.model_dump(mode="json", exclude={"trees", "corners"}) | {
        "greenery": seen, "tree_only": tree_only,
        "measured": m.model_dump() if m else None, "size": size.model_dump(mode="json"),
        "health": health.model_dump(mode="json"), "findings": [f.model_dump(mode="json") for f in laws]}
    changes = {} if tree_only else {"state": state.value, "state_why": why}
    if r.photo_id:
        changes["photo"] = r.photo_id
    if r.road_width_m:
        changes["road_width_m"] = r.road_width_m
    if r.site:
        changes["site"] = r.site
    with store.transaction():
        if (store.open_job(board["id"]) or {}).get("id") != job_id:
            raise KeyError(job_id)
        visit_id = store.add_visit(board["id"], job_id, r.technician, data)
        if reference and r.photo_id:
            store.add_tree_check(board["id"], f"Technician {r.technician}", seen | {"photo_id": r.photo_id, "visit_id": visit_id})
        store.finish_job(job_id)
        if changes:
            store.update_board(board["id"], **changes)
        text = "Tree follow up recorded" if tree_only else why + (f". Measured {_size(m)}" if m else "")
        store.add_log(board["id"], f"Technician {r.technician}", text)
        _start_record(store, photos, board, r)
        _tree_review(store, board["id"], visit_id, data)
        return store.board(board["id"]) | {"greenery": data["greenery"], "tree_review": store.tree_review(board["id"])}


def notice_info(board: dict) -> dict:
    """Rule 329 concerns licensed hoardings. Dates are Chennai calendar days."""
    licensed = board["kind"] == Kind.HOARDING and board["registered"] and board["licence_no"]
    days = rules.load_book("hoarding")["notice"]["reply_days"] if licensed else None
    received = board["notice_received_on"]
    due = date.fromisoformat(received) + timedelta(days=days) if received and days else None
    return {"notice_due": due.isoformat() if due else None, "notice_days": days,
            "can_draft_notice": bool(licensed and not board["notice_at"] and board["state"] == State.BREAKS_RULE)}


def approve_reference(store: Store, photos: Photos, board_id: str, r: compare.Reference, finder=None) -> dict:
    """An officer selects the original view. New reports never replace it."""
    if store.board(board_id) is None:
        raise KeyError(board_id)
    if store.reference(board_id):
        raise ValueError("A reference photo is already saved for this board")
    compare.read_photo(photos.path(r.photo_id))
    photos.blur_people(r.photo_id)
    # Reject an unusable reference now, while the officer can still choose another view.
    image = compare.read_photo(photos.path(r.photo_id))
    compare.align(image, image, r.corners)
    with store.transaction():
        if store.reference(board_id) or store.board(board_id)["state"] == "removed":
            raise ValueError("This board already has a reference or was taken down. Refresh the board")
        store.add_reference(board_id, r.model_dump(mode="json"))
        store.add_log(board_id, "Officer", "Reference photo approved for site checks")
    return remember_trees(store, finder, board_id)


def mark_trees(store: Store, board_id: str, marked: list[Tree]) -> dict:
    """An officer corrects which trees are in the first record. Earlier comparisons stay as they were."""
    reference = store.reference(board_id)
    if not reference:
        raise ValueError("Save a first photo of this board before marking its trees")
    known = trees.group([t.model_dump() for t in marked], reference["corners"])
    store.set_reference_trees(board_id, known)
    store.add_log(board_id, "Officer", f"Trees in the first record marked again: {len(known)}")
    return store.reference(board_id)


def check_removal(store: Store, photos: Photos, board_id: str, content: bytes) -> dict:
    board = store.board(board_id)
    if board is None:
        raise KeyError(board_id)
    reference = store.reference(board_id)
    if not board["notice_at"] or not reference:
        raise ValueError("Open a notice and approve a photo of the board before checking removal")
    before = compare.read_photo(photos.path(reference["photo_id"]))
    photo = photos.add(content)
    photos.blur_people(photo.id)
    after = compare.read_photo(photos.path(photo.id))
    result = compare.removal(compare.align(before, after, reference["corners"]))
    data = result | {"before_id": reference["photo_id"], "photo_id": photo.id}
    key = store.add_removal_check(board_id, board["notice_at"], data)
    return data | {"proof_id": key}


def decide(store: Store, board_id: str, action: Decision, note: str, received_on: date | None = None,
           proof_id: str | None = None, confirmed: bool = False, photos: Photos | None = None) -> dict:
    """Record what an officer decided, including any change to a running notice."""
    with store.transaction():
        board = store.board(board_id)
        if board is None:
            raise KeyError(board_id)
        if action is Decision.REMOVED:
            proof = store.pending_removal(proof_id, board_id, board["notice_at"]) if proof_id and confirmed else None
            if not proof or not photos or not all(photos.path(proof[k]) for k in ("before_id", "photo_id")):
                raise ValueError("Check both photos and confirm removal for this notice first")
            store.confirm_removal(proof_id)
        elif proof_id or confirmed:
            raise ValueError("Only confirm a photo when verifying removal")
        _apply_decision(store, board, action, note, received_on)
        return store.board(board_id)


def _apply_decision(store: Store, board: dict, action: Decision, note: str, received_on: date | None) -> None:
    board_id = board["id"]
    if received_on is not None and action is not Decision.NOTICE_RECEIVED:
        raise ValueError("Only enter a receipt date when recording delivery")
    if note:
        store.add_log(board_id, OFFICER_NOTE, note)
    if action is Decision.SEND_TECHNICIAN:
        store.add_job(board_id, [note or "An officer asked for a visit"])
        store.add_log(board_id, "Officer", "Sent a technician")
    elif action is Decision.RESOLVE_TREES:
        review = store.tree_review(board_id)
        if not review or not note.strip():
            raise ValueError("An open tree review and a note explaining the decision are required")
        job = store.open_job(board_id)
        if job and job["id"] == review["job_id"] and job["reasons"] == [TREE_JOB]:
            store.finish_job(job["id"])
        store.resolve_tree_review(board_id)
        store.add_log(board_id, "Officer", "Tree review completed")
    elif action is Decision.NOTICE_SENT:
        if board["notice_at"]:
            raise ValueError("A notice is already open for this board")
        if board["state"] in ("closed", "removed"):
            raise ValueError("This board is already closed")
        store.update_board(board_id, notice_at=datetime.now(timezone.utc).isoformat())
        store.add_log(board_id, "Officer", "Notice sent. Waiting for proof of delivery")
    elif action is Decision.NOTICE_RECEIVED:
        if not board["notice_at"] or board["notice_received_on"]:
            raise ValueError("There is no notice waiting for delivery")
        sent = datetime.fromisoformat(board["notice_at"]).astimezone(IST).date()
        if received_on is None or not sent <= received_on <= datetime.now(IST).date():
            raise ValueError("Enter the date of delivery, from the day the notice was sent through today")
        store.update_board(board_id, notice_received_on=received_on.isoformat())
        store.add_log(board_id, "Officer", f"Notice received on {received_on:%d %b %Y}")
    elif action is Decision.REMOVED:
        store.update_board(board_id, state="removed", state_why="Taken down", notice_at=None, notice_received_on=None)
        store.add_log(board_id, "Officer", "Removal confirmed after comparing site photos")
    else:
        # Closing a board nobody registered does not make it registered, so it is not "ok".
        state = State.OK.value if board["registered"] else "closed"
        store.update_board(board_id, state=state, state_why="Closed by an officer", notice_at=None, notice_received_on=None)
        store.add_log(board_id, "Officer", "Closed with no action")
    if action in (Decision.REMOVED, Decision.NO_ACTION):
        job = store.open_job(board_id)
        if job:
            store.finish_job(job["id"])


def is_urgent(store: Store, board: dict) -> bool:
    """Are parts hanging loose, as far as the last visit and any later report say?"""
    return Problem.LOOSE in open_problems(store, board)


def open_problems(store: Store, board: dict) -> set[Problem]:
    """Damage nobody has cleared yet, from the last visit and any report after it."""
    if board["state"] not in (State.BREAKS_RULE, State.NOT_REGISTERED, State.NEEDS_TECHNICIAN):
        return set()
    last = next((v for v in store.visits(board["id"]) if not v["data"].get("tree_only")), None)
    found = set(last["data"]["problems"]) if last else set()
    for r in store.reports(board["id"]):
        if last is None or r["at"] > last["at"]:
            found |= set(r["request"]["problems"])
    return {Problem(p) for p in found}


def failure_wind_of(store: Store, board: dict) -> float | None:
    """Expected failure wind from the newest size we know. None without a stability certificate."""
    if not board["certificate"]:
        return None
    cert, size = Certificate(**board["certificate"]), latest_measurement(store, board["id"])
    if size:
        return physics.failure_wind(size["width_m"]["value"], size["height_m"]["value"], size["clear_m"]["value"], cert)
    return cert.design_wind_kmh


def latest_news(store: Store, board_id: str) -> dict | None:
    """The newest thing a person did. System entries only follow from those."""
    log = store.log(board_id)
    return next((e for e in log if e["who"] not in ("System", OFFICER_NOTE)), log[0] if log else None)


def latest_measurement(store: Store, board_id: str) -> dict | None:
    """The newest size we have, with who took it. A technician's always beats a citizen's."""
    for v in store.visits(board_id):
        if v["data"].get("measured"):
            return v["data"]["measured"] | {"by": "technician", "at": v["at"]}
    for r in store.reports(board_id):
        if r["result"].get("measured"):
            return r["result"]["measured"] | {"by": "citizen", "at": r["at"]}
    return None


def details(store: Store, board_id: str) -> dict:
    """Everything the corporation's board page shows."""
    board = store.board(board_id)
    if board is None:
        raise KeyError(board_id)
    cert, size = board["certificate"], latest_measurement(store, board_id)
    w, h, gap = ((size["width_m"]["value"], size["height_m"]["value"], size["clear_m"]["value"]) if size
                 else (cert["width_m"], cert["height_m"], cert["clear_m"]) if cert else (None, None, None))
    too_big = bool(cert and size) and against_licence(Measurement(**size), cert) is Status.VIOLATION
    fails = failure_wind_of(store, board)
    visits = store.visits(board_id)
    inspection = next((v for v in visits if not v["data"].get("tree_only")), None)
    survey = next((v for v in visits if v["data"].get("structure")), None)
    return board | notice_info(board) | {
        "structure": survey["data"]["structure"] | {"at": survey["at"]} if survey else None,
        "reference": store.reference(board_id), "removals": store.removals(board_id),
        "tree_review": store.tree_review(board_id), "tree_checks": store.tree_checks(board_id),
        "tree_plan": tree_plan(store, board_id),
        "urgent": is_urgent(store, board), "measured": size, "failure_wind_kmh": round(fails) if fails else None,
        "fall_depth_m": round(gap + h, 1) if w else None,
        "fee_lost_rs": fees.yearly_shortfall(w, h, cert["width_m"], cert["height_m"]) if too_big else None,
        "findings": inspection["data"]["findings"] if inspection else
                    next((r["result"]["findings"] for r in store.reports(board_id)), []),
        "job": store.open_job(board_id), "visits": visits, "log": store.log(board_id),
        "reports": [{"code": r["code"], "at": r["at"], "note": r["note"], "headline": r["result"]["headline"],
                     "problems": r["request"]["problems"], "photo": r["request"]["photo_id"]}
                    for r in store.reports(board_id)]}
