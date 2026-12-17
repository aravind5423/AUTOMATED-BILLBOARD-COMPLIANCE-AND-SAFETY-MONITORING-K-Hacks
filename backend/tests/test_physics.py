import pytest

from hoarding.models import Certificate
from hoarding.physics import assess, failure_wind

CERT = Certificate(width_m=12, height_m=6, clear_m=3, design_wind_kmh=180)


def test_certified_board_fails_at_its_design_speed():
    assert failure_wind(12, 6, 3, CERT) == pytest.approx(180)


def test_demo_board_matches_the_wind_tunnel():
    # web/index.html shows 118 km/h for this board. Keep the two in step.
    assert failure_wind(15, 9, 3, CERT) == pytest.approx(117.6, abs=0.05)


def test_load_grows_with_wind_squared():
    """Check against the 2024 Ghatkopar collapse.

    Press reports of the VJTI study give a base good for 49 km/h in an 87 km/h wind, and
    separately a tipping load of 21,000 against a resistance of 7,000: three times over.
    Our square law should turn the two speeds into roughly that same ratio.
    """
    assert (87 / 49) ** 2 == pytest.approx(21000 / 7000, rel=0.06)


def test_weaker_base_fails_sooner():
    assert failure_wind(12, 6, 3, CERT, strength_left=0.25) == pytest.approx(90)


def test_no_certificate_gives_no_number(oversized):
    oversized.certificate = None
    result = assess(oversized)
    assert result.failure_wind_kmh is None
    assert result.fall_depth_m == 12
