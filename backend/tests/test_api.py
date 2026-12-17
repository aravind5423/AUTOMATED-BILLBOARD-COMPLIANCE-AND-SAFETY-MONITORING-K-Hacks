"""The whole loop through the API: a citizen reports, a technician measures, an officer decides."""
import io
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from pypdf import PdfReader

from hoarding.api import create_app
from hoarding.chennai import IST
from tests.test_measure import F35, H, W, photo

HERE = {"lat": 13.04037, "lon": 80.24735}  # board TEY 0142, licensed at 12 x 6 m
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
    assert after["notice_at"] and after["notice_due"] is None
    today = datetime.now(IST).date()
    delivered = client.post("/api/boards/TEY 0142/decisions",
                            json={"action": "notice_received", "received_on": today.isoformat()}).json()
    assert delivered["notice_due"] == (today + timedelta(days=7)).isoformat()
    steps = [s["text"] for s in client.get(f"/api/reports/{code}").json()["steps"]]
    assert any("Notice sent" in s for s in steps) and not any("Priya" in s for s in steps)


def test_download_is_a_draft_and_never_sends_or_starts_a_timer(client):
    url = "/api/boards/KOD 0057"
    before = client.get(url).json()
    assert before["can_draft_notice"]
    response = client.get(url + "/notice.pdf")
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["cache-control"] == "no-store"
    assert "draft-KOD-0057.pdf" in response.headers["content-disposition"]
    pdf = PdfReader(io.BytesIO(response.content))
    text = pdf.pages[0].extract_text()
    assert len(pdf.pages) == 1
    for words in ["DRAFT", "SAMPLE", "KOD/0057", "Rule 329(1)", "Rule 322(1)", "13.1", "10.0 m",
                  "Technician visit", "No photo", "7 days of receiving"]:
        assert words in text
    assert "Rule 325" not in text
    assert client.get(url).json() == before
    assert client.get("/api/boards/missing/notice.pdf").status_code == 404
    assert client.get("/api/boards/TEY 0142/notice.pdf").status_code == 409
    client.post(url + "/decisions", json={"action": "notice_sent"})
    assert client.get(url + "/notice.pdf").status_code == 409


def test_draft_uses_one_record_and_leaves_out_private_details(client):
    url = "/api/boards/TEY 0142"
    photo_id = client.post("/api/photos", content=jpeg()).json()["id"]
    check = client.post("/api/checks", json={**HERE, "points": taps(17, 9), "photo_id": photo_id}).json()
    client.post("/api/reports", json={"check_id": check["check_id"], "note": "Private report", "contact": "Private phone"})
    client.post(url + "/decisions", json={"action": "send_technician", "note": "Private reason"})
    first = PdfReader(io.BytesIO(client.get(url + "/notice.pdf").content)).pages[0]
    assert len(first.images) == 1 and "Citizen report" in first.extract_text()
    assert "Private" not in first.extract_text()
    job = client.get("/api/jobs").json()[0]
    client.post(f"/api/jobs/{job['id']}/visit", json={"technician": "Private name", "notes": "Private visit",
                                                     "facts": {"covers_traffic_sign": True}})
    second = PdfReader(io.BytesIO(client.get(url + "/notice.pdf").content)).pages[0]
    assert len(second.images) == 0
    assert "Not measured" in second.extract_text() and "Rule 326(26)" in second.extract_text()
    assert "Private" not in second.extract_text()


def test_notice_receipt_dates_and_rejected_changes(client):
    url = "/api/boards/KOD 0057"

    def record(**fields):
        return client.post(url + "/decisions", json={"action": "notice_received", "note": "Private", **fields})

    assert record(received_on="2024-02-29").status_code == 422
    client.app.state.store.update_board("KOD 0057", notice_at="2024-02-27T18:30:00+00:00")  # 28th in Chennai
    before = client.get(url).json()
    for invalid in [None, "2024-02-27", "2024-02-30", "9999-12-31"]:
        assert record(received_on=invalid).status_code == 422
    assert record(action="notice_sent").status_code == 422
    assert client.get(url).json() == before
    after = record(received_on="2024-02-29").json()
    assert after["notice_due"] == "2024-03-07"
    listed = next(b for b in client.get("/api/boards").json() if b["id"] == after["id"])
    assert listed["notice_due"] == after["notice_due"]
    assert record(received_on="2024-03-01").status_code == 422
    assert record(action="removed").status_code == 422
    closed = record(action="no_action").json()
    assert closed["notice_at"] is closed["notice_received_on"] is closed["notice_due"] is None


def test_unregistered_board_gets_no_licence_cancellation_draft_or_reply_period(client):
    job_for(client, **NOWHERE)
    board = next(b for b in client.get("/api/boards").json() if not b["registered"])
    url = f"/api/boards/{board['id']}"
    assert not board["can_draft_notice"] and board["notice_days"] is None
    assert client.get(url + "/notice.pdf").status_code == 409
    client.post(url + "/decisions", json={"action": "notice_sent"})
    today = datetime.now(IST).date().isoformat()
    delivered = client.post(url + "/decisions", json={"action": "notice_received", "received_on": today}).json()
    assert delivered["notice_received_on"] == today and delivered["notice_due"] is None
    closed = client.post(url + "/decisions", json={"action": "no_action"}).json()
    assert closed["notice_received_on"] is None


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
    assert body["simulate_url"] == "/tunnel/?w=15.0&h=9.0&c=3.0&road=32.0&cert=12.0,6.0,3.0,180.0"


def test_serves_the_wind_tunnel(client):
    assert "Wind tunnel" in client.get("/tunnel/").text


def test_streets_can_be_picked_by_hand(client):
    streets = client.get("/api/streets").json()
    assert streets and set(streets[0]) == {"street", "zone_name", "lat", "lon"}
    assert [s["street"] for s in streets] == sorted(s["street"] for s in streets)


def job_for(client, **check):
    """Report a board and return the job that this opens."""
    body = {"lat": 13.04037, "lon": 80.24735, "problems": ["torn"]} | check
    client.post("/api/reports", json={"check_id": client.post("/api/checks", json=body).json()["check_id"]})
    return client.get("/api/jobs").json()[0]["id"]


def test_temporary_delete_is_unavailable_on_normal_server(client):
    assert client.get("/api/demo").json() == {"enabled": False, "deleted": []}
    assert client.delete("/api/demo/boards/TEY%200142").status_code in (404, 405)
    assert client.get("/api/boards/TEY%200142").status_code == 200


def test_demo_deletion_hides_board_and_job_until_restored(tmp_path):
    client = TestClient(create_app(tmp_path, demo=True))
    job = job_for(client)
    path = "/api/demo/boards/TEY%200142"
    original = client.get("/api/boards/TEY%200142").json()
    assert client.delete("/api/demo/boards/unknown").status_code == 404
    for _ in range(2):
        assert client.delete(path).json() == {"enabled": True, "deleted": ["TEY 0142"]}
    assert "TEY 0142" not in {b["id"] for b in client.get("/api/boards").json()}
    assert client.get("/api/boards/TEY%200142").status_code == 404
    assert client.get("/api/boards/TEY%200142/street").status_code == 404
    assert client.get(f"/api/jobs/{job}").status_code == 404
    assert "TEY 0142" not in client.get("/api/wind").json()["risks"]
    assert client.put(path).json()["deleted"] == []
    assert client.get("/api/boards/TEY%200142").json() == original
    assert client.get(f"/api/jobs/{job}").status_code == 200


def test_demo_keeps_ids_reserved_and_resets_on_restart(tmp_path):
    client = TestClient(create_app(tmp_path, demo=True))
    job_for(client, **NOWHERE)
    board = next(b for b in client.get("/api/boards").json() if not b["registered"])
    assert client.delete(f"/api/demo/boards/{board['id']}").status_code == 200
    job_for(client, **NOWHERE)
    other = next(b for b in client.get("/api/boards").json() if not b["registered"])
    assert other["id"] != board["id"]
    reopened = TestClient(create_app(tmp_path, demo=True))
    assert reopened.get("/api/demo").json()["deleted"] == []
    assert reopened.get(f"/api/boards/{board['id']}").status_code == 200


def test_simulation_uses_observed_supports_only_for_this_board(client):
    job = job_for(client)
    path = f"/api/jobs/{job}/visit"
    structure = {"frame": "pole", "facing": 0, "mass_kg": 1800}
    for invalid in ({"facing": 360}, {"facing": -1}, {"frame": "wall"}, {"mass_kg": 0}, {"mass_kg": True}):
        response = client.post(path, json={"technician": "Priya", "structure": structure | invalid})
        assert response.status_code == 422
    board = client.post(path, json={"technician": "Priya", "structure": structure}).json()
    survey = client.get(f"/api/boards/{board['id']}").json()["structure"]
    assert survey.pop("at")
    assert survey == structure
    assert client.get("/api/boards/KOD%200057").json()["structure"] is None
    assert board["state"] == "needs_technician"


def test_answers_count_even_when_the_board_was_not_measured(client):
    board = client.post(f"/api/jobs/{job_for(client)}/visit",
                        json={"technician": "Kumar", "facts": {"covers_traffic_sign": True}}).json()
    assert board["state"] == "breaks_rule"
    assert "traffic sign" in board["state_why"]


def test_a_visit_with_nothing_measured_never_clears_a_board(client):
    board = client.post(f"/api/jobs/{job_for(client)}/visit", json={"technician": "Kumar"}).json()
    assert (board["state"], board["state_why"]) == ("needs_technician", "Visited, but not measured")


def test_no_fee_is_claimed_for_a_difference_within_the_margin(client):
    job = job_for(client)
    client.post(f"/api/jobs/{job}/visit", json={"technician": "Kumar", "points": taps(width=12.1)})
    assert not client.get("/api/boards/TEY 0142").json()["fee_lost_rs"]


def test_officer_notes_stay_out_of_the_public_view(client):
    check = client.post("/api/checks", json={"lat": 13.04037, "lon": 80.24735, "problems": ["torn"]}).json()
    code = client.post("/api/reports", json={"check_id": check["check_id"]}).json()["code"]
    client.post("/api/boards/TEY 0142/decisions", json={"action": "notice_sent", "note": "Owner is hard to reach"})
    assert "hard to reach" not in client.get(f"/api/reports/{code}").text
    assert "hard to reach" in client.get("/api/boards/TEY 0142").text


def test_closing_an_unregistered_board_does_not_clear_it_and_a_new_report_reopens_it(client):
    spot = {"lat": 13.0600, "lon": 80.2300}
    job_for(client, **spot)
    board = next(b for b in client.get("/api/boards").json() if not b["registered"])
    closed = client.post(f"/api/boards/{board['id']}/decisions", json={"action": "no_action"}).json()
    assert closed["state"] == "closed"
    job_for(client, **spot)
    assert client.get(f"/api/boards/{board['id']}").json()["state"] == "not_registered"


def test_a_public_report_cannot_soften_a_broken_rule(client):
    client.post(f"/api/jobs/{job_for(client)}/visit", json={"technician": "Kumar", "points": taps(width=15)})
    job_for(client)
    assert client.get("/api/boards/TEY 0142").json()["state"] == "breaks_rule"


def test_loose_parts_stay_urgent_after_a_visit(client):
    def urgent():
        return next(b["urgent"] for b in client.get("/api/boards").json() if b["id"] == "TEY 0142")
    assert not urgent()
    job = job_for(client, problems=["loose"])
    assert client.get("/api/jobs").json()[0]["reasons"] == ["Parts hanging loose. Keep people away"]
    assert urgent()
    client.post(f"/api/jobs/{job}/visit", json={"technician": "Kumar", "points": taps(), "problems": ["loose"]})
    assert urgent()
    client.post(f"/api/jobs/{job_for(client)}/visit", json={"technician": "Kumar", "points": taps()})
    assert not urgent()


def test_wind_street_and_map_routes(client):
    assert client.get("/api/wind").json()["mode"] == "none"  # nothing fetched yet in tests
    assert client.post("/api/wind/practice", json={"storm": "vardah"}).json()["mode"] == "practice"
    assert client.post("/api/wind/practice", json={"storm": "nope"}).status_code == 404
    street = client.get("/api/boards/TEY 0142/street").json()
    assert len(street["buildings"]) > 50 and any(r.get("bridge") for r in street["roads"])
    tile = client.get("/api/tiles/10/740/474")
    assert tile.status_code == 200 and tile.headers["content-encoding"] == "gzip"
    assert client.get("/api/tiles/10/1/1").status_code == 404


def test_a_compliant_board_reaches_the_corporation_only_once(client):
    def entries():
        return [e["text"] for e in client.get("/api/boards/TEY 0142").json()["log"] if e["who"] == "Citizen check"]
    photo = client.post("/api/photos", content=jpeg()).json()["id"]
    first = client.post("/api/checks", json={**HERE, "points": taps(), "photo_id": photo}).json()
    assert (first["headline"], first["compliant"], first["sent"]) == ("Looks compliant", True, True)
    assert len(entries()) == 1
    before = client.get("/api/boards/TEY 0142").json()
    for _ in range(2):
        again = client.post("/api/checks", json={**HERE, "points": taps()}).json()
        assert (again["compliant"], again["sent"]) == (True, False)
        assert "nothing was sent" in again["summary"]
    assert client.get("/api/boards/TEY 0142").json() == before
    assert before["photo"] == photo and client.get("/api/jobs").json() == []


def test_only_compliant_checks_use_up_the_first_scan(client):
    client.post("/api/checks", json=HERE)  # not measured, so nothing is known
    client.post("/api/checks", json={**HERE, "points": taps(17, 9)})
    assert client.post("/api/checks", json={**HERE, "points": taps()}).json()["sent"]


def test_a_phone_photo_cannot_clear_a_known_violation(client):
    board = client.get("/api/boards/KOD 0057").json()  # a sample technician measured it too big
    r = client.post("/api/checks", json={"lat": board["lat"], "lon": board["lon"], "points": taps(10, 4.5, 4)}).json()
    assert (r["state"], r["compliant"], r["sent"]) == ("breaks_rule", False, False)
    assert "bigger than its licence" in r["summary"]
