import httpx
import pytest

from hoarding import sample
from hoarding.inspect import Problem
from hoarding.store import Store
from hoarding.wind import Watch, cell, judge, read


def forecast(gust):
    """A stand in for the forecast service with the same gust everywhere."""
    from datetime import datetime, timedelta

    from hoarding.wind import IST
    start = datetime.now(IST).replace(minute=0, second=0, microsecond=0)
    return lambda cells: {c: [{"at": (start + timedelta(hours=h)).isoformat(), "gust": gust, "from": 60} for h in range(3)]
                          for c in cells}


@pytest.fixture
def store():
    s = Store(":memory:")
    sample.fill(s)
    return s


@pytest.mark.parametrize("gust,fails,weak,level", [
    (33, 180, set(), "fine"), (125, 180, set(), "watch"), (125, 118, set(), "at_risk"), (95, 118, set(), "at_risk"),
    (70, None, set(), "at_risk"), (50, None, set(), "fine"), (70, 180, {Problem.RUSTED}, "at_risk"),
    (50, 180, {Problem.LOOSE}, "fine")])
def test_levels(gust, fails, weak, level):
    assert judge(gust, fails, weak)[0] == level


def test_a_board_that_is_down_is_never_at_risk():
    assert judge(200, 100, set(), standing=False)[0] == "fine"


def test_reads_the_real_shape_of_the_forecast():
    place = {"hourly": {"time": ["2026-12-17T13:00", "2026-12-17T14:00"], "wind_gusts_10m": [33.5, None], "wind_direction_10m": [61, 61]}}
    cells = [(13.0, 80.2), (12.9, 80.2)]
    out = read([place, place], cells)
    assert out[cells[0]] == [{"at": "2026-12-17T13:00:00+05:30", "gust": 33.5, "from": 61, "precipitation_mm": None}]
    place["hourly"]["precipitation"] = [2.3, 0]
    assert read(place, cells[:1])[cells[0]][0]["precipitation_mm"] == 2.3
    with pytest.raises(ValueError):
        read([place], cells)


def test_simulation_forecast_is_local_and_never_practice(store):
    watch = Watch(store, forecast(42))
    board = store.board("KOD 0057")
    assert watch.forecast_for(board)["hours"] == []
    watch.update()
    watch.practise("severe")
    local = cell(board["lat"], board["lon"])
    watch.hours[local][0].update({"gust": 30, "from": 0, "precipitation_mm": 5})
    assert watch.forecast_for(board)["hours"] == watch.hours[local]
    assert watch.report()["peak"]["gust"] == 160


def test_alerts_begin_and_end_by_themselves(store):
    watch = Watch(store, forecast(125))
    watch.update()
    watch.update()  # a second look must not raise the same alert again
    assert watch.report()["mode"] == "forecast"
    assert watch.report()["risks"]["KOD 0057"]["level"] == "at_risk"
    assert sum(e["who"] == "Wind alert" for e in store.log("KOD 0057")) == 1
    watch._get = forecast(20)
    watch.update()
    assert watch.report()["at_risk"] == 0
    assert "passed" in store.log("KOD 0057")[0]["text"]


def test_practice_never_touches_the_record(store):
    watch = Watch(store, forecast(20))
    watch.update()
    watch.practise("vardah")
    report = watch.report()
    assert (report["mode"], report["peak"]["gust"]) == ("practice", 125)
    assert report["at_risk"] >= 3
    watch.update()
    assert not any(e["who"] == "Wind alert" for b in store.boards() for e in store.log(b["id"]))
    watch.practise(None)
    assert watch.report()["mode"] == "forecast"
    with pytest.raises(KeyError):
        watch.practise("made up")


def test_no_forecast_is_unknown_not_fine(store):
    def down(_):
        raise httpx.ConnectError("no network")
    watch = Watch(store, down)
    watch.update()
    report = watch.report()
    assert (report["mode"], report["problem"]) == ("none", "The forecast could not be fetched")
    assert {r["level"] for r in report["risks"].values()} == {"unknown"}


def test_nearby_boards_share_a_forecast():
    assert cell(13.040372, 80.247354) == cell(13.04503, 80.248313)
