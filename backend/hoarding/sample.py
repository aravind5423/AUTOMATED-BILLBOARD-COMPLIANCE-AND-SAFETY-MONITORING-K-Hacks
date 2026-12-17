"""Made up boards for demos. No public list of Chennai's registered boards was found.

Streets are real. Every board, company and licence number here is invented, and each record
is marked as a sample so the screens can say so.
"""
from .chennai import locate
from .store import Store

# id, lat, lon, street, road width, licensed width x height, gap, design wind, licensee, licence until
BOARDS = [
    ("TEY 0142", 13.0405, 80.2480, "Anna Salai", 32, 12, 6, 3, 180, "Coastline Media", "2028-01-03"),
    ("TEY 0143", 13.0436, 80.2497, "Anna Salai", 32, 12, 6, 3.5, 180, "Coastline Media", "2027-08-20"),
    ("TEY 0088", 13.0498, 80.2620, "Dr Radhakrishnan Salai", 28, 10, 4.5, 4, 180, "Palm Street Ads", "2027-02-11"),
    ("TEY 0031", 13.0339, 80.2702, "Luz Church Road", 14, 8, 4, 3, 180, "Palm Street Ads", "2028-05-30"),
    ("KOD 0031", 13.0510, 80.2220, "Arcot Road", 24, 10, 4.5, 3, 180, "Banyan Outdoor", "2027-11-09"),
    ("KOD 0057", 13.0418, 80.2340, "Usman Road", 18, 10, 4.5, 4, 180, "Banyan Outdoor", "2028-03-17"),
    ("KOD 0064", 13.0380, 80.2120, "100 Feet Road", 31, 12, 6, 3, 180, "Lantern Signs", "2027-01-25"),
    ("ANN 0215", 13.0850, 80.2101, "2nd Avenue", 26, 10, 4.5, 4, 180, "Lantern Signs", "2028-07-02"),
    ("ANN 0102", 13.0710, 80.2230, "Nelson Manickam Road", 20, 10, 4.5, 3, 180, "Coastline Media", "2027-06-14"),
    ("ADY 0019", 13.0067, 80.2570, "Lattice Bridge Road", 22, 10, 4.5, 3, 180, "Tidewater Boards", "2027-09-28"),
    ("ADY 0045", 12.9830, 80.2210, "Velachery Main Road", 27, 10, 4.5, 4, 180, "Tidewater Boards", "2028-02-06"),
    ("SHO 0077", 12.9010, 80.2279, "Rajiv Gandhi Salai", 45, 12, 6, 4, 150, "Highline Displays", "2027-04-19"),
    ("SHO 0080", 12.9165, 80.2300, "Rajiv Gandhi Salai", 45, 12, 6, 4, 180, "Highline Displays", "2028-06-08"),
    ("PER 0012", 12.9610, 80.2430, "Rajiv Gandhi Salai", 45, 12, 6, 4, 180, "Highline Displays", "2027-12-01"),
    ("ROY 0009", 13.0790, 80.2610, "Poonamallee High Road", 33, 12, 6, 3, 180, "Banyan Outdoor", "2027-03-30"),
    ("AMB 0040", 13.1005, 80.1620, "MTH Road", 23, 10, 4.5, 3, 180, "Lantern Signs", "2027-10-12"),
    ("TON 0021", 13.1270, 80.2870, "Thiruvottiyur High Road", 19, 10, 4.5, 3, 180, "Palm Street Ads", "2028-04-22"),
    ("ALA 0016", 13.0190, 80.1800, "Mount Poonamallee Road", 24, 10, 4.5, 4, 180, "Coastline Media", "2027-07-07"),
]


def fill(store: Store) -> None:
    """Add the sample boards to an empty register."""
    if store.boards():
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
