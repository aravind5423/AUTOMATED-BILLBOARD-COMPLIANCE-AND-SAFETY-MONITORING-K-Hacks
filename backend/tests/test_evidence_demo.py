"""Rehearse the exact upload files provided with the demo."""
import pytest
from fastapi.testclient import TestClient

from tests.evidence_demo import prepare
from tests.test_evidence import BOARD, OTHER


def test_demo_is_reproducible_and_keeps_existing_data(tmp_path):
    client = TestClient(prepare(tmp_path))
    with pytest.raises(ValueError, match="empty"):
        prepare(tmp_path)
    assert client.get(OTHER).json()["tree_review"]["status"] == "flagged"
    examples = tmp_path / "examples"
    for name in ["1-original.jpg", "3-wrong-street.jpg"]:
        assert client.post(BOARD + "/removal-check", content=(examples / name).read_bytes()).status_code == 422
    match = client.post(BOARD + "/removal-check", content=(examples / "2-board-removed.jpg").read_bytes())
    assert match.status_code == 200 and match.json()["proof_id"]
