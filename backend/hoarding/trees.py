"""Trees around a board: find them in a photo, remember them, and compare them one by one later.

The question is not "is there less green?" but "did the trees close to the board go while the
others stayed?". So every tree is outlined and judged by itself, and then the two groups are compared.

Finding. Leaf coloured, rough places give starting points and EfficientSAM outlines the crown
there. A person can add or remove a tree with one tap.

Comparing. The second photo is lined up with the first using buildings. We learn what these trees
look like in the first photo, also in duller, darker and warmer light, even out the light of the
second photo, and ask how much of each crown still looks like that. Between clearly there and
clearly gone the answer is "not sure", and the person on site decides.

Tested on real street photos with an edited second visit: camera moved, four kinds of light. Of trees
covering 2% of the photo or more, 69 of 71 untouched ones were called still there and none of 71
removed ones was. Half cut crowns were missed 20 times in 71. Real pairs are still to be tested, see
docs/PLAN.md.
"""
from typing import Literal

import cv2
import numpy as np
from pydantic import BaseModel, Field, FiniteFloat, field_validator

from . import compare

MOST = 8  # trees remembered for one photo
AREA = 0.008, 0.55  # of the photo. Smaller ones are too easy to misjudge
SHAPE = 0.3, 4.5  # width over height. A lawn or a hedge is wider, a pole is slimmer
SURE = 0.35  # the model's own certainty
LEAFY = 0.45  # share of an outline that must be leaf coloured
CLOSE = 0.35  # of the board's width. Nearer than this counts as close to the board

# Share of a crown that still looks like the tree.
GONE, CUT, THERE = 0.3, 0.6, 0.75
IN_VIEW = 0.6  # share of a crown the second photo must show
OTHERS_LOST = 0.5  # when this share of the other trees went too, it was not about the board
ADVERT_CHANGED = 0.5

State = Literal["there", "unsure", "cut", "gone", "unseen"]
Ring = list[tuple[FiniteFloat, FiniteFloat]]


class Tree(BaseModel):
    """One crown, as outlines in fractions of the photo."""
    rings: list[Ring] = Field(min_length=1, max_length=6)

    @field_validator("rings")
    @classmethod
    def inside_the_photo(cls, rings):
        for ring in rings:
            if not 3 <= len(ring) <= 400 or not all(0 <= v <= 1 for p in ring for v in p):
                raise ValueError("A tree outline is not valid. Mark the tree again")
        return rings


def mask_of(tree: dict, shape: tuple[int, int]) -> np.ndarray:
    h, w = shape
    out = np.zeros((h, w), np.uint8)
    cv2.fillPoly(out, [np.round(np.array(r) * [w, h]).astype(np.int32) for r in tree["rings"]], 1)
    return out > 0


def _tree_of(mask: np.ndarray) -> dict:
    h, w = mask.shape
    found = sorted(cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0],
                   key=cv2.contourArea, reverse=True)[:6]
    least, rings = 0.04 * cv2.contourArea(found[0]), []
    for c in found:
        if cv2.contourArea(c) < max(least, 20):
            continue
        step = 0.002 * max(h, w)
        while len(p := cv2.approxPolyDP(c, step, True)) > 160:
            step *= 1.4
        if len(p) >= 3:
            rings.append([(round(min(1, x / w), 4), round(min(1, y / h), 4)) for x, y in p[:, 0].tolist()])
    return {"rings": rings}


# Finding

def _leafy(image: np.ndarray) -> np.ndarray:
    """Leaf colours in rough places. Lawns and painted boards are smooth."""
    hue, colourful, light = cv2.split(cv2.cvtColor(image, cv2.COLOR_BGR2HSV))
    b, g, r = (c.astype(np.int16) for c in cv2.split(image))
    leaf = (hue >= 26) & (hue <= 92) & (colourful > 30) & (light > 15) & (2 * g - r - b > 4) & (_rough(image, 9) > 5)
    return leaf.astype(np.uint8)


def _rough(image: np.ndarray, size: int) -> np.ndarray:
    grey = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY).astype(np.float32)
    mean = cv2.blur(grey, (size, size))
    return np.sqrt(np.maximum(0, cv2.blur(grey * grey, (size, size)) - mean * mean))


def _crown(ask, leaf: np.ndarray, x: float, y: float, sure: float) -> np.ndarray | None:
    """The outline at this spot that is most like a whole crown."""
    best, score = None, 0.0
    for mask, certain in ask([(x, y)]):
        area = mask.mean()
        if not AREA[0] < area < AREA[1] or certain < sure:
            continue
        share = leaf[mask].mean()
        if share < LEAFY:
            continue
        rank = certain * (0.5 + 0.5 * share) + 0.25 * min(area, 0.2)
        if rank > score:
            best, score = mask, rank
    if best is None:
        return None
    n, label, stats, _ = cv2.connectedComponentsWithStats(best.astype(np.uint8))
    sizes = stats[:, cv2.CC_STAT_AREA].copy()
    sizes[0] = 0
    return np.isin(label, np.flatnonzero(sizes > 0.08 * sizes.max()))


def find(image: np.ndarray, ask, corners=None) -> list[dict]:
    """Every clear tree in a photo. ask(points) gives the model's outlines there with how sure it is."""
    h, w = image.shape[:2]
    board = compare.board_mask(image, corners) > 0 if corners is not None else np.zeros((h, w), bool)
    leaf = cv2.morphologyEx(_leafy(image), cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
    leaf = cv2.morphologyEx(leaf, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
    left = leaf.copy()
    left[board] = 0
    found: list[np.ndarray] = []
    for _ in range(14):
        # The middle of the widest leafy place that no tree explains yet.
        room = cv2.distanceTransform(cv2.copyMakeBorder(left, 1, 1, 1, 1, cv2.BORDER_CONSTANT), cv2.DIST_L2, 5)[1:-1, 1:-1]
        y, x = np.unravel_index(room.argmax(), room.shape)
        if room[y, x] < 0.012 * max(h, w) or len(found) >= MOST:
            break
        crown = _crown(ask, leaf, float(x), float(y), SURE)
        cv2.circle(left, (int(x), int(y)), max(8, int(room[y, x] * (1.2 if crown is None else 0.2))), 0, -1)
        if crown is None or crown[board].sum() > 0.5 * crown.sum():
            continue
        left[cv2.dilate(crown.astype(np.uint8), np.ones((7, 7), np.uint8)) > 0] = 0
        ys, xs = np.where(crown)
        if not SHAPE[0] < (np.ptp(xs) + 1) / (np.ptp(ys) + 1) < SHAPE[1]:
            continue
        same = next((f for f in found if (f & crown).sum() > 0.5 * min(f.sum(), crown.sum())), None)
        if same is not None:
            same |= crown
        else:
            found.append(crown)
    return [_tree_of(m) for m in found]


def at(image: np.ndarray, ask, x: float, y: float) -> dict | None:
    """The tree someone tapped. x and y are fractions of the photo."""
    h, w = image.shape[:2]
    crown = _crown(ask, np.ones((h, w), np.uint8), x * w, y * h, 0)  # they said it is a tree, so any colour will do
    return _tree_of(crown) if crown is not None else None


# Remembering

def group(trees: list[dict], corners) -> list[dict]:
    """Number the trees and mark those close to the board."""
    size = (600, 800)
    board = compare.board_mask(np.zeros((*size, 3), np.uint8), corners) > 0
    xs = np.where(board.any(axis=0))[0]
    reach = CLOSE * (np.ptp(xs) + 1)
    away = cv2.distanceTransform((~board).astype(np.uint8), cv2.DIST_L2, 5)
    return [{"id": i, "rings": t["rings"], "near": bool((m := mask_of(t, size)).any() and away[m].min() <= reach)}
            for i, t in enumerate(trees, 1)]


# Comparing

def _lab(image: np.ndarray) -> np.ndarray:
    return cv2.cvtColor(image, cv2.COLOR_BGR2LAB).astype(np.float32)


def _features(image: np.ndarray) -> np.ndarray:
    """What each point looks like: its colour, the colour around it and how rough it is."""
    lab = _lab(image)
    colourful = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)[..., 1].astype(np.float32)
    return np.dstack([lab, colourful, _rough(image, 5), _rough(image, 15), cv2.blur(lab, (9, 9))])


def _even_light(after: np.ndarray, before: np.ndarray, street: np.ndarray) -> np.ndarray:
    """Match the light of the second photo to the first, using only places without trees or the board.

    The sun may be on the other side now, so the match can vary slowly across the photo.
    """
    a, b = _lab(after), _lab(before)
    for c in range(3):
        now, then = (np.percentile(x[..., c][street], np.linspace(5, 95, 19)) for x in (a, b))
        stretch = np.clip((then[-3] - then[2]) / max(now[-3] - now[2], 1), 0.5, 2)
        a[..., c] = (a[..., c] - now[9]) * stretch + then[9]
    h, w = street.shape
    small = (40, max(8, 40 * h // w))

    def slow(x):
        return cv2.GaussianBlur(cv2.resize(x.astype(np.float32), small, interpolation=cv2.INTER_AREA), (0, 0), 6)

    known = slow(street) + 1e-3
    for c in range(3):
        left = np.clip(b[..., c] - a[..., c], -40, 40) * street
        a[..., c] += cv2.resize(slow(left) / known * np.minimum(1, known / 0.15), (w, h))
    return cv2.cvtColor(np.clip(a, 0, 255).astype(np.uint8), cv2.COLOR_LAB2BGR)


def _in_light(image: np.ndarray, gamma: float, tint: tuple, flat: float = 1) -> np.ndarray:
    x = ((image.astype(np.float32) / 255 - 0.5) * flat + 0.5).clip(0, 1) ** gamma * np.array(tint, np.float32)
    return (x.clip(0, 1) * 255).astype(np.uint8)


class _Eye:
    """Learns what the trees in one photo look like, against everything else in the same photo."""

    def __init__(self, image: np.ndarray, trees: np.ndarray, street: np.ndarray):
        rng = np.random.default_rng(0)  # the same photos always give the same answer

        def some(where):
            p = np.argwhere(where)
            return tuple(p[rng.choice(len(p), min(1500, len(p)), replace=False)].T)

        leaf, other = some(trees), some(street)
        rows, answers = [], []
        for light in (None, (1, (1, 1, 1), 0.7), (1.5, (0.9, 0.9, 0.9)), (0.85, (0.82, 0.97, 1.12))):
            seen = _features(image if light is None else _even_light(_in_light(image, *light), image, street))
            rows += [seen[leaf], seen[other]]
            answers += [np.ones(len(leaf[0])), np.zeros(len(other[0]))]
        self._forest = cv2.ml.RTrees_create()
        self._forest.setMaxDepth(12)
        self._forest.setMinSampleCount(8)
        self._forest.setTermCriteria((cv2.TERM_CRITERIA_MAX_ITER, 30, 0))
        self._forest.train(np.concatenate(rows).astype(np.float32), cv2.ml.ROW_SAMPLE, np.concatenate(answers).astype(np.float32))

    def look(self, image: np.ndarray) -> np.ndarray:
        """Where this photo looks like those trees."""
        h, w = image.shape[:2]
        seen = _features(image)[::2, ::2]
        _, said = self._forest.predict(seen.reshape(-1, seen.shape[-1]).astype(np.float32))
        return cv2.resize(cv2.blur(said.reshape(seen.shape[:2]).astype(np.float32), (5, 5)), (w, h)) > 0.5


def _kept(now: np.ndarray, then: np.ndarray, tree: np.ndarray, visible: np.ndarray) -> float | None:
    """Share of a crown that is still there. Nearer trees shift a little against the buildings, so we look around."""
    if (tree & visible).sum() < IN_VIEW * tree.sum():
        return None
    h, w = tree.shape
    reach = int(0.03 * w)
    best, crown = 0.0, tree.astype(np.uint8)
    for dy in (-reach, -reach // 2, 0, reach // 2, reach):
        for dx in (-reach, -reach // 2, 0, reach // 2, reach):
            spot = (cv2.warpAffine(crown, np.float32([[1, 0, dx], [0, 1, dy]]), (w, h)) > 0) & visible
            if spot.sum() >= IN_VIEW * tree.sum():
                best = max(best, float(now[spot].mean()))
    return min(1.0, best / max(0.3, float(then[tree].mean())))


def state_of(kept: float | None) -> State:
    return ("unseen" if kept is None else "gone" if kept < GONE else "cut" if kept < CUT
            else "unsure" if kept < THERE else "there")


def judge(trees: list[dict]) -> str:
    """What happened to the trees as a group. Every status names what a person should do next."""
    seen = [t for t in trees if t["state"] != "unseen"]
    if not seen:
        return "unknown"
    lost = [t for t in seen if t["state"] in ("cut", "gone")]
    near = [t for t in lost if t["near"]]
    others = [t for t in seen if not t["near"]]
    if near:
        return "spread" if others and len([t for t in others if t in lost]) >= OTHERS_LOST * len(others) else "loss"
    if lost:
        return "elsewhere"
    return "unsure" if any(t["state"] == "unsure" for t in seen) else "stable"


def examine(before: np.ndarray, after: np.ndarray, corners, trees: list[dict]) -> dict:
    """Compare every remembered tree with a later photo. Raises Unclear when the photos cannot be lined up."""
    pair = compare.align(before, after, corners)
    h, w = before.shape[:2]
    crowns = [mask_of(t, (h, w)) for t in trees]
    all_trees, board = np.any(crowns, axis=0), pair.board > 0
    street = (cv2.dilate(all_trees.astype(np.uint8), np.ones((15, 15), np.uint8)) == 0) & (
        cv2.dilate(pair.board, np.ones((9, 9), np.uint8)) == 0)
    both = street & pair.visible
    if both.mean() < 0.05:
        raise compare.Unclear("Too little of the street is in view. Include some buildings or the road")
    for image in (pair.before, pair.after):
        light = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)[both]
        # A white sky is fine. A night photo, or one with nothing but white and black, is not.
        if np.percentile(light, 75) < 40 or ((light > 20) & (light < 248)).mean() < 0.15:
            raise compare.Unclear("Retake the photo in daylight")
    later = _even_light(pair.after, pair.before, both)
    eye = _Eye(pair.before, all_trees, street)
    then, now = eye.look(pair.before), eye.look(later)
    out = []
    for t, crown in zip(trees, crowns):
        kept = _kept(now, then, crown, pair.visible)
        out.append({"id": t["id"], "near": t["near"], "kept_pct": None if kept is None else round(100 * kept), "state": state_of(kept)})
    inside = cv2.erode(pair.board, np.ones((7, 7), np.uint8)) > 0
    moved = np.abs(cv2.blur(_lab(later), (7, 7)) - cv2.blur(_lab(pair.before), (7, 7))).max(axis=2)
    # What the trees hide of the board itself. Only those in front can.
    front = all_trees & board
    share = 100 / max(1, board.sum())
    return {"status": judge(out), "trees": out, "matches": pair.matches, "photos": 2,
            "hidden_before_pct": round(front.sum() * share), "hidden_after_pct": round((front & now).sum() * share),
            "advert_changed": bool(inside.any() and (moved[inside & ~front] > 30).mean() > ADVERT_CHANGED) if (inside & ~front).any() else False}


def answered(result: dict, answers: dict[int, str]) -> dict:
    """Someone on site can see a tree better than a photo can, so their word decides."""
    if "trees" not in result:
        return result
    trees = [t | ({"state": answers[t["id"]], "said": True} if t["id"] in answers else {}) for t in result["trees"]]
    return result | {"trees": trees, "status": judge(trees)}
