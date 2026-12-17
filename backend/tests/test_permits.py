"""Requests for a new board: advice for a place, sending, testing, answering and building."""
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from hoarding import advice
from hoarding.api import create_app
from hoarding.chennai import IST, locate

GOOD = {"lat": 13.05018, "lon": 80.21173}  # open ground beside 100 Feet Road, its street map is stored
PLAN = {**GOOD, "road_width_m": 39.9, "width_m": 12, "height_m": 6, "clear_m": 2.5, "frame": "truss", "facing": 153,
        "mass_kg": 2900, "design_wind_kmh": 180, "applicant": "person", "name": "Asha", "contact": "asha@example.com",
        "has_certificate": True, "has_consent": True}


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(tmp_path))


def simulation(stands=True, **changes):
    row = [{"name": "Peak gust", "value": "130 km/h"}]
    return {"gust": 130, "load": 0.5 if stands else 1.4, "stands": stands, "width_m": 12, "height_m": 6, "clear_m": 2.5,
            "headline": "The board stayed upright", "summary": "52% of the modeled limit at peak", "when": "2026-12-18 06:30 IST",
            "intro": "100 Feet Road", "stats": row, "story": ["It stood."], "hazards": [], "weather": row, "board": row, "notes": []} | changes


def send(client, **changes):
    return client.post("/api/requests", json=PLAN | changes).json()["code"]


def answer(client, code, action, **more):
    return client.post(f"/api/permits/{code}/answer", json={"action": action, **more})


# Advice

def test_a_place_gets_limits_from_its_road_and_tests_from_its_weather(client):
    t = client.post("/api/requests/check", json=GOOD).json()
    assert t["place"]["zone_name"] == "Kodambakkam"
    assert t["road"]["width_m"] == pytest.approx(39.9, abs=0.5) and t["road"]["name"] == "Jawaharlal Nehru Road"
    assert t["limits"] == {"width_m": 12, "height_m": 6, "top_m": 10}
    s = t["suggested"]
    assert s["clear_m"] + s["height_m"] <= 10 and s["design_wind_kmh"] == 180
    assert [x["gust"] for x in t["tests"]][:2] == [125, 88.2]
    assert t["checks"] == [] and t["problem"] is None


def test_the_suggested_board_passes_its_own_checks(client):
    t = client.post("/api/requests/check", json=GOOD).json()
    again = client.post("/api/requests/check", json=GOOD | t["suggested"]).json()
    assert again["checks"] and not [c for c in again["checks"] if c["state"] == "bad"]


@pytest.mark.parametrize("change, title", [
    ({"width_m": 14}, "Too big for this road"),
    ({"clear_m": 5}, "The top is too high"),
    ({"site": "median"}, "No large boards on footpaths, medians or islands"),
    ({"design_wind_kmh": 110}, "A 125 km/h cyclone gust uses 129% of its strength"),
])
def test_a_plan_that_breaks_a_limit_hears_about_it_before_it_is_sent(client, change, title):
    checks = client.post("/api/requests/check", json=PLAN | change).json()["checks"]
    assert title in [c["title"] for c in checks if c["state"] == "bad"]


def test_a_narrow_road_gets_no_suggestion(client):
    t = client.post("/api/requests/check", json=GOOD | {"road_width_m": 7}).json()
    assert t["limits"] is None and t["suggested"] is None


def test_places_outside_the_city_are_turned_away(client):
    r = client.post("/api/requests/check", json={"lat": 12.75, "lon": 80.2})
    assert r.status_code == 422 and "outside" in r.json()["detail"]


def test_every_zone_has_advice(client):
    a = client.get("/api/areas").json()
    assert len(a["zones"]) == 15 and all(z["test_gust"] >= 125 for z in a["zones"])
    for z in a["zones"]:
        assert locate(z["lat"], z["lon"]).zone == z["zone"]
    assert all(s["height_m"] + s["most_gap_m"] == 10 for s in a["sizes"])


STREET = {"roads": [{"p": [[-100, 20], [100, 20]], "kind": "primary", "name": "A", "width": 10, "oneway": 1},
                    {"p": [[-100, 34], [100, 34]], "kind": "primary", "name": "A", "width": 10, "oneway": 1},
                    {"p": [[-100, 60], [100, 60]], "kind": "primary", "name": "B", "width": 10, "oneway": 1}],
          "buildings": [{"p": [[-30, -10], [30, -10], [30, -30], [-30, -30]], "h": 9}], "stops": [[40, 0, "Stop"]], "areas": []}


def test_a_divided_road_is_measured_across_both_halves():
    assert advice.road_by(STREET) == {"name": "A", "width_m": 24, "edge_m": 15}


def test_a_fall_is_measured_to_whatever_is_nearest():
    assert advice.clear_to_fall(STREET) == {"room_m": 10, "what": "a building"}


def test_a_wide_pole_board_hangs_over_the_road_only_when_it_points_at_it():
    assert advice.hangs_over_road(STREET, 32, facing=90)  # the face runs north to south, towards the road
    assert not advice.hangs_over_road(STREET, 32, facing=0)


# The whole loop

def test_a_request_is_tested_granted_and_then_found_by_a_citizen(client):
    code = send(client)
    listed = next(r for r in client.get("/api/permits").json() if r["code"] == code)
    assert (listed["state"], listed["lat"], listed["reports"]) == ("new", GOOD["lat"], 0) and "contact" not in listed
    setup = client.get(f"/api/permits/{code}/simulation").json()
    assert setup["board"]["planned"] and setup["street"]["buildings"] and setup["tests"][0]["gust"] == 125
    assert setup["board"]["structure"] == {"frame": "truss", "facing": 153, "mass_kg": 2900}

    assert "simulation" in answer(client, code, "grant", papers_checked=True).json()["detail"]
    assert client.post(f"/api/permits/{code}/reports", json=simulation()).status_code == 200
    assert client.get(f"/api/requests/{code}").json()["reports"] == []  # kept back until there is an answer
    assert "certificate" in answer(client, code, "grant").json()["detail"]
    done = answer(client, code, "grant", papers_checked=True).json()
    assert done["state"] == "granted"

    seen = client.get(f"/api/requests/{code}").json()
    assert seen["board_id"] == done["board_id"] and seen["reports"][0]["data"]["headline"] == "The board stayed upright"
    assert "contact" not in seen
    board = client.get(f"/api/boards/{done['board_id']}").json()
    assert board["registered"] and board["certificate"]["width_m"] == 12 and board["licence_no"] == code
    assert int(board["licence_until"][:4]) == datetime.now(IST).year + 3
    check = client.post("/api/checks", json=GOOD).json()
    assert check["board_id"] == done["board_id"]
    assert answer(client, code, "refuse", note="Late").status_code == 422  # answered once


def test_a_board_that_falls_or_breaks_a_rule_needs_a_written_reason(client):
    code = send(client)
    client.post(f"/api/permits/{code}/reports", json=simulation(stands=False))
    r = answer(client, code, "grant", papers_checked=True)
    assert r.status_code == 422 and "fell in a simulation" in r.json()["detail"]
    assert answer(client, code, "grant", papers_checked=True, note="Base will be doubled").status_code == 200


def test_a_test_of_another_size_does_not_count(client):
    code = send(client)
    client.post(f"/api/permits/{code}/reports", json=simulation(width_m=8))
    assert client.get(f"/api/permits/{code}").json()["reports"][0]["fits"] is False
    assert answer(client, code, "grant", papers_checked=True).status_code == 422


def test_changes_are_asked_for_and_sent_back_with_the_same_code(client):
    code = send(client, height_m=7)
    client.post(f"/api/permits/{code}/reports", json=simulation(height_m=7))
    assert answer(client, code, "ask_changes").status_code == 422  # say what to change
    assert client.put(f"/api/requests/{code}", json=PLAN).status_code == 422  # nobody asked yet
    assert answer(client, code, "ask_changes", note="Make it 6 m high").json()["state"] == "changes"
    assert client.put(f"/api/requests/{code.lower()}", json=PLAN | {"contact": ""}).status_code == 200
    r = client.get(f"/api/permits/{code}").json()
    assert (r["state"], r["revision"], r["data"]["height_m"], r["contact"]) == ("new", 2, 6, "asha@example.com")
    assert r["reports"][0]["fits"] is False  # the old test was of the old plan
    assert client.get(f"/api/requests/{code}").json()["note"] == ""


def test_a_refusal_carries_its_reason(client):
    code = send(client)
    assert answer(client, code, "refuse").status_code == 422
    answer(client, code, "refuse", note="Too close to the junction")
    seen = client.get(f"/api/requests/{code}").json()
    assert (seen["state"], seen["note"]) == ("refused", "Too close to the junction")


def test_incomplete_requests_and_unknown_codes(client):
    assert "phone number or email" in client.post("/api/requests", json=PLAN | {"contact": ""}).json()["detail"]
    assert "name" in client.post("/api/requests", json=PLAN | {"name": " "}).json()["detail"]
    assert client.get("/api/requests/NOPE").status_code == 404
    assert client.get("/api/permits/NOPE").status_code == 404
    assert answer(client, "NOPE", "refuse", note="x").status_code == 404


def test_sample_requests_are_there_once(tmp_path):
    for _ in range(2):
        codes = [r["code"] for r in TestClient(create_app(tmp_path)).get("/api/permits").json()]
        assert codes == ["NVADAP4", "NPARKT7"]
