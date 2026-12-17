"""Size a billboard from one photo without climbing it.

A photo gives a board's shape but not its size. The user taps five points: the four corners
and the foot of the pole. One real distance then sets the scale.

How it works
1. The four corners of a flat rectangle fix how it is turned towards the camera, if we know
   the camera's focal length. The result is right in shape but has no units.
2. A known length turns it into metres. That is either the distance along the ground to the
   foot of the pole, or the height the phone was held at.
3. Taps and lengths are never exact, so we repeat the sum many times with small random errors.
   The spread of the answers is the error margin we report.

The board is assumed flat and rectangular, with the pole below it in the same plane.
"""
from enum import Enum

import numpy as np
from pydantic import BaseModel, Field, model_validator

from .models import Measured

RUNS = 400
FULL_FRAME_DIAGONAL_MM = 43.27
TYPICAL_PHONE_F35 = 26.0


class Scale(str, Enum):
    GROUND = "ground_distance"  # tape or laser, along the ground to the foot of the pole
    PHONE = "phone_height"  # how high the phone was held above the ground


class MeasureRequest(BaseModel):
    image_width: int = Field(gt=0)
    image_height: int = Field(gt=0)
    # Pixels from the top left of the photo.
    top_left: tuple[float, float]
    top_right: tuple[float, float]
    bottom_right: tuple[float, float]
    bottom_left: tuple[float, float]
    foot: tuple[float, float]
    scale: Scale
    metres: float = Field(gt=0, le=200)
    # Focal length as if on a 35 mm camera, from the photo's metadata.
    f35_mm: float | None = Field(default=None, gt=5, lt=400)
    # Tilt of the phone when the photo was taken, if its sensors gave one. Degrees.
    # pitch: camera pointing up is positive. roll: clockwise is positive.
    pitch_deg: float | None = Field(default=None, gt=-90, lt=90)
    roll_deg: float | None = Field(default=None, gt=-90, lt=90)

    @model_validator(mode="after")
    def corners_make_a_board(self):
        pts = [self.top_left, self.top_right, self.bottom_right, self.bottom_left]
        turns = []
        for i in range(4):
            (ax, ay), (bx, by), (cx, cy) = pts[i], pts[(i + 1) % 4], pts[(i + 2) % 4]
            turns.append((bx - ax) * (cy - by) - (by - ay) * (cx - bx))
        # Image y points down, so going clockwise gives positive turns at every corner.
        if min(turns) <= 0:
            raise ValueError("The four corners do not make a board shape. Tap them again")
        if self.foot[1] <= max(self.bottom_left[1], self.bottom_right[1]):
            raise ValueError("The foot of the pole must be below the board")
        return self


class Measurement(BaseModel):
    width_m: Measured
    height_m: Measured
    clear_m: Measured
    # Away from upright, in degrees. None when the phone gave no tilt reading.
    lean_deg: float | None
    lean_sigma_deg: float | None


def _homography(q: np.ndarray) -> np.ndarray:
    """Map the unit square to each set of four points. q has shape (runs, 4, 2)."""
    square = np.array([(0, 0), (1, 0), (1, 1), (0, 1)], float)
    n = len(q)
    a = np.zeros((n, 8, 8))
    b = np.zeros((n, 8))
    for i, (u, v) in enumerate(square):
        x, y = q[:, i, 0], q[:, i, 1]
        a[:, 2 * i, 0], a[:, 2 * i, 1], a[:, 2 * i, 2] = u, v, 1
        a[:, 2 * i, 6], a[:, 2 * i, 7] = -u * x, -v * x
        a[:, 2 * i + 1, 3], a[:, 2 * i + 1, 4], a[:, 2 * i + 1, 5] = u, v, 1
        a[:, 2 * i + 1, 6], a[:, 2 * i + 1, 7] = -u * y, -v * y
        b[:, 2 * i], b[:, 2 * i + 1] = x, y
    h = np.linalg.solve(a, b[..., None])[..., 0]
    return np.concatenate([h, np.ones((n, 1))], axis=1).reshape(n, 3, 3)


def _unit(v: np.ndarray) -> np.ndarray:
    return v / np.linalg.norm(v, axis=1, keepdims=True)


def _dot(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    return np.sum(a * b, axis=1)


def measure(r: MeasureRequest, tap_px: float | None = None, seed: int = 0) -> Measurement:
    """tap_px is how far off a point usually is. Default: 0.1% of the photo's longer side, for taps and
    for corners found by outline.py. On our drawn test photo the found ones were off by about that."""
    rng = np.random.default_rng(seed)  # fixed seed: the same photo gives the same answer
    longer = max(r.image_width, r.image_height)
    tap = tap_px if tap_px is not None else longer * 0.001

    diagonal = float(np.hypot(r.image_width, r.image_height))
    f35 = r.f35_mm or TYPICAL_PHONE_F35
    f = diagonal * f35 / FULL_FRAME_DIAGONAL_MM
    # Metadata is close. A guess for an unknown phone is not.
    f_runs = f * (1 + rng.normal(0, 0.015 if r.f35_mm else 0.08, RUNS))

    pts = np.array([r.bottom_left, r.bottom_right, r.top_right, r.top_left, r.foot], float)
    pts = pts - [r.image_width / 2, r.image_height / 2]
    pts[:, 1] *= -1  # y up from here on
    q = (pts + rng.normal(0, tap, (RUNS, 5, 2))) / f_runs[:, None, None]

    h = _homography(q[:, :4])
    across, up_board, corner = h[:, :, 0], h[:, :, 1], h[:, :, 2]  # no units yet
    normal = np.cross(across, up_board)
    ray = np.concatenate([q[:, 4], np.ones((RUNS, 1))], axis=1)
    foot = ray * (_dot(normal, corner) / _dot(normal, ray))[:, None]  # where the ray meets the plane

    up = _unit(up_board)  # along the pole
    if r.pitch_deg is not None:
        p = np.radians(r.pitch_deg + rng.normal(0, 0.5, RUNS))
        k = np.radians((r.roll_deg or 0) + rng.normal(0, 0.5, RUNS))
        # Straight up, seen from the camera: x right, y up, z forward.
        up = np.stack([-np.sin(k) * np.cos(p), np.cos(k) * np.cos(p), np.sin(p)], axis=1)

    drop = -_dot(foot, up)  # how far the foot is below the camera
    if r.scale is Scale.GROUND:
        along = np.linalg.norm(foot + up * drop[:, None], axis=1)
        s = (r.metres + rng.normal(0, 0.1, RUNS)) / along
    else:
        s = (r.metres + rng.normal(0, 0.07, RUNS)) / np.where(np.abs(drop) < 1e-6, 1e-6, drop)

    mid_bottom = corner + across / 2
    lean = None
    if r.pitch_deg is not None:
        lean = np.degrees(np.arccos(np.clip(_dot(_unit(up_board), up), -1, 1)))

    def spread(x: np.ndarray) -> Measured:
        low, mid, high = np.percentile(x, [16, 50, 84])
        if not mid > 0:
            raise ValueError("These points do not fit the distance given. Check both and try again")
        return Measured(value=round(float(mid), 2), sigma=round(float(high - low) / 2, 2))

    return Measurement(
        width_m=spread(np.linalg.norm(across, axis=1) * s),
        height_m=spread(np.linalg.norm(up_board, axis=1) * s),
        clear_m=spread(np.linalg.norm(mid_bottom - foot, axis=1) * s),
        lean_deg=None if lean is None else round(float(np.median(lean)), 1),
        lean_sigma_deg=None if lean is None else round(float(np.std(lean)), 1),
    )
