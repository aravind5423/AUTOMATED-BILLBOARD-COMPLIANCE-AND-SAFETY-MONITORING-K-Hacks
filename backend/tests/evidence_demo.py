"""Run from backend with python -m tests.evidence_demo for an isolated photo rehearsal."""
from math import cos, pi, sin
from pathlib import Path
from tempfile import mkdtemp

import uvicorn
from fastapi.testclient import TestClient

from hoarding.api import ROOT, create_app
from tests.test_compare import CORNERS
from tests.test_evidence import BOARD, OTHER, image


def prepare(folder: Path):
    """Populate a new sample register through the same routes the dashboard uses."""
    if any(folder.iterdir()):
        raise ValueError("Use an empty folder for the rehearsal")
    app = create_app(folder, demo=True)
    client = TestClient(app)

    def post(path, **kwargs):
        response = client.post(path, **kwargs)
        response.raise_for_status()
        return response.json()

    examples = folder / "examples"
    examples.mkdir()
    files = {
        "1-original.jpg": image(),
        "2-board-removed.jpg": image(board=False, shift=True),
        "3-wrong-street.jpg": image(board=False, seed=12),
        "4-tree-original.jpg": image(seed=7),
        "5-tree-missing.jpg": image(seed=7, tree=False, shift=True),
    }
    for name, body in files.items():
        (examples / name).write_bytes(body)
    for url, original in [(BOARD, "1-original.jpg"), (OTHER, "4-tree-original.jpg")]:
        photo = post("/api/photos", content=files[original])
        post(url + "/reference", json={"photo_id": photo["id"], "corners": CORNERS})
        outline = [(133 / 800 + 0.125 * cos(a * pi / 12), 205 / 600 + sin(a * pi / 12) / 6) for a in range(24)]
        client.put(url + "/reference/trees", json={"trees": [{"rings": [outline]}]}).raise_for_status()

    post(BOARD + "/decisions", json={"action": "notice_sent"})
    job = post(OTHER + "/decisions", json={"action": "send_technician"})["job"]
    photo = post("/api/photos", content=files["5-tree-missing.jpg"])
    visit = post(f"/api/jobs/{job['id']}/visit", json={
        "technician": "Sample", "photo_id": photo["id"], "problems": ["rusted"], "green_permit": "no",
    })
    if not visit["tree_review"]:
        raise RuntimeError("The sample tree change was not detected")
    return app


if __name__ == "__main__":
    base = ROOT / "data"
    base.mkdir(exist_ok=True)
    directory = Path(mkdtemp(prefix="demo-", dir=base))
    demo = prepare(directory)
    print(f"Sample photos in {directory / 'examples'}", flush=True)
    print("Open http://localhost:8000/corporation/#today/board-TON%200021", flush=True)
    uvicorn.run(demo, host="127.0.0.1", port=8000)
