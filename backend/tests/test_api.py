from fastapi.testclient import TestClient

from hoarding.api import app

client = TestClient(app)


def test_assess_joins_rules_physics_and_fees(oversized):
    r = client.post("/api/assess", json=oversized.model_dump(mode="json"))
    assert r.status_code == 200
    body = r.json()
    assert body["findings"][0]["status"] == "violation"
    assert body["safety"]["failure_wind_kmh"] == 117.6
    assert body["fee_shortfall_rs"] == 378_000
    assert body["simulate_url"] == "/?w=15.0&h=9.0&c=3.0&road=32.0&cert=12.0,6.0,3.0,180.0"


def test_rejects_impossible_sizes():
    bad = {"width_m": {"value": -1}, "height_m": {"value": 4}, "clear_m": {"value": 2}}
    assert client.post("/api/assess", json=bad).status_code == 422


def test_serves_the_wind_tunnel():
    assert "Hoarding wind tunnel" in client.get("/").text
