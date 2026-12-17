import sqlite3
from contextlib import closing

import pytest

from hoarding import sample
from hoarding.chennai import locate
from hoarding.store import Store


@pytest.fixture
def store():
    s = Store(":memory:")
    sample.fill(s)
    return s


def test_sample_boards_sit_in_the_zone_their_id_says():
    for board_id, lat, lon, *_ in sample.BOARDS:
        assert locate(lat, lon).zone_code == board_id[:3], board_id


def test_filling_twice_adds_nothing(store):
    count = len(store.boards())
    sample.fill(store)
    assert len(store.boards()) == count


def test_existing_notice_keeps_dispatch_without_assuming_delivery(tmp_path):
    path = tmp_path / "old.db"
    sent = "2026-02-01T09:00:00+00:00"
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("CREATE TABLE boards (id TEXT PRIMARY KEY, notice_at TEXT)")
        db.execute("INSERT INTO boards VALUES (?, ?)", ("KOD 0057", sent))
    old = Store(path)
    assert old.board("KOD 0057") == {"id": "KOD 0057", "notice_at": sent, "notice_received_on": None}
    old.update_board("KOD 0057", notice_received_on="2026-02-05")
    assert Store(path).board("KOD 0057")["notice_received_on"] == "2026-02-05"


def test_board_keeps_its_history_newest_first(store):
    store.add_log("TEY 0142", "Technician", "Visited")
    log = store.log("TEY 0142")
    assert log[0]["text"] == "Visited" and "Licence approved" in log[-1]["text"]


def test_second_job_joins_the_open_one(store):
    first = store.add_job("TEY 0142", ["Size unclear"])
    second = store.add_job("TEY 0142", ["Size unclear", "Torn sheet"])
    assert second["id"] == first["id"] and second["reasons"] == ["Size unclear", "Torn sheet"]
    store.finish_job(first["id"])
    assert store.open_job("TEY 0142") is None


def test_unregistered_ids_count_up(store):
    assert store.next_unregistered_id("TEY") == "TEY U001"
    store.add_board(id="TEY U001", registered=0, kind="hoarding", lat=13.04, lon=80.24, zone_name="Teynampet",
                    ward=1, state="not_registered", state_why="")
    assert store.next_unregistered_id("TEY") == "TEY U002"
