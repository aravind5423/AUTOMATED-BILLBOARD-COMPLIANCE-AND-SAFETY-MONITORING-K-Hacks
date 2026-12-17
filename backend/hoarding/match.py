"""Work out which board someone is standing in front of.

Location is the main key, because an illegal board often has no number to read. A licence
number is a cross check that also catches numbers copied from somewhere else.
"""
from enum import Enum

from pydantic import BaseModel

from .chennai import distance_m
from .models import Measured

# Phone location is often off by 10 to 20 m in a street, so look a little wider.
REACH_M = 30
# Two boards this close in score cannot be told apart safely.
TOO_CLOSE = 6


class Outcome(str, Enum):
    IDENTIFIED = "identified"
    NUMBER_MISSING = "number_missing"
    COPIED_NUMBER = "copied_number"
    UNKNOWN_NUMBER = "unknown_number"
    UNREGISTERED = "unregistered"
    AMBIGUOUS = "ambiguous"


class Match(BaseModel):
    outcome: Outcome
    board_id: str | None = None
    # Where the licence number on the board really belongs, if that is somewhere else.
    number_belongs_to: str | None = None


def plain(number: str) -> str:
    """Ignore spaces, marks and letters that are easily misread: 'tey/O142' is 'TEY0142'."""
    swaps = str.maketrans({"O": "0", "Q": "0", "I": "1", "L": "1", "S": "5", "B": "8", "Z": "2"})
    return "".join(c for c in number.upper() if c.isalnum()).translate(swaps)


def _score(board: dict, away: float, width: Measured | None) -> float:
    """Lower is better. Distance in metres, plus a push away from boards of another size."""
    if width is None or not board["certificate"]:
        return away
    return away + 2 * abs(board["certificate"]["width_m"] - width.value)


def match(boards: list[dict], lat: float, lon: float, kind: str,
          width: Measured | None = None, licence_no: str | None = None) -> Match:
    near = []
    for b in boards:
        away = distance_m(lat, lon, b["lat"], b["lon"])
        if away <= REACH_M and b["kind"] == kind and b["state"] != "removed":
            near.append((_score(b, away, width), b))
    near.sort(key=lambda pair: pair[0])
    registered = [(s, b) for s, b in near if b["registered"]]

    if licence_no and plain(licence_no):
        # Compare with boards nearby first, then the whole register.
        owner = next((b for _, b in registered if plain(b["licence_no"]) == plain(licence_no)), None)
        if owner:
            return Match(outcome=Outcome.IDENTIFIED, board_id=owner["id"])
        here = near[0][1]["id"] if near else None
        owner = next((b for b in boards if b["registered"] and plain(b["licence_no"]) == plain(licence_no)), None)
        if owner:
            return Match(outcome=Outcome.COPIED_NUMBER, board_id=here, number_belongs_to=owner["id"])
        return Match(outcome=Outcome.UNKNOWN_NUMBER, board_id=here)

    if registered:
        if len(registered) > 1 and registered[1][0] - registered[0][0] < TOO_CLOSE:
            return Match(outcome=Outcome.AMBIGUOUS, board_id=registered[0][1]["id"])
        return Match(outcome=Outcome.NUMBER_MISSING, board_id=registered[0][1]["id"])
    # Someone may have reported this unregistered board before. Join that record.
    return Match(outcome=Outcome.UNREGISTERED, board_id=near[0][1]["id"] if near else None)
