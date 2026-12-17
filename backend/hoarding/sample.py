"""Made up boards for demos. No public list of Chennai's registered boards was found.

Streets are real. Every board, company and licence number here is invented, and each record
is marked as a sample so the screens can say so.
"""
from . import inspect
from .chennai import locate
from .measure import Measurement
from .models import Kind, Measured
from .store import Store

# id, lat, lon, street, road width, licensed width x height, gap, design wind, licensee, licence until
# Each spot is on the real roadside, clear of mapped buildings and lanes.
BOARDS = [
    ("TEY 0142", 13.040372, 80.247354, "Anna Salai", 32, 12, 6, 3, 180, "Coastline Media", "2028-01-03"),
    ("TEY 0143", 13.045030, 80.248313, "Anna Salai", 32, 12, 6, 3.5, 180, "Coastline Media", "2027-08-20"),
    ("TEY 0088", 13.044569, 80.263077, "Dr Radhakrishnan Salai", 28, 10, 4.5, 4, 180, "Palm Street Ads", "2027-02-11"),
    ("TEY 0031", 13.037116, 80.265924, "Luz Church Road", 14, 8, 4, 3, 180, "Palm Street Ads", "2028-05-30"),
    ("KOD 0031", 13.049939, 80.211396, "Arcot Road", 24, 10, 4.5, 3, 180, "Banyan Outdoor", "2027-11-09"),
    ("KOD 0057", 13.042474, 80.232492, "North Usman Road", 18, 10, 4.5, 4, 180, "Banyan Outdoor", "2028-03-17"),
    ("KOD 0064", 13.037936, 80.212186, "100 Feet Road", 31, 12, 6, 3, 180, "Lantern Signs", "2027-01-25"),
    ("ANN 0215", 13.084756, 80.210386, "2nd Avenue", 26, 10, 4.5, 4, 180, "Lantern Signs", "2028-07-02"),
    ("ANN 0102", 13.070977, 80.222950, "Nelson Manickam Road", 20, 10, 4.5, 3, 180, "Coastline Media", "2027-06-14"),
    ("ADY 0019", 13.006739, 80.257003, "Sardar Patel Road", 22, 10, 4.5, 3, 180, "Tidewater Boards", "2027-09-28"),
    ("ADY 0045", 12.982806, 80.221815, "Velachery Main Road", 27, 10, 4.5, 4, 180, "Tidewater Boards", "2028-02-06"),
    ("SHO 0077", 12.900824, 80.227781, "Rajiv Gandhi Salai", 45, 12, 6, 4, 150, "Highline Displays", "2027-04-19"),
    ("SHO 0080", 12.914669, 80.229590, "Rajiv Gandhi Salai", 45, 12, 6, 4, 180, "Highline Displays", "2028-06-08"),
    ("PER 0012", 12.963446, 80.246454, "Rajiv Gandhi Salai", 45, 12, 6, 4, 180, "Highline Displays", "2027-12-01"),
    ("ROY 0009", 13.079521, 80.260969, "EVR Periyar Salai", 33, 12, 6, 3, 180, "Banyan Outdoor", "2027-03-30"),
    ("AMB 0040", 13.101315, 80.161589, "Thiruvallur High Road", 23, 10, 4.5, 3, 180, "Lantern Signs", "2027-10-12"),
    ("TON 0021", 13.127224, 80.290178, "Thiruvottiyur High Road", 19, 10, 4.5, 3, 180, "Palm Street Ads", "2028-04-22"),
    ("ALA 0016", 13.021921, 80.181721, "Mount Poonamallee Road", 24, 10, 4.5, 4, 180, "Coastline Media", "2027-07-07"),
]


# Two made up requests for new boards at real places: one that fits the rules, and one that breaks them.
REQUESTS = [
    {"code": "NVADAP4", "at": "2026-12-15T05:20:00+00:00", "name": "Sample Outdoor Media", "contact": "sample@example.com",
     "lat": 13.05018, "lon": 80.21173, "street": "Jawaharlal Nehru Road",
     "data": {"road_width_m": 39.9, "site": "private_land", "width_m": 12, "height_m": 6, "clear_m": 2.5, "frame": "truss",
              "facing": 153, "mass_kg": 2900, "design_wind_kmh": 180, "applicant": "agency", "has_certificate": True, "has_consent": True,
              "purpose": "Advertising for shops on 100 Feet Road"}},
    {"code": "NPARKT7", "at": "2026-12-16T09:45:00+00:00", "name": "Sample Silks", "contact": "sample@example.com",
     "lat": 13.04215, "lon": 80.23208, "street": "Panagal Park",
     "data": {"road_width_m": 34.6, "site": "private_land", "width_m": 15, "height_m": 8, "clear_m": 4, "frame": "pole",
              "facing": 160, "mass_kg": 4800, "design_wind_kmh": 120, "applicant": "organisation", "has_certificate": False, "has_consent": True,
              "purpose": "Festival season offers for our T Nagar store"}},
]


def fill(store: Store) -> None:
    _boards(store)
    if not store.requests() and any(b["sample"] for b in store.boards()):
        _requests(store)


def _requests(store: Store) -> None:
    for r in REQUESTS:
        place = locate(r["lat"], r["lon"])
        data = {"lat": r["lat"], "lon": r["lon"], "name": r["name"], **r["data"]}
        store.add_request(**r | {"data": data}, zone_name=place.zone_name, zone_code=place.zone_code, ward=place.ward, state="new", sample=1)
        store.add_request_log(r["code"], "Request sent", r["at"])


def _boards(store: Store) -> None:
    """Add the sample boards to an empty register, or move them if their spots have changed."""
    if store.boards():
        for board_id, lat, lon, street, *_ in BOARDS:
            old = store.board(board_id)
            if old and old["sample"] and (old["lat"], old["lon"]) != (lat, lon):
                store.update_board(board_id, lat=lat, lon=lon, street=street)
        return
    for (board_id, lat, lon, street, road, w, h, gap, wind, licensee, until) in BOARDS:
        place = locate(lat, lon)
        store.add_board(
            id=board_id, registered=1, kind="hoarding", lat=lat, lon=lon, street=street,
            zone_name=place.zone_name, ward=place.ward, road_width_m=road, site="private_land",
            licensee=licensee, licence_no=board_id.replace(" ", "/"), licence_until=until,
            certificate={"width_m": w, "height_m": h, "clear_m": gap, "design_wind_kmh": wind},
            state="ok", state_why="Nothing reported", sample=1, created_at="2026-01-03T04:30:00+00:00")
        store.add_log(board_id, "Corporation", f"Licence approved at {w:.1f} × {h:.1f} m", "2026-01-03T04:30:00+00:00")
    _visited(store, "KOD 0057", size=(13.1, 6.4, 4.1), problems=[], at="2026-12-09T06:10:00+00:00")
    _visited(store, "TON 0021", size=(10.0, 4.5, 3.0), problems=["rusted"], at="2026-12-11T09:40:00+00:00")


def _visited(store: Store, board_id: str, size: tuple, problems: list[str], at: str) -> None:
    """A made up technician visit, so a fresh register has something to show."""
    board = store.board(board_id)
    w, h, gap = (Measured(value=v, sigma=s) for v, s in zip(size, (0.2, 0.1, 0.1)))
    m = Measurement(width_m=w, height_m=h, clear_m=gap, lean_deg=None, lean_sigma_deg=None)
    laws = inspect.findings_for(m, board, Kind.HOARDING)
    big, health = inspect.size_row(m, board, laws), inspect.health_row([inspect.Problem(p) for p in problems], m)
    why = big.title if big.state is inspect.State.BREAKS_RULE else f"Needs repair: {health.detail[0].lower()}{health.detail[1:]}"
    store.add_visit(board_id, None, "Sample", {
        "photo_id": None, "problems": problems, "facts": {}, "notes": "", "measured": m.model_dump(),
        "size": big.model_dump(mode="json"), "health": health.model_dump(mode="json"),
        "findings": [f.model_dump(mode="json") for f in laws]}, at)
    store.update_board(board_id, state="breaks_rule", state_why=why)
    store.add_log(board_id, "Technician Sample", f"{why}. Measured {size[0]:.1f} × {size[1]:.1f} m", at)
