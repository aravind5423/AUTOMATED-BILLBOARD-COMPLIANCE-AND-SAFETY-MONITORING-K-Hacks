"""Failure wind speed and fall zone for a billboard standing on the ground.

A screening estimate. It ignores design safety margins, gust dynamics, the frame and the
soil, so use it to decide what to inspect first, never to certify a structure.
"""
from math import sqrt

from pydantic import BaseModel

from .models import Certificate, Observation


class Safety(BaseModel):
    failure_wind_kmh: float | None
    note: str
    # Ground the board could cover if it tips over at the base, towards either side.
    fall_width_m: float
    fall_depth_m: float


def tipping_shape(width: float, height: float, clear: float) -> float:
    """Area times the height of its centre, in cubic metres.

    Tipping load at the base is this times a constant times wind speed squared.
    """
    return width * height * (clear + height / 2)


def failure_wind(width: float, height: float, clear: float, cert: Certificate,
                 strength_left: float = 1.0) -> float:
    """Wind speed (km/h) at which this board loads its base to the certified maximum.

    strength_left is the share of the base's strength that remains, from 0 to 1.
    """
    certified = tipping_shape(cert.width_m, cert.height_m, cert.clear_m)
    actual = tipping_shape(width, height, clear)
    return cert.design_wind_kmh * sqrt(strength_left * certified / actual)


def assess(o: Observation) -> Safety:
    w, h, c = o.width_m.value, o.height_m.value, o.clear_m.value
    zone = {"fall_width_m": w, "fall_depth_m": c + h}
    if o.certificate is None:
        return Safety(failure_wind_kmh=None, **zone,
                      note="No stability certificate, so the base strength is unknown")
    return Safety(failure_wind_kmh=round(failure_wind(w, h, c, o.certificate), 1), **zone,
                  note="Screening estimate from the certified board. Not a safety certificate")
