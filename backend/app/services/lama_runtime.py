"""Local neural background reconstruction: big-lama on ONNX Runtime.

OpenCV Telea is a diffusion method: it grows the hole inward from its boundary,
so every filled pixel is a blend of nearby edge colours. On a poster that reads
as a smear, and the larger the hole the flatter the fill.

LaMa (Suvorov et al., "Resolution-robust Large Mask Inpainting with Fourier
Convolutions", WACV 2022) is a generator trained to rebuild structure and
texture from the picture around the hole. This module runs its big-lama
checkpoint through ONNX Runtime, the runtime the YOLO detector already uses, so
the app ships no PyTorch.

The weights are a full-precision export of the original checkpoint (Apache-2.0).
Its Fourier units take their transforms as matrix products, which is what makes
it the fastest export measured here. An int8 export was rejected: on smooth
backgrounds it invented grey clouds that the full-precision model never makes.
The file is pinned by SHA-256: a model that does not match is refused, never run.
"""
from __future__ import annotations

import ctypes
import hashlib
import os
import sys
import threading
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import cv2
import httpx
import numpy as np

MODEL_FILENAME = "big_lama_fp32.onnx"
# One immutable revision of huggingface.co/smile-forge/big-lama-onnx, a
# reproducible export of advimman/lama at commit 786f593 with the smartywu/big-lama
# checkpoint. It answers within 0.01 grey levels of the long-established
# Carve/LaMa-ONNX export of the same checkpoint.
MODEL_REVISION = "4211d2c742f0e3c1076f7e53fcea6cc374addbe8"
MODEL_URL = f"https://huggingface.co/smile-forge/big-lama-onnx/resolve/{MODEL_REVISION}/inpainter/inpainter.onnx"
MODEL_SHA256 = "ef85edd865769c03c753b5faa066be713a46a9c80c8f77954c67c0bb3a4ba2ff"
MODEL_BYTES = 208_851_664

MODEL_INPUT = 512
"""The longest input side the model is given. A window that fits is fed at its
own size; a larger one is scaled down to it."""

MAX_REGIONS = 6
"""Windows solved per rebuild. Each is one model pass (0.3 to 1.5 s on a laptop CPU)."""
MERGE_GAPS = (32, 64, 128, 256, 512)
"""Holes closer than this are solved together, so a fill never cuts at a neighbour."""
MIN_WINDOW = 256
"""The shortest side of a window: the crop size big-lama is trained on."""
MARGIN_RATIO = 0.3
"""Context on every side of a hole, as a share of its size. A wider margin shows
the model more of the scene but scales the hole down further, and the fill loses
detail, so the margin stays close. A long thin hole, a line of text, takes the
share of twice its thickness, so its window stays thin and near the picture's
own resolution."""
MIN_MARGIN = 48
MAX_MARGIN = 320

_CACHE_MAX_BYTES = 128 * 1024 * 1024
_CACHE_MAX_ENTRIES = 64

_INFER_LOCK = threading.Lock()
_CACHE_LOCK = threading.Lock()
_CACHE: "OrderedDict[tuple, tuple[np.ndarray, np.ndarray]]" = OrderedDict()
_CACHE_BYTES = 0


class LamaUnavailableError(RuntimeError):
    """The local LaMa model cannot be found, verified or run."""


# --------------------------------------------------------------------------- model file


def read_verified_model(path: Path) -> bytes:
    """The model file's bytes, once they are proven to be the pinned export.

    The caller hands these same bytes to the runtime, so the file is read once
    and what was hashed is exactly what runs.
    """
    data = path.read_bytes()
    if len(data) != MODEL_BYTES:
        raise LamaUnavailableError(
            f"'{path.name}' is {len(data)} bytes; the pinned LaMa export is {MODEL_BYTES}."
        )
    if hashlib.sha256(data).hexdigest() != MODEL_SHA256:
        raise LamaUnavailableError(f"'{path.name}' failed its SHA-256 check and was not loaded.")
    return data


def verify_model(path: Path) -> None:
    """Refuse anything but the pinned big-lama export."""
    read_verified_model(path)


def resolve_model_path(cache_dir: Path | None = None) -> Path | None:
    """Find the bundled model next to the app, in a bundle, or in the download cache."""
    candidates: list[Path] = []
    package_root = Path(__file__).resolve().parent.parent
    candidates.append(package_root / "models" / MODEL_FILENAME)
    bundle_root = getattr(sys, "_MEIPASS", None)
    if bundle_root:
        candidates.append(Path(bundle_root) / "app" / "models" / MODEL_FILENAME)
    candidates.append(Path.cwd() / "app" / "models" / MODEL_FILENAME)
    if cache_dir is not None:
        candidates.append(cache_dir / MODEL_FILENAME)
    for path in candidates:
        if path.is_file():
            return path
    return None


def download_model(dest: Path, url: str = MODEL_URL, transport: httpx.BaseTransport | None = None) -> Path:
    """Fetch the model once, verify it, then move it into place atomically.

    The download lands beside the real file under a `.part` name. A crashed or
    tampered download can therefore never be mistaken for a usable model, and a
    concurrent process only ever sees the complete, verified file.
    """
    if urlsplit(url).scheme != "https":
        raise LamaUnavailableError("The LaMa model must be downloaded over https.")
    if dest.is_file():
        try:
            verify_model(dest)
            return dest
        except LamaUnavailableError:
            dest.unlink(missing_ok=True)

    dest.parent.mkdir(parents=True, exist_ok=True)
    partial = dest.with_name(dest.name + ".part")
    digest = hashlib.sha256()
    written = 0
    try:
        with httpx.Client(
            timeout=httpx.Timeout(30.0, connect=15.0), follow_redirects=True, transport=transport
        ) as client:
            with client.stream("GET", url) as response:
                if response.status_code >= 400:
                    raise LamaUnavailableError(
                        f"The LaMa model could not be downloaded (HTTP {response.status_code})."
                    )
                with partial.open("wb") as handle:
                    for chunk in response.iter_bytes():
                        written += len(chunk)
                        if written > MODEL_BYTES:
                            raise LamaUnavailableError("The LaMa model download is larger than the pinned file.")
                        digest.update(chunk)
                        handle.write(chunk)
        if written != MODEL_BYTES or digest.hexdigest() != MODEL_SHA256:
            raise LamaUnavailableError("The downloaded LaMa model failed its SHA-256 check and was discarded.")
        os.replace(partial, dest)
    except httpx.HTTPError as exc:
        raise LamaUnavailableError(
            f"The LaMa model could not be downloaded ({type(exc).__name__})."
        ) from exc
    except OSError as exc:
        raise LamaUnavailableError(f"The LaMa model could not be saved: {exc}") from exc
    finally:
        partial.unlink(missing_ok=True)
    return dest


# --------------------------------------------------------------------------- threads


def _core_records() -> list[tuple[int, int]]:
    """(efficiency class, logical CPU mask) of every physical core in processor group 0."""
    if sys.platform != "win32":
        return []
    try:
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        query = kernel32.GetLogicalProcessorInformationEx
        query.argtypes = [ctypes.c_int, ctypes.c_void_p, ctypes.POINTER(ctypes.c_ulong)]
        query.restype = ctypes.c_int
        needed = ctypes.c_ulong(0)
        query(0, None, ctypes.byref(needed))
        if not needed.value:
            return []
        buffer = ctypes.create_string_buffer(needed.value)
        if not query(0, buffer, ctypes.byref(needed)) or not needed.value:
            return []
    except (OSError, AttributeError, ValueError):
        return []

    raw = ctypes.string_at(buffer, needed.value)
    records: list[tuple[int, int]] = []
    offset = 0
    # SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX opens with Relationship and Size. A
    # core record then holds Flags, EfficiencyClass, 20 reserved bytes, GroupCount
    # and one GROUP_AFFINITY (8-byte mask, 2-byte group) per group.
    while offset + 8 <= len(raw):
        relationship = int.from_bytes(raw[offset : offset + 4], "little")
        size = int.from_bytes(raw[offset + 4 : offset + 8], "little")
        if size < 32 or offset + size > len(raw):
            break
        if relationship == 0:  # RelationProcessorCore: one record per physical core
            body = offset + 8
            groups = int.from_bytes(raw[body + 22 : body + 24], "little")
            mask = 0
            for index in range(groups):
                at = body + 24 + 16 * index
                if int.from_bytes(raw[at + 8 : at + 10], "little") == 0:
                    mask = int.from_bytes(raw[at : at + 8], "little")
                    break
            records.append((raw[body + 1], mask))
        offset += size
    return records


def performance_core_cpus(siblings: bool = False) -> list[int]:
    """Logical CPUs of the performance cores on a hybrid processor; empty otherwise.

    A hybrid processor pairs fast cores with slower efficiency cores, and when it
    wants to save power Windows parks unpinned worker threads on the efficiency
    cores. A model pass is split evenly and only ends when its slowest worker
    does: on a Core i5-13450HX on battery the same six-thread pass took 6.4 s
    unpinned and 1.4 s pinned. With `siblings` both hyperthreads of every
    performance core are listed.
    """
    records = _core_records()
    if not records:
        return []
    fastest = max(efficiency for efficiency, _ in records)
    if all(efficiency == fastest for efficiency, _ in records):
        return []  # a homogeneous processor: no core is better than another
    masks = [mask for efficiency, mask in records if efficiency == fastest and mask]
    if not masks:
        return []
    if siblings or len(masks) < 4:
        return sorted(cpu for mask in masks for cpu in range(mask.bit_length()) if mask >> cpu & 1)
    return sorted((mask & -mask).bit_length() - 1 for mask in masks)


def thread_plan(override: int = 0) -> tuple[int, list[int]]:
    """Worker threads for one model pass, and the CPUs to pin them to.

    On a hybrid processor the efficiency cores are left to the rest of the app.
    Elsewhere eight is the ceiling: past it the workers start sharing cores, and
    sixteen measured twice as slow as ten on the processor this was tuned on.
    """
    if override > 0:
        return min(override, 64), []
    cpus = performance_core_cpus()
    if cpus:
        return max(2, min(len(cpus), 8)), cpus
    cores = len(_core_records()) or os.cpu_count() or 1
    return max(1, min(cores, 8)), []


# --------------------------------------------------------------------------- runtime


def _session_options(ort: Any, threads: int) -> Any:
    options = ort.SessionOptions()
    options.intra_op_num_threads = threads
    options.inter_op_num_threads = 1
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    options.log_severity_level = 3  # loading the model must not print warnings
    return options


class LamaRuntime:
    """One loaded big-lama session. Loading takes a second, so share one per process.

    `model` is the model file's path, or the bytes `read_verified_model` returned.
    """

    def __init__(self, model: Path | bytes, threads: int = 0) -> None:
        try:
            import onnxruntime as ort
        except ImportError as exc:
            raise LamaUnavailableError("onnxruntime is not installed.") from exc

        self.threads, cpus = thread_plan(threads)
        source = model if isinstance(model, bytes) else str(model)
        self.model_name = MODEL_FILENAME if isinstance(model, bytes) else Path(model).name
        # The calling thread is itself one worker, so the pool pins one CPU fewer.
        ids = [str(cpu + 1) for cpu in cpus[: self.threads - 1]]
        self.session = None
        self.pinned = False
        error: Exception | None = None
        # The list separator changed between ONNX Runtime releases, and an older
        # runtime rejects the setting outright. Pinning is a large speed-up, so
        # every spelling is tried before the workers are left to the scheduler.
        for affinity in (";".join(ids), ",".join(ids), None):
            if not ids and affinity is not None:
                continue
            options = _session_options(ort, self.threads)
            try:
                if affinity:
                    options.add_session_config_entry("session.intra_op_thread_affinities", affinity)
                self.session = ort.InferenceSession(
                    source, options, providers=["CPUExecutionProvider"]
                )
            except Exception as exc:  # noqa: BLE001 - tried another way, then reported
                error = exc
                continue
            self.pinned = affinity is not None
            break
        if self.session is None:
            raise LamaUnavailableError(f"could not load the LaMa model: {error}")

        image, mask = self.session.get_inputs()
        if len(image.shape) != 4 or len(mask.shape) != 4:
            raise LamaUnavailableError("The LaMa model must take an image and a mask as 4-D tensors.")
        self.image_input = image.name
        self.mask_input = mask.name

    def infer(self, image_rgb01: np.ndarray, mask01: np.ndarray) -> np.ndarray:
        """Fill an RGB image in 0..1 given a 0/1 hole of the same size. Returns HxWx3 in 0..255.

        The export composites its own answer: the prediction inside the hole and
        the input again outside it, exactly.
        """
        feeds = {
            self.image_input: np.ascontiguousarray(image_rgb01.transpose(2, 0, 1), dtype=np.float32)[None],
            self.mask_input: np.ascontiguousarray(mask01, dtype=np.float32)[None, None],
        }
        with _INFER_LOCK:  # one pass already uses every performance core
            raw = self.session.run(None, feeds)[0]
        filled = np.transpose(raw[0], (1, 2, 0))
        if not np.isfinite(filled).all():
            raise LamaUnavailableError("The LaMa model returned values that are not numbers.")
        # This export answers in 0..1; the operator's own may answer in 0..255.
        if float(filled.max()) <= 1.5:
            filled = filled * 255.0
        return filled


# --------------------------------------------------------------------------- windows


@dataclass(frozen=True, slots=True)
class FillWindow:
    """A rectangular slice of the image, in image pixels. The origin may lie outside it."""

    x: int
    y: int
    width: int
    height: int
    cluster: int
    """The hole group this window writes. Every other group has its own window."""


def _ceil8(value: float) -> int:
    """Round up to a multiple of 8, the divisor the model downsamples by."""
    return max(8, -(-int(round(value)) // 8) * 8)


def _cluster_labels(binary: np.ndarray, gap: int) -> tuple[np.ndarray, int]:
    """Label every hole pixel with a group, and return the group count.

    Holes within about `gap` pixels of each other share a group. Grouping runs on
    a grid of `gap`-pixel cells, so it costs image pixels and not kernel area
    even for the widest gap.
    """
    height, width = binary.shape
    step = max(1, gap)
    rows = np.arange(0, height, step)
    cols = np.arange(0, width, step)
    # A cell holds a hole when it holds a single hole pixel. An area average of
    # 8-bit values rounds a cell with one pixel down to empty, and that pixel
    # would then belong to no window and stay in the plate.
    occupied = np.maximum.reduceat(np.maximum.reduceat(binary, rows, axis=0), cols, axis=1)
    count, cell_labels = cv2.connectedComponents(np.where(occupied > 0, 255, 0).astype(np.uint8), connectivity=8)
    ys, xs = np.nonzero(binary)
    labels = np.zeros((height, width), np.int32)
    labels[ys, xs] = cell_labels[ys // step, xs // step]
    return labels, count


def _window_for(box: tuple[int, int, int, int], cluster: int) -> FillWindow:
    """A window the shape of the hole, with the hole at its centre.

    It is not slid inside the image. A hole on an image edge would then sit in
    the window's corner, where the model has picture on two sides only and
    invents a dark patch: 13 grey levels of error where a centred window, with
    mirrored pixels standing in for what lies beyond the edge, made 0.9.

    The sides are multiples of 8, so a window the model takes unscaled is fed
    the picture's own pixels with nothing resampled.
    """
    x0, y0, x1, y1 = box
    wide, tall = x1 - x0, y1 - y0
    margin = max(MIN_MARGIN, min(MAX_MARGIN, round(MARGIN_RATIO * min(max(wide, tall), 2 * min(wide, tall)))))
    width, height = wide + 2 * margin, tall + 2 * margin
    if width < height:
        width = max(width, MIN_WINDOW)
    else:
        height = max(height, MIN_WINDOW)
    return FillWindow(
        x=(x0 + x1) // 2 - _ceil8(width) // 2,
        y=(y0 + y1) // 2 - _ceil8(height) // 2,
        width=_ceil8(width),
        height=_ceil8(height),
        cluster=cluster,
    )


def plan_windows(mask: np.ndarray) -> tuple[list[FillWindow], np.ndarray]:
    """Cut the holes into at most `MAX_REGIONS` context windows.

    Returns the windows and the group label of every pixel. Text spread over a
    page would otherwise be dozens of passes. Each failed grouping widens the
    gap until the holes merge into a few windows; the last gap is the whole
    image, so the plan always succeeds.
    """
    binary = np.where(mask > 127, 255, 0).astype(np.uint8)
    height, width = binary.shape
    empty = np.zeros((height, width), np.int32)
    if not binary.any():
        return [], empty
    for gap in (*MERGE_GAPS, max(mask.shape)):
        labels, count = _cluster_labels(binary, gap)
        if count - 1 <= MAX_REGIONS:
            break
    ys, xs = np.nonzero(labels)
    windows: list[FillWindow] = []
    for cluster in range(1, count):
        chosen = labels[ys, xs] == cluster
        box = (int(xs[chosen].min()), int(ys[chosen].min()), int(xs[chosen].max()) + 1, int(ys[chosen].max()) + 1)
        windows.append(_window_for(box, cluster))
    windows.sort(key=lambda window: (window.y, window.x))
    return windows, labels


def _reflect_index(start: int, stop: int, length: int) -> np.ndarray:
    """Read [start, stop) from an axis of `length`, mirroring past either end."""
    index = np.arange(start, stop, dtype=np.int64)
    if length < 2:
        return np.zeros_like(index)
    folded = index % (2 * length - 2)
    return np.where(folded < length, folded, 2 * length - 2 - folded)


def _window_index(window: FillWindow, shape: tuple[int, int]) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Row and column indices of a window in an image, and which cells are inside it.

    A window may begin outside the image. Its cells beyond an edge read
    mirrored pixels; `inside` tells those cells apart from the real ones.
    """
    rows = _reflect_index(window.y, window.y + window.height, shape[0])
    cols = _reflect_index(window.x, window.x + window.width, shape[1])
    row_at = np.arange(window.y, window.y + window.height)
    col_at = np.arange(window.x, window.x + window.width)
    inside = ((row_at >= 0) & (row_at < shape[0]))[:, None] & ((col_at >= 0) & (col_at < shape[1]))[None, :]
    return rows, cols, inside


def _resize(image: np.ndarray, size: tuple[int, int]) -> np.ndarray:
    height, width = image.shape[:2]
    if (width, height) == size:
        return image
    shrinking = size[0] < width and size[1] < height
    return cv2.resize(image, size, interpolation=cv2.INTER_AREA if shrinking else cv2.INTER_CUBIC)


# --------------------------------------------------------------------------- engine


def blend_hole(original: np.ndarray, filled: np.ndarray, hole: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Lay the fill over the hole. Returns the blended crop and the alpha used.

    The fill goes down at full strength and stops exactly at the hole's edge, so
    not one pixel beyond the hole is rewritten. There is no fade at the edge: a
    fade leaves a removed hairline half visible, and measured against known
    pixels it did not make the seam any less visible, because the model already
    continues the picture from the hole's edge.
    """
    alpha = (hole > 0).astype(np.float32)
    blended = np.where(alpha[..., None] > 0, filled, original)
    return blended, alpha


class LamaEngine:
    """Fill every hole of an image, one context window at a time.

    A window holds a hole and a share of its surroundings, so a small object is
    solved from a crop at full detail and a large one from a crop scaled to the
    model's 512 px. The model's answer is used only inside the hole.
    """

    MIN_GUARD = 3

    def __init__(self, runtime: LamaRuntime) -> None:
        self.runtime = runtime

    @staticmethod
    def _model_hole(holes: np.ndarray) -> np.ndarray:
        """The hole the model is shown: every hole in the window under a guard band.

        A window is resampled to the model's input size before the model blanks
        the hole, and resampling smears the pixels just outside it. With no
        dilation those are the removed object's own edge, and the model takes
        that thin ring as the colour of the surroundings. The band hides it and
        is never written to the plate. It also keeps a hairline from vanishing
        when a large window is scaled down.
        """
        guard = max(LamaEngine.MIN_GUARD, max(holes.shape[:2]) // MODEL_INPUT + 2)
        return cv2.dilate(holes, np.ones((2 * guard + 1, 2 * guard + 1), np.uint8))

    @staticmethod
    def model_size(width: int, height: int) -> tuple[int, int]:
        """The input size for a window: its own size while it fits in 512, else scaled down to it.

        big-lama is fully convolutional and works at any size. Stretching a
        small window up to 512 made its fill measurably smoother than the
        picture around it, with a third of the true texture energy against all
        of it at the window's own size, and took four times as long. Above 512 a
        larger input cost two to five times the time and never filled better.
        """
        scale = min(1.0, MODEL_INPUT / max(width, height))
        return _ceil8(width * scale), _ceil8(height * scale)

    def _fill_window(self, window_bgr: np.ndarray, model_hole: np.ndarray) -> np.ndarray | None:
        """The model's answer for one window, at the window's resolution."""
        width, height = window_bgr.shape[1], window_bgr.shape[0]
        size = self.model_size(width, height)
        small_hole = cv2.resize(model_hole, size, interpolation=cv2.INTER_NEAREST)
        if not small_hole.any():
            return None  # thinner than one model pixel; the caller falls back
        rgb01 = cv2.cvtColor(_resize(window_bgr, size), cv2.COLOR_BGR2RGB)
        prediction = self.runtime.infer(rgb01.astype(np.float32) / 255.0, (small_hole > 0).astype(np.float32))
        prediction = np.clip(np.rint(prediction), 0, 255).astype(np.uint8)
        prediction = cv2.cvtColor(prediction, cv2.COLOR_RGB2BGR)
        return _resize(prediction, (width, height))

    def inpaint(self, image_bgr: np.ndarray, mask: np.ndarray) -> np.ndarray:
        """Return a copy of the image with every masked pixel reconstructed."""
        binary = np.where(mask > 127, 255, 0).astype(np.uint8)
        output = image_bgr.copy()
        windows, labels = plan_windows(binary)
        for window in windows:
            rows, cols, inside = _window_index(window, image_bgr.shape)
            labelled = labels[rows[:, None], cols[None, :]]
            # This window writes its own holes only. Its own window solves each
            # other group's hole, so no hole is ever filled twice at two scales.
            # Every hole the window shows is hidden from the model, a removed
            # object's mirror image beyond an image edge included.
            hole = np.where(labelled == window.cluster, 255, 0).astype(np.uint8)
            holes = np.where(labelled > 0, 255, 0).astype(np.uint8)
            hole[~inside] = 0
            if not hole.any():
                continue

            original = image_bgr[rows[:, None], cols[None, :]]
            ys, xs = np.nonzero(hole)
            x0, y0, x1, y1 = int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1
            # The answer depends on the picture around the hole as much as on
            # the hole: another project's poster can hold the same hole at the
            # same place, so both are keyed.
            key = (
                self.runtime.model_name, window.x, window.y, window.width, window.height, x0, y0, x1, y1,
                _digest(hole[y0:y1, x0:x1], holes, original),
            )
            patch = _cache_get(key)
            if patch is None:
                patch = self._solve(original, hole, holes, (x0, y0, x1, y1))
                _cache_put(key, patch)
            _paste(output, patch, window, (x0, y0))
        return output

    def _solve(
        self, original: np.ndarray, hole: np.ndarray, holes: np.ndarray, bbox: tuple[int, int, int, int]
    ) -> tuple[np.ndarray, np.ndarray]:
        """The finished pixels of one hole, and the mask they are laid down with."""
        x0, y0, x1, y1 = bbox
        filled = self._fill_window(original, self._model_hole(holes))
        if filled is None:
            filled = cv2.inpaint(original, hole, 5, cv2.INPAINT_TELEA)
        blended, alpha = blend_hole(original, filled, hole)
        return blended[y0:y1, x0:x1], alpha[y0:y1, x0:x1]


def _digest(*arrays: np.ndarray) -> str:
    """A content hash of image data, read in chunks so nothing large is copied."""
    digest = hashlib.sha1()
    for array in arrays:
        view = memoryview(np.ascontiguousarray(array)).cast("B")
        for at in range(0, len(view), 1 << 22):
            digest.update(view[at : at + (1 << 22)])
    return digest.hexdigest()


def _paste(output: np.ndarray, patch: tuple[np.ndarray, np.ndarray],
           window: FillWindow, origin: tuple[int, int]) -> None:
    """Blend a solved hole into the output, clipping it to the image.

    The blend starts from what the output already holds. Where this hole's mask
    is empty, an earlier hole's fill stays exactly as it was laid down, even when
    the two holes' boxes overlap.
    """
    pixels, alpha = patch
    top, left = window.y + origin[1], window.x + origin[0]
    bottom, right = min(top + pixels.shape[0], output.shape[0]), min(left + pixels.shape[1], output.shape[1])
    top, left = max(top, 0), max(left, 0)
    if bottom <= top or right <= left:
        return
    sy, sx = top - (window.y + origin[1]), left - (window.x + origin[0])
    a = alpha[sy : sy + bottom - top, sx : sx + right - left, None]
    base = output[top:bottom, left:right].astype(np.float32)
    over = pixels[sy : sy + bottom - top, sx : sx + right - left].astype(np.float32)
    output[top:bottom, left:right] = np.clip(np.rint(base * (1.0 - a) + over * a), 0, 255).astype(np.uint8)


def _cache_get(key: tuple) -> tuple[np.ndarray, np.ndarray] | None:
    with _CACHE_LOCK:
        hit = _CACHE.get(key)
        if hit is not None:
            _CACHE.move_to_end(key)
        return hit


def _cache_put(key: tuple, entry: tuple[np.ndarray, np.ndarray]) -> None:
    """Remember a solved hole. The plate is rebuilt from the original after every
    grab, so holes that did not change are solved once, not once per rebuild."""
    global _CACHE_BYTES
    with _CACHE_LOCK:
        if key in _CACHE:
            return
        _CACHE[key] = entry
        _CACHE_BYTES += entry[0].nbytes + entry[1].nbytes
        while _CACHE and (_CACHE_BYTES > _CACHE_MAX_BYTES or len(_CACHE) > _CACHE_MAX_ENTRIES):
            _, evicted = _CACHE.popitem(last=False)
            _CACHE_BYTES -= evicted[0].nbytes + evicted[1].nbytes


def clear_cache() -> None:
    global _CACHE_BYTES
    with _CACHE_LOCK:
        _CACHE.clear()
        _CACHE_BYTES = 0
