import io
import json
from datetime import date

import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient

from hoarding import satellite as sat
from hoarding.api import create_app

N = sat.SIDE
PATCH = (slice(34, 42), slice(32, 40))  # 64 points, close to the board in the middle


def street(seed=0, cleared=False, season=0.0):
    """Roofs and roads with one park, plus the noise and season a real image has."""
    noise = np.random.default_rng(seed).normal(0, 0.03, (N, N))
    image = np.full((N, N), 0.18) + noise + season
    image[PATCH] = (0.2 if cleared else 0.6) + noise[PATCH] + season
    return image.astype(np.float32)


def years(cleared_from=None, seasons=(0, 0.08, -0.06, 0.05, 0)):
    return {f"{2021 + i}-0{m}-10": street(10 * i + m, bool(cleared_from and 2021 + i >= cleared_from), s)
            for i, s in enumerate(seasons) for m in (2, 3, 4)}


def look(images):
    return sat.find_loss(sat.seasons(images), sat.usual_green(images))


def test_a_cleared_park_is_found_with_its_size_and_dates():
    loss = look(years(cleared_from=2023))
    assert (loss["after"], loss["before"]) == ("2022-04-10", "2023-02-10")
    assert 5000 <= loss["area_m2"] <= 6400 and loss["away_m"] < 60 and loss["seasons_since"] == 3


def test_the_date_is_the_biggest_single_fall_whatever_comes_later():
    images = years(cleared_from=2022)
    for day in [d for d in images if d >= "2024"]:
        images[day][PATCH] -= 0.04
    assert look(images)["after"] == "2021-04-10"


def test_a_dry_year_or_haze_over_everything_is_not_a_clearing():
    assert look(years(seasons=(0, 0, -0.25, -0.25, -0.25))) is None


def test_leaves_that_come_back_are_not_a_clearing():
    images = years()
    for day in [d for d in images if d.startswith("2023")]:
        images[day][PATCH] = 0.2
    assert look(images) is None


def test_a_small_patch_or_one_far_away_is_left_alone():
    small, far = years(), years()
    for day in [d for d in small if d >= "2023"]:
        small[day][33:36, 32:35] = 0.2
        far[day][:8, :8] = 0.2
    for day in [d for d in far if d < "2023"]:
        far[day][:8, :8] = 0.6
    assert look(small) is None and look(far) is None


def test_cloud_hides_points_and_never_counts_as_lost():
    images = years()
    for day in [d for d in images if d >= "2024"]:
        images[day][PATCH] = np.nan
    assert look(images) is None


def test_too_few_seasons_says_so():
    with pytest.raises(sat.NoImages):
        look({d: i for d, i in years().items() if d < "2022"})


def test_images_in_between_narrow_the_dates():
    images = years(cleared_from=2023)
    images |= {"2022-06-20": street(90), "2022-07-20": street(91, cleared=True), "2022-09-01": np.full((N, N), np.nan, np.float32)}
    loss = look(years(cleared_from=2023))
    assert {k: sat.narrow(loss, images)[k] for k in ("after", "before")} == {"after": "2022-06-20", "before": "2022-07-20"}


def test_the_number_change_of_2022_does_not_look_like_growth():
    red, infrared = np.full((2, 2), 1000, np.uint16), np.full((2, 2), 3000, np.uint16)
    clear = np.full((2, 2), 5, np.uint16)
    old = sat.green(np.stack([red, infrared, clear]), 0)
    new = sat.green(np.stack([red + 1000, infrared + 1000, clear]), 1000)
    assert np.allclose(old, 0.5) and np.allclose(old, new)
    assert np.isnan(sat.green(np.stack([red, infrared, np.full((2, 2), 9, np.uint16)]), 0)).all()


def feature(day, cloud=5, baseline="05.10", name=None):
    return {"id": name or f"S2_{day}_{baseline}", "properties": {
        "datetime": f"{day}T05:00:00Z", "eo:cloud_cover": cloud, "s2:processing_baseline": baseline}}


def service(images, asked):
    """Stands in for the search and the crops, in the shape the real service uses."""
    def post(url, json, timeout):
        start, end = (d[:10] for d in json["datetime"].split("/"))
        return httpx.Response(200, json={"features": [feature(d) for d in images if start <= d <= end]}, request=httpx.Request("POST", url))

    def get(url, params, timeout):
        day = params["item"][3:13]
        asked.append(day)
        v = np.clip(images[day], -0.1, 0.9)
        red = np.full((N, N), 1000.0)
        bands = np.stack([red, red * (1 + v) / (1 - v), np.full((N, N), 5.0)])
        bands[:2] += 1000
        file = io.BytesIO()
        np.save(file, np.concatenate([bands, np.ones((1, N, N))]).round().astype(np.uint16))
        return httpx.Response(200, content=file.getvalue(), request=httpx.Request("GET", url))
    return post, get


def test_one_image_a_day_from_the_newest_processing():
    body = {"features": [feature("2023-01-01", baseline="04.00"), feature("2023-01-01", baseline="05.10"), feature("2021-01-01", baseline="03.00")]}
    found = sat.scenes(13, 80, date(2021, 1, 1), date(2023, 2, 1),
                       post=lambda url, **k: httpx.Response(200, json=body, request=httpx.Request("POST", url)))
    assert [(s.on, s.offset) for s in found] == [("2021-01-01", 0), ("2023-01-01", 1000)] and "05.10" in found[1].id


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setattr(sat, "REST_S", 0)
    return create_app(tmp_path)


def wire(monkeypatch, images, asked):
    post, get = service(images, asked)
    real_scenes, real_crop = sat.scenes, sat.crop
    monkeypatch.setattr(sat, "scenes", lambda *a, **k: real_scenes(*a, **k, post=post))
    monkeypatch.setattr(sat, "crop", lambda *a: real_crop(*a, get=get))


def recent(cleared=True):
    this = date.today().year
    return {f"{this - 4 + i}-0{m}-10": street(10 * i + m, cleared and i >= 2) for i in range(4) for m in (2, 3, 4)}


def test_a_check_finds_logs_and_saves_so_the_next_one_downloads_nothing(app, monkeypatch):
    sky, asked = app.state.sky, []
    wire(monkeypatch, recent(), asked)
    board = app.state.store.board("ADY 0019")
    first = sky.check(board)
    assert first["state"] == "gone" and len(asked) == 12
    assert "Satellite" in [e["who"] for e in app.state.store.log("ADY 0019")]
    sky.check(board)
    assert len(asked) == 12 and [e["who"] for e in app.state.store.log("ADY 0019")].count("Satellite") == 1
    # A hint changes nothing about the board itself.
    assert app.state.store.board("ADY 0019")["state"] == board["state"] and app.state.store.open_job("ADY 0019") is None
    assert (sky.next_due() or {}).get("id") != "ADY 0019"


def test_a_slow_service_keeps_what_it_has(app, monkeypatch):
    def busy(*a):
        raise httpx.ReadTimeout("slow")
    wire(monkeypatch, recent(), [])
    monkeypatch.setattr(sat, "crop", busy)
    with pytest.raises(sat.NoImages):
        app.state.sky.check(app.state.store.board("ADY 0019"))


def test_the_real_clearing_at_panagal_park_comes_with_the_app(app):
    client = TestClient(app)
    seen = client.get("/api/boards/KOD 0057/greenery").json()
    assert seen["state"] == "gone" and seen["loss"]["area_m2"] == 8800
    assert (seen["loss"]["after"], seen["loss"]["before"]) == ("2022-04-30", "2023-01-10")
    quiet = client.get("/api/boards/ADY 0019/greenery").json()
    assert quiet["state"] == "steady" and quiet["loss"] is None and quiet["reason"] is None
    assert client.get("/api/boards/NONE/greenery").status_code == 404


def test_every_sample_board_comes_with_a_check_and_is_not_fetched_again_at_once(app):
    boards, sky = app.state.store.boards(), app.state.sky
    assert all(sky.about(b)["images"] >= 20 for b in boards)
    recently = {sky.about(b)["checked_at"][:10] for b in boards}
    assert recently == {"2026-12-17"}


def test_a_new_board_waits_for_its_first_images(app, monkeypatch, tmp_path):
    monkeypatch.setattr(sat, "STORED", tmp_path / "none")
    assert TestClient(app).get("/api/boards/ADY 0019/greenery").json() == {"state": "waiting", "problem": None}
    assert app.state.sky.next_due() is not None


def test_an_officer_can_explain_it_and_a_new_loss_asks_again(app):
    client, sky = TestClient(app), app.state.sky
    url = "/api/boards/KOD 0057/greenery"
    assert client.post(url + "/reason", json={"note": "  "}).status_code == 422
    hint = lambda: next(b for b in client.get("/api/boards").json() if b["id"] == "KOD 0057")["green_hint"]
    assert hint()
    assert client.post(url + "/reason", json={"note": "Metro station works"}).json()["reason"]["note"] == "Metro station works"
    assert not hint()
    assert client.post("/api/boards/ADY 0019/greenery/reason", json={"note": "Nothing there"}).status_code == 409
    board = app.state.store.board("KOD 0057")
    newer = json.loads(json.dumps(sky.about(board)))
    newer["loss"]["after"] = "2026-04-30"
    sky._save(board, newer)
    assert client.get(url).json()["reason"] is None
