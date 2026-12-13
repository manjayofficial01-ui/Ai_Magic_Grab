import type { ObjectLayer, ProjectDocument, TextLayer } from "@/types/project";

export type PreflightSeverity = "pass" | "warn" | "fail";

export interface PreflightIssue {
  id: string;
  check: "Effective DPI" | "Safe Zone" | "Text Contrast";
  severity: "warn" | "fail";
  layerId: string;
  layerName: string;
  message: string;
  fixLabel: string;
  fixAction:
    | { type: "reset_scale"; layerId: string }
    | { type: "nudge_safe"; layerId: string; x: number; y: number }
    | { type: "swap_ink"; layerId: string; fill: string };
}

export interface PreflightReport {
  status: PreflightSeverity;
  issues: PreflightIssue[];
  checkedAtMs: number;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  const num = Number.parseInt(clean.length === 3 ? clean.replace(/(.)/g, "$1$1") : clean, 16);
  if (Number.isNaN(num)) return [17, 24, 39];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexToRgb(hexA));
  const l2 = relativeLuminance(hexToRgb(hexB));
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Fast client-side Pre-Flight Traffic Light audit (< 150ms):
 * 1) Effective DPI audit on upscaled object cutouts
 * 2) Safe-zone margin check (24 px / ~3 mm)
 * 3) WCAG 2.2 AA contrast check on text layers
 */
export function runPreflightAudit(project: ProjectDocument, safeMarginPx = 24): PreflightReport {
  const t0 = typeof performance !== "undefined" ? performance.now() : 0;
  const issues: PreflightIssue[] = [];

  for (const obj of project.objects) {
    if (!obj.visible) continue;
    const maxScale = Math.max(Math.abs(obj.scaleX), Math.abs(obj.scaleY));
    if (maxScale > 1.25) {
      const effectiveDpi = Math.round(300 / maxScale);
      issues.push({
        id: `dpi-${obj.id}`,
        check: "Effective DPI",
        severity: effectiveDpi < 150 ? "fail" : "warn",
        layerId: obj.id,
        layerName: obj.name,
        message: `${obj.name} is scaled ${maxScale.toFixed(1)}× (≈${effectiveDpi} DPI estimated from a 300 DPI baseline).`,
        fixLabel: "Reset 1:1",
        fixAction: { type: "reset_scale", layerId: obj.id },
      });
    }

    const w = obj.width * obj.scaleX;
    const h = obj.height * obj.scaleY;
    checkSafeZone(obj, obj.x, obj.y, w, h, project.width, project.height, safeMarginPx, issues);
  }

  for (const txt of project.texts) {
    if (!txt.visible) continue;
    checkSafeZone(txt, txt.x, txt.y, txt.width, txt.height, project.width, project.height, safeMarginPx, issues);

    // Fill: None paints nothing, so there is no ink to score for contrast.
    if (!txt.fill) continue;

    // Check against light paper (#F8FAFC) and dark canvas (#1C1D22) baseline
    const ratioLight = contrastRatio(txt.fill, "#F8FAFC");
    const ratioDark = contrastRatio(txt.fill, "#1C1D22");
    const bestRatio = Math.max(ratioLight, ratioDark);
    const minRequired = txt.fontSize >= 24 ? 3.0 : 4.5;
    if (bestRatio < minRequired) {
      issues.push({
        id: `wcag-${txt.id}`,
        check: "Text Contrast",
        severity: "warn",
        layerId: txt.id,
        layerName: txt.name || txt.text.slice(0, 18),
        message: `"${txt.text.slice(0, 18)}" (${txt.fill}) has low contrast (${bestRatio.toFixed(1)}:1 < ${minRequired}:1).`,
        fixLabel: "Use #111827",
        fixAction: { type: "swap_ink", layerId: txt.id, fill: "#111827" },
      });
    }
  }

  const hasFail = issues.some((i) => i.severity === "fail");
  const status: PreflightSeverity = hasFail ? "fail" : issues.length > 0 ? "warn" : "pass";
  const elapsed = typeof performance !== "undefined" ? Math.max(1, Math.round(performance.now() - t0)) : 1;

  return { status, issues, checkedAtMs: elapsed };
}

function checkSafeZone(
  layer: ObjectLayer | TextLayer,
  x: number,
  y: number,
  w: number,
  h: number,
  canvasW: number,
  canvasH: number,
  margin: number,
  issues: PreflightIssue[]
) {
  if (canvasW <= margin * 3 || canvasH <= margin * 3) return;
  const crossesLeft = x > 0 && x < margin;
  const crossesTop = y > 0 && y < margin;
  const crossesRight = x + w < canvasW && x + w > canvasW - margin;
  const crossesBottom = y + h < canvasH && y + h > canvasH - margin;
  if (crossesLeft || crossesTop || crossesRight || crossesBottom) {
    const safeX = Math.max(margin, Math.min(canvasW - margin - w, x));
    const safeY = Math.max(margin, Math.min(canvasH - margin - h, y));
    issues.push({
      id: `safe-${layer.id}`,
      check: "Safe Zone",
      severity: "warn",
      layerId: layer.id,
      layerName: layer.name,
      message: `${layer.name} sits inside the ${margin}px print safe-zone margin.`,
      fixLabel: "Nudge inside",
      fixAction: { type: "nudge_safe", layerId: layer.id, x: Math.round(safeX), y: Math.round(safeY) },
    });
  }
}
