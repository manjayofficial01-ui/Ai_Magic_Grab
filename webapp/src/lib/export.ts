/** Export helpers for the browser-only studio. */

export type ExportFormat = "png" | "jpeg" | "webp" | "svg" | "archive";

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Export failed."))),
      type,
      quality,
    );
  });
}

/** Export the flattened canvas as PNG / JPEG / WebP. */
export async function exportImage(
  canvas: HTMLCanvasElement,
  format: "png" | "jpeg" | "webp",
  name: string,
): Promise<void> {
  const mime = format === "png" ? "image/png" : format === "jpeg" ? "image/jpeg" : "image/webp";
  const blob = await canvasToBlob(canvas, mime, 0.92);
  downloadBlob(blob, `${name}.${format === "jpeg" ? "jpg" : format}`);
}

/** Export a layered SVG: raster background + cutouts, live selectable text. */
export function exportSvg(
  width: number,
  height: number,
  layers: {
    kind: string;
    dataUrl?: string;
    text?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    fontSize?: number;
    fontFamily?: string;
    fontWeight?: number;
    fill?: string | null;
    visible: boolean;
    opacity: number;
  }[],
  name: string,
): void {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<desc>Ai Magic Grab Web export. Raster cutouts are embedded as PNG; text is live SVG text.</desc>`,
  ];
  for (const l of layers) {
    if (!l.visible) continue;
    const opacity = `opacity="${l.opacity}"`;
    if ((l.kind === "background" || l.kind === "object") && l.dataUrl) {
      parts.push(
        `<image href="${esc(l.dataUrl)}" x="${l.kind === "background" ? 0 : (l.x ?? 0)}" y="${l.kind === "background" ? 0 : (l.y ?? 0)}" width="${l.kind === "background" ? width : (l.width ?? 0)}" height="${l.kind === "background" ? height : (l.height ?? 0)}" ${opacity}/>`,
      );
    } else if (l.kind === "text" && l.text && l.fill) {
      parts.push(
        `<text x="${l.x ?? 0}" y="${(l.y ?? 0) + (l.fontSize ?? 24)}" font-family="${esc(l.fontFamily ?? "sans-serif")}" font-size="${l.fontSize ?? 24}" font-weight="${l.fontWeight ?? 600}" fill="${esc(l.fill)}" ${opacity}>${esc(l.text)}</text>`,
      );
    }
  }
  parts.push("</svg>");
  downloadBlob(new Blob([parts.join("\n")], { type: "image/svg+xml" }), `${name}.svg`);
}

/** Export a portable project archive (JSON). */
export function exportArchive(project: unknown, name: string): void {
  downloadBlob(
    new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }),
    `${name}.amgw.json`,
  );
}

/** Read a project archive back in. */
export function readArchive(file: File): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        resolve(JSON.parse(String(reader.result)));
      } catch {
        reject(new Error("This file is not a valid Ai Magic Grab Web archive."));
      }
    };
    reader.onerror = () => reject(new Error("Could not read the archive."));
    reader.readAsText(file);
  });
}
