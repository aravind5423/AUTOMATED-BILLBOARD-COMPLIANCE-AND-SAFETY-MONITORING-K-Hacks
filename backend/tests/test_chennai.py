import pytest

from hoarding.chennai import _wards, distance_m, locate


@pytest.mark.parametrize("name,lat,lon,zone", [
    ("Marina lighthouse", 13.0395, 80.2790, 9),
    ("Anna Nagar Tower Park", 13.0868, 80.2143, 8),
    ("Sholinganallur junction", 12.9010, 80.2279, 15),
    ("Chennai Central", 13.0827, 80.2750, 5),
])
def test_known_places_fall_in_the_right_zone(name, lat, lon, zone):
    assert locate(lat, lon).zone == zone


@pytest.mark.parametrize("name,lat,lon", [
    ("Coimbatore", 11.0168, 76.9558), ("Bay of Bengal", 13.05, 80.40), ("Tambaram", 12.9249, 80.1000),
])
def test_outside_the_corporation(name, lat, lon):
    assert locate(lat, lon) is None


def test_all_wards_and_zones_are_present():
    assert sorted(w["ward"] for w in _wards()) == list(range(1, 201))
    assert {w["zone"] for w in _wards()} == set(range(1, 16))


def test_distance():
    assert distance_m(13.0, 80.2, 13.001, 80.2) == pytest.approx(111, abs=1)
    assert distance_m(13.0, 80.2, 13.0, 80.201) == pytest.approx(108, abs=1)
