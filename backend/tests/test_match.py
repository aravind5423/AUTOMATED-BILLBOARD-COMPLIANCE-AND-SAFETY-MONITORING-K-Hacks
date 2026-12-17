import pytest

from hoarding import sample
from hoarding.match import Outcome, match, plain
from hoarding.models import Measured
from hoarding.store import Store

TEY_0142 = (13.04037, 80.24735)


@pytest.fixture
def boards():
    s = Store(":memory:")
    sample.fill(s)
    return s.boards()


def add(boards, board_id, lat, lon, registered=1, width=12.0):
    boards.append({**boards[0], "id": board_id, "lat": lat, "lon": lon, "registered": registered,
                   "licence_no": board_id if registered else None,
                   "certificate": {"width_m": width, "height_m": 6} if registered else None})


def test_location_alone_finds_the_board(boards):
    m = match(boards, 13.0405, 80.2474, "hoarding")
    assert (m.outcome, m.board_id) == (Outcome.NUMBER_MISSING, "TEY 0142")


def test_misread_number_still_matches_nearby(boards):
    m = match(boards, *TEY_0142, "hoarding", licence_no="tey o142")
    assert (m.outcome, m.board_id) == (Outcome.IDENTIFIED, "TEY 0142")


def test_number_from_another_street_is_caught(boards):
    m = match(boards, *TEY_0142, "hoarding", licence_no="SHO/0077")
    assert (m.outcome, m.board_id, m.number_belongs_to) == (Outcome.COPIED_NUMBER, "TEY 0142", "SHO 0077")


def test_number_nobody_issued(boards):
    assert match(boards, *TEY_0142, "hoarding", licence_no="XYZ 9999").outcome == Outcome.UNKNOWN_NUMBER


def test_nothing_registered_here(boards):
    m = match(boards, 13.0600, 80.2300, "hoarding")
    assert (m.outcome, m.board_id) == (Outcome.UNREGISTERED, None)


def test_second_report_joins_the_same_unregistered_board(boards):
    add(boards, "TEY U001", 13.0600, 80.2300, registered=0)
    assert match(boards, 13.0601, 80.2300, "hoarding").board_id == "TEY U001"


def test_size_separates_two_close_boards(boards):
    add(boards, "TEY 0900", 13.04037, 80.24740, width=4)
    assert match(boards, *TEY_0142, "hoarding").outcome == Outcome.AMBIGUOUS
    assert match(boards, *TEY_0142, "hoarding", width=Measured(value=12)).board_id == "TEY 0142"
    assert match(boards, *TEY_0142, "hoarding", width=Measured(value=4)).board_id == "TEY 0900"


def test_a_banner_is_not_matched_to_a_hoarding(boards):
    assert match(boards, *TEY_0142, "banner").outcome == Outcome.UNREGISTERED


def test_plain():
    assert plain(" tey/O-142 ") == plain("TEY0142")
