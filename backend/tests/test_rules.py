import pytest

from hoarding.models import Kind, Measured, Status, Zone
from hoarding.rules import BOOKS, CHECKS, chance_over, check, load_book


def by_id(o):
    return {f.rule_id: f for f in check(o)}


def test_demo_board_breaks_size_and_height(oversized):
    found = by_id(oversized)
    assert found["size-by-road"].status == Status.VIOLATION
    assert found["top-height"].status == Status.VIOLATION


def test_board_exactly_at_the_limit_passes(oversized):
    oversized.width_m = Measured(value=12)
    oversized.height_m = Measured(value=6)
    assert by_id(oversized)["size-by-road"].status == Status.PASS


def test_small_excess_with_large_error_asks_for_review(oversized):
    oversized.width_m = Measured(value=12.7, sigma=0.5)
    oversized.height_m = Measured(value=5, sigma=0.1)
    assert by_id(oversized)["size-by-road"].status == Status.REVIEW


def test_legal_board_measured_slightly_over_is_left_alone(oversized):
    oversized.width_m = Measured(value=12.1, sigma=0.2)
    oversized.height_m = Measured(value=6, sigma=0.1)
    assert by_id(oversized)["size-by-road"].status == Status.PASS


@pytest.mark.parametrize("road,limit", [(9.1, 8), (15, 8), (15.1, 10), (30, 10), (30.1, 12)])
def test_road_band_edges(oversized, road, limit):
    oversized.road_width_m = road
    assert f"limit {limit} m" in by_id(oversized)["size-by-road"].detail


def test_narrow_road_is_not_called_a_violation(oversized):
    oversized.road_width_m = 8
    assert by_id(oversized)["size-by-road"].status == Status.REVIEW


def test_unchecked_facts_stay_unknown(oversized):
    assert by_id(oversized)["licence-shown"].status == Status.UNKNOWN
    oversized.facts["licence_displayed"] = False
    assert by_id(oversized)["licence-shown"].status == Status.VIOLATION


def test_banned_site(oversized):
    oversized.site = "median"
    assert by_id(oversized)["site-road"].status == Status.VIOLATION


def test_banner_has_tighter_limits_than_a_hoarding(oversized):
    oversized.width_m, oversized.height_m = Measured(value=10), Measured(value=5)
    assert by_id(oversized)["size-by-road"].status == Status.PASS
    oversized.kind = Kind.BANNER
    assert by_id(oversized)["size-by-road"].status == Status.VIOLATION


def test_big_shop_sign_needs_a_person_not_a_verdict(oversized):
    oversized.kind = Kind.SHOP_SIGN
    assert by_id(oversized)["exempt-area"].status == Status.REVIEW
    oversized.width_m, oversized.height_m = Measured(value=3), Measured(value=1)
    assert by_id(oversized)["exempt-area"].status == Status.PASS


def test_highway_land_uses_the_highway_book(oversized):
    oversized.zone = Zone.HIGHWAY
    assert "right-of-way" in by_id(oversized)


def test_chance_over_is_half_at_the_limit():
    assert chance_over(Measured(value=12.01, sigma=0.5), 12) == pytest.approx(0.5)


@pytest.mark.parametrize("name", [p.stem for p in BOOKS.glob("*.yaml")])
def test_rulebooks_are_well_formed(name):
    book = load_book(name)
    assert book["source"].startswith("https://")
    assert book["rules"]
    for rule in book["rules"]:
        assert rule["kind"] in CHECKS and rule["clause"] and rule["summary"]
