"""Repeatable street views with known geometry. These are not field accuracy tests."""
import cv2
import numpy as np
import pytest

from hoarding.compare import Reference, Unclear, align, greenery, removal, significant_loss

CORNERS = [(0.325, 0.2), (0.725, 0.2), (0.725, 0.5), (0.325, 0.5)]


def street(board=True, tree=True, seed=42, shift=False, colour=(30, 70, 190)):
    rng = np.random.default_rng(seed)
    photo = np.full((600, 800, 3), (235, 212, 174), np.uint8)
    photo[460:] = (85, 80, 80)
    for x in range(0, 800, 80):
        y = int(rng.integers(205, 330))
        colour_wall = tuple(int(v) for v in rng.integers(120, 220, 3))
        cv2.rectangle(photo, (x, y), (x + 78, 460), colour_wall, -1)
        for row in range(y + 12, 440, 35):
            for col in range(x + 5, x + 70, 24):
                shade = int(rng.integers(30, 170))
                cv2.rectangle(photo, (col, row), (col + 15, row + 22), (shade, shade, shade), -1)
    for x in range(0, 800, 100):
        cv2.rectangle(photo, (x, 540), (x + 55, 546), (230, 230, 230), -1)
    if tree:
        cv2.rectangle(photo, (123, 210), (145, 480), (35, 50, 80), -1)
        cv2.circle(photo, (133, 205), 100, (55, 133, 43), -1)
    if board:
        cv2.rectangle(photo, (412, 290), (428, 470), (28, 31, 32), -1)
        cv2.rectangle(photo, (260, 120), (580, 300), colour, -1)
        cv2.rectangle(photo, (260, 120), (580, 300), (28, 31, 32), 6)
        cv2.putText(photo, "SAMPLE", (295, 225), cv2.FONT_HERSHEY_SIMPLEX, 2, (255, 255, 255), 4)
    if shift:
        transform = cv2.getRotationMatrix2D((400, 300), 2, 1.04)
        transform[:, 2] += (10, 8)
        photo = cv2.warpAffine(photo, transform, (800, 600))
    return photo


def test_same_street_board_gone():
    result = removal(align(street(), street(board=False, shift=True), CORNERS))
    assert result["matches"] >= 12 and result["changed_pct"] > 70


@pytest.mark.parametrize("after", [street(), street(shift=True), street(colour=(20, 170, 10)),
                                   street(board=False, seed=23), np.zeros((600, 800, 3), np.uint8)])
def test_reject_duplicate_replacement_wrong_site_and_blank(after):
    with pytest.raises(Unclear):
        removal(align(street(), after, CORNERS))


@pytest.mark.parametrize("points", [CORNERS[::-1], CORNERS[:3], [(0, 0)] * 4, [(-1, 0)] + CORNERS[1:]])
def test_bad_reference(points):
    with pytest.raises(ValueError):
        Reference(photo_id="a" * 16, corners=points)


def test_tree_missing_after_a_small_camera_move():
    result = greenery(align(street(), street(tree=False, shift=True), CORNERS))
    assert result["status"] == "loss" and result["before_pct"] > result["after_pct"]
    x, y, w, h = result["box"]
    assert x < 133 / 800 < x + w and y < 205 / 600 < y + h


def test_green_advert_and_camera_motion_do_not_count_as_a_tree():
    before = street(colour=(15, 155, 20))
    result = greenery(align(before, street(shift=True), CORNERS))
    assert result["status"] == "stable" and result["box"] is None
    assert abs(result["before_pct"] - result["after_pct"]) < 1


def test_greenery_thresholds_include_both_boundaries():
    assert significant_loss(200, 1000, 10000)
    assert not significant_loss(199, 900, 10000)
    assert not significant_loss(200, 1001, 10000)
    assert not significant_loss(0, 0, 10000)
