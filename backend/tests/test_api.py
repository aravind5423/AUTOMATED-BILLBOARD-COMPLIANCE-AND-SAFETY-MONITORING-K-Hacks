"""The whole loop through the API: a citizen reports, a technician measures, an officer decides."""
import io

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from hoarding.api import create_app
from tests.test_measure import F35, H, W, photo

HERE = {"lat": 13.0405, "lon": 80.2480}  # board TEY 0142, licensed at 12 x 6 m
NOWHERE = {"lat": 13.0600, "lon": 80.2300}


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(tmp_path))


def taps(width=12.0, height=6.0, gap=3.0, scale="ground_distance"):
    points, ahead = photo(width=width, height=height, gap=gap)
    return dict(points, image_width=W, image_height=H, f35_mm=F35, scale=scale,
                metres=ahead if scale == "ground_distance" else 1.5)


def jpeg(size=(800, 600), f35=None):
    out, exif = io.BytesIO(), Image.Exif()
    if f35:
        exif.get_ifd(0x8769)[0xA405] = f35
    Image.new("RGB", size, "#88aacc").save(out, "JPEG", exif=exif)
    return out.getvalue()


def test_healthy_licensed_board(client):
    r = client.post("/api/checks", json={**HERE, "points": taps()}).json()
    assert (r["state"], r["board_id"], r["reasons"]) == ("ok", "TEY 0142", [])
    assert r["summary"].endswith("not a safety certificate.")


def test_oversized_board_goes_all_the_way_round(client):
    check = client.post("/api/checks", json={**HERE, "points": taps(17, 9), "problems": ["torn"]}).json()
    assert check["headline"] == "Bigger than its licence"
    code = client.post("/api/reports", json={"check_id": check["check_id"]}).json()["code"]

    [job] = client.get("/api/jobs").json()
    assert job["board"]["id"] == "TEY 0142"
    assert job["reasons"] == ["Bigger than its licence", "Damage or a hazard was marked"]

    done = client.post(f"/api/jobs/{job['id']}/visit", json={"technician": "Priya", "points": taps(15, 9)})
    assert done.json()["state"] == "breaks_rule"
    assert client.get("/api/jobs").json() == []

    board = client.get("/api/boards/TEY 0142").json()
    assert board["measured"]["by"] == "technician"
    assert board["failure_wind_kmh"] == pytest.approx(118, abs=3)
    assert board["fee_lost_rs"] == pytest.approx(378_000, rel=0.08)

    after = client.post("/api/boards/TEY 0142/decisions", json={"action": "notice_sent"}).json()
    assert after["notice_due"]
    steps = [s["text"] for s in client.get(f"/api/reports/{code}").json()["steps"]]
    assert any("Notice sent" in s for s in steps) and not any("Priya" in s for s in steps)


@pytest.mark.parametrize("width,state", [(13, "ok"), (15.5, "needs_technician"), (18, "breaks_rule")])
def test_phone_only_photo_proves_only_large_breaches(client, width, state):
    r = client.post("/api/checks", json={**HERE, "points": taps(width, 6, scale="phone_height")}).json()
    assert r["size"]["state"] == state
    if state == "ok":
        assert "give or take" in r["size"]["detail"]


def test_two_reports_of_an_unregistered_board_share_one_record(client):
    for spot in (NOWHERE, {**NOWHERE, "lat": 13.0601}):
        c = client.post("/api/checks", json=spot).json()
        assert c["outcome"] == "unregistered"
        client.post("/api/reports", json={"check_id": c["check_id"]})
    new = [b for b in client.get("/api/boards").json() if not b["registered"]]
    assert len(new) == 1 and new[0]["reports"] == 2 and new[0]["id"].endswith("U001")


def test_sending_a_report_twice_counts_once(client):
    c = client.post("/api/checks", json=NOWHERE).json()
    codes = {client.post("/api/reports", json={"check_id": c["check_id"]}).json()["code"] for _ in range(2)}
    assert len(codes) == 1


def test_loose_parts_come_first(client):
    r = client.post("/api/checks", json={**HERE, "problems": ["loose"]}).json()
    assert r["danger"] and r["headline"] == "Keep away from this board"


def test_unmeasured_board_is_never_called_fine(client):
    assert client.post("/api/checks", json=HERE).json()["state"] == "unknown"


def test_outside_chennai_is_refused(client):
    r = client.post("/api/checks", json={"lat": 11.0168, "lon": 76.9558})
    assert r.status_code == 422 and "outside" in r.json()["detail"]


def test_bad_taps_give_a_plain_sentence(client):
    bad = taps()
    bad["top_left"], bad["top_right"] = bad["top_right"], bad["top_left"]
    r = client.post("/api/checks", json={**HERE, "points": bad})
    assert r.json()["detail"] == "The four corners do not make a board shape. Tap them again"


def test_photo_keeps_focal_length_and_drops_the_rest(client):
    saved = client.post("/api/photos", content=jpeg((4000, 3000), 26)).json()
    assert (saved["width"], saved["height"], saved["f35_mm"]) == (2400, 1800, 26)
    back = Image.open(io.BytesIO(client.get(f"/api/photos/{saved['id']}").content))
    assert not back.getexif()


def test_not_a_photo(client):
    assert client.post("/api/photos", content=b"hello").status_code == 422
    assert client.get("/api/photos/..%2Fregister").status_code == 404


def test_reports_are_limited(client):
    for _ in range(20):
        c = client.post("/api/checks", json=NOWHERE).json()
        assert client.post("/api/reports", json={"check_id": c["check_id"]}).status_code == 200
    c = client.post("/api/checks", json=NOWHERE).json()
    assert client.post("/api/reports", json={"check_id": c["check_id"]}).status_code == 429


def test_assess_still_joins_rules_physics_and_fees(client, oversized):
    body = client.post("/api/assess", json=oversized.model_dump(mode="json")).json()
    assert body["safety"]["failure_wind_kmh"] == 117.6 and body["fee_shortfall_rs"] == 378_000
    assert body["simulate_url"] == "/simulation/?w=15.0&h=9.0&c=3.0&road=32.0&cert=12.0,6.0,3.0,180.0"


def test_serves_the_wind_tunnel(client):
    assert "Hoarding wind tunnel" in client.get("/simulation/").text


def test_streets_can_be_picked_by_hand(client):
    streets = client.get("/api/streets").json()
    assert streets and set(streets[0]) == {"street", "zone_name", "lat", "lon"}
    assert [s["street"] for s in streets] == sorted(s["street"] for s in streets)
