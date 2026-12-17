"""Web API. Also serves the 3D wind tunnel from web/."""
from pathlib import Path
from urllib.parse import urlencode

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import fees, physics, rules
from .models import Finding, Observation

WEB = Path(__file__).resolve().parents[2] / "web"

app = FastAPI(title="Billboard compliance and safety")


class Assessment(BaseModel):
    findings: list[Finding]
    safety: physics.Safety
    # Rupees per year at Chennai base rates. None without a certified size to compare.
    fee_shortfall_rs: int | None
    simulate_url: str


def simulate_url(o: Observation) -> str:
    """Link that opens this board in the wind tunnel."""
    q = {"w": o.width_m.value, "h": o.height_m.value, "c": o.clear_m.value}
    if o.road_width_m:
        q["road"] = o.road_width_m
    if o.certificate:
        k = o.certificate
        q["cert"] = f"{k.width_m},{k.height_m},{k.clear_m},{k.design_wind_kmh}"
    return "/?" + urlencode(q, safe=",")


@app.post("/api/assess")
def assess(o: Observation) -> Assessment:
    """Check the rules, the failure wind speed and the lost fee for one board."""
    # Assumes the certified size is also the licensed size.
    k = o.certificate
    lost = fees.yearly_shortfall(o.width_m.value, o.height_m.value, k.width_m, k.height_m) if k else None
    return Assessment(findings=rules.check(o), safety=physics.assess(o),
                      fee_shortfall_rs=lost, simulate_url=simulate_url(o))


# Mounted last so it does not hide the API routes.
app.mount("/", StaticFiles(directory=WEB, html=True), name="web")
