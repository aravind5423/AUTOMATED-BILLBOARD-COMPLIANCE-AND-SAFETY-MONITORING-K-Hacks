"""Compare two views of the same site, using only local photos."""
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
from pydantic import BaseModel, Field, FiniteFloat, model_validator


class Reference(BaseModel):
    photo_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{16}$")
    # Fractions of the original photo, clockwise from top left.
    corners: list[tuple[FiniteFloat, FiniteFloat]] = Field(min_length=4, max_length=4)

    @model_validator(mode="after")
    def valid_outline(self):
        p = np.array(self.corners, np.float32)
        if (p.min() < 0 or p.max() > 1 or not cv2.isContourConvex(p)
                or not 0.01 <= cv2.contourArea(p, oriented=True) <= 0.75):
            raise ValueError("Mark all four corners clockwise and leave the surrounding street in view")
        return self


class Unclear(ValueError):
    """A comparison that cannot support a decision."""


@dataclass
class Pair:
    before: np.ndarray
    after: np.ndarray
    visible: np.ndarray
    board: np.ndarray
    matches: int


def read_photo(path: Path | None) -> np.ndarray:
    if path is None:
        raise Unclear("A photo is missing. Choose the photo again")
    image = cv2.imdecode(np.fromfile(path, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None or min(image.shape[:2]) < 120:
        raise Unclear("Choose a clearer, larger photo of the site")
    if max(image.shape[:2]) > 960:
        scale = 960 / max(image.shape[:2])
        image = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    return image


def board_mask(image, corners):
    h, w = image.shape[:2]
    points = np.rint(np.array(corners) * [w - 1, h - 1]).astype(np.int32)
    return cv2.fillConvexPoly(np.zeros((h, w), np.uint8), points, 255)


def align(before, after, corners) -> Pair:
    """Fit the street outside the advert. A matching poster alone cannot identify a site."""
    h, w = before.shape[:2]
    board = board_mask(before, corners)
    background = cv2.bitwise_not(cv2.dilate(board, np.ones((19, 19), np.uint8)))
    sift = cv2.SIFT_create(nfeatures=1800)
    a, da = sift.detectAndCompute(cv2.cvtColor(before, cv2.COLOR_BGR2GRAY), background)
    b, db = sift.detectAndCompute(cv2.cvtColor(after, cv2.COLOR_BGR2GRAY), None)
    retry = "Could not match the street. Retake the photo from the same spot with buildings in view"
    if min(len(a), len(b)) < 12:
        raise Unclear(retry)
    # Reject ambiguous features and prevent a single window from counting many times.
    pairs = {m.trainIdx: m.queryIdx for m, n in cv2.BFMatcher().knnMatch(da, db, k=2)
             if m.distance < 0.72 * n.distance}
    if len(pairs) < 12:
        raise Unclear(retry)
    src = np.float32([b[i].pt for i in pairs])
    dst = np.float32([a[i].pt for i in pairs.values()])
    transform, good = cv2.findHomography(src, dst, cv2.RANSAC, 3.5)
    if transform is None or good.sum() < max(12, len(pairs) * 0.45):
        raise Unclear(retry)
    inliers = dst[good.ravel() == 1]
    if cv2.contourArea(cv2.convexHull(inliers)) < w * h * 0.12:
        raise Unclear(retry)
    ah, aw = after.shape[:2]
    frame = np.float32([[[0, 0], [aw, 0], [aw, ah], [0, ah]]])
    mapped = cv2.perspectiveTransform(frame, transform)[0]
    if not cv2.isContourConvex(mapped) or not 0.45 < cv2.contourArea(mapped, oriented=True) / (w * h) < 2.3:
        raise Unclear(retry)
    visible = cv2.warpPerspective(np.full((ah, aw), 255, np.uint8), transform, (w, h)) == 255
    if visible.mean() < 0.65 or visible[board > 0].mean() < 0.97:
        raise Unclear("Keep the whole board location and more of the original street in view")
    return Pair(before, cv2.warpPerspective(after, transform, (w, h)), visible, board, len(inliers))


def removal(pair: Pair) -> dict:
    """Require local change and reject a surviving outline. Only a person can confirm absence."""
    inside = cv2.erode(pair.board, np.ones((7, 7), np.uint8)) > 0
    outside = (cv2.dilate(pair.board, np.ones((17, 17), np.uint8)) == 0) & pair.visible
    if inside.sum() < 500 or not outside.any():
        raise Unclear("Choose a closer view with the full board and street visible")
    before, after = [cv2.GaussianBlur(img, (7, 7), 0) for img in (pair.before, pair.after)]
    delta = cv2.absdiff(before, after).max(axis=2)
    changed = float((delta[inside] > 38).mean())
    if changed < 0.5 or changed - (delta[outside] > 38).mean() < 0.3:
        raise Unclear("The board area has not changed enough compared with the street. Check the photo")
    rim = cv2.morphologyEx(pair.board, cv2.MORPH_GRADIENT, np.ones((13, 13), np.uint8)) > 0
    edges_before, edges_after = [cv2.Canny(img, 50, 120) for img in (before, after)]
    outline = (edges_before > 0) & rim
    retained = cv2.dilate(edges_after, np.ones((5, 5), np.uint8)) > 0
    if outline.sum() >= 80 and retained[outline].mean() > 0.55:
        raise Unclear("The outline still appears in the photo. Check that the whole board was taken down")
    return {"matches": pair.matches, "changed_pct": round(changed * 100)}
