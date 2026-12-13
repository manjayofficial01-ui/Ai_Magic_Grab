import { useEffect, useRef, useState } from "react";
import type { BackgroundLayer, Box, Point, ShapeLayer } from "../types";
import { useEditor } from "../store/useEditor";

export function CanvasStage() {
  const project = useEditor((s) => s.project);
  const tool = useEditor((s) => s.tool);
  const zoom = useEditor((s) => s.zoom);
  const compare = useEditor((s) => s.compare);
  const selectedId = useEditor((s) => s.selectedId);
  const brushPoints = useEditor((s) => s.brushPoints);
  const brushSize = useEditor((s) => s.brushSize);
  const grabAt = useEditor((s) => s.grabAt);
  const grabInBox = useEditor((s) => s.grabInBox);
  const eraseAt = useEditor((s) => s.eraseAt);
  const addTextAt = useEditor((s) => s.addTextAt);
  const addShapeAt = useEditor((s) => s.addShapeAt);
  const addBrushPoint = useEditor((s) => s.addBrushPoint);
  const addIncludePoint = useEditor((s) => s.addIncludePoint);
  const select = useEditor((s) => s.select);
  const updateLayer = useEditor((s) => s.updateLayer);
  const shapeType = useEditor((s) => s.shapeType);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [drag, setDrag] = useState<{ start: Point; current: Point } | null>(null);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  // Render the layer stack.
  useEffect(() => {
    if (!project || !canvasRef.current) return;
    const canvas = canvasRef.current;
    canvas.width = project.width;
    canvas.height = project.height;
    const ctx = canvas.getContext("2d")!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const layers = compare
      ? [project.layers[0] as BackgroundLayer].map((l) => ({ ...l, dataUrl: l.originalUrl }))
      : project.layers;

    for (const layer of layers) {
      if (!layer.visible) continue;
      ctx.globalAlpha = layer.opacity;
      if (layer.kind === "background" || layer.kind === "object") {
        const img = new Image();
        img.src = layer.dataUrl;
        // Data URLs are decoded synchronously enough for repaint after first load.
        if (img.complete && img.naturalWidth) {
          ctx.drawImage(img, layer.kind === "background" ? 0 : (layer as { x: number }).x,
            layer.kind === "background" ? 0 : (layer as { y: number }).y,
            layer.kind === "background" ? project.width : (layer as { width: number }).width,
            layer.kind === "background" ? project.height : (layer as { height: number }).height);
        } else {
          img.onload = () => {
            ctx.drawImage(img, layer.kind === "background" ? 0 : (layer as { x: number }).x,
              layer.kind === "background" ? 0 : (layer as { y: number }).y,
              layer.kind === "background" ? project.width : (layer as { width: number }).width,
              layer.kind === "background" ? project.height : (layer as { height: number }).height);
          };
        }
      } else if (layer.kind === "text") {
        ctx.font = `${layer.fontWeight} ${layer.fontSize}px ${layer.fontFamily}`;
        ctx.fillStyle = layer.fill;
        ctx.textBaseline = "top";
        ctx.fillText(layer.text, layer.x, layer.y);
        if (selectedId === layer.id) {
          ctx.strokeStyle = "#4f46e5";
          ctx.lineWidth = 1.5 / zoom;
          ctx.strokeRect(layer.x, layer.y, layer.width, layer.height);
        }
      } else if (layer.kind === "shape") {
        const s = layer as ShapeLayer;
        ctx.fillStyle = s.fill;
        ctx.strokeStyle = s.stroke;
        ctx.lineWidth = s.strokeWidth;
        ctx.beginPath();
        if (s.shape === "rectangle") ctx.rect(s.x, s.y, s.width, s.height);
        else if (s.shape === "ellipse") ctx.ellipse(s.x + s.width / 2, s.y + s.height / 2, s.width / 2, s.height / 2, 0, 0, Math.PI * 2);
        else if (s.shape === "triangle") { ctx.moveTo(s.x + s.width / 2, s.y); ctx.lineTo(s.x + s.width, s.y + s.height); ctx.lineTo(s.x, s.y + s.height); ctx.closePath(); }
        else if (s.shape === "line") { ctx.moveTo(s.x, s.y); ctx.lineTo(s.x + s.width, s.y + s.height); }
        else {
          const cx = s.x + s.width / 2, cy = s.y + s.height / 2;
          for (let i = 0; i < 10; i++) {
            const r = i % 2 ? 0.22 : 0.5;
            const a = (Math.PI / 5) * i - Math.PI / 2;
            const px = cx + Math.cos(a) * s.width * r;
            const py = cy + Math.sin(a) * s.height * r;
            i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
          }
          ctx.closePath();
        }
        if (s.shape !== "line") ctx.fill();
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // Brush strokes preview.
    if (brushPoints.length) {
      ctx.strokeStyle = "rgba(79,70,229,.75)";
      ctx.lineWidth = brushSize;
      ctx.lineCap = "round";
      ctx.beginPath();
      brushPoints.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.stroke();
    }
    // Box selection preview.
    if (drag) {
      ctx.strokeStyle = "#4f46e5";
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.5 / zoom;
      ctx.strokeRect(drag.start.x, drag.start.y, drag.current.x - drag.start.x, drag.current.y - drag.start.y);
      ctx.setLineDash([]);
    }
  }, [project, zoom, compare, selectedId, drag, brushPoints, brushSize]);

  if (!project) return null;

  const toLocal = (e: React.MouseEvent<HTMLCanvasElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * project.width,
      y: ((e.clientY - rect.top) / rect.height) * project.height,
    };
  };

  const hitTest = (p: Point): string | null => {
    for (let i = project.layers.length - 1; i >= 0; i--) {
      const l = project.layers[i];
      if (l.kind === "background" || !l.visible) continue;
      const box = l as { x: number; y: number; width: number; height: number };
      if (p.x >= box.x && p.x <= box.x + box.width && p.y >= box.y && p.y <= box.y + box.height) return l.id;
    }
    return null;
  };

  const onDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const p = toLocal(e);
    if (tool === "select") {
      const hit = hitTest(p);
      select(hit);
      const target = project.layers.find((l) => l.id === hit);
      if (target?.kind === "text" && e.detail === 2) setEditing(hit);
      if (hit) {
        // Simple drag-to-move for object/text/shape layers.
        const layer = project.layers.find((l) => l.id === hit)! as { x: number; y: number };
        const start = { x: p.x - layer.x, y: p.y - layer.y };
        const move = (ev: MouseEvent) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const cur = {
            x: ((ev.clientX - rect.left) / rect.width) * project.width,
            y: ((ev.clientY - rect.top) / rect.height) * project.height,
          };
          updateLayer(hit, { x: cur.x - start.x, y: cur.y - start.y });
        };
        const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
        window.addEventListener("mousemove", move);
        window.addEventListener("mouseup", up);
      }
    } else if (tool === "grab-object" || tool === "erase") {
      void (tool === "erase" ? eraseAt(p) : grabAt(p));
    } else if (tool === "box-grab") {
      setDrag({ start: p, current: p });
    } else if (tool === "brush-grab") {
      addBrushPoint(p);
    } else if (tool === "grab-text") {
      void useEditor.getState().detectAllText();
    } else if (tool === "add-text") {
      addTextAt(p);
    } else if (tool === "shape") {
      addShapeAt(shapeType, p);
    } else if (tool === "pan" && e.shiftKey) {
      addIncludePoint(p);
    }
  };

  const onMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const p = toLocal(e);
    setCursor(p);
    if (drag) setDrag({ ...drag, current: p });
    if (tool === "brush-grab" && e.buttons === 1) addBrushPoint(p, e.altKey);
  };

  const onUp = () => {
    if (drag) {
      const box: Box = {
        x: Math.min(drag.start.x, drag.current.x),
        y: Math.min(drag.start.y, drag.current.y),
        width: Math.abs(drag.current.x - drag.start.x),
        height: Math.abs(drag.current.y - drag.start.y),
      };
      if (box.width > 4 && box.height > 4) void grabInBox(box);
      setDrag(null);
    }
  };

  return (
    <div className="canvas-wrap">
      <div className="canvas-frame" style={{ width: project.width * zoom, height: project.height * zoom }}>
        <canvas
          ref={canvasRef}
          style={{ width: project.width * zoom, height: project.height * zoom, cursor: tool === "select" ? "default" : "crosshair" }}
          onMouseDown={onDown}
          onMouseMove={onMove}
          onMouseUp={onUp}
          onMouseLeave={() => setCursor(null)}
        />
        {editing && (() => {
          const layer = project.layers.find((l) => l.id === editing);
          if (!layer || layer.kind !== "text") return null;
          return (
            <input
              autoFocus
              value={layer.text}
              onChange={(e) => updateLayer(editing, { text: e.target.value })}
              onBlur={() => setEditing(null)}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") setEditing(null); }}
              style={{
                position: "absolute", left: layer.x * zoom, top: layer.y * zoom,
                width: Math.max(120, layer.width * zoom), fontSize: layer.fontSize * zoom,
                fontFamily: layer.fontFamily, color: layer.fill, border: "1px solid #4f46e5",
                background: "#fff", padding: 0,
              }}
            />
          );
        })()}
      </div>
      {cursor && tool !== "select" && (
        <div style={{ position: "fixed", bottom: 40, left: 12, fontSize: 11, color: "var(--muted)", background: "rgba(255,255,255,.9)", padding: "3px 8px", borderRadius: 6 }}>
          x {Math.round(cursor.x)} · y {Math.round(cursor.y)}
        </div>
      )}
    </div>
  );
}
