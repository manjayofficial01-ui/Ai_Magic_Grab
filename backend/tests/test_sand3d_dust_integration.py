import io

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.main import app
from app.services.dust_views import PHOTO_MAX_PIXELS, photo_size, prepare_dust_view_png
from app.services.sand3d_policy import check_sand3d_program


def test_sand3d_policy_accepts_valid_parts_program() -> None:
    src = """
import sand3d as s3d

def bracket(w=80, d=40, t=6):
    plate = s3d.extrude("plate", s3d.rect(w, d, r=4), t)
    s3d.material(plate, "brushed_steel", color="#b4b7bb")
    return plate
"""
    verdict = check_sand3d_program(src)
    assert verdict.ok is True
    assert verdict.form == "parts"
    assert verdict.errors == []
    assert "sand3d" in verdict.imports


def test_sand3d_policy_detects_flat_form() -> None:
    src = """
import sand3d as s3d
box = s3d.box("block", 20, 20, 20)
"""
    verdict = check_sand3d_program(src)
    assert verdict.ok is True
    assert verdict.form == "flat"


@pytest.mark.parametrize(
    "bad_src",
    [
        "import os\nos.system('echo hi')",
        "import sand3d as s3d\neval('1+1')",
        "import sand3d as s3d\nopen('/etc/passwd')",
        "import sand3d as s3d\ns3d.export(s3d.box('b', 1, 1, 1), 'out.glb')",
        "import numpy as np\nnp.load('x.npy')",
        "import sand3d as s3d\nx = '{}'.format.__self__",
        "import sand3d as s3d\ngetattr(s3d, input())",
        "import sand3d as s3d\nb = s3d.box('b', 1, 1, 1)\nb.driver_add('location')",
    ],
)
def test_sand3d_policy_blocks_unsafe_constructs(bad_src: str) -> None:
    verdict = check_sand3d_program(bad_src)
    assert verdict.ok is False
    assert len(verdict.errors) >= 1


def test_dust_view_photo_size_factor_32_and_cap() -> None:
    w, h = photo_size(1200, 900)
    assert w % 32 == 0 and h % 32 == 0
    assert w * h <= PHOTO_MAX_PIXELS


def test_prepare_dust_view_composites_transparent_onto_white() -> None:
    img = Image.new("RGBA", (800, 600), (0, 0, 0, 0))
    for x in range(200, 600):
        for y in range(150, 450):
            img.putpixel((x, y), (220, 60, 40, 255))
    buf = io.BytesIO()
    img.save(buf, format="PNG")

    out_bytes, w, h = prepare_dust_view_png(buf.getvalue())
    assert w % 32 == 0 and h % 32 == 0
    assert w * h <= PHOTO_MAX_PIXELS
    out_img = Image.open(io.BytesIO(out_bytes))
    assert out_img.mode == "RGB"
    # Transparent corner became pure white
    assert out_img.getpixel((0, 0)) == (255, 255, 255)


def test_smart3d_endpoints() -> None:
    with TestClient(app) as client:
        res = client.post(
            "/api/smart3d/validate-program",
            json={"source": "import sand3d as s3d\ndef lamp():\n    return s3d.box('b', 10, 10, 10)\n"},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["ok"] is True
        assert body["form"] == "parts"

        bad = client.post(
            "/api/smart3d/validate-program",
            json={"source": "import subprocess\nsubprocess.run(['ls'])\n"},
        )
        assert bad.status_code == 200
        assert bad.json()["ok"] is False

        img = Image.new("RGBA", (640, 480), (0, 0, 0, 0))
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        prep = client.post(
            "/api/smart3d/prepare-view",
            files={"file": ("view.png", buf.getvalue(), "image/png")},
        )
        assert prep.status_code == 200
        assert prep.headers["content-type"] == "image/png"
        assert int(prep.headers["x-dust-view-width"]) % 32 == 0
