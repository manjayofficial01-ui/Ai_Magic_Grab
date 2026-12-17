"""Probe: does Unflatten Apply detect that the live project changed after staging?

Research probe for the REFRESH run (2026-12-17). The 2026-12-16 dossier AC-01 requires
that Apply never silently overwrite acknowledged work. Stage writes `baseUpdatedAt`
into stage.json but nothing reads it.

This probe asserts the CURRENT behaviour and is expected to FAIL if Apply is unguarded.
It is a disposable research artifact under research/, not a product test.
"""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT / "backend" / "tests"))

from fastapi.testclient import TestClient  # noqa: E402

from test_unflatten import FakeOCR, _make_detection, _upload  # noqa: E402


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("OFFLINE_ENGINE", "true")
    monkeypatch.setenv("LOCAL_STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("PUBLIC_BACKEND_URL", "http://testserver")
    monkeypatch.setenv("WAVESPEED_API_KEY", "")
    monkeypatch.setenv("FAL_KEY", "")
    from app.config import get_settings

    get_settings.cache_clear()
    from app.main import create_app

    with TestClient(create_app()) as c:
        yield c
    get_settings.cache_clear()


def test_apply_after_post_stage_edit_preserves_user_work(client: TestClient) -> None:
    """User stages a preview, then adds their own text layer, then clicks Apply.

    AC-01 invariant: acknowledged work must not be silently lost.
    """
    project_id = _upload(client)
    unflatten = client.app.state.unflatten
    unflatten._ocr = FakeOCR([_make_detection()])

    stage = client.post(
        f"/api/projects/{project_id}/unflatten/stage",
        json={"mode": "text", "inpaintMode": "telea", "dilationRadius": 4},
    ).json()
    assert stage["mode"] == "text"

    # The user does unrelated work while the preview is open: add their own text layer.
    # Reuse the staged layer's shape so the payload satisfies the real schema.
    doc = client.get(f"/api/projects/{project_id}").json()
    user_layer = dict(stage["preview"]["texts"][0])
    user_layer.update(
        {
            "id": "txt_user_own",
            "name": "My own text",
            "text": "MY OWN TEXT",
            "backupImageUrl": None,
        }
    )
    doc["texts"] = [user_layer]
    doc["layerOrder"] = ["txt_user_own"]
    put = client.put(f"/api/projects/{project_id}", json=doc)
    assert put.status_code == 200, put.text

    mid = client.get(f"/api/projects/{project_id}").json()
    assert [t["text"] for t in mid["texts"]] == ["MY OWN TEXT"], "precondition: edit landed"

    applied = client.post(
        f"/api/projects/{project_id}/unflatten/apply", json={"stageId": stage["stageId"]}
    )
    final_texts = [t["text"] for t in client.get(f"/api/projects/{project_id}").json()["texts"]]

    print("\napply status:", applied.status_code)
    print("texts after apply:", final_texts)

    # AC-01 invariant: acknowledged work must not be silently lost.
    # Refusing to apply (409) satisfies it just as well as preserving the layer,
    # so both outcomes are accepted. Only a 200 that drops the layer is a failure.
    if applied.status_code == 409:
        assert "MY OWN TEXT" in final_texts, "refused, but the user's layer was lost anyway"
        return

    assert applied.status_code == 200, applied.text
    assert "MY OWN TEXT" in final_texts, (
        "SILENT LOSS: Apply discarded a text layer the user created after staging. "
        f"Final texts: {final_texts}"
    )
