"""Finding the board in a photo."""
import io
import json
import os
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from hoarding import outline
from hoarding.api import create_app
from hoarding.outline import CORNERS, FILES, Finder, four_corners
from hoarding.photos import Photos

MODELS = Path(os.environ.get("OUTLINE_MODELS", Path(__file__).resolve().parents[2] / "data" / "models"))
BOARD = np.array([(230, 90), (620, 150), (640, 400), (210, 380)], float)  # clockwise from top left


def mask_of(*shapes, size=(600, 800)):
    m = np.zeros(size, np.uint8)
    for s in shapes:
        cv2.fillPoly(m, [np.round(s).astype(np.int32)], 1)
    return m


def test_corners_of_a_clean_shape_are_exact():
    q, fit = four_corners(mask_of(BOARD))
    assert np.abs(q - BOARD).max() < 1.5 and fit > 0.99


def test_a_leaf_over_a_side_and_a_speck_elsewhere_do_not_move_the_corners():
    m = mask_of(BOARD)
    cv2.circle(m, (430, 395), 22, 0, -1)
    cv2.circle(m, (60, 500), 12, 1, -1)
    q, _ = four_corners(m)
    assert np.abs(q - BOARD).max() < 3


def test_a_lamp_post_in_front_does_not_cut_a_swiped_board_in_two():
    m = mask_of(BOARD)
    m[:, 330:345] = 0
    assert four_corners(m)[0][:, 0].min() > 340  # on its own, only the larger part
    q, fit = four_corners(m, join=True)
    assert np.abs(q - BOARD).max() < 2 and fit > 0.9


def test_round_things_do_not_pass_for_boards():
    m = np.zeros((600, 800), np.uint8)
    cv2.circle(m, (400, 300), 150, 1, -1)
    found = four_corners(m)
    assert found is None or found[1] < outline.LEAST_FIT


class Pretend(Finder):
    """Answers with shapes we choose, so the choice between them can be tested without the model."""

    def __init__(self, *shapes):
        self.shapes = shapes

    def pick(self, box=None):
        known = None, (600, 800), 1.0, (600, 800), None
        return self._nearest_middle(known) if box is None else self._swiped(known, np.array(box, float))

    def _answers(self, known, points, meaning):
        yield from ((np.array(q, float), fit, 1.0) for q, fit in self.shapes)


def box(x, y, w, h):
    return [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]


@pytest.mark.parametrize("shape", [
    box(380, 100, 40, 400),  # a pole
    box(100, 280, 600, 60),  # a beam
    box(0, 0, 799, 250),  # the sky
    [(300, 200), (600, 200), (450, 400), (300, 400)],  # half a board
])
def test_things_that_are_not_boards_are_left_out(shape):
    assert Pretend((shape, 0.99)).pick() is None


def test_a_logo_gives_way_to_the_board_around_it():
    assert np.allclose(Pretend((box(350, 250, 100, 80), 0.99), (box(200, 150, 400, 260), 0.94)).pick(), box(200, 150, 400, 260))


def test_a_bush_is_not_sure_enough_unless_someone_swipes_it():
    bush = Pretend((box(300, 200, 200, 120), 0.88))
    assert bush.pick() is None
    assert bush.pick((510, 330, 290, 190)) is not None  # swiped from right to left


def test_a_swipe_picks_the_board_under_it():
    two = Pretend((box(50, 100, 300, 200), 0.95), (box(420, 100, 300, 200), 0.99))
    assert np.allclose(two.pick((40, 90, 360, 310)), box(50, 100, 300, 200))
    assert two.pick((300, 420, 420, 520)) is None


def jpeg(image):
    out = io.BytesIO()
    Image.fromarray(image).save(out, "JPEG", quality=92)
    return out.getvalue()


def test_without_the_model_people_mark_boards_by_hand(tmp_path):
    client = TestClient(create_app(tmp_path))
    photo = client.post("/api/photos", content=jpeg(np.full((300, 400, 3), 200, np.uint8))).json()
    assert client.post(f"/api/photos/{photo['id']}/outline", json={}).json() == {"ready": False, "points": None}


def test_a_changed_model_file_is_refused(tmp_path, monkeypatch):
    class Reply:
        content = b"not the model"

        def raise_for_status(self):
            return self
    monkeypatch.setattr(outline.httpx, "get", lambda *a, **k: Reply())
    finder = Finder(tmp_path / "models", Photos(tmp_path / "photos"))
    assert finder.load() is False and "not the file we expect" in finder.problem
    assert not list((tmp_path / "models").iterdir())


@pytest.mark.skipif(not all((MODELS / name).exists() for name in FILES), reason="the model has not been fetched")
def test_the_real_model_finds_a_drawn_board(tmp_path):
    app = create_app(tmp_path)
    app.state.finder.folder = MODELS
    assert app.state.finder.load(), app.state.finder.problem
    scene = np.full((900, 1200, 3), (196, 214, 232), np.uint8)
    cv2.rectangle(scene, (0, 700), (1200, 900), (120, 115, 110), -1)
    cv2.rectangle(scene, (590, 400), (615, 730), (70, 60, 50), -1)
    where = np.array([(330, 190), (860, 240), (880, 520), (310, 500)], float)
    cv2.fillPoly(scene, [where.astype(np.int32)], (20, 110, 80))
    cv2.putText(scene, "FRESH COFFEE", (390, 370), cv2.FONT_HERSHEY_SIMPLEX, 1.9, (255, 255, 255), 6)
    client = TestClient(app)
    photo = client.post("/api/photos", content=jpeg(scene)).json()
    for body in ({}, {"box": [290, 170, 900, 540]}):
        reply = client.post(f"/api/photos/{photo['id']}/outline", json=body).json()
        assert reply["ready"] and np.abs(np.array([reply["points"][k] for k in CORNERS]) - where).max() < 8, json.dumps(reply)
    assert client.post("/api/photos/nothing/outline", json={}).status_code == 404
