"""Licence fee lost when a board is larger than its licence says."""

# Rs per square metre per year for large displays. Rule 333, Tamil Nadu Urban Local Bodies
# Rules, 2023. Base rates: lighting surcharges and later revisions are not included.
RATE = {"chennai": 6000, "corporation": 4500, "municipality": 3000, "town_panchayat": 2000}


def yearly_shortfall(width: float, height: float, licensed_w: float, licensed_h: float,
                     body: str = "chennai") -> int:
    """Rupees per year for area beyond the licensed size. Zero if there is none."""
    return round(max(0.0, width * height - licensed_w * licensed_h) * RATE[body])
