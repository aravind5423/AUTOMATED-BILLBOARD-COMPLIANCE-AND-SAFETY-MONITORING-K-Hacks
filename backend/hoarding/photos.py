"""Take in photos, keep only what we need from them, and blur people."""
import io
import secrets
import time
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel

MAX_BYTES = 20_000_000
MAX_SIDE = 2400  # enough to tap corners precisely, small enough for mobile data
EXIF_BLOCK, FOCAL_35MM = 0x8769, 0xA405


class Photo(BaseModel):
    id: str
    width: int
    height: int
    f35_mm: float | None


class Photos:
    def __init__(self, folder: Path):
        self.folder = folder
        folder.mkdir(parents=True, exist_ok=True)
        self._faces = [cv2.CascadeClassifier(cv2.data.haarcascades + name) for name in
                       ("haarcascade_frontalface_default.xml", "haarcascade_profileface.xml",
                        "haarcascade_russian_plate_number.xml")]

    def path(self, photo_id: str) -> Path | None:
        """The file for an ID, or None. Only plain IDs, so a request cannot reach other files."""
        if not photo_id or not photo_id.replace("_", "").replace("-", "").isalnum():
            return None
        p = self.folder / f"{photo_id}.jpg"
        return p if p.exists() else None

    def add(self, data: bytes) -> Photo:
        if len(data) > MAX_BYTES:
            raise ValueError("This photo is over 20 MB. Choose a smaller one")
        try:
            image = Image.open(io.BytesIO(data))
            f35 = image.getexif().get_ifd(EXIF_BLOCK).get(FOCAL_35MM)
            image = ImageOps.exif_transpose(image).convert("RGB")
        except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
            raise ValueError("This file is not a photo we can read. Use a JPEG or PNG") from None
        image.thumbnail((MAX_SIDE, MAX_SIDE))
        photo_id = secrets.token_urlsafe(12)
        # Saving afresh drops the metadata, including where the phone was.
        image.save(self.folder / f"{photo_id}.jpg", quality=88)
        ok = isinstance(f35, (int, float)) and 5 < f35 < 400
        return Photo(id=photo_id, width=image.width, height=image.height, f35_mm=float(f35) if ok else None)

    def blur_people(self, photo_id: str, board: list[tuple[float, float]] | None = None) -> int:
        """Blur faces and number plates outside the board. Returns how many.

        The detector is small and misses some, mostly side views and distant faces. Faces
        printed on the advert are left alone because the board is the evidence.
        """
        path = self.path(photo_id)
        if path is None:
            return 0
        image = cv2.imread(str(path))
        grey = cv2.equalizeHist(cv2.cvtColor(image, cv2.COLOR_BGR2GRAY))
        outline = np.array(board, np.float32) if board else None
        smallest = max(20, max(grey.shape) // 80)
        done = 0
        for find in self._faces:
            for x, y, w, h in find.detectMultiScale(grey, 1.1, 6, minSize=(smallest, smallest)):
                centre = (float(x + w / 2), float(y + h / 2))
                if outline is not None and cv2.pointPolygonTest(outline, centre, False) >= 0:
                    continue
                part = image[y:y + h, x:x + w]
                small = cv2.resize(part, (6, 6), interpolation=cv2.INTER_AREA)
                image[y:y + h, x:x + w] = cv2.resize(small, (w, h), interpolation=cv2.INTER_LINEAR)
                done += 1
        if done:
            cv2.imwrite(str(path), image, [cv2.IMWRITE_JPEG_QUALITY, 88])
        return done

    def forget_unused(self, used: set[str], older_than_s: float = 86_400) -> int:
        """Delete photos nobody reported, a day after they were taken."""
        gone = 0
        for p in self.folder.glob("*.jpg"):
            if p.stem not in used and time.time() - p.stat().st_mtime > older_than_s:
                p.unlink()
                gone += 1
        return gone
