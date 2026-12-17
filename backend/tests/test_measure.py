"""Photograph an imaginary board with a known size, then check we get that size back."""
import numpy as np
import pytest
from pydantic import ValidationError

from hoarding.measure import MeasureRequest, Scale, measure

W, H = 4000, 3000
F35 = 26.0


def photo(width=12.0, height=6.0, gap=4.0, ahead=20.0, turn=0.0, pitch=0.0, lean=0.0, eye=1.5):
    """Where the five points land in the picture. Angles in degrees, lengths in metres."""
    f = np.hypot(W, H) * F35 / 43.27
    t, p, k = np.radians([turn, pitch, lean])
    along = np.array([np.cos(t), 0, np.sin(t)])
    out = np.array([-np.sin(t), 0, np.cos(t)])
    up = np.array([0, np.cos(k), 0]) + out * np.sin(k)
    foot = np.array([0, -eye, ahead])
    bl = foot + up * gap - along * width / 2
    world = dict(bottom_left=bl, bottom_right=bl + along * width, top_left=bl + up * height,
                 top_right=bl + along * width + up * height, foot=foot)
    tilt = np.array([[1, 0, 0], [0, np.cos(p), -np.sin(p)], [0, np.sin(p), np.cos(p)]])
    points = {}
    for name, point in world.items():
        x, y, z = tilt @ point
        points[name] = (W / 2 + f * x / z, H / 2 - f * y / z)
    return points, float(np.hypot(foot[0], foot[2]))


def run(points, scale, metres, **extra):
    return measure(MeasureRequest(image_width=W, image_height=H, scale=scale, metres=metres,
                                  f35_mm=F35, **points, **extra))


@pytest.mark.parametrize("turn,pitch", [(0, 0), (30, 0), (-35, 0), (20, 10)])
def test_ground_distance_recovers_the_size(turn, pitch):
    points, ahead = photo(turn=turn, pitch=pitch)
    m = run(points, Scale.GROUND, ahead, pitch_deg=pitch, roll_deg=0)
    assert m.width_m.value == pytest.approx(12, abs=0.15)
    assert m.height_m.value == pytest.approx(6, abs=0.1)
    assert m.clear_m.value == pytest.approx(4, abs=0.1)
    assert m.width_m.sigma < 0.4


def test_phone_height_works_but_is_much_less_sure():
    points, ahead = photo()
    sure = run(points, Scale.GROUND, ahead)
    rough = run(points, Scale.PHONE, 1.5)
    assert rough.width_m.value == pytest.approx(12, abs=0.3)
    assert rough.width_m.sigma > 2 * sure.width_m.sigma


@pytest.mark.parametrize("lean", [0, 5, 10])
def test_lean_is_measured(lean):
    points, ahead = photo(lean=lean, pitch=8)
    m = run(points, Scale.GROUND, ahead, pitch_deg=8, roll_deg=0)
    # Small errors always push the angle away from zero, so allow more room there.
    assert m.lean_deg == pytest.approx(lean, abs=1.5)


def test_no_sensor_means_no_lean():
    points, ahead = photo()
    assert run(points, Scale.GROUND, ahead).lean_deg is None


def test_unknown_camera_is_less_sure():
    points, ahead = photo()
    known = run(points, Scale.GROUND, ahead)
    guess = measure(MeasureRequest(image_width=W, image_height=H, scale=Scale.GROUND, metres=ahead, **points))
    assert guess.width_m.sigma > 2 * known.width_m.sigma


def test_corners_in_the_wrong_order_are_refused():
    points, _ = photo()
    points["top_left"], points["top_right"] = points["top_right"], points["top_left"]
    with pytest.raises(ValidationError, match="Tap them again"):
        run(points, Scale.GROUND, 20)


def test_foot_above_the_board_is_refused():
    points, _ = photo()
    points["foot"] = (W / 2, 10)
    with pytest.raises(ValidationError, match="below the board"):
        run(points, Scale.GROUND, 20)


def test_error_margins_are_honest():
    """Tap with real errors many times. About 68% of answers should be within one sigma."""
    rng = np.random.default_rng(3)
    points, ahead = photo(turn=25)
    hits = 0
    for _ in range(80):
        shaky = {k: tuple(np.array(v) + rng.normal(0, 4, 2)) for k, v in points.items()}
        m = measure(MeasureRequest(image_width=W, image_height=H, scale=Scale.GROUND,
                                   metres=ahead + rng.normal(0, 0.1), f35_mm=F35 * (1 + rng.normal(0, 0.015)), **shaky))
        hits += abs(m.width_m.value - 12) < m.width_m.sigma
    assert 0.5 < hits / 80 < 0.86
