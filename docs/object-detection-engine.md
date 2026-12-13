# Object detection engine: research and upgrade

Date: 2026-12-10

## What this app needs

Ai Magic Grab runs on a user's desktop, offline, on a CPU. It must:

1. find the object the user points at,
2. cut that object out with a clean transparent edge,
3. finish in seconds, not minutes,
4. ship inside one installer with no account and no server.

A detector gives object boxes and class names. A segmenter gives the exact edge.
The two jobs are different, so this app uses both.

## The top five detectors in 2026

| Model | COCO AP50:95 | CPU / edge cost | Licence | Note |
| --- | --- | --- | --- | --- |
| RF-DETR (Roboflow) | 48.4 (Nano) to 60.1 (2XL) | 30M+ params, DINOv2 backbone, needs GPU for real time | Apache 2.0 (Nano to L) | Best accuracy-speed trade-off; first real-time model above 60 AP |
| YOLO26 / YOLO11 (Ultralytics) | 40.1 to 56.9 | 2.6M params for nano, 56 ms on CPU ONNX | AGPL-3.0 | Best CPU model for its size; huge ecosystem |
| RT-DETR (Baidu) | 46.5 to 54.8 | 20M+ params, transformer, slower on CPU | Apache 2.0 | No NMS, strong on crowded scenes |
| D-FINE | 50.6 to 57.2 | 10M+ params, transformer | Apache 2.0 | Very strong accuracy per FLOP |
| Grounding DINO / YOLO-World | Varies | Large, slow on CPU | GPL-3.0 / open | Open vocabulary: finds objects from a text prompt |

Sources:

- Roboflow, "Best Real-Time Object Detection Models" (2026): https://roboflow.com/blog/best-real-time-object-detection-models
- Ultralytics YOLO11 docs, CPU ONNX speed table: https://docs.ultralytics.com/models/yolov11
- RF-DETR docs: https://rfdetr.roboflow.com/latest/
- RT-DETR repository benchmark table: https://github.com/lyuwenyu/RT-DETR
- Data Science UA comparison table (2026): https://data-science-ua.com/blog/best-object-detection-models-how-they-work-how-to-choose

## What was integrated and why

**YOLO11n on ONNX Runtime, CPU, 640 px.** Reasons:

- 2.6M parameters, 5.4 MB weights, one 640 px pass in about 0.4 s on this machine.
- Runs with `onnxruntime`, no PyTorch, so the installer stays small and starts fast.
- Trained on the 80 COCO classes: person, car, dog, chair, bottle, and so on. These
  cover most photos a user grabs from.
- The box it returns is used as a *seed*. The existing OpenCV segmenter cuts the exact
  edge inside that box, so a coarse box never becomes a coarse cutout.

RF-DETR is more accurate, but it needs about 30M parameters and a GPU for real time.
It is the right next step when the app adds an optional GPU pack.

Grounding DINO is already a supported setting for text-prompted detection, but it is
a remote/large model and stays opt-in.

## How the engine is used

1. `app/services/detector.py` loads `app/models/yolo11n.onnx` (or `YOLO_MODEL_PATH`).
   It letterboxes the image, runs one inference, applies class-aware NMS, and returns
   boxes with labels and scores in image pixels.
2. `OpenCVSegmentationService` asks the detector first:
   - **Auto-detect / hotspots / preview boxes**: detector objects come first, then
     silhouette candidates that the detector did not cover. The list is sorted by
     confidence.
   - **Click grab**: the smallest detected object under the click becomes the seed box.
   - **Box grab**: a detected object with IoU >= 0.45 inside the drawn box is used, so
     the cutout is the whole object and the layer gets its name ("Person", "Bus").
3. Inside the seed box the segmenter runs GrabCut on a padded crop. If GrabCut fails
   (for example an object that touches the image edge), the tight box is kept and the
   colour matte trims the background at cutout time.
4. `GET /api/health` reports `objectDetector`, for example `yolo11n.onnx` or `none`.

Every path still works when the model or ONNX Runtime is missing: the engine falls back
to silhouettes and never invents an object.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `DETECTION_PROVIDER` | `yolo` | `yolo`, `none`, `groundingdino`, `groundingdino_local` |
| `YOLO_MODEL_PATH` | empty | Custom ONNX file; empty uses the bundled model |
| `YOLO_CONFIDENCE` | `0.4` | Minimum score for a detection |
| `YOLO_IOU` | `0.45` | NMS overlap limit |

## Limits found in testing

- The detector only knows the 80 COCO classes. Art, logos, origami and other
  non-photo subjects often return nothing; silhouettes handle those.
- A low-confidence guess can be wrong (a red circle can read as a stop sign). The
  confidence value is always shown.
- A person against a busy background can defeat a colour-only matte. GrabCut handles
  most of these; when it fails, the preview shows the tight detected box and the user
  can paint the area until it is right.
