import json

import httpx
import pytest

from hoarding import sample
from hoarding.streets import STORED, NoStreet, Streets, facing, from_osm

LAT, LON = 13.0, 80.2
M = 1 / 110574  # about one metre of latitude


def way(number, points, **tags):
    nodes = [{"type": "node", "id": number * 100 + i, "lat": LAT + y * M, "lon": LON + x / 108466}
             for i, (x, y) in enumerate(points)]
    return nodes + [{"type": "way", "id": number, "nodes": [n["id"] for n in nodes], "tags": tags}]


BOX = [(10, 10), (30, 10), (30, 25), (10, 25), (10, 10)]


def test_building_sizes_survive():
    b = from_osm(way(1, BOX, building="yes", **{"building:levels": "4"}), LAT, LON)["buildings"][0]
    (x0, y0), _, (x1, y1), _ = b["p"]
    assert (round(x1 - x0), round(y1 - y0)) == (20, 15)
    assert (b["h"], b["from"]) == (14, "floors")


def test_height_tag_beats_floors_and_a_guess_is_marked():
    assert from_osm(way(1, BOX, building="yes", height="21 m", **{"building:levels": "4"}), LAT, LON)["buildings"][0]["h"] == 21
    assert from_osm(way(1, BOX, building="yes"), LAT, LON)["buildings"][0]["from"] == "guess"


def test_road_width_bridge_and_far_ends():
    road = from_osm(way(1, [(-3000, -10), (-100, -10), (100, -10), (3000, -10)], highway="primary", lanes="3", bridge="yes", layer="1"), LAT, LON)["roads"][0]
    assert (road["width"], road["bridge"], road["layer"]) == (10.2, 1, 1)
    assert from_osm(way(1, [(0, 900), (50, 900)], highway="primary"), LAT, LON)["roads"] == []


def test_board_faces_the_traffic_on_its_own_side():
    # Road 10 m south of the board. Traffic with the board on its left travels east, so the board
    # looks west and turns a little south, towards the road.
    assert facing([{"p": [[-50, -10], [50, -10]], "kind": "primary", "width": 10}]) == 240
    # Road south to north, 10 m west of the board: vehicles beside it travel south.
    assert facing([{"p": [[-10, -50], [-10, 50]], "kind": "primary", "width": 10}]) == 330


def test_every_sample_board_has_its_street_stored():
    for board_id, lat, lon, *_ in sample.BOARDS:
        street = json.loads((STORED / f"{lat:.5f}_{lon:.5f}.json").read_text(encoding="utf-8"))
        assert street["roads"], board_id
        assert all(b["h"] >= 2.5 and len(b["p"]) >= 3 for b in street["buildings"]), board_id


def test_unknown_place_offline_gives_a_plain_message(tmp_path, monkeypatch):
    def down(*_, **__):
        raise httpx.ConnectError("no network")
    monkeypatch.setattr(httpx, "get", down)
    with pytest.raises(NoStreet, match="internet"):
        Streets(tmp_path).around(13.1, 80.25)


def test_a_fetched_street_is_kept(tmp_path, monkeypatch):
    calls = []

    def answer(url, **_):
        calls.append(url)
        return httpx.Response(200, json={"elements": way(1, BOX, building="yes")}, request=httpx.Request("GET", url))
    monkeypatch.setattr(httpx, "get", answer)
    streets = Streets(tmp_path)
    assert streets.around(LAT, LON) == streets.around(LAT, LON)
    assert len(calls) == 1
