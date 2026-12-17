# Baseline capture — completed 2026-12-17

**Purpose of the original (interrupted) capture: UNKNOWN.** The user did not supply it.
Treated here as the measurement baseline for the REFRESH run, not as a research question.

| Item | Value |
| --- | --- |
| HEAD | d259402270a643f6197dacfe0cdf0342e21fc967 |
| Version | 1.10.1 (frontend + electron package.json) |
| Backend suite | 196 passed, 0 failed, 259.04 s (`.venv/Scripts/python.exe -m pytest -q`) |
| Unflatten suite | 8 passed, 37.70 s (`tests/test_unflatten.py`) |
| Working tree | clean except untracked `research/` |
| backend/storage | 300 files, 59 project dirs, ~44 MB |
| Runtime | onnxruntime 1.32.0 FOUND, paddleocr FOUND, torch MISSING, cv2 + numpy FOUND |
| GPU | NVIDIA GeForce RTX 3050 Laptop, 6 GB (unchanged from E32) |

## Delta vs the 2026-12-16 dossier baseline (rev 8e89c7d, v1.8.4)

- `onnxruntime` was MISSING at dossier time (E32); now present and is the default OCR runtime.
- Default `ocr_provider` was `opencv` (placeholder "Text region N", E30); now `onnx`
  (bundled PP-OCRv4, reads real words, English + Chinese).
- `backend/app/services/unflatten.py`, `frontend/src/components/UnflattenDialog.tsx`,
  `backend/tests/test_unflatten.py` did not exist at dossier time. All three were ADDED in
  commit 844175c (v1.10.1) — the same commit as the OCR engine swap.
- No bake-off report, no F-01..F-17 fixtures, and no decomposition-engine evidence exist
  anywhere in the repo or `evidence/`.
