"""Trees around a board, on drawn streets. Real photos are covered in docs/PLAN.md, not here."""
from datetime import date, timedelta

import cv2
import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient

from hoarding import inspect, trees, wind
from hoarding.api import create_app
from hoarding.compare import Unclear
from tests.test_compare import CORNERS, street

BOARD = "/api/boards/KOD 0057"
CROWNS = {1: (640, 330, 48), 2: (215, 235, 60), 3: (60, 330, 46)}  # 1 and 2 are close to the board
BLOB = [(round(0.5 + 0.5 * np.cos(a), 4), round(0.5 + 0.5 * np.sin(a), 4)) for a in np.linspace(0, 2 * np.pi, 24, endpoint=False)]


def ring(x, y, r):
    return [((x + (2 * u - 1) * r) / 800, (y + (2 * v - 1) * r) / 600) for u, v in BLOB]


def known():
    return trees.group([{"rings": [ring(*CROWNS[i])]} for i in (1, 2, 3)], CORNERS)


def leaves(photo, x, y, r, seed=1):
    rng = np.random.default_rng(seed)
    cv2.rectangle(photo, (x - 5, y), (x + 5, 470), (40, 55, 80), -1)
    crown = np.zeros(photo.shape[:2], np.uint8)
    cv2.circle(crown, (x, y), r, 255, -1)
    spots = cv2.GaussianBlur(rng.normal(0, 60, photo.shape[:2]).astype(np.float32), (0, 0), 1.5)
    green = np.clip(np.dstack([40 + spots, 105 + 1.5 * spots, 50 + spots]), 0, 255).astype(np.uint8)
    photo[crown > 0] = green[crown > 0]


def scene(without=(), half=(), shift=False, light=1.0, seed=42, colour=(30, 70, 190)):
    """The same street each time, with chosen trees missing or cut back."""
    photo = street(tree=False, seed=seed, colour=colour)
    bare = photo.copy()
    for i, (x, y, r) in CROWNS.items():
        if i not in without:
            leaves(photo, x, y, r, seed=seed + i)
        if i in half:
            photo[y - r:y + r, x:x + r + 1] = bare[y - r:y + r, x:x + r + 1]
    if shift:
        move = cv2.getRotationMatrix2D((400, 300), 1.5, 1.03)
        move[:, 2] += (8, -6)
        photo = cv2.warpAffine(photo, move, (800, 600), borderMode=cv2.BORDER_REPLICATE)
    return np.clip(photo * light, 0, 255).astype(np.uint8)


def states(after, before=None):
    result = trees.examine(scene() if before is None else before, after, CORNERS, known())
    return result["status"], [t["state"] for t in result["trees"]]


def test_the_first_two_trees_are_close_to_the_board():
    assert [t["near"] for t in known()] == [True, True, False]


@pytest.mark.parametrize("change", [{}, {"light": 0.65}, {"light": 1.15}])
def test_untouched_trees_stay_the_same_in_other_light(change):
    assert states(scene(shift=True, **change)) == ("stable", ["there"] * 3)


def test_a_missing_tree_by_the_board_is_a_loss():
    assert states(scene(without=[1], shift=True)) == ("loss", ["gone", "there", "there"])


def test_half_a_crown_is_cut_back():
    status, found = states(scene(half=[2], shift=True))
    assert status in ("loss", "unsure") and found[1] in ("cut", "unsure") and found[0] == found[2] == "there"


def test_a_whole_street_losing_trees_is_not_about_the_board():
    assert states(scene(without=[1, 3], shift=True))[0] == "spread"


def test_a_tree_far_from_the_board_is_only_noted():
    assert states(scene(without=[3], shift=True)) == ("elsewhere", ["there", "there", "gone"])


def test_a_tree_out_of_view_is_not_called_gone():
    after = scene()
    after[:, 590:] = 0  # the photo stops before the first tree
    pad = cv2.copyMakeBorder(after[:, :590], 0, 0, 0, 0, cv2.BORDER_CONSTANT)
    result = trees.examine(scene(), pad, CORNERS, known())
    assert [t["state"] for t in result["trees"]] == ["unseen", "there", "there"] and result["status"] == "stable"


def test_a_new_advert_is_noticed_and_is_not_a_tree():
    result = trees.examine(scene(), scene(colour=(20, 190, 230), shift=True), CORNERS, known())
    assert result["status"] == "stable" and result["advert_changed"]
    assert not trees.examine(scene(), scene(shift=True), CORNERS, known())["advert_changed"]


@pytest.mark.parametrize("after", [scene(seed=9), scene(light=0.05)])
def test_another_street_or_a_night_photo_is_refused(after):
    with pytest.raises(Unclear):
        trees.examine(scene(), after, CORNERS, known())


def test_a_white_sky_is_still_daylight():
    def hazy(photo):
        photo = photo.copy()
        photo[(photo == (235, 212, 174)).all(axis=2)] = 255
        photo[:190] = np.where(photo[:190] > 160, 255, photo[:190])
        return photo
    assert states(hazy(scene()), hazy(scene()))[0] == "stable"


def test_the_same_photos_always_give_the_same_answer():
    after = scene(half=[1], shift=True)
    assert trees.examine(scene(), after, CORNERS, known()) == trees.examine(scene(), after, CORNERS, known())


@pytest.mark.parametrize("found,status", [
    ([(1, "gone"), (0, "there")], "loss"), ([(1, "cut"), (0, "gone")], "spread"), ([(1, "gone")], "loss"),
    ([(1, "gone"), (0, "gone"), (0, "there"), (0, "there")], "loss"), ([(1, "there"), (0, "gone")], "elsewhere"),
    ([(1, "unsure"), (0, "there")], "unsure"), ([(1, "unseen")], "unknown"), ([(1, "there"), (0, "unseen")], "stable")])
def test_the_pattern_decides(found, status):
    assert trees.judge([{"near": bool(n), "state": s} for n, s in found]) == status


def test_the_person_on_site_decides_over_the_photo():
    result = {"status": "unsure", "trees": [{"id": 1, "near": True, "state": "unsure"}, {"id": 2, "near": False, "state": "there"}]}
    assert trees.answered(result, {1: "there"})["status"] == "stable"
    assert trees.answered(result, {1: "gone"})["status"] == "loss"
    assert trees.answered({"status": "unknown"}, {1: "gone"}) == {"status": "unknown"}


def disc(x, y, r):
    m = np.zeros((600, 800), np.uint8)
    cv2.circle(m, (x, y), r, 1, -1)
    return m > 0


def outliner(points):
    """Stands in for the model: the crown at a point, or the whole picture when there is none."""
    x, y = points[0]
    hits = [c for c in CROWNS.values() if (x - c[0]) ** 2 + (y - c[1]) ** 2 < c[2] ** 2]
    return [(disc(*hits[0]), 0.9)] if hits else [(np.ones((600, 800), bool), 0.95)]


def test_every_crown_is_found_and_the_board_is_not():
    found = trees.find(scene(colour=(20, 150, 30)), outliner, CORNERS)
    assert len(found) == 3 and all(len(r) >= 8 for t in found for r in t["rings"])
    assert trees.find(street(tree=False), outliner, CORNERS) == []


def test_a_tap_outlines_one_tree_or_nothing():
    x, y, _ = CROWNS[2]
    assert trees.at(scene(), outliner, x / 800, y / 600)["rings"]
    assert trees.at(scene(), outliner, 0.5, 0.95) is None


@pytest.mark.parametrize("rings", [[], [[(0, 0), (1, 1)]], [[(0, 0), (1, 0), (2, 1)]]])
def test_bad_outlines_are_refused(rings):
    with pytest.raises(ValueError):
        trees.Tree(rings=rings)


# Through the app

@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(tmp_path))


def upload(client, photo):
    return client.post("/api/photos", content=cv2.imencode(".jpg", photo, [cv2.IMWRITE_JPEG_QUALITY, 92])[1].tobytes()).json()["id"]


def send(client):
    return client.post(BOARD + "/decisions", json={"action": "send_technician"}).json()["job"]["id"]


def visit(client, photo, job=None, **fields):
    reply = client.post(f"/api/jobs/{job or send(client)}/visit",
                        json={"technician": "Priya", "photo_id": upload(client, photo), **fields})
    assert reply.status_code == 200, reply.text
    return reply.json()


def first_visit(client, marked=None):
    marked = [{"rings": t["rings"]} for t in known()] if marked is None else marked
    return visit(client, scene(), corners=CORNERS, trees=marked)


def test_the_first_visit_starts_the_record_and_the_next_one_compares(client):
    assert client.get(BOARD).json()["tree_plan"] == {"state": "no_record"}
    first_visit(client)
    board = client.get(BOARD).json()
    assert [t["near"] for t in board["reference"]["trees"]] == [True, True, False] and board["reference"]["by"] == "Priya"
    assert board["tree_plan"]["why"] == "close" and board["tree_plan"]["state"] == "planned"
    job = send(client)
    look = client.post(f"/api/jobs/{job}/trees", json={"photo_id": upload(client, scene(without=[1], shift=True))}).json()
    assert look["result"]["status"] == "loss" and not client.get(BOARD).json()["tree_checks"]
    result = visit(client, scene(without=[1], shift=True), job, green_permit="no")
    assert result["greenery"]["status"] == "loss" and result["tree_review"]["status"] == "flagged"
    board = client.get(BOARD).json()
    assert len(board["tree_checks"]) == 1 and board["tree_plan"]["why"] == "review"


def test_losses_along_the_whole_street_open_no_review(client):
    first_visit(client)
    result = visit(client, scene(without=[1, 3], shift=True), green_permit="no")
    assert result["greenery"]["status"] == "spread" and not result["tree_review"]
    assert any("whole street" in entry["text"] for entry in client.get(BOARD).json()["log"])


def test_an_answer_on_site_overrules_the_photo(client):
    first_visit(client)
    result = visit(client, scene(without=[1], shift=True), tree_answers={"1": "there"})
    assert result["greenery"]["status"] == "stable" and not result["tree_review"]


def test_a_site_without_trees_is_remembered_as_such(client):
    first_visit(client, [])
    assert client.get(BOARD).json()["tree_plan"]["why"] == "none"
    assert visit(client, scene(shift=True))["greenery"]["status"] == "none"


def test_an_officer_can_correct_the_trees(client):
    assert client.put(BOARD + "/reference/trees", json={"trees": []}).status_code == 422
    first_visit(client)
    reply = client.put(BOARD + "/reference/trees", json={"trees": [{"rings": known()[2]["rings"]}]}).json()
    assert [t["near"] for t in reply["trees"]] == [False]
    assert client.put(BOARD + "/reference/trees", json={"trees": [{"rings": [[[5, 5]] * 4]}]}).status_code == 422


def test_a_public_photo_can_only_ask_for_a_visit(client):
    first_visit(client)
    store, photos = client.app.state.store, client.app.state.photos
    before = client.get(BOARD).json()
    found = inspect.trees_from_the_public(store, photos, None, "KOD 0057", upload(client, scene(without=[1], shift=True)))
    after = client.get(BOARD).json()
    assert found["status"] == "loss" and after["state"] == before["state"] and not after["tree_review"]
    assert after["job"]["reasons"] == [inspect.TREE_JOB] and after["tree_checks"][0]["who"] == "citizen"
    assert inspect.trees_from_the_public(store, photos, None, "KOD 0057", upload(client, scene(seed=9)))["status"] == "unknown"
    assert len(client.get(BOARD).json()["tree_checks"]) == 1


def test_a_citizen_check_is_compared_in_the_background(client):
    first_visit(client)
    photo = upload(client, scene(shift=True))
    board = client.get(BOARD).json()
    reply = client.post("/api/checks", json={"lat": board["lat"], "lon": board["lon"], "licence_no": board["licence_no"], "photo_id": photo})
    assert reply.json()["board_id"] == "KOD 0057", reply.text
    assert client.get(BOARD).json()["tree_checks"][0]["data"]["photo_id"] == photo


def test_when_to_look_again(client):
    first_visit(client)
    store = client.app.state.store
    start = date.fromisoformat(inspect.tree_plan(store, "KOD 0057")["last_on"])

    def plan(days=0):
        return inspect.tree_plan(store, "KOD 0057", start + timedelta(days=days))

    assert plan()["due_on"] == (start + timedelta(days=60)).isoformat()
    assert plan(59)["state"] == "planned" and plan(60)["state"] == "due"
    store.add_tree_check("KOD 0057", "citizen", {"status": "stable", "photo_id": "x", "advert_changed": True})
    assert plan()["why"] == "new_advert" and plan()["due_on"] == (start + timedelta(days=14)).isoformat()


def test_the_strongest_gust_between_two_photos():
    asked = []

    def get(url, timeout, params):
        asked.append(url)
        return httpx.Response(200, request=httpx.Request("GET", url), json={"daily": {
            "time": ["2026-12-01", "2026-12-02", "2026-11-01"], "wind_gusts_10m_max": [41.2, 73.6, 99]}})

    assert wind.strongest_gust(13, 80, date(2026, 11, 30), date(2026, 12, 2), get) == {"kmh": 74, "on": "2026-12-02"}
    assert asked

    def down(*a, **k):
        raise httpx.ConnectError("offline")
    assert wind.strongest_gust(13, 80, date(2026, 11, 30), date(2026, 12, 2), down) is None


def test_a_later_photo_is_lined_up_for_the_slider(client):
    first_visit(client)
    later = upload(client, scene(shift=True))
    reply = client.get(f"{BOARD}/trees/{later}")
    picture = cv2.imdecode(np.frombuffer(reply.content, np.uint8), 1)
    assert picture.shape == (600, 800, 3)
    inner = np.s_[60:540, 60:740]
    assert np.abs(picture[inner].astype(int) - scene()[inner].astype(int)).mean() < 12
    assert client.get(f"{BOARD}/trees/{upload(client, scene(seed=9))}").status_code == 404
    assert client.get(f"/api/boards/TON 0021/trees/{later}").status_code == 404


def test_without_the_model_nothing_is_outlined(client):
    photo = upload(client, scene())
    assert client.post(f"/api/photos/{photo}/trees", json={}).json() == {"ready": False, "trees": []}
    assert client.post(f"/api/photos/{photo}/tree", json={"x": 0.5, "y": 0.5}).json() == {"ready": False, "tree": None}
