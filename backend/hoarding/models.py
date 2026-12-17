"""The data every part of the product shares. See docs/ARCHITECTURE.md."""
from enum import Enum

from pydantic import BaseModel, Field


class Zone(str, Enum):
    URBAN = "urban"
    HIGHWAY = "highway"


class Kind(str, Enum):
    """Each kind of board has its own rules."""

    HOARDING = "hoarding"
    BANNER = "banner"  # temporary, at most six days
    SHOP_SIGN = "shop_sign"  # a business naming itself on its own building


class Measured(BaseModel):
    """A length in metres and how unsure we are of it."""

    value: float = Field(gt=0)
    sigma: float = Field(default=0.0, ge=0, description="standard deviation, in metres")


class Certificate(BaseModel):
    """The board the structural stability certificate was issued for."""

    width_m: float = Field(gt=0)
    height_m: float = Field(gt=0)
    clear_m: float = Field(ge=0, description="gap between ground and bottom edge")
    design_wind_kmh: float = Field(gt=0)


class Observation(BaseModel):
    """What we know about one billboard, from a photo or typed in."""

    zone: Zone = Zone.URBAN
    kind: Kind = Kind.HOARDING
    # None when the board has not been measured. Rules that need a size then say "not checked".
    width_m: Measured | None = None
    height_m: Measured | None = None
    clear_m: Measured | None = None
    road_width_m: float | None = Field(default=None, gt=0)
    site: str | None = Field(default=None, description="where it stands, such as 'median'")
    # Yes or no facts. Missing or null means nobody checked.
    facts: dict[str, bool | None] = Field(default_factory=dict)
    certificate: Certificate | None = None


class Status(str, Enum):
    VIOLATION = "violation"
    REVIEW = "review"  # likely, or the rule needs a person to decide
    UNKNOWN = "unknown"  # not enough information to check
    PASS = "pass"


class Finding(BaseModel):
    rule_id: str
    clause: str
    summary: str
    status: Status
    detail: str
    source: str
