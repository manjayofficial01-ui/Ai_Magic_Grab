export interface RectBounds {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A snap line to draw: vertical lines live at x = position, horizontal at y. */
export interface SnapGuideLine {
  orientation: "x" | "y";
  position: number;
  from: number;
  to: number;
}

/** A measured gap between two layers, drawn as a dimension label. */
export interface GapMeasure {
  orientation: "x" | "y";
  /** Perpendicular coordinate the label sits on. */
  cross: number;
  start: number;
  end: number;
  gap: number;
}

export interface SnapOutcome {
  x: number;
  y: number;
  lines: SnapGuideLine[];
  gaps: GapMeasure[];
}

/** Snap callbacks handed to draggable layer nodes by CanvasStage. */
export interface DragSnap {
  move: (id: string, x: number, y: number, width: number, height: number) => SnapOutcome;
  end: (id: string, x: number, y: number, width: number, height: number) => SnapOutcome;
}

const EPS = 0.5;

/**
 * Magnetic snapping for a dragged layer against its siblings, the canvas frame
 * and user guides — plus Canva-style equal-gap detection that reuses an existing
 * gap so the dragged layer lands flush with the same rhythm.
 */
export function computeSmartSnapping(
  dragging: RectBounds,
  siblings: RectBounds[],
  canvas: { width: number; height: number },
  guides: { orientation: "h" | "v"; position: number }[],
  threshold: number
): SnapOutcome {
  let snappedX = dragging.x;
  let snappedY = dragging.y;
  let bestX = threshold;
  let bestY = threshold;
  const lines: SnapGuideLine[] = [];
  const gaps: GapMeasure[] = [];

  const dragEdgesX = [dragging.x, dragging.x + dragging.width / 2, dragging.x + dragging.width];
  const dragEdgesY = [dragging.y, dragging.y + dragging.height / 2, dragging.y + dragging.height];

  // Candidate targets: canvas frame edges/centres plus any user guides.
  const targetsX = [0, canvas.width / 2, canvas.width, ...guides.filter((g) => g.orientation === "v").map((g) => g.position)];
  const targetsY = [0, canvas.height / 2, canvas.height, ...guides.filter((g) => g.orientation === "h").map((g) => g.position)];

  const considerX = (target: number, dragged: number) => {
    const diff = target - dragged;
    if (Math.abs(diff) <= bestX) {
      bestX = Math.abs(diff);
      snappedX = dragging.x + diff;
    }
  };
  const considerY = (target: number, dragged: number) => {
    const diff = target - dragged;
    if (Math.abs(diff) <= bestY) {
      bestY = Math.abs(diff);
      snappedY = dragging.y + diff;
    }
  };

  for (const target of targetsX) for (const edge of dragEdgesX) considerX(target, edge);
  for (const target of targetsY) for (const edge of dragEdgesY) considerY(target, edge);

  for (const sib of siblings) {
    const sibEdgesX = [sib.x, sib.x + sib.width / 2, sib.x + sib.width];
    const sibEdgesY = [sib.y, sib.y + sib.height / 2, sib.y + sib.height];
    for (const edge of sibEdgesX) for (const dragEdge of dragEdgesX) considerX(edge, dragEdge);
    for (const edge of sibEdgesY) for (const dragEdge of dragEdgesY) considerY(edge, dragEdge);
  }

  // --- Canva-style equal gaps ---------------------------------------------
  // Find an existing gap between two siblings and reuse it to place the dragged
  // layer immediately before or after that pair.
  const xSorted = [...siblings].sort((a, b) => a.x - b.x);
  for (let i = 0; i < xSorted.length - 1; i += 1) {
    const a = xSorted[i];
    const b = xSorted[i + 1];
    const gap = b.x - (a.x + a.width);
    if (gap < 4) continue;
    const after = b.x + b.width + gap;
    if (Math.abs(dragging.x - after) <= threshold) {
      snappedX = after;
      bestX = 0;
      gaps.push(makeGap("x", a.x + a.width, b.x, a.y + a.height / 2, gap));
      gaps.push(makeGap("x", b.x + b.width, after, b.y + b.height / 2, gap));
    }
    const before = a.x - gap - dragging.width;
    if (Math.abs(dragging.x - before) <= threshold) {
      snappedX = before;
      bestX = 0;
      gaps.push(makeGap("x", before + dragging.width, a.x, a.y + a.height / 2, gap));
      gaps.push(makeGap("x", a.x + a.width, b.x, a.y + a.height / 2, gap));
    }
  }

  const ySorted = [...siblings].sort((a, b) => a.y - b.y);
  for (let i = 0; i < ySorted.length - 1; i += 1) {
    const a = ySorted[i];
    const b = ySorted[i + 1];
    const gap = b.y - (a.y + a.height);
    if (gap < 4) continue;
    const after = b.y + b.height + gap;
    if (Math.abs(dragging.y - after) <= threshold) {
      snappedY = after;
      bestY = 0;
      gaps.push(makeGap("y", a.y + a.height, b.y, a.x + a.width / 2, gap));
      gaps.push(makeGap("y", b.y + b.height, after, b.x + b.width / 2, gap));
    }
    const before = a.y - gap - dragging.height;
    if (Math.abs(dragging.y - before) <= threshold) {
      snappedY = before;
      bestY = 0;
      gaps.push(makeGap("y", before + dragging.height, a.y, a.x + a.width / 2, gap));
      gaps.push(makeGap("y", a.y + a.height, b.y, a.x + a.width / 2, gap));
    }
  }

  // --- Visible guide lines -------------------------------------------------
  const left = snappedX;
  const center = snappedX + dragging.width / 2;
  const right = snappedX + dragging.width;
  const top = snappedY;
  const middle = snappedY + dragging.height / 2;
  const bottom = snappedY + dragging.height;

  const xEdgesNow = [left, center, right];
  const yEdgesNow = [top, middle, bottom];

  if (bestX <= threshold) {
    for (const x of xEdgesNow) {
      const matchesCanvas = [0, canvas.width / 2, canvas.width].some((edge) => Math.abs(edge - x) <= EPS);
      const matchingSibs = siblings.filter((sib) =>
        [sib.x, sib.x + sib.width / 2, sib.x + sib.width].some((edge) => Math.abs(edge - x) <= EPS)
      );
      if (matchesCanvas) {
        lines.push({ orientation: "x", position: x, from: -24, to: canvas.height + 24 });
      }
      if (matchingSibs.length > 0) {
        const from = Math.min(top, ...matchingSibs.map((s) => s.y)) - 16;
        const to = Math.max(bottom, ...matchingSibs.map((s) => s.y + s.height)) + 16;
        lines.push({ orientation: "x", position: x, from, to });
      }
    }
  }

  if (bestY <= threshold) {
    for (const y of yEdgesNow) {
      const matchesCanvas = [0, canvas.height / 2, canvas.height].some((edge) => Math.abs(edge - y) <= EPS);
      const matchingSibs = siblings.filter((sib) =>
        [sib.y, sib.y + sib.height / 2, sib.y + sib.height].some((edge) => Math.abs(edge - y) <= EPS)
      );
      if (matchesCanvas) {
        lines.push({ orientation: "y", position: y, from: -24, to: canvas.width + 24 });
      }
      if (matchingSibs.length > 0) {
        const from = Math.min(left, ...matchingSibs.map((s) => s.x)) - 16;
        const to = Math.max(right, ...matchingSibs.map((s) => s.x + s.width)) + 16;
        lines.push({ orientation: "y", position: y, from, to });
      }
    }
  }

  return {
    x: round1(snappedX),
    y: round1(snappedY),
    lines: dedupeLines(lines),
    gaps,
  };
}

function makeGap(orientation: "x" | "y", start: number, end: number, cross: number, gap: number): GapMeasure {
  return { orientation, start: round1(start), end: round1(end), cross: round1(cross), gap: Math.round(gap) };
}

function round1(value: number) {
  return Math.round(value * 10) / 10;
}

/** Collapse identical guide lines so the canvas draws one crisp stroke each. */
function dedupeLines(lines: SnapGuideLine[]): SnapGuideLine[] {
  const seen = new Set<string>();
  const out: SnapGuideLine[] = [];
  for (const line of lines) {
    const key = `${line.orientation}:${Math.round(line.position * 10)}:${Math.round(line.from)}:${Math.round(line.to)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out;
}
