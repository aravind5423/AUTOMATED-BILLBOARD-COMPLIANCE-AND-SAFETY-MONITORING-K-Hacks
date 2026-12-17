"""Find the board in a photo, so nobody has to tap its corners.

EfficientSAM (https://github.com/yformer/EfficientSAM, Apache 2.0) answers one question: which
object is at this spot? It does not know what a billboard is. We ask about a few spots and keep
the answer that looks most like a board: flat, four sided, large and near the middle. Then we
straighten its sides and work out where they cross. A person always sees the outline before it
is used, and can swipe across the right board, drag a corner or mark all the points by hand.

The model runs on this server's processor. Its two files are fetched once, when the server first
starts, and kept in data/models. Without them everything still works by hand.
"""
import hashlib
import threading
from collections import OrderedDict
from pathlib import Path

import cv2
import httpx
import numpy as np

from . import trees
from .photos import Photos

# EfficientSAM Ti converted to ONNX by the labelme project.
SOURCE = "https://github.com/labelmeai/efficient-sam/releases/download/onnx-models-20231225/"
FILES = {"efficient_sam_vitt_encoder.onnx": "7a73ee65aa2c37237c89b4b18e73082f757ffb173899609c5d97a2bbd4ebb02d",
         "efficient_sam_vitt_decoder.onnx": "e1afe46232c3bfa3470a6a81c7d3181836a94ea89528aff4e0f2d2c611989efd"}
CORNERS = ("top_left", "top_right", "bottom_right", "bottom_left")
SIDE = 1024  # the model was trained on photos this large
REMEMBER = 4  # photos kept ready, so a swipe after the first look is quick
# The foot of the pole has to be in the photo too, so most boards are above the middle.
SPOTS = [(x, y) for y in (0.18, 0.32, 0.46, 0.6) for x in (0.3, 0.5, 0.7)]
ONE_SPOT, BOX = [1.0], [2.0, 3.0]  # how the model is told what its points mean

# What counts as a board.
LEAST_FIT = 0.85  # share of the object that its four sides must explain, where someone swiped
SURE_FIT = 0.92  # the same when nobody pointed at it. Bushes come close, and it is better to ask
AREA = 0.015, 0.75  # of the photo
SHAPE = 0.45, 4.5  # width over height. Slimmer is a pole, longer is a beam or a stripe
MOST_SLANT = 28  # degrees a corner may differ from square. Half a board often ends in a steep slant
PATCH = 1.6  # a shape this many times larger around the answer is the board, and the answer is part of its advert


def in_order(q: np.ndarray) -> np.ndarray:
    """Clockwise from the top left corner, with y pointing down."""
    middle = q.mean(0)
    q = q[np.argsort(np.arctan2(q[:, 1] - middle[1], q[:, 0] - middle[0]))]
    return np.roll(q, -int(np.argmin(q.sum(1))), 0)


def four_corners(mask: np.ndarray, join: bool = False) -> tuple[np.ndarray, float] | None:
    """The four sided shape that fits a mask best, and how well it fits from 0 to 1.

    join keeps every large piece, for a board with a lamp post in front of it.
    """
    n, label, stats, _ = cv2.connectedComponentsWithStats((mask > 0).astype(np.uint8))
    if n < 2:
        return None
    areas = stats[:, cv2.CC_STAT_AREA].copy()
    areas[0] = 0  # the background
    pieces = np.flatnonzero(areas >= areas.max() * (0.12 if join else 1))  # ignore stray specks
    m = np.isin(label, pieces).astype(np.uint8)
    outline = np.concatenate(cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0])
    hull = cv2.convexHull(outline)
    if cv2.contourArea(hull) < 400:
        return None
    around = cv2.arcLength(hull, True)
    rough = next((p for e in np.linspace(0.01, 0.12, 23) if len(p := cv2.approxPolyDP(hull, e * around, True)) == 4), None)
    if rough is None:
        return None
    q = _straighten(in_order(rough[:, 0].astype(float)), outline[:, 0].astype(float))
    shape = np.zeros_like(m)
    cv2.fillPoly(shape, [np.round(q).astype(np.int32)], 1)
    return q, float((shape & m).sum() / max(1, (shape | m).sum()))


def _straighten(q: np.ndarray, outline: np.ndarray) -> np.ndarray:
    """Fit a line to the outline along each side. Corners are where neighbouring lines cross.

    A corner found this way uses hundreds of points, so a rounded or hidden corner matters little.
    """
    lines = []
    for i in range(4):
        a, d = q[i], q[(i + 1) % 4] - q[i]
        length = np.hypot(*d) + 1e-6
        u = d / length
        along = (outline - a) @ u / length
        off = np.abs((outline - a) @ np.array([-u[1], u[0]]))
        side = outline[(along > 0.08) & (along < 0.92) & (off < max(3, 0.03 * length))]
        if len(side) < 8:
            lines.append((a, u))
            continue
        vx, vy, x, y = cv2.fitLine(side.astype(np.float32), cv2.DIST_HUBER, 0, 0.01, 0.01)[:, 0]
        lines.append((np.array([x, y], float), np.array([vx, vy], float)))
    out = []
    for i in range(4):
        (p, u), (r, w) = lines[i - 1], lines[i]
        cross = np.array([u, -w]).T
        out.append(q[i] if abs(np.linalg.det(cross)) < 0.05 else p + u * np.linalg.solve(cross, r - p)[0])
    out = np.array(out)
    return q if np.abs(out - q).max() > 0.15 * np.ptp(q, 0).max() else in_order(out)


def _slant(q: np.ndarray) -> float:
    """The corner furthest from a right angle, in degrees."""
    a, b = np.roll(q, 1, 0) - q, np.roll(q, -1, 0) - q
    turn = np.sum(a * b, 1) / (np.hypot(*a.T) * np.hypot(*b.T) + 1e-9)
    return float(np.abs(90 - np.degrees(np.arccos(np.clip(turn, -1, 1)))).max())


def _area(q: np.ndarray) -> float:
    return float(cv2.contourArea(q.astype(np.float32)))


def _holds(outer: np.ndarray, inner: np.ndarray) -> bool:
    """Is one shape inside the other, give or take a few pixels?"""
    ring = outer.astype(np.float32)
    return all(cv2.pointPolygonTest(ring, (float(x), float(y)), True) > -4 for x, y in inner)


def _overlap(q: np.ndarray, box: np.ndarray) -> float:
    """How well the space around a shape matches a swiped box, from 0 to 1."""
    low, high = np.maximum(q.min(0), box[:2]), np.minimum(q.max(0), box[2:])
    both = np.prod(np.maximum(high - low, 0))
    return float(both / (np.prod(np.ptp(q, 0)) + np.prod(box[2:] - box[:2]) - both))


class Finder:
    """Holds the model. Nothing is loaded until start(), so importing this costs nothing."""

    def __init__(self, folder: Path, photos: Photos):
        self.folder, self.photos = folder, photos
        self.ready, self.problem = False, "Not started"
        self._seen: OrderedDict[str, tuple] = OrderedDict()
        self._lock = threading.Lock()  # one photo at a time, so a busy server stays responsive

    def start(self) -> None:
        threading.Thread(target=self.load, daemon=True, name="outline").start()

    def load(self) -> bool:
        try:
            import onnxruntime as ort

            paths = [self._fetch(name, print_) for name, print_ in FILES.items()]
            self._look, self._ask = (ort.InferenceSession(str(p), providers=["CPUExecutionProvider"]) for p in paths)
            self.ready, self.problem = True, None
        except ImportError:
            self.problem = "onnxruntime is not installed. Run pip install -r requirements.txt"
        except (httpx.HTTPError, OSError, ValueError, RuntimeError) as e:
            self.problem = f"The model could not be fetched or opened. {e}"
        if self.problem:
            print(f"Boards will be marked by hand. {self.problem}")
        return self.ready

    def _fetch(self, name: str, fingerprint: str) -> Path:
        path = self.folder / name
        if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() == fingerprint:
            return path
        self.folder.mkdir(parents=True, exist_ok=True)
        data = httpx.get(SOURCE + name, follow_redirects=True, timeout=120).raise_for_status().content
        if hashlib.sha256(data).hexdigest() != fingerprint:
            raise ValueError(f"{name} is not the file we expect")
        part = path.with_suffix(".part")
        part.write_bytes(data)
        part.replace(path)  # so a stopped download never leaves half a file
        return path

    def find(self, photo_id: str, box: tuple[float, float, float, float] | None = None) -> dict | None:
        """Corners in photo pixels, or None. A box is where someone swiped, also in pixels."""
        with self._lock:
            known = self._known(photo_id)
            q = self._swiped(known, np.array(box, float)) if box else self._nearest_middle(known)
        return None if q is None else {k: [round(float(x), 1), round(float(y), 1)] for k, (x, y) in zip(CORNERS, q)}

    def trees(self, photo_id: str, corners: list | None = None) -> list[dict]:
        """Outlines of the trees in a photo. Corners of the board are fractions of the photo."""
        with self._lock:
            known = self._known(photo_id)
            return trees.find(known[4], lambda points: self._outlines(known, points), corners)

    def tree_at(self, photo_id: str, x: float, y: float) -> dict | None:
        with self._lock:
            known = self._known(photo_id)
            return trees.at(known[4], lambda points: self._outlines(known, points), x, y)

    def _outlines(self, known: tuple, points: list) -> list[tuple[np.ndarray, float]]:
        masks, sure = self._said(known, points, ONE_SPOT * len(points))
        return [(m > 0, float(min(1, s))) for m, s in zip(masks, sure)]

    def _known(self, photo_id: str) -> tuple:
        path = self.photos.path(photo_id)
        if path is None:
            raise KeyError(photo_id)
        if photo_id not in self._seen:
            self._seen[photo_id] = self._read(cv2.imread(str(path)))
            while len(self._seen) > REMEMBER:
                self._seen.popitem(last=False)
        self._seen.move_to_end(photo_id)
        return self._seen[photo_id]

    def _read(self, image: np.ndarray) -> tuple:
        k = min(1.0, SIDE / max(image.shape[:2]))
        small = cv2.resize(image, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
        x = small[:, :, ::-1].transpose(2, 0, 1)[None].astype(np.float32) / 255
        return self._look.run(None, {"batched_images": x})[0], small.shape[:2], k, image.shape[:2], small

    def _said(self, known: tuple, points: list, meaning: list[float]) -> tuple[np.ndarray, np.ndarray]:
        """The model's shapes at these points, and how sure it is of each."""
        masks, sure, *_ = self._ask.run(None, {
            "image_embeddings": known[0], "batched_point_coords": np.array(points, np.float32)[None, None],
            "batched_point_labels": np.array(meaning, np.float32)[None, None], "orig_im_size": np.array(known[1], np.int64)})
        return masks[0, 0], sure[0, 0]

    def _answers(self, known: tuple, points: list, meaning: list[float]):
        """Board like shapes the model sees there: corners, fit and the model's own certainty."""
        for mask, s in zip(*self._said(known, points, meaning)):
            for join in (False, True) if meaning is BOX else (False,):
                found = four_corners(mask, join)
                if found and found[1] >= LEAST_FIT:
                    yield found[0], found[1], float(min(1, s))

    def _nearest_middle(self, known: tuple) -> np.ndarray | None:
        _, (h, w), k, whole, _ = known
        found, edge = [], 0.012 * max(w, h)
        for x, y in SPOTS:
            for q, fit, sure in self._answers(known, [[x * w, y * h]], ONE_SPOT):
                if fit < SURE_FIT:
                    continue
                area = _area(q) / (w * h)
                across, tall = np.hypot(*(q[1] - q[0])), np.hypot(*(q[3] - q[0]))
                cut = int(((q[:, 0] < edge) | (q[:, 0] > w - edge) | (q[:, 1] < edge) | (q[:, 1] > h - edge)).sum())
                if not AREA[0] < area < AREA[1] or not SHAPE[0] < across / tall < SHAPE[1] or cut >= 2 or _slant(q) > MOST_SLANT:
                    continue  # a speck, the sky, a pole, or something the photo cuts off
                away = float(np.hypot(*(q.mean(0) / [w, h] - 0.5)))
                found.append((fit ** 6 * sure + 0.25 * min(area, 0.35) - 0.35 * away, fit, q))
        if not found:
            return None
        best = max(found, key=lambda f: f[0])[2]
        around = [(fit, q) for _, fit, q in found if _area(q) > PATCH * _area(best) and _holds(q, best)]
        if around:
            best = max(around, key=lambda f: f[0])[1]
        return _inside(best / k, whole)

    def _swiped(self, known: tuple, box: np.ndarray) -> np.ndarray | None:
        _, _, k, whole, _ = known
        box = np.concatenate([np.minimum(box[:2], box[2:]), np.maximum(box[:2], box[2:])]) * k
        if min(box[2:] - box[:2]) < 8:
            return None
        found = [*self._answers(known, [box[:2], box[2:]], BOX), *self._answers(known, [(box[:2] + box[2:]) / 2], ONE_SPOT)]
        q = max(found, key=lambda f: f[1] * f[2] * _overlap(f[0], box), default=None)
        return None if q is None or _overlap(q[0], box) < 0.4 else _inside(q[0] / k, whole)


def _inside(q: np.ndarray, size: tuple[int, int]) -> np.ndarray:
    return np.clip(q, 0, [size[1], size[0]])
