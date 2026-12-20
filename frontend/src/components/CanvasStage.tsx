"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Circle as KonvaCircle,
  Ellipse,
  Group,
  Image as KonvaImage,
  Layer,
  Line as KonvaLine,
  Rect,
  RegularPolygon,
  Stage,
  Text as KonvaText,
  Transformer,
} from "react-konva";
import type Konva from "konva";
import { resolveAssetUrl } from "@/lib/assetStore";
import { ensureWebFontLoaded } from "@/lib/fonts";
import { createTintedCanvas } from "@/lib/tint";
import { clearWarpCache, renderWarpedText, translateWarp, warpSize } from "@/lib/warp";
import { computeSmartSnapping, type DragSnap, type RectBounds, type SnapOutcome } from "@/lib/snapGuides";
import { DragHandle } from "@/components/DragHandle";
import { floatingBarStyle, useFloatingBar } from "@/lib/useFloatingBar";
import type { CanvasGuide, EditorTool, ToolMode } from "@/store/editorStore";

/** Golden-section constants for the canvas guide: 1/φ = 0.618034, 1/φ² = 0.381966. */
const PHI = (1 + Math.sqrt(5)) / 2;
const PHI_SQUARED = PHI + 1;
import { RulerBar } from "@/components/RulerBar";
import type {
  BoxPrompt,
  Hotspot,
  ObjectLayer,
  PointPrompt,
  PolygonPoint,
  PolygonPrompt,
  PrintGuidePreset,
  ProjectDocument,
  TextLayer,
  TextWarp,
} from "@/types/project";

/** Modifier state captured from the pointer event that triggered a canvas selection. */
export type CanvasSelectModifiers = { additive?: boolean };

/**
 * Shift / Ctrl / Cmd on a canvas click means "add to (or toggle within) the
 * current selection" — the same additive-select convention Photoshop uses.
 */
function additiveFromEvent(evt: unknown): CanvasSelectModifiers {
  const mod = evt as Partial<MouseEvent> | null | undefined;
  return { additive: Boolean(mod && (mod.shiftKey || mod.ctrlKey || mod.metaKey)) };
}

/** Ctrl / Cmd held while transforming a text frame scales its type with the box. */
function ctrlHeldFromEvent(evt: unknown): boolean {
  const mod = evt as Partial<MouseEvent> | null | undefined;
  return Boolean(mod && (mod.ctrlKey || mod.metaKey));
}

interface CanvasStageProps {
  project: ProjectDocument;
  selectedLayerId: string | null;
  selectedLayerIds: string[];
  editingTextId: string | null;
  toolMode: ToolMode;
  editorTool: EditorTool;
  onEditorCreate: (tool: EditorTool, x: number, y: number) => void;
  zoom: number;
  pan: { x: number; y: number };
  showOriginalOverlay: boolean;
  onSelectLayer: (id: string | null, modifiers?: CanvasSelectModifiers) => void;
  onStartEditText: (id: string | null) => void;
  onUpdateObject: (id: string, patch: Partial<ObjectLayer>, recordHistory?: boolean) => void;
  onUpdateText: (id: string, patch: Partial<TextLayer>, recordHistory?: boolean) => void;
  onZoomChange: (zoom: number) => void;
  onPanChange: (pan: { x: number; y: number }) => void;
  onGrabPoint: (point: PointPrompt) => void;
  onGrabPoints: (points: PointPrompt[]) => void;
  onGrabBox: (box: BoxPrompt) => void;
  onGrabPolygon: (polygon: PolygonPrompt) => void;
  onGrabStroke: (stroke: { points: PolygonPoint[]; width: number }) => void;
  onGrabTextBox: (box: BoxPrompt) => void;
  onGrabErase: (point: PointPrompt) => void;
  /**
   * Style copy: the layer under the pointer, or `null` when the click landed
   * on empty canvas. The layer id is resolved from the rendered Konva nodes so
   * the hit follows the real shape, not an approximation.
   */
  onStyleCopyPick?: (layerId: string | null) => void;
  /** Active colour scheme: the canvas mat and rulers follow it. */
  theme?: "dark" | "light" | "canva";
  /** Transparency checkerboard backdrop behind the canvas (Preferences → showCanvasGrid). */
  showCheckerboard?: boolean;
  detectPreview?: { x: number; y: number; width: number; height: number; confidence: number }[] | null;
  hotspots: Hotspot[];
  selectedHotspotIds: string[];
  showHotspots: boolean;
  onToggleHotspot: (id: string) => void;
  onAddHotspotPoint: (point: PointPrompt) => void;
  printGuide?: PrintGuidePreset;
  bookPages?: number;
  paperCaliperMm?: number;
  /** Non-printing alignment guides dragged in from the rulers (image px). */
  guides?: CanvasGuide[];
  showRulers?: boolean;
  onAddGuide?: (guide: { orientation: "h" | "v"; position: number }) => void;
  onMoveGuide?: (id: string, position: number) => void;
  onRemoveGuide?: (id: string) => void;
  /** Canvas-level keyboard shortcuts are suppressed while an editor dialog is open. */
  interactionLocked?: boolean;
  /** Proposed object area (grey mask PNG) shown for confirmation before the grab. */
  selectionMaskUrl?: string | null;
  selectionLabel?: string;
  selectionConfidence?: number;
  /** A selection preview is being computed. */
  selectionBusy?: boolean;
  /** The painted mask changed by hand; the parent stores the new data URL. */
  onSelectionMaskChange?: (maskDataUrl: string) => void;
  onCommitSelection?: () => void;
  onCancelSelection?: () => void;
}

function useCorsImage(url: string | null | undefined): HTMLImageElement | null {
  const [img, setImg] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!url) {
      setImg(null);
      return;
    }
    let cancelled = false;
    resolveAssetUrl(url)
      .then((resolved) => {
        if (cancelled || !resolved) return;
        const image = new window.Image();
        image.crossOrigin = "anonymous";
        image.onload = () => {
          if (!cancelled) setImg(image);
        };
        image.onerror = () => {
          if (!cancelled) setImg(null);
        };
        image.src = resolved;
      })
      .catch(() => {
        if (!cancelled) setImg(null);
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  return img;
}

function simplifyPath(points: PolygonPoint[], minDistance = 3): PolygonPoint[] {
  const result: PolygonPoint[] = [];
  for (const point of points) {
    const last = result[result.length - 1];
    if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= minDistance) {
      result.push(point);
    }
  }
  if (result.length > 240) {
    const step = Math.ceil(result.length / 240);
    return result.filter((_, index) => index % step === 0 || index === result.length - 1);
  }
  return result;
}

function flattenPoints(points: PolygonPoint[]): number[] {
  return points.flatMap((point) => [point.x, point.y]);
}

function WarpedTextNode({
  layer,
  hidden,
  draggable,
  onSelect,
  onEdit,
  onDragStart,
}: {
  layer: TextLayer;
  hidden: boolean;
  draggable: boolean;
  onSelect: (modifiers?: CanvasSelectModifiers) => void;
  onEdit: () => void;
  onDragStart: (stageX: number, stageY: number) => void;
}) {
  const [, setFontTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    ensureWebFontLoaded(layer.fontFamily, layer.fontWeight, layer.fontStyle)
      .then(() => {
        if (cancelled) return;
        clearWarpCache();
        setFontTick((value) => value + 1);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [layer.fontFamily, layer.fontWeight, layer.fontStyle]);

  const rendered = useMemo(() => renderWarpedText(layer), [layer]);
  if (!rendered) return null;

  return (
    <KonvaImage
      image={rendered.canvas}
      x={rendered.x}
      y={rendered.y}
      opacity={layer.opacity}
      visible={layer.visible && !hidden}
      onClick={(e) => {
        if (!draggable) return;
        e.cancelBubble = true;
        onSelect(additiveFromEvent(e.evt));
      }}
      onMouseDown={(e) => {
        if (!draggable || layer.locked) return;
        e.cancelBubble = true;
        const stage = e.target.getStage();
        const pointer = stage?.getPointerPosition();
        onSelect(additiveFromEvent(e.evt));
        if (pointer) onDragStart(pointer.x, pointer.y);
      }}
      onTap={(e) => {
        if (!draggable) return;
        e.cancelBubble = true;
        onSelect();
      }}
      onDblClick={(e) => {
        if (!draggable || layer.locked) return;
        e.cancelBubble = true;
        onSelect();
        onEdit();
      }}
    />
  );
}

function midpoint(a: PolygonPoint, b: PolygonPoint): PolygonPoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function clampArc(value: number): number {
  return Math.min(0.5, Math.max(-0.5, value));
}

type WarpDragMode =
  | "move"
  | "corner0"
  | "corner1"
  | "corner2"
  | "corner3"
  | "top"
  | "right"
  | "bottom"
  | "left";

function WarpHandles({ layer, scale }: { layer: TextLayer; scale: number }) {
  const warp = layer.warp;
  if (!warp) return null;

  const pixel = 1 / Math.max(0.01, scale);
  const corners = warp.corners;
  const edges = [
    { id: "top" as const, point: midpoint(corners[0], corners[1]) },
    { id: "right" as const, point: midpoint(corners[1], corners[2]) },
    { id: "bottom" as const, point: midpoint(corners[2], corners[3]) },
    { id: "left" as const, point: midpoint(corners[3], corners[0]) },
  ];

  return (
    <>
      {corners.map((corner, index) => (
        <KonvaCircle
          key={`warp-corner-${index}`}
          x={corner.x}
          y={corner.y}
          radius={7 * pixel}
          fill="#ffffff"
          stroke="#0d66d0"
          strokeWidth={2 * pixel}
          listening={false}
        />
      ))}
      {edges.map((edge) => (
        <KonvaCircle
          key={`warp-arc-${edge.id}`}
          x={edge.point.x}
          y={edge.point.y}
          radius={5.5 * pixel}
          fill="#0d66d0"
          stroke="#ffffff"
          strokeWidth={1.5 * pixel}
          listening={false}
        />
      ))}
    </>
  );
}

function KonvaShapeNode({
  layer,
  draggable,
  onSelect,
  onChange,
  registerNode,
  snap,
}: {
  layer: ObjectLayer;
  draggable: boolean;
  onSelect: (modifiers?: CanvasSelectModifiers) => void;
  onChange: (patch: Partial<ObjectLayer>) => void;
  registerNode: (id: string, node: Konva.Node | null) => void;
  snap?: DragSnap;
}) {
  const shape = layer.shape;
  if (!shape) return null;
  const bind = (node: Konva.Node | null) => registerNode(layer.id, node);
  const handlers = {
    onClick: (e: Konva.KonvaEventObject<MouseEvent>) => {
      if (!draggable) return;
      e.cancelBubble = true;
      onSelect(additiveFromEvent(e.evt));
    },
    onTap: (e: Konva.KonvaEventObject<TouchEvent>) => {
      if (!draggable) return;
      e.cancelBubble = true;
      onSelect();
    },
    onDragMove: (e: Konva.KonvaEventObject<DragEvent>) => {
      if (!snap) return;
      const node = e.target;
      const outcome = snap.move(layer.id, node.x(), node.y(), layer.width, layer.height);
      // Move the node to the snapped preview position while dragging.
      node.x(outcome.x);
      node.y(outcome.y);
    },
    onDragEnd: (e: Konva.KonvaEventObject<DragEvent>) => {
      const node = e.target;
      if (!snap) {
        onChange({ x: node.x(), y: node.y() });
        return;
      }
      const outcome = snap.end(layer.id, node.x(), node.y(), layer.width, layer.height);
      node.x(outcome.x);
      node.y(outcome.y);
      onChange({ x: outcome.x, y: outcome.y });
    },
    onTransformEnd: (e: Konva.KonvaEventObject<Event>) => {
      const node = e.target;
      onChange({
        x: node.x(),
        y: node.y(),
        scaleX: node.scaleX(),
        scaleY: node.scaleY(),
        rotation: node.rotation(),
      });
    },
    draggable: draggable && !layer.locked,
    visible: layer.visible,
    opacity: layer.opacity,
    rotation: layer.rotation,
    scaleX: layer.scaleX,
    scaleY: layer.scaleY,
    globalCompositeOperation: layer.blendMode || "source-over",
    x: layer.x,
    y: layer.y,
    stroke: shape.stroke,
    strokeWidth: shape.strokeWidth,
    dash: shape.dash.length > 0 ? shape.dash : undefined,
  };

  if (shape.kind === "rectangle") {
    return (
      <Rect
        {...handlers}
        ref={bind}
        width={layer.width}
        height={layer.height}
        fill={shape.fill}
        cornerRadius={shape.cornerRadius}
      />
    );
  }
  if (shape.kind === "ellipse") {
    return (
      <Ellipse
        {...handlers}
        ref={bind}
        radiusX={layer.width / 2}
        radiusY={layer.height / 2}
        offsetX={-layer.width / 2}
        offsetY={-layer.height / 2}
        fill={shape.fill}
      />
    );
  }
  if (shape.kind === "line") {
    return (
      <KonvaLine
        {...handlers}
        ref={bind}
        points={[0, layer.height / 2, layer.width, layer.height / 2]}
        fill={shape.fill}
        lineCap="round"
      />
    );
  }
  return (
    <RegularPolygon
      {...handlers}
      ref={bind}
      sides={shape.kind === "triangle" ? 3 : Math.max(3, shape.sides || 5)}
      radius={Math.max(2, Math.min(layer.width, layer.height) / 2)}
      fill={shape.fill}
      offsetX={-Math.max(2, Math.min(layer.width, layer.height) / 2)}
      offsetY={-Math.max(2, Math.min(layer.width, layer.height) / 2)}
    />
  );
}

/**
 * Synthetic shadow asset (report §16.1/§16.3): a full-frame BGRA image rendered
 * beneath the object with the same transform so it moves, rotates and scales
 * with the layer. Kept OUTSIDE the object's registered node so it is never
 * picked, transformed or measured as part of the cutout's bounds; the
 * `originalBbox` offset maps the full-frame shadow back to the object's local
 * origin (allowing soft contact/cast shading past the crop box).
 */
function KonvaShadowNode({ layer }: { layer: ObjectLayer }) {
  const shadowImg = useCorsImage(layer.shadowUrl ?? null);
  if (!shadowImg) return null;
  const originX = layer.originalBbox?.x ?? layer.x;
  const originY = layer.originalBbox?.y ?? layer.y;
  return (
    <Group
      x={layer.x}
      y={layer.y}
      scaleX={layer.scaleX}
      scaleY={layer.scaleY}
      rotation={layer.rotation}
      opacity={layer.opacity}
      visible={layer.visible}
      listening={false}
    >
      <KonvaImage
        image={shadowImg}
        x={-originX}
        y={-originY}
        width={shadowImg.naturalWidth}
        height={shadowImg.naturalHeight}
        listening={false}
      />
    </Group>
  );
}

function KonvaObjectNode({
  layer,
  draggable,
  onSelect,
  onChange,
  registerNode,
  snap,
}: {
  layer: ObjectLayer;
  draggable: boolean;
  onSelect: (modifiers?: CanvasSelectModifiers) => void;
  onChange: (patch: Partial<ObjectLayer>) => void;
  registerNode: (id: string, node: Konva.Node | null) => void;
  snap?: DragSnap;
}) {
  const img = useCorsImage(layer.imageUrl);
  const hasTone =
    (layer.brightness ?? 0) !== 0 ||
    (layer.contrast ?? 0) !== 0 ||
    (layer.saturation ?? 0) !== 0;
  const tinted = useMemo(
    () =>
      img && ((layer.tint && layer.tintStrength > 0) || hasTone)
        ? createTintedCanvas(img, layer.tint, layer.tintStrength ?? 0.8, {
            brightness: layer.brightness,
            contrast: layer.contrast,
            saturation: layer.saturation,
          })
        : null,
    [img, layer.tint, layer.tintStrength, layer.brightness, layer.contrast, layer.saturation, hasTone]
  );
  return (
    <Group
      ref={(node) => registerNode(layer.id, node)}
      x={layer.x}
      y={layer.y}
      scaleX={layer.scaleX}
      scaleY={layer.scaleY}
      rotation={layer.rotation}
      opacity={layer.opacity}
      visible={layer.visible}
      draggable={draggable && !layer.locked}
      onClick={(e) => {
        if (!draggable) return;
        e.cancelBubble = true;
        onSelect(additiveFromEvent(e.evt));
      }}
      onTap={(e) => {
        if (!draggable) return;
        e.cancelBubble = true;
        onSelect();
      }}
      onDragMove={(e) => {
        if (!snap) return;
        const node = e.target;
        const outcome = snap.move(layer.id, node.x(), node.y(), layer.width, layer.height);
        node.x(outcome.x);
        node.y(outcome.y);
      }}
      onDragEnd={(e) => {
        const node = e.target;
        if (!snap) {
          onChange({ x: node.x(), y: node.y() });
          return;
        }
        const outcome = snap.end(layer.id, node.x(), node.y(), layer.width, layer.height);
        node.x(outcome.x);
        node.y(outcome.y);
        onChange({ x: outcome.x, y: outcome.y });
      }}
      onTransformEnd={(e) => {
        const node = e.target;
        onChange({
          x: node.x(),
          y: node.y(),
          scaleX: node.scaleX(),
          scaleY: node.scaleY(),
          rotation: node.rotation(),
        });
      }}
    >
      <KonvaImage
        image={tinted ?? img ?? undefined}
        globalCompositeOperation={layer.blendMode || "source-over"}
        x={0}
        y={0}
        width={layer.width}
        height={layer.height}
      />
    </Group>
  );
}

export function CanvasStage({
  project,
  selectedLayerId,
  selectedLayerIds,
  editingTextId,
  toolMode,
  editorTool,
  onEditorCreate,
  zoom,
  pan,
  showOriginalOverlay,
  onSelectLayer,
  onStartEditText,
  onUpdateObject,
  onUpdateText,
  onZoomChange,
  onPanChange,
  onGrabPoint,
  onGrabPoints,
  onGrabBox,
  onGrabPolygon,
  onGrabStroke,
  onGrabTextBox,
  onGrabErase,
  onStyleCopyPick,
  theme = "dark",
  showCheckerboard = true,
  detectPreview,
  hotspots,
  selectedHotspotIds,
  showHotspots,
  onToggleHotspot,
  onAddHotspotPoint,
  printGuide = "none",
  bookPages = 200,
  paperCaliperMm = 0.0572,
  guides = [],
  showRulers = false,
  onAddGuide,
  onMoveGuide,
  onRemoveGuide,
  interactionLocked = false,
  selectionMaskUrl = null,
  selectionLabel = "Object",
  selectionConfidence = 0,
  selectionBusy = false,
  onSelectionMaskChange,
  onCommitSelection,
  onCancelSelection,
}: CanvasStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<Konva.Stage | null>(null);
  const transformerRef = useRef<Konva.Transformer | null>(null);
  // Sticky for the whole transform gesture: Ctrl can be pressed at any point
  // between mousedown on an anchor and mouseup, not only at one instant.
  const scaleTypeOnTransformRef = useRef(false);
  const nodeMapRef = useRef<Map<string, Konva.Node>>(new Map());
  const warpDragRef = useRef<{
    id: string;
    mode: WarpDragMode;
    start: PolygonPoint;
    last: PolygonPoint;
    base: TextWarp;
    recorded: boolean;
  } | null>(null);

  const [viewport, setViewport] = useState({ width: 960, height: 640 });
  const [boxDraft, setBoxDraft] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(
    null
  );
  const [promptPointDraft, setPromptPointDraft] = useState<PointPrompt[]>([]);
  const [brushPath, setBrushPath] = useState<PolygonPoint[] | null>(null);
  /** Brush Grab stroke width in image pixels: the painted band the grab reads. */
  const [grabBrushSize, setGrabBrushSize] = useState(36);
  /** Round brush cursor, moved by ref so a pointer move does not re-render the stage. */
  const brushCursorRef = useRef<HTMLDivElement | null>(null);
  const [hoveredPreview, setHoveredPreview] = useState<number | null>(null);
  const [freePath, setFreePath] = useState<PolygonPoint[] | null>(null);
  const [polygonDraft, setPolygonDraft] = useState<PolygonPoint[]>([]);
  const [panDragStart, setPanDragStart] = useState<{
    pointerX: number;
    pointerY: number;
    panX: number;
    panY: number;
  } | null>(null);
  const [inlineTextDraft, setInlineTextDraft] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const inlineTextCancelRef = useRef(false);
  /*
   * The textarea lives in this component but the editor id and the layer data
   * come from the store. Keep the draft in a ref as well as state so every
   * commit path (blur, click-away, keyboard) reads the same latest value, and
   * remember when an editor was just opened so the click that created it does
   * not immediately close it with an empty draft.
   */
  const inlineTextDraftRef = useRef("");
  const editingJustOpenedRef = useRef(false);
  /** True while a freshly created text layer still shows its placeholder copy. */
  const selectPlaceholderRef = useRef(false);
  const editingTextIdRef = useRef<string | null>(editingTextId);
  editingTextIdRef.current = editingTextId;
  const commitInlineTextRef = useRef<() => void>(() => undefined);
  const setDraft = (value: string) => {
    inlineTextDraftRef.current = value;
    setInlineTextDraft(value);
  };
  const [hoveredHotspotId, setHoveredHotspotId] = useState<string | null>(null);
  /** While dragging a guide out of a ruler: the screen position of the ghost line. */
  const [guidePreview, setGuidePreview] = useState<{
    orientation: "h" | "v";
    screen: number;
  } | null>(null);
  /** Snap guide lines and gap labels shown while dragging selected layers. */
  const [snapGuides, setSnapGuides] = useState<SnapOutcome | null>(null);


  // Whole-object confirmation: the mask is tinted in a user-chosen colour, and the
  // Add/Remove brush edits that mask before the grab runs.
  const [selectionColor, setSelectionColor] = useState("#22c55e");
  // The selection toolbar floats: null = docked at the bottom centre of the canvas.
  const selectionBar = useFloatingBar(containerRef, Boolean(selectionMaskUrl));
  const [paintMode, setPaintMode] = useState<"off" | "add" | "remove">("off");
  const [brushSize, setBrushSize] = useState(28);
  const [overlayCanvas, setOverlayCanvas] = useState<HTMLCanvasElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const paintingRef = useRef(false);
  const lastPaintPointRef = useRef<PolygonPoint | null>(null);
  const rebuildOverlayRef = useRef<() => void>(() => undefined);

  const rebuildOverlay = useCallback(() => {
    const mask = maskCanvasRef.current;
    if (!mask) {
      setOverlayCanvas(null);
      return;
    }
    let canvas = overlayCanvasRef.current;
    if (!canvas) {
      canvas = document.createElement("canvas");
      overlayCanvasRef.current = canvas;
    }
    if (canvas.width !== project.width || canvas.height !== project.height) {
      canvas.width = project.width;
      canvas.height = project.height;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(mask, 0, 0);
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = selectionColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = "source-over";
    setOverlayCanvas(canvas);
    stageRef.current?.batchDraw();
  }, [project.width, project.height, selectionColor]);

  useEffect(() => {
    rebuildOverlayRef.current = rebuildOverlay;
  }, [rebuildOverlay]);

  // Load the proposed mask. Brightness becomes alpha, so the colour tint and the
  // Remove brush work on coverage instead of painting over an opaque grey rectangle.
  useEffect(() => {
    if (!selectionMaskUrl) {
      maskCanvasRef.current = null;
      overlayCanvasRef.current = null;
      setOverlayCanvas(null);
      setPaintMode("off");
      return;
    }
    let cancelled = false;
    const image = new window.Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      if (cancelled) return;
      const canvas = document.createElement("canvas");
      canvas.width = project.width;
      canvas.height = project.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(image, 0, 0, project.width, project.height);
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = pixels.data;
      for (let index = 0; index < data.length; index += 4) {
        const luminance = data[index];
        data[index] = 255;
        data[index + 1] = 255;
        data[index + 2] = 255;
        data[index + 3] = luminance;
      }
      ctx.putImageData(pixels, 0, 0);
      maskCanvasRef.current = canvas;
      rebuildOverlayRef.current();
    };
    image.src = selectionMaskUrl;
    return () => {
      cancelled = true;
    };
  }, [selectionMaskUrl, project.width, project.height]);

  useEffect(() => {
    if (selectionMaskUrl) rebuildOverlayRef.current();
  }, [selectionColor, selectionMaskUrl]);

  useEffect(() => {
    if (!selectionMaskUrl || interactionLocked) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (event.key === "Escape") onCancelSelection?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectionMaskUrl, interactionLocked, onCancelSelection]);

  useEffect(() => {
    if (hoveredHotspotId && !hotspots.some((item) => item.id === hoveredHotspotId)) {
      setHoveredHotspotId(null);
    }
  }, [hotspots, hoveredHotspotId]);

  const hoveredHotspot = useMemo(
    () => hotspots.find((item) => item.id === hoveredHotspotId) ?? null,
    [hotspots, hoveredHotspotId]
  );
  const hotspotMaskImg = useCorsImage(hoveredHotspot?.maskUrl ?? null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          setViewport({ width, height });
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (toolMode !== "polygon_lasso") setPolygonDraft([]);
    if (toolMode !== "free_lasso") setFreePath(null);
    if (toolMode !== "box_grab" && toolMode !== "text_grab") setBoxDraft(null);
    if (toolMode !== "brush_grab") setBrushPath(null);
    if (toolMode !== "click_grab") {
      setPromptPointDraft([]);
      setHoveredPreview(null);
    }
  }, [toolMode]);

  useEffect(() => setHoveredPreview(null), [detectPreview]);

  // A drag can end outside the canvas. Clear it on any mouse release or focus loss.
  useEffect(() => {
    const clearWarpDrag = () => {
      warpDragRef.current = null;
    };
    window.addEventListener("mouseup", clearWarpDrag);
    window.addEventListener("blur", clearWarpDrag);
    return () => {
      window.removeEventListener("mouseup", clearWarpDrag);
      window.removeEventListener("blur", clearWarpDrag);
    };
  }, []);

  useEffect(() => {
    if (toolMode !== "polygon_lasso" || interactionLocked) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (event.key === "Escape") {
        setPolygonDraft([]);
      } else if (event.key === "Enter") {
        const points = simplifyPath(polygonDraft, 1);
        if (points.length >= 3) {
          onGrabPolygon({ points });
          setPolygonDraft([]);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [polygonDraft, toolMode, interactionLocked, onGrabPolygon]);

  // Multi-point grab: Shift-click adds positives, Alt-click adds negatives,
  // Enter grabs the combined prompt, Escape clears the draft.
  useEffect(() => {
    if (toolMode !== "click_grab" || interactionLocked) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (event.key === "Escape") {
        setPromptPointDraft([]);
      } else if (event.key === "Enter") {
        const draft = promptPointDraftRef.current;
        if (draft.length > 0) {
          onGrabPoints(draft);
          setPromptPointDraft([]);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toolMode, interactionLocked, onGrabPoints]);

  const promptPointDraftRef = useRef<PointPrompt[]>([]);
  useEffect(() => {
    promptPointDraftRef.current = promptPointDraft;
  }, [promptPointDraft]);

  const fitScale = useMemo(() => {
    const pad = 64;
    const sx = (viewport.width - pad) / Math.max(1, project.width);
    const sy = (viewport.height - pad) / Math.max(1, project.height);
    return Math.max(0.05, Math.min(sx, sy, 2.2));
  }, [viewport.width, viewport.height, project.width, project.height]);

  const effectiveScale = fitScale * zoom;

  /** Pixels (screen) inside which a dragged edge snaps to a neighbour edge or guide. */
  const snapThreshold = 8 / effectiveScale;

  const snapNode = useCallback(
    (id: string, x: number, y: number, width: number, height: number): SnapOutcome => {
      const siblings: RectBounds[] = [];
      for (const obj of project.objects) {
        if (obj.id !== id && obj.visible) {
          siblings.push({ id: obj.id, x: obj.x, y: obj.y, width: obj.width, height: obj.height });
        }
      }
      for (const txt of project.texts) {
        if (txt.id !== id && txt.visible) {
          siblings.push({ id: txt.id, x: txt.x, y: txt.y, width: txt.width, height: txt.height });
        }
      }
      return computeSmartSnapping(
        { id, x, y, width, height },
        siblings,
        { width: project.width, height: project.height },
        guides,
        snapThreshold
      );
    },
    [project, guides, snapThreshold]
  );

  const dragSnap = useMemo<DragSnap>(
    () => ({
      move: (id, x, y, width, height) => {
        const outcome = snapNode(id, x, y, width, height);
        setSnapGuides(outcome);
        return outcome;
      },
      end: (id, x, y, width, height) => {
        const outcome = snapNode(id, x, y, width, height);
        setSnapGuides(null);
        return outcome;
      },
    }),
    [snapNode]
  );
  const originX = (viewport.width - project.width * effectiveScale) / 2 + pan.x;
  const originY = (viewport.height - project.height * effectiveScale) / 2 + pan.y;

  const bgUrl = showOriginalOverlay
    ? project.originalImageUrl
    : project.background.cleanPlateUrl || project.background.imageUrl;
  const bgImg = useCorsImage(bgUrl);

  const objectMap = useMemo(
    () => new Map(project.objects.map((o) => [o.id, o])),
    [project.objects]
  );
  const textMap = useMemo(
    () => new Map(project.texts.map((t) => [t.id, t])),
    [project.texts]
  );
  // Read the latest text map from effects without making them re-run on every
  // autosave clone of the project (which would overwrite a live draft).
  const textMapRef = useRef(textMap);
  textMapRef.current = textMap;

  const registerNode = (id: string, node: Konva.Node | null) => {
    if (node) {
      nodeMapRef.current.set(id, node);
    } else {
      nodeMapRef.current.delete(id);
    }
  };

  // Attach the Konva Transformer to every selected editable node.
  useEffect(() => {
    const tr = transformerRef.current;
    if (!tr) return;
    const ids = selectedLayerIds.length > 0 ? selectedLayerIds : selectedLayerId ? [selectedLayerId] : [];
    const valid = ids.filter(
      (id) =>
        id !== "background" &&
        id !== editingTextId &&
        (objectMap.has(id) || textMap.has(id))
    );
    if (
      toolMode !== "select" ||
      valid.length === 0 ||
      showOriginalOverlay ||
      valid.some((id) => objectMap.get(id)?.locked || textMap.get(id)?.locked)
    ) {
      tr.nodes([]);
      tr.getLayer()?.batchDraw();
      return;
    }
    tr.nodes(valid.map((id) => nodeMapRef.current.get(id)).filter(Boolean) as Konva.Node[]);
    tr.getLayer()?.batchDraw();
  }, [
    selectedLayerId,
    selectedLayerIds,
    toolMode,
    editingTextId,
    showOriginalOverlay,
    project,
    objectMap,
    textMap,
  ]);

  const toImageCoords = (stageX: number, stageY: number) => ({
    x: (stageX - originX) / effectiveScale,
    y: (stageY - originY) / effectiveScale,
  });

  const findWarpHandle = (warp: TextWarp, point: PolygonPoint): WarpDragMode => {
    const tolerance = 12 / effectiveScale;
    const corners = warp.corners;
    for (let index = 0; index < 4; index += 1) {
      const corner = corners[index];
      if (Math.hypot(point.x - corner.x, point.y - corner.y) <= tolerance) {
        return `corner${index}` as WarpDragMode;
      }
    }
    const midpoints: { mode: WarpDragMode; point: PolygonPoint }[] = [
      { mode: "top", point: midpoint(corners[0], corners[1]) },
      { mode: "right", point: midpoint(corners[1], corners[2]) },
      { mode: "bottom", point: midpoint(corners[2], corners[3]) },
      { mode: "left", point: midpoint(corners[3], corners[0]) },
    ];
    for (const handle of midpoints) {
      if (Math.hypot(point.x - handle.point.x, point.y - handle.point.y) <= tolerance) {
        return handle.mode;
      }
    }
    return "move";
  };

  const clampPoint = (stageX: number, stageY: number): PolygonPoint => {
    const imgPt = toImageCoords(stageX, stageY);
    return {
      x: Math.max(0, Math.min(project.width, imgPt.x)),
      y: Math.max(0, Math.min(project.height, imgPt.y)),
    };
  };

  /** Paint one stroke segment into the mask and its colour overlay. */
  const paintSelection = (from: PolygonPoint, to: PolygonPoint) => {
    const mask = maskCanvasRef.current;
    const overlay = overlayCanvasRef.current;
    if (!mask || !overlay) return;
    const maskCtx = mask.getContext("2d");
    const overlayCtx = overlay.getContext("2d");
    if (!maskCtx || !overlayCtx) return;
    const remove = paintMode === "remove";
    const paint = (ctx: CanvasRenderingContext2D, colour: string) => {
      ctx.globalCompositeOperation = remove ? "destination-out" : "source-over";
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineWidth = brushSize;
      ctx.strokeStyle = colour;
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(to.x, to.y, brushSize / 2, 0, Math.PI * 2);
      ctx.fill();
    };
    paint(maskCtx, "#ffffff");
    paint(overlayCtx, selectionColor);
    stageRef.current?.batchDraw();
  };

  const exportSelectionMask = () => {
    const mask = maskCanvasRef.current;
    if (!mask || !onSelectionMaskChange) return;
    const out = document.createElement("canvas");
    out.width = mask.width;
    out.height = mask.height;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(mask, 0, 0);
    onSelectionMaskChange(out.toDataURL("image/png"));
  };

  /**
   * The topmost visible layer under a screen point.
   *
   * The rendered Konva node is used rather than the stored bounding box, so a
   * rotated shape or a cropped text layer is picked where it is actually
   * drawn. `layerOrder` is bottom-first (the same order the canvas paints in),
   * so it is walked in reverse and the first hit is the visible one.
   */
  const pickLayerAt = (stage: Konva.Stage, sx: number, sy: number): string | null => {
    for (const id of [...project.layerOrder].reverse()) {
      const node = nodeMapRef.current.get(id);
      if (!node) continue;
      const layer = objectMap.get(id) ?? textMap.get(id);
      if (!layer || !layer.visible) continue;
      const rect = node.getClientRect({ relativeTo: stage });
      if (sx >= rect.x && sx <= rect.x + rect.width && sy >= rect.y && sy <= rect.y + rect.height) {
        return id;
      }
    }
    return null;
  };

  const handleMouseDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
    const stage = e.target.getStage();
    if (!stage) return;
    if (e.target.name() === "hotspot-pin") return;
    const pointer = stage.getPointerPosition();
    if (!pointer) return;

    if (toolMode === "pan" || e.evt.button === 1) {
      setPanDragStart({
        pointerX: pointer.x,
        pointerY: pointer.y,
        panX: pan.x,
        panY: pan.y,
      });
      return;
    }

    const imgPt = toImageCoords(pointer.x, pointer.y);
    const insideCanvas =
      imgPt.x >= 0 && imgPt.x <= project.width && imgPt.y >= 0 && imgPt.y <= project.height;

    // Committing must happen before any branch below clears editingTextId.
    // The browser does not reliably fire blur when React unmounts the textarea,
    // so relying on onBlur alone loses text typed just before a canvas click.
    if (editingTextId && !editingJustOpenedRef.current) {
      commitInlineTextRef.current();
    }

    if (paintMode !== "off" && maskCanvasRef.current && insideCanvas) {
      const point = clampPoint(pointer.x, pointer.y);
      paintingRef.current = true;
      paintSelection(point, point);
      return;
    }

    if (editorTool !== "select" && insideCanvas && !interactionLocked) {
      // A new text layer opens its inline textarea during this mousedown. Left
      // to its default, the browser would then move focus to the clicked canvas
      // (blurring the textarea immediately) so typing fell through to the
      // single-key tool shortcuts. Suppress the default focus shift.
      if (editorTool === "text") e.evt.preventDefault();
      onEditorCreate(
        editorTool,
        Math.max(0, Math.min(project.width, imgPt.x)),
        Math.max(0, Math.min(project.height, imgPt.y))
      );
      return;
    }

    if (toolMode === "hotspot_edit") {
      if (insideCanvas) {
        onAddHotspotPoint({
          x: Math.round(Math.max(0, Math.min(project.width, imgPt.x))),
          y: Math.round(Math.max(0, Math.min(project.height, imgPt.y))),
          label: 1,
        });
      }
      return;
    }

    if (toolMode === "style_copy") {
      if (insideCanvas) {
        onStyleCopyPick?.(pickLayerAt(stage, pointer.x, pointer.y));
      }
      return;
    }

    if (toolMode === "click_grab") {
      if (insideCanvas) {
        const clamped = { x: Math.max(0, Math.min(project.width, imgPt.x)), y: Math.max(0, Math.min(project.height, imgPt.y)) };
        const point: PointPrompt = { x: Math.round(clamped.x), y: Math.round(clamped.y), label: 1 };
        const isAdditive = e.evt.shiftKey || e.evt.altKey || promptPointDraft.length > 0;
        if (isAdditive) {
          const labelled: PointPrompt = e.evt.altKey ? { x: point.x, y: point.y, label: 0 } : point;
          setPromptPointDraft((current) => [...current, labelled]);
        } else {
          onGrabPoint(point);
        }
      }
      return;
    }

    if (toolMode === "eraser_click") {
      if (insideCanvas) {
        onGrabErase({
          x: Math.round(Math.max(0, Math.min(project.width, imgPt.x))),
          y: Math.round(Math.max(0, Math.min(project.height, imgPt.y))),
          label: 1,
        });
      }
      return;
    }

    if (toolMode === "brush_grab") {
      if (insideCanvas) setBrushPath([clampPoint(pointer.x, pointer.y)]);
      return;
    }

    if (toolMode === "box_grab" || toolMode === "text_grab") {
      const cx = Math.max(0, Math.min(project.width, imgPt.x));
      const cy = Math.max(0, Math.min(project.height, imgPt.y));
      setBoxDraft({ x1: cx, y1: cy, x2: cx, y2: cy });
      return;
    }

    if (toolMode === "free_lasso") {
      if (insideCanvas) setFreePath([clampPoint(pointer.x, pointer.y)]);
      return;
    }

    if (toolMode === "polygon_lasso") {
      if (!insideCanvas) return;
      const point = clampPoint(pointer.x, pointer.y);
      setPolygonDraft((current) => {
        const last = current[current.length - 1];
        // Double-click lands two mousedowns almost on top of each other; ignore the duplicate.
        if (last && Math.hypot(point.x - last.x, point.y - last.y) < 3) return current;
        return [...current, point];
      });
      return;
    }

    if (e.target === stage || e.target.name() === "background-node") {
      onSelectLayer(null);
      onStartEditText(null);
    }
  };

  const handleMouseMove = (e: Konva.KonvaEventObject<MouseEvent>) => {
    const stage = e.target.getStage();
    if (!stage) return;
    const pointer = stage.getPointerPosition();
    if (!pointer) return;

    if (toolMode === "brush_grab" || paintMode !== "off") {
      const ring = brushCursorRef.current;
      if (ring) {
        ring.style.left = `${pointer.x}px`;
        ring.style.top = `${pointer.y}px`;
        ring.style.opacity = "1";
      }
    }

    if (panDragStart) {
      onPanChange({
        x: panDragStart.panX + (pointer.x - panDragStart.pointerX),
        y: panDragStart.panY + (pointer.y - panDragStart.pointerY),
      });
      return;
    }

    if (paintingRef.current) {
      const point = clampPoint(pointer.x, pointer.y);
      paintSelection(lastPaintPointRef.current ?? point, point);
      lastPaintPointRef.current = point;
      return;
    }

    // Warped text follows the pointer while it moves. The mesh is rebuilt on every
    // move, so the curve responds live instead of only at the end of the drag.
    const warpDrag = warpDragRef.current;
    if (warpDrag) {
      const point = toImageCoords(pointer.x, pointer.y);
      const travel = Math.hypot(point.x - warpDrag.start.x, point.y - warpDrag.start.y);
      if (travel < 2) return;
      const layer = textMap.get(warpDrag.id);
      if (!layer?.warp) {
        warpDragRef.current = null;
        return;
      }

      let nextWarp: TextWarp | null = null;
      if (warpDrag.mode === "move") {
        const dx = point.x - warpDrag.last.x;
        const dy = point.y - warpDrag.last.y;
        warpDrag.last = point;
        nextWarp = translateWarp(layer.warp, dx, dy);
      } else if (warpDrag.mode.startsWith("corner")) {
        const index = Number(warpDrag.mode.slice(6));
        const corners = warpDrag.base.corners.map((item, itemIndex) =>
          itemIndex === index ? { x: point.x, y: point.y } : item
        ) as TextWarp["corners"];
        nextWarp = { ...layer.warp, corners };
      } else {
        const { width, height } = warpSize(warpDrag.base);
        const dx = point.x - warpDrag.start.x;
        const dy = point.y - warpDrag.start.y;
        const arcs = {
          topArc: warpDrag.base.topArc,
          bottomArc: warpDrag.base.bottomArc,
          leftArc: warpDrag.base.leftArc,
          rightArc: warpDrag.base.rightArc,
        };
        if (warpDrag.mode === "top") arcs.topArc = clampArc(arcs.topArc + dy / height);
        if (warpDrag.mode === "bottom") arcs.bottomArc = clampArc(arcs.bottomArc + dy / height);
        if (warpDrag.mode === "left") arcs.leftArc = clampArc(arcs.leftArc + dx / width);
        if (warpDrag.mode === "right") arcs.rightArc = clampArc(arcs.rightArc + dx / width);
        nextWarp = { ...layer.warp, ...arcs };
      }

      onUpdateText(warpDrag.id, { warp: nextWarp }, !warpDrag.recorded);
      warpDrag.recorded = true;
      return;
    }

    if (toolMode === "click_grab" && detectPreview && detectPreview.length > 0) {
      const p = toImageCoords(pointer.x, pointer.y);
      let hit: number | null = null;
      for (let i = 0; i < detectPreview.length; i++) {
        const b = detectPreview[i];
        if (p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height) {
          hit = i;
          break;
        }
      }
      if (hit !== hoveredPreview) setHoveredPreview(hit);
    }

    if ((toolMode === "box_grab" || toolMode === "text_grab") && boxDraft) {
      const point = clampPoint(pointer.x, pointer.y);
      setBoxDraft({ ...boxDraft, x2: point.x, y2: point.y });
      return;
    }

    if (toolMode === "brush_grab" && brushPath) {
      const point = clampPoint(pointer.x, pointer.y);
      const last = brushPath[brushPath.length - 1];
      if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= 2 / effectiveScale) {
        setBrushPath([...brushPath, point]);
      }
    }

    if (toolMode === "free_lasso" && freePath) {
      const point = clampPoint(pointer.x, pointer.y);
      const last = freePath[freePath.length - 1];
      if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= 2 / effectiveScale) {
        setFreePath([...freePath, point]);
      }
    }
  };

  const handleMouseUp = () => {
    warpDragRef.current = null;
    if (paintingRef.current) {
      paintingRef.current = false;
      lastPaintPointRef.current = null;
      exportSelectionMask();
      return;
    }
    if (panDragStart) {
      setPanDragStart(null);
      return;
    }
    if ((toolMode === "box_grab" || toolMode === "text_grab") && boxDraft) {
      const x = Math.min(boxDraft.x1, boxDraft.x2);
      const y = Math.min(boxDraft.y1, boxDraft.y2);
      const width = Math.abs(boxDraft.x2 - boxDraft.x1);
      const height = Math.abs(boxDraft.y2 - boxDraft.y1);
      const wasTextGrab = toolMode === "text_grab";
      setBoxDraft(null);
      if (width >= 8 && height >= 8) {
        const box = {
          x: Math.round(x),
          y: Math.round(y),
          width: Math.round(width),
          height: Math.round(height),
        };
        if (wasTextGrab) onGrabTextBox(box);
        else onGrabBox(box);
      }
      return;
    }
    if (toolMode === "free_lasso" && freePath) {
      const points = simplifyPath(freePath);
      setFreePath(null);
      if (points.length >= 3) onGrabPolygon({ points });
    }
    if (toolMode === "brush_grab" && brushPath) {
      const points = simplifyPath(brushPath);
      setBrushPath(null);
      if (points.length >= 2) onGrabStroke({ points, width: grabBrushSize });
    }
  };

  const handleDoubleClick = () => {
    if (toolMode !== "polygon_lasso") return;
    const points = simplifyPath(polygonDraft, 1);
    setPolygonDraft([]);
    if (points.length >= 3) onGrabPolygon({ points });
  };

  /** Drag a guide out of a ruler: preview follows the pointer, release drops it. */
  const beginGuideDrag =
    (orientation: "h" | "v") => (clientX: number, clientY: number) => {
      if (interactionLocked) return;
      const wrap = containerRef.current;
      if (!wrap) return;
      const rect = wrap.getBoundingClientRect();
      const toScreen = (cx: number, cy: number) =>
        orientation === "h" ? cy - rect.top : cx - rect.left;
      setGuidePreview({ orientation, screen: toScreen(clientX, clientY) });

      const onMove = (event: PointerEvent) => {
        setGuidePreview({ orientation, screen: toScreen(event.clientX, event.clientY) });
      };
      const onUp = (event: PointerEvent) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        const finalRect = wrap.getBoundingClientRect();
        const raw =
          orientation === "h" ? event.clientY - finalRect.top : event.clientX - finalRect.left;
        const imageOrigin = orientation === "h" ? originY : originX;
        const imageSize = orientation === "h" ? project.height : project.width;
        const imagePos = (raw - imageOrigin) / effectiveScale;
        // Releasing back over the ruler (or outside the stage) cancels the guide.
        const releasedOutside =
          orientation === "h" ? event.clientY < finalRect.top : event.clientX < finalRect.left;
        setGuidePreview(null);
        if (
          !releasedOutside &&
          Number.isFinite(imagePos) &&
          imagePos >= 0 &&
          imagePos <= imageSize &&
          onAddGuide
        ) {
          onAddGuide({ orientation, position: imagePos });
        }
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    };

  const editingTextLayer = editingTextId ? textMap.get(editingTextId) || null : null;

  // Seed the draft from the layer whenever editing opens. A newly created text
  // layer has "Your text"; without this the draft stays "" and the first blur
  // wipes the layer to an empty string. A double-click already sets the draft,
  // and setting it again to the same value is harmless.
  useEffect(() => {
    if (!editingTextId) return;
    const layer = textMapRef.current.get(editingTextId);
    if (layer) setDraft(layer.text);
    editingJustOpenedRef.current = true;
    // A brand-new layer still carries the placeholder: select it once the draft
    // has flushed so the first keystroke replaces the copy.
    selectPlaceholderRef.current = layer?.text === "Your text";
  }, [editingTextId]);

  // The inline textarea competes with Konva and other effects for focus, and the
  // autoFocus attribute alone loses that race. Re-focus whenever the editor
  // (re)opens, and re-assert once after the opening pointer event has finished
  // dispatching — the browser's default mousedown action can still move focus
  // to <body> after this effect first runs.
  useEffect(() => {
    if (!editingTextId) return;
    const focus = () => {
      const area = textareaRef.current;
      if (!area) return false;
      area.focus();
      const end = area.value.length;
      area.setSelectionRange(end, end);
      return document.activeElement === area;
    };
    focus();
    // Re-run after paint: the draft-seeding state update re-renders the
    // controlled textarea and collapses any selection made before it flushed.
    const frame = window.requestAnimationFrame(() => {
      if (editingTextIdRef.current === editingTextId && document.activeElement !== textareaRef.current) {
        focus();
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [editingTextId]);

  // Select the placeholder of a newly created text layer once the seeded draft
  // has rendered into the controlled textarea (setting .value resets selection).
  useEffect(() => {
    if (!editingTextId || !selectPlaceholderRef.current) return;
    const area = textareaRef.current;
    if (!area || area.value !== "Your text") return;
    selectPlaceholderRef.current = false;
    area.focus();
    area.select();
  }, [editingTextId, inlineTextDraft]);

  const commitInlineText = () => {
    // Escape closes the editor; closing it unmounts the textarea, which fires blur.
    // The cancelled flag makes that blur a no-op so Escape discards instead of saving.
    if (inlineTextCancelRef.current) {
      inlineTextCancelRef.current = false;
      return;
    }
    // Resolve the layer at commit time: onUpdateText changes the store, so the
    // render-time `editingTextLayer` can be one revision behind the draft.
    const id = editingTextIdRef.current;
    const layer = id ? textMapRef.current.get(id) : null;
    if (!layer) return;

    // The click that opened a new editor blurs it as the mouse button comes up.
    // That blur must not close the editor before the user can type.
    if (editingJustOpenedRef.current) {
      editingJustOpenedRef.current = false;
      return;
    }

    const draft = inlineTextDraftRef.current;
    if (draft !== layer.text) {
      onUpdateText(layer.id, { text: draft }, true);
    }
    onStartEditText(null);
  };
  // Canvas handlers need the freshest commit closure; keep it in a ref so a
  // click-away can commit before the store clears editingTextId.
  useEffect(() => {
    commitInlineTextRef.current = commitInlineText;
  });

  const cursorClass =
    editorTool !== "select" ? "cursor-crosshair" :
    toolMode === "click_grab" ||
    toolMode === "box_grab" ||
    toolMode === "brush_grab" ||
    toolMode === "text_grab" ||
    toolMode === "eraser_click" ||
    toolMode === "free_lasso" ||
    toolMode === "polygon_lasso" ||
    toolMode === "style_copy" ||
    toolMode === "hotspot_edit"
      ? "cursor-crosshair"
      : toolMode === "pan"
        ? panDragStart
          ? "cursor-grabbing"
          : "cursor-grab"
        : "cursor-default";

  return (
    <div
      // h-full matters: the parent is a block, so `flex-1` alone left this root
      // at the stage's initial 640px height and the Konva surface never grew
      // with the window (dead canvas below y=640, artboard off-centre).
      className={`relative flex h-full min-h-0 flex-1 flex-col select-none ${cursorClass}`}
    >
      {showRulers ? (
        <RulerBar
          key={`ruler-h-${theme}`}
          orientation="horizontal"
          length={viewport.width}
          origin={originX}
          scale={effectiveScale}
          imageSize={project.width}
          disabled={interactionLocked}
          onGuideDragStart={beginGuideDrag("h")}
          theme={theme}
        />
      ) : null}
      <div className="relative flex min-h-0 flex-1">
        {showRulers ? (
          <RulerBar
            key={`ruler-v-${theme}`}
            orientation="vertical"
            length={viewport.height}
            origin={originY}
            scale={effectiveScale}
            imageSize={project.height}
            disabled={interactionLocked}
            onGuideDragStart={beginGuideDrag("v")}
            theme={theme}
          />
        ) : null}
        <div
          ref={containerRef}
          className={`${showCheckerboard ? "checkerboard-bg " : ""}relative min-w-0 flex-1 overflow-hidden ${cursorClass}`}
        >
      <Stage
        ref={stageRef}
        width={viewport.width}
        height={viewport.height}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => {
          const ring = brushCursorRef.current;
          if (ring) ring.style.opacity = "0";
        }}
        onDblClick={handleDoubleClick}
        onWheel={(e) => {
          e.evt.preventDefault();
          const delta = e.evt.deltaY > 0 ? -0.1 : 0.1;
          onZoomChange(zoom + delta);
        }}
      >
        <Layer x={originX} y={originY} scaleX={effectiveScale} scaleY={effectiveScale}>
          <Rect
            x={0}
            y={0}
            width={project.width}
            height={project.height}
            fill={theme === "dark" ? "#1e1e1e" : theme === "canva" ? "#efe9fb" : "#e6e9ef"}
            shadowColor="#000000"
            shadowBlur={24}
            shadowOpacity={theme === "dark" ? 0.5 : 0.18}
          />

          <KonvaImage
            name="background-node"
            image={bgImg ?? undefined}
            x={0}
            y={0}
            width={project.width}
            height={project.height}
            visible={showOriginalOverlay ? true : project.background.visible}
            opacity={showOriginalOverlay ? 1 : project.background.opacity}
          />

          {!showOriginalOverlay
            ? project.layerOrder.map((id) => {
                const obj = objectMap.get(id);
                if (obj) {
                  if (obj.shape) {
                    return (
                      <KonvaShapeNode
                        key={obj.id}
                        layer={obj}
                        draggable={toolMode === "select"}
                        onSelect={(modifiers) => onSelectLayer(obj.id, modifiers)}
                        onChange={(patch) => onUpdateObject(obj.id, patch, true)}
                        registerNode={registerNode}
                        snap={dragSnap}
                      />
                    );
                  }
                  return (
                    <Fragment key={obj.id}>
                      {obj.shadowUrl ? <KonvaShadowNode layer={obj} /> : null}
                      <KonvaObjectNode
                        layer={obj}
                        draggable={toolMode === "select"}
                        onSelect={(modifiers) => onSelectLayer(obj.id, modifiers)}
                        onChange={(patch) => onUpdateObject(obj.id, patch, true)}
                        registerNode={registerNode}
                        snap={dragSnap}
                      />
                    </Fragment>
                  );
                }

                const txt = textMap.get(id);
                if (txt) {
                  const isEditing = editingTextId === txt.id;
                  if (txt.warp) {
                    return (
                      <WarpedTextNode
                        key={txt.id}
                        layer={txt}
                        hidden={isEditing}
                        draggable={toolMode === "select"}
                        onSelect={(modifiers) => onSelectLayer(txt.id, modifiers)}
                        onEdit={() => {
                          setDraft(txt.text);
                          onStartEditText(txt.id);
                        }}
                        onDragStart={(stageX, stageY) => {
                          if (!txt.warp) return;
                          const point = toImageCoords(stageX, stageY);
                          warpDragRef.current = {
                            id: txt.id,
                            mode: findWarpHandle(txt.warp, point),
                            start: point,
                            last: point,
                            base: txt.warp,
                            recorded: false,
                          };
                        }}
                      />
                    );
                  }
                  return (
                    <KonvaText
                      key={txt.id}
                      ref={(node) => registerNode(txt.id, node)}
                      text={txt.text}
                      x={txt.x}
                      y={txt.y}
                      width={txt.width}
                      fontSize={txt.fontSize}
                      fontFamily={txt.fontFamily}
                      fontStyle={`${txt.fontStyle} ${txt.fontWeight >= 600 ? "bold" : "normal"}`.trim()}
                      fill={txt.fill ?? "transparent"}
                      align={txt.align}
                      lineHeight={txt.lineHeight}
                      letterSpacing={txt.letterSpacing}
                      rotation={txt.rotation}
                      opacity={isEditing ? 0 : txt.opacity}
                      visible={txt.visible}
                      draggable={toolMode === "select" && !txt.locked && !isEditing}
                      onClick={(e) => {
                        if (toolMode !== "select") return;
                        e.cancelBubble = true;
                        onSelectLayer(txt.id, additiveFromEvent(e.evt));
                      }}
                      onTap={(e) => {
                        if (toolMode !== "select") return;
                        e.cancelBubble = true;
                        onSelectLayer(txt.id);
                      }}
                      onDblClick={(e) => {
                        if (toolMode !== "select" || txt.locked) return;
                        e.cancelBubble = true;
                        onSelectLayer(txt.id);
                        setInlineTextDraft(txt.text);
                        onStartEditText(txt.id);
                      }}
                      onDragMove={(e) => {
                        const node = e.target;
                        const outcome = dragSnap.move(txt.id, node.x(), node.y(), txt.width, txt.height);
                        node.x(outcome.x);
                        node.y(outcome.y);
                      }}
                      onDragEnd={(e) => {
                        const node = e.target;
                        const outcome = dragSnap.end(txt.id, node.x(), node.y(), txt.width, txt.height);
                        node.x(outcome.x);
                        node.y(outcome.y);
                        onUpdateText(txt.id, { x: outcome.x, y: outcome.y }, true);
                      }}
                      onTransformStart={(e) => {
                        scaleTypeOnTransformRef.current = ctrlHeldFromEvent(e.evt);
                      }}
                      onTransform={(e) => {
                        // Ctrl may be pressed after the drag started.
                        if (ctrlHeldFromEvent(e.evt)) scaleTypeOnTransformRef.current = true;
                      }}
                      onTransformEnd={(e) => {
                        const node = e.target;
                        const sx = node.scaleX();
                        const sy = node.scaleY();
                        // Do not clear the flag here: a multi-selection transform
                        // fires transformend once per node, and every text layer
                        // in the selection must see the same Ctrl state. The next
                        // transformstart resets it.
                        const scaleType =
                          scaleTypeOnTransformRef.current || ctrlHeldFromEvent(e.evt);
                        node.scaleX(1);
                        node.scaleY(1);
                        const patch: Partial<TextLayer> = {
                          x: node.x(),
                          y: node.y(),
                          // By default a frame resize changes the box, never the
                          // glyphs: scaling fontSize made the live preview look
                          // stretched whenever the frame grew or shrank.
                          width: Math.max(24, node.width() * sx),
                          height: Math.max(24, txt.height * sy),
                          rotation: node.rotation(),
                        };
                        if (scaleType) {
                          // Geometric mean of the two axes = the frame's overall
                          // size change; corner handles (Konva keepRatio) scale
                          // both equally, side handles scale just one axis.
                          const factor = Math.sqrt(Math.abs(sx * sy));
                          const fontSize = Math.min(300, Math.max(6, txt.fontSize * factor));
                          const applied = fontSize / (txt.fontSize || 24);
                          // Letter spacing is in pixels, so it travels with the
                          // type; lineHeight is a ratio and stays untouched.
                          patch.fontSize = Math.round(fontSize * 100) / 100;
                          patch.letterSpacing =
                            Math.round(txt.letterSpacing * applied * 100) / 100;
                        }
                        onUpdateText(txt.id, patch, true);
                      }}
                    />
                  );
                }
                return null;
              })
            : null}

          {selectionMaskUrl && overlayCanvas && !showOriginalOverlay ? (
            <KonvaImage
              image={overlayCanvas}
              x={0}
              y={0}
              width={project.width}
              height={project.height}
              opacity={0.45}
              listening={false}
            />
          ) : null}

          {hoveredHotspot && hotspotMaskImg ? (
            <KonvaImage
              image={hotspotMaskImg}
              x={0}
              y={0}
              width={project.width}
              height={project.height}
              opacity={0.4}
              globalCompositeOperation="screen"
              listening={false}
            />
          ) : null}

          {showHotspots
            ? hotspots
                .filter((item) => item.visible)
                .map((item, index) => {
                  const selected = selectedHotspotIds.includes(item.id);
                  const active = hoveredHotspotId === item.id;
                  const radius = (active || selected ? 13 : 11) / effectiveScale;
                  return (
                    <Group key={item.id} x={item.point.x} y={item.point.y}>
                      <KonvaCircle
                        name="hotspot-pin"
                        radius={radius}
                        fill="#ffffff"
                        stroke={selected ? "#0d66d0" : "#111827"}
                        strokeWidth={(selected ? 3 : 1.5) / effectiveScale}
                        shadowColor="#000000"
                        shadowBlur={6 / effectiveScale}
                        shadowOpacity={0.35}
                        listening={toolMode === "hotspot_edit"}
                        onMouseEnter={() => setHoveredHotspotId(item.id)}
                        onMouseLeave={() => setHoveredHotspotId(null)}
                        onClick={(e) => {
                          e.cancelBubble = true;
                          onToggleHotspot(item.id);
                        }}
                        onTap={(e) => {
                          e.cancelBubble = true;
                          onToggleHotspot(item.id);
                        }}
                      />
                      <KonvaText
                        text={String(index + 1)}
                        fontSize={10 / effectiveScale}
                        fontStyle="bold"
                        fill={selected ? "#0d66d0" : "#111827"}
                        width={18 / effectiveScale}
                        height={12 / effectiveScale}
                        offsetX={9 / effectiveScale}
                        offsetY={5 / effectiveScale}
                        align="center"
                        listening={false}
                      />
                    </Group>
                  );
                })
            : null}

          {boxDraft ? (
            <Rect
              x={Math.min(boxDraft.x1, boxDraft.x2)}
              y={Math.min(boxDraft.y1, boxDraft.y2)}
              width={Math.abs(boxDraft.x2 - boxDraft.x1)}
              height={Math.abs(boxDraft.y2 - boxDraft.y1)}
              fill="rgba(13, 102, 208, 0.22)"
              stroke="#7ab7ff"
              strokeWidth={2 / effectiveScale}
              dash={[6 / effectiveScale, 4 / effectiveScale]}
            />
          ) : null}

          {brushPath && brushPath.length > 1 ? (
            <KonvaLine
              points={flattenPoints(brushPath)}
              stroke="rgba(13, 102, 208, 0.45)"
              strokeWidth={grabBrushSize}
              lineCap="round"
              lineJoin="round"
              hitStrokeWidth={0}
            />
          ) : null}

          {promptPointDraft.map((point, index) => (
            <KonvaCircle
              key={`${point.x}-${point.y}-${point.label}-${index}`}
              x={point.x}
              y={point.y}
              radius={6 / effectiveScale}
              fill={point.label === 1 ? "#7ab7ff" : "#e06c6c"}
              stroke="#0d66d0"
              strokeWidth={2 / effectiveScale}
              listening={false}
            />
          ))}

          {freePath && freePath.length > 1 ? (
            <KonvaLine
              points={flattenPoints(freePath)}
              stroke="#7ab7ff"
              strokeWidth={2 / effectiveScale}
              dash={[7 / effectiveScale, 4 / effectiveScale]}
              lineCap="round"
              lineJoin="round"
              hitStrokeWidth={0}
            />
          ) : null}

          {polygonDraft.length > 0 ? (
            <>
              <KonvaLine
                points={flattenPoints(polygonDraft)}
                stroke="#7ab7ff"
                strokeWidth={2 / effectiveScale}
                dash={[7 / effectiveScale, 4 / effectiveScale]}
                closed={polygonDraft.length > 2}
                fill={polygonDraft.length > 2 ? "rgba(13, 102, 208, 0.18)" : undefined}
                lineCap="round"
                lineJoin="round"
                hitStrokeWidth={0}
              />
              {polygonDraft.map((point, index) => (
                <KonvaCircle
                  key={`${point.x}-${point.y}-${index}`}
                  x={point.x}
                  y={point.y}
                  radius={4 / effectiveScale}
                  fill="#e8e8e8"
                  stroke="#0d66d0"
                  strokeWidth={2 / effectiveScale}
                  listening={false}
                />
              ))}
            </>
          ) : null}

          {toolMode === "click_grab" && detectPreview
            ? detectPreview.map((box, index) => (
                <Rect
                  key={`detect-preview-${index}`}
                  x={box.x}
                  y={box.y}
                  width={box.width}
                  height={box.height}
                  stroke={hoveredPreview === index ? "#7ab7ff" : "rgba(122, 183, 255, 0.35)"}
                  strokeWidth={(hoveredPreview === index ? 2 : 1.5) / effectiveScale}
                  dash={[6 / effectiveScale, 4 / effectiveScale]}
                  fill={hoveredPreview === index ? "rgba(13, 102, 208, 0.10)" : undefined}
                  listening={false}
                />
              ))
            : null}

          {!showOriginalOverlay &&
          toolMode === "select" &&
          selectedLayerId &&
          selectedLayerId !== editingTextId &&
          textMap.get(selectedLayerId)?.warp ? (
            <WarpHandles layer={textMap.get(selectedLayerId)!} scale={effectiveScale} />
          ) : null}

          {/* Smart snap guides and equal-gap measurements, visible while dragging. */}
          {snapGuides && snapGuides.lines.length > 0 ? (
            <Group listening={false}>
              {snapGuides.lines.map((line, index) =>
                line.orientation === "x" ? (
                  <KonvaLine
                    key={`snap-v-${index}`}
                    points={[line.position, line.from, line.position, line.to]}
                    stroke="#0ea5e9"
                    strokeWidth={1 / effectiveScale}
                  />
                ) : (
                  <KonvaLine
                    key={`snap-h-${index}`}
                    points={[line.from, line.position, line.to, line.position]}
                    stroke="#0ea5e9"
                    strokeWidth={1 / effectiveScale}
                  />
                )
              )}
            </Group>
          ) : null}

          {snapGuides && snapGuides.gaps.length > 0 ? (
            <Group listening={false}>
              {snapGuides.gaps.map((gap, index) => {
                const mid = (gap.start + gap.end) / 2;
                const label = `${gap.gap}px`;
                return gap.orientation === "x" ? (
                  <Group key={`gap-h-${index}`}>
                    <KonvaLine
                      points={[gap.start, gap.cross, gap.end, gap.cross]}
                      stroke="#f97316"
                      strokeWidth={1 / effectiveScale}
                      dash={[4 / effectiveScale, 3 / effectiveScale]}
                    />
                    <KonvaText
                      text={label}
                      x={mid}
                      y={gap.cross - 9 / effectiveScale}
                      fontSize={11 / effectiveScale}
                      fontStyle="bold"
                      fill="#f97316"
                      align="center"
                      width={48 / effectiveScale}
                      offsetX={24 / effectiveScale}
                    />
                  </Group>
                ) : (
                  <Group key={`gap-v-${index}`}>
                    <KonvaLine
                      points={[gap.cross, gap.start, gap.cross, gap.end]}
                      stroke="#f97316"
                      strokeWidth={1 / effectiveScale}
                      dash={[4 / effectiveScale, 3 / effectiveScale]}
                    />
                    <KonvaText
                      text={label}
                      x={gap.cross + 4 / effectiveScale}
                      y={mid - 7 / effectiveScale}
                      fontSize={11 / effectiveScale}
                      fontStyle="bold"
                      fill="#f97316"
                      width={44 / effectiveScale}
                    />
                  </Group>
                );
              })}
            </Group>
          ) : null}

          <Transformer
            ref={transformerRef}
            rotateEnabled={true}
            borderStroke="#0d66d0"
            anchorStroke="#0d66d0"
            anchorFill="#e8e8e8"
            anchorSize={8}
            boundBoxFunc={(oldBox, newBox) => {
              if (newBox.width < 12 || newBox.height < 12) return oldBox;
              return newBox;
            }}
          />

          {printGuide === "thirds" ? (
            <Group listening={false}>
              {[1 / 3, 2 / 3].map((f) => (
                <KonvaLine
                  key={`tx-${f}`}
                  points={[project.width * f, 0, project.width * f, project.height]}
                  stroke="rgba(90, 162, 255, 0.55)"
                  strokeWidth={1 / effectiveScale}
                  dash={[6 / effectiveScale, 4 / effectiveScale]}
                />
              ))}
              {[1 / 3, 2 / 3].map((f) => (
                <KonvaLine
                  key={`ty-${f}`}
                  points={[0, project.height * f, project.width, project.height * f]}
                  stroke="rgba(90, 162, 255, 0.55)"
                  strokeWidth={1 / effectiveScale}
                  dash={[6 / effectiveScale, 4 / effectiveScale]}
                />
              ))}
            </Group>
          ) : null}

          {printGuide === "golden" ? (
            <Group listening={false}>
              {/* Golden-section lines: 1/φ² (38.2%) and 1/φ (61.8%) of each
                  axis from the same edge. Warm dotted stroke so it can never be
                  mistaken for the blue dashed rule-of-thirds guide. */}
              {[1 / PHI_SQUARED, 1 / PHI].map((f) => (
                <KonvaLine
                  key={`gx-${f}`}
                  points={[project.width * f, 0, project.width * f, project.height]}
                  stroke="rgba(217, 160, 40, 0.9)"
                  strokeWidth={1 / effectiveScale}
                  dash={[2 / effectiveScale, 4 / effectiveScale]}
                />
              ))}
              {[1 / PHI_SQUARED, 1 / PHI].map((f) => (
                <KonvaLine
                  key={`gy-${f}`}
                  points={[0, project.height * f, project.width, project.height * f]}
                  stroke="rgba(217, 160, 40, 0.9)"
                  strokeWidth={1 / effectiveScale}
                  dash={[2 / effectiveScale, 4 / effectiveScale]}
                />
              ))}
              {[1 / PHI_SQUARED, 1 / PHI].flatMap((fx) =>
                [1 / PHI_SQUARED, 1 / PHI].map((fy) => (
                  <KonvaCircle
                    key={`gp-${fx}-${fy}`}
                    x={project.width * fx}
                    y={project.height * fy}
                    radius={3.5 / effectiveScale}
                    fill="rgba(217, 160, 40, 0.95)"
                  />
                ))
              )}
              <KonvaText
                x={8 / effectiveScale}
                y={6 / effectiveScale}
                text="φ 61.8 · 38.2"
                fontSize={11 / effectiveScale}
                fill="rgba(180, 125, 15, 0.95)"
              />
            </Group>
          ) : null}

          {printGuide === "editorial_12" ? (
            <Group listening={false}>
              {Array.from({ length: 12 }, (_, idx) => {
                const margin = 24;
                const gutter = 12;
                const usable = Math.max(120, project.width - margin * 2);
                const colW = (usable - gutter * 11) / 12;
                const x = margin + idx * (colW + gutter);
                return (
                  <Rect
                    key={`col-${idx}`}
                    x={x}
                    y={margin}
                    width={colW}
                    height={Math.max(40, project.height - margin * 2)}
                    fill="rgba(90, 162, 255, 0.08)"
                    stroke="rgba(90, 162, 255, 0.35)"
                    strokeWidth={1 / effectiveScale}
                  />
                );
              })}
            </Group>
          ) : null}

          {printGuide === "bleed_safe" ? (
            <Group listening={false}>
              <Rect
                x={24}
                y={24}
                width={Math.max(20, project.width - 48)}
                height={Math.max(20, project.height - 48)}
                stroke="rgba(75, 183, 138, 0.8)"
                strokeWidth={1.5 / effectiveScale}
                dash={[6 / effectiveScale, 4 / effectiveScale]}
              />
            </Group>
          ) : null}

          {printGuide === "trifold" ? (
            <Group listening={false}>
              {[project.width * 0.33, project.width * 0.665].map((x, idx) => (
                <KonvaLine
                  key={`tri-${idx}`}
                  points={[x, 0, x, project.height]}
                  stroke="rgba(229, 181, 103, 0.85)"
                  strokeWidth={1.5 / effectiveScale}
                  dash={[8 / effectiveScale, 5 / effectiveScale]}
                />
              ))}
            </Group>
          ) : null}

          {printGuide === "book_spine" ? (
            <Group listening={false}>
              {(() => {
                const spineMm = bookPages * paperCaliperMm;
                const spinePx = Math.max(12, Math.min(project.width * 0.35, spineMm * (300 / 25.4)));
                const leftX = (project.width - spinePx) / 2;
                const rightX = (project.width + spinePx) / 2;
                return (
                  <>
                    <Rect
                      x={leftX}
                      y={0}
                      width={spinePx}
                      height={project.height}
                      fill="rgba(229, 181, 103, 0.08)"
                    />
                    <KonvaLine
                      points={[leftX, 0, leftX, project.height]}
                      stroke="rgba(229, 181, 103, 0.9)"
                      strokeWidth={1.5 / effectiveScale}
                      dash={[6 / effectiveScale, 4 / effectiveScale]}
                    />
                    <KonvaLine
                      points={[rightX, 0, rightX, project.height]}
                      stroke="rgba(229, 181, 103, 0.9)"
                      strokeWidth={1.5 / effectiveScale}
                      dash={[6 / effectiveScale, 4 / effectiveScale]}
                    />
                  </>
                );
              })()}
            </Group>
          ) : null}

          {guides.map((guide) =>
            guide.orientation === "h" ? (
              <KonvaLine
                key={guide.id}
                x={0}
                y={guide.position}
                points={[0, 0, project.width, 0]}
                stroke="#38bdf8"
                strokeWidth={1 / effectiveScale}
                hitStrokeWidth={Math.max(8, 10 / effectiveScale)}
                draggable={!interactionLocked}
                dragBoundFunc={(pos) => ({ x: originX, y: pos.y })}
                onDragEnd={(e) => {
                  const y = e.target.y();
                  if (y < -12 || y > project.height + 12) {
                    onRemoveGuide?.(guide.id);
                  } else {
                    onMoveGuide?.(guide.id, y);
                  }
                }}
                onDblClick={() => onRemoveGuide?.(guide.id)}
                onDblTap={() => onRemoveGuide?.(guide.id)}
              />
            ) : (
              <KonvaLine
                key={guide.id}
                x={guide.position}
                y={0}
                points={[0, 0, 0, project.height]}
                stroke="#38bdf8"
                strokeWidth={1 / effectiveScale}
                hitStrokeWidth={Math.max(8, 10 / effectiveScale)}
                draggable={!interactionLocked}
                dragBoundFunc={(pos) => ({ x: pos.x, y: originY })}
                onDragEnd={(e) => {
                  const x = e.target.x();
                  if (x < -12 || x > project.width + 12) {
                    onRemoveGuide?.(guide.id);
                  } else {
                    onMoveGuide?.(guide.id, x);
                  }
                }}
                onDblClick={() => onRemoveGuide?.(guide.id)}
                onDblTap={() => onRemoveGuide?.(guide.id)}
              />
            )
          )}
        </Layer>
      </Stage>

      {toolMode === "brush_grab" || paintMode !== "off" ? (
        <div
          ref={brushCursorRef}
          aria-hidden="true"
          className="pointer-events-none absolute z-20 rounded-full border border-white opacity-0 shadow-(--shadow-focus-ring)"
          style={{
            width: Math.max(
              6,
              Math.round((paintMode !== "off" ? brushSize : grabBrushSize) * effectiveScale)
            ),
            height: Math.max(
              6,
              Math.round((paintMode !== "off" ? brushSize : grabBrushSize) * effectiveScale)
            ),
            transform: "translate(-50%, -50%)",
          }}
        >
          <span className="absolute left-1/2 top-full mt-1 -translate-x-1/2 whitespace-nowrap rounded bg-(--bg-overlay) px-1 py-0.5 font-mono text-xs leading-none text-(--text-primary) shadow-(--shadow-e2)">
            {paintMode !== "off" ? brushSize : grabBrushSize} px
          </span>
        </div>
      ) : null}

      {toolMode === "brush_grab" && !selectionMaskUrl ? (
        <div className="absolute bottom-10 left-3 z-30 flex flex-wrap items-center gap-2 rounded-lg border border-(--border-subtle) bg-(--bg-overlay) px-2.5 py-1.5 text-xs text-(--text-primary) shadow-(--shadow-e2)">
          <span className="font-medium">Brush</span>
          <input
            type="range"
            min={6}
            max={160}
            step={2}
            value={grabBrushSize}
            onChange={(event) => setGrabBrushSize(Number(event.target.value))}
            className="w-28 accent-(--accent)"
            aria-label="Brush Grab size in pixels"
          />
          <span className="w-12 text-right font-mono text-xs tabular-nums text-(--text-secondary)">
            {grabBrushSize} px
          </span>
        </div>
      ) : null}

      {selectionMaskUrl ? (
        <div
          ref={selectionBar.barRef}
          style={floatingBarStyle(selectionBar.pos, "min(600px, calc(100% - 16px))")}
          className={`absolute z-30 rounded-xl border border-(--accent-border)/50 bg-(--bg-overlay) px-3 py-2 text-xs text-(--text-primary) shadow-(--shadow-e3) ${
            selectionBar.docked ? "bottom-11 left-2 right-2 mx-auto max-w-150" : ""
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <DragHandle {...selectionBar.dragHandleProps} label="selection toolbar" />            <span className="font-medium">{selectionLabel || "Object"}</span>
            <span className="text-(--text-secondary)">
              {Math.round(Math.max(0, Math.min(1, selectionConfidence)) * 100)}% match
            </span>
                          <span className="hidden text-(--text-secondary) lg:inline">
                · Is this the object you want?
              </span>
            <div className="ml-auto flex items-center gap-1.5">
              <span className="text-(--text-secondary)">Colour</span>
              {["#22c55e", "#38bdf8", "#f59e0b", "#e879f9"].map((colour) => (
                <button
                  key={colour}
                  type="button"
                  aria-label={`Selection colour ${colour}`}
                  aria-pressed={selectionColor === colour}
                  onClick={() => setSelectionColor(colour)}
                  className={`h-5 w-5 rounded-full border-2 transition-transform hover:scale-110 ${
                    selectionColor === colour
                      ? "border-white"
                      : "border-(--border-subtle)"
                  }`}
                  style={{ backgroundColor: colour }}
                />
              ))}
            </div>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={paintMode === "add"}
              onClick={() => setPaintMode(paintMode === "add" ? "off" : "add")}
              className={`min-h-7 rounded-md border px-2 text-xs font-medium ${
                paintMode === "add"
                  ? "border-(--accent-border) bg-(--accent) text-white"
                  : "border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary)"
              }`}
            >
              Add
            </button>
            <button
              type="button"
              aria-pressed={paintMode === "remove"}
              onClick={() => setPaintMode(paintMode === "remove" ? "off" : "remove")}
              className={`min-h-7 rounded-md border px-2 text-xs font-medium ${
                paintMode === "remove"
                  ? "border-(--accent-border) bg-(--accent) text-white"
                  : "border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary)"
              }`}
            >
              Remove
            </button>
            <label className="flex items-center gap-1.5 text-xs text-(--text-secondary)">
              Brush
              <span className="font-mono text-xs tabular-nums text-(--text-primary)">
                {brushSize}px
              </span>
              <input
                type="range"
                min={6}
                max={140}
                step={2}
                value={brushSize}
                onChange={(event) => setBrushSize(Number(event.target.value))}
                className="w-20 accent-(--accent)"
                aria-label="Brush size in pixels"
              />
            </label>
            <span className="min-w-0 flex-1 truncate text-xs text-(--text-secondary)">
              {paintMode === "off"
                ? "Paint over the image to refine the area"
                : paintMode === "add"
                  ? "Paint to include more pixels"
                  : "Paint to cut pixels away"}
            </span>
            <button
              type="button"
              onClick={() => onCancelSelection?.()}
              className="min-h-7 rounded-md border border-(--border-subtle) bg-(--bg-elevated) px-2.5 text-xs font-medium text-(--text-secondary) hover:text-(--text-primary)"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onCommitSelection?.()}
              className="min-h-7 rounded-md bg-(--accent) px-3 text-xs font-medium text-white hover:bg-(--accent-hover)"
            >
              Grab object
            </button>
          </div>
        </div>
      ) : null}

      {selectionBusy ? (
        <div
          role="status"
          className="pointer-events-none absolute bottom-11 left-2 right-2 z-30 mx-auto w-max max-w-150 rounded-full border border-(--accent-border)/50 bg-(--bg-overlay) px-3 py-1 text-center text-xs text-(--text-secondary) shadow-(--shadow-e2)"
        >
          Finding the object area…
        </div>
      ) : null}

      {guidePreview?.orientation === "h" ? (
        <div
          className="pointer-events-none absolute left-0 z-20 w-full h-px bg-[#38bdf8]/70"
          style={{ top: `${guidePreview.screen}px` }}
        />
      ) : null}
      {guidePreview?.orientation === "v" ? (
        <div
          className="pointer-events-none absolute top-0 z-20 h-full w-px bg-[#38bdf8]/70"
          style={{ left: `${guidePreview.screen}px` }}
        />
      ) : null}

      {editingTextLayer ? (
        <textarea
          ref={textareaRef}
          autoFocus
          value={inlineTextDraft}
          onChange={(e) => {
            editingJustOpenedRef.current = false;
            setDraft(e.target.value);
          }}
          onBlur={commitInlineText}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              // Escape cancels the edit: mark it so the blur that follows unmounting
              // this textarea does not commit the draft.
              inlineTextCancelRef.current = true;
              onStartEditText(null);
            } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              commitInlineText();
            }
          }}
          aria-label="Edit layer text"
          style={{
            position: "absolute",
            left: `${originX + editingTextLayer.x * effectiveScale}px`,
            top: `${originY + editingTextLayer.y * effectiveScale}px`,
            width: `${Math.max(120, editingTextLayer.width * effectiveScale)}px`,
            minHeight: `${Math.max(36, editingTextLayer.height * effectiveScale)}px`,
            fontSize: `${editingTextLayer.fontSize * effectiveScale}px`,
            fontFamily: editingTextLayer.fontFamily,
            fontWeight: editingTextLayer.fontWeight,
            fontStyle: editingTextLayer.fontStyle,
            lineHeight: editingTextLayer.lineHeight,
            letterSpacing: `${editingTextLayer.letterSpacing * effectiveScale}px`,
            color: editingTextLayer.fill ?? "transparent",
            textAlign: editingTextLayer.align,
            transform: `rotate(${editingTextLayer.rotation}deg)`,
            transformOrigin: "top left",
          }}
          className="z-30 resize-none rounded border border-(--accent-border) bg-(--bg-overlay) p-0.5"
        />
      ) : null}

        </div>
      </div>
    </div>
  );
}
