"""Photo evidence from upload through officer confirmation."""
import os

import cv2
import pytest
from fastapi.testclient import TestClient

from hoarding.api import create_app
from tests.test_compare import CORNERS, street

BOARD = "/api/boards/KOD 0057"
OTHER = "/api/boards/TON 0021"


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(tmp_path))


def image(**options):
    return cv2.imencode(".jpg", street(**options))[1].tobytes()


def upload(client, **options):
    return client.post("/api/photos", content=image(**options)).json()["id"]


def approve(client):
    reference = {"photo_id": upload(client), "corners": CORNERS}
    assert client.post(BOARD + "/reference", json=reference).status_code == 200
    return reference["photo_id"]


def decision(client, action, url=BOARD, **fields):
    return client.post(url + "/decisions", json={"action": action, **fields})


def test_proof_is_required_and_bound_to_one_board_and_notice(client, tmp_path):
    after = image(board=False, shift=True)
    check = BOARD + "/removal-check"
    decision(client, "notice_sent")
    assert client.post(check, content=after).status_code == 422
    first = approve(client)
    assert client.post(BOARD + "/reference", json={"photo_id": upload(client), "corners": CORNERS}).status_code == 422
    decision(client, "send_technician")
    before = client.get(BOARD).json()
    for bad in [image(), image(board=False, seed=97), b"not an image"]:
        assert client.post(check, content=bad).status_code == 422
    assert decision(client, "removed", note="discard").status_code == 422
    proof = client.post(check, content=after).json()
    assert proof["before_id"] == first
    assert decision(client, "removed", proof_id=proof["proof_id"]).status_code == 422
    assert client.get(BOARD).json() == before
    confirm = dict(proof_id=proof["proof_id"], confirmed=True)
    decision(client, "notice_sent", OTHER)
    assert decision(client, "removed", OTHER, **confirm).status_code == 422
    done = decision(client, "removed", **confirm).json()
    assert done["state"] == "removed" and not done["notice_at"] and not done["job"]
    assert done["removals"][0]["photo_id"] == proof["photo_id"]
    assert decision(client, "removed", **confirm).status_code == 422
    for file in (tmp_path / "photos").glob("*.jpg"):
        os.utime(file, (1, 1))
    restarted = TestClient(create_app(tmp_path))
    for photo in [first, proof["photo_id"]]:
        assert restarted.get("/api/photos/" + photo).status_code == 200


def test_closed_notice_invalidates_pending_check(client):
    approve(client)
    assert client.post(BOARD + "/removal-check", content=image(board=False)).status_code == 422
    decision(client, "notice_sent")
    proof = client.post(BOARD + "/removal-check", content=image(board=False)).json()
    decision(client, "no_action")
    decision(client, "notice_sent")
    assert decision(client, "removed", confirmed=True, proof_id=proof["proof_id"]).status_code == 422
