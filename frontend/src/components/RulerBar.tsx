"use client";

import { useEffect, useRef, useState } from "react";

interface RulerBarProps {
  /** "horizontal" measures the x axis (top edge); "vertical" measures y (left edge). */
  orientation: "horizontal" | "vertical";
  /** Screen length of the ruler along the measured axis, in px. */
  length: number;
  /** Screen offset (within this ruler) where image coordinate 0 sits. */
  origin: number;
  /** Combined fit × zoom scale factor (screen px per image px). */
  scale: number;
  /** Image size along the measured axis (canvas width or height). */
  imageSize: number;
  /** Begin dragging a guide out of this ruler (client coordinates). */
  onGuideDragStart: (clientX: number, clientY: number) => void;
  disabled?: boolean;
  /** Colour scheme, so the canvas-painted ruler repaints on a theme change. */
  theme?: "dark" | "light" | "canva";
}

const THICKNESS = 22;
const MIN_MAJOR_SPACING_PX = 56;
const MIN_MINOR_SPACING_PX = 7;

function nextStep(step: number): number {
  // 1 → 2 → 5 → 10 → 20 → 50 → 100 …
  if (step === 1) return 2;
  if (step === 2) return 5;
  return step * 2;
}

function formatLabel(value: number, step: number): string {
  if (step >= 1) return String(Math.round(value));
  const decimals = Math.min(3, Math.max(1, Math.ceil(-Math.log10(step))));
  return value.toFixed(decimals);
}

/**
 * A Photoshop-style ruler bar rendered on a canvas. Supports dragging a
 * guide out of the ruler onto the canvas.
 */
export function RulerBar({
  orientation,
  length,
  origin,
  scale,
  imageSize,
  onGuideDragStart,
  disabled = false,
  theme = "dark",
}: RulerBarProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoverPos, setHoverPos] = useState<number | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const cross = THICKNESS;

    canvas.width = Math.max(1, Math.round((orientation === "horizontal" ? length : cross) * dpr));
    canvas.height = Math.max(1, Math.round((orientation === "horizontal" ? cross : length) * dpr));
    canvas.style.width = `${orientation === "horizontal" ? length : cross}px`;
    canvas.style.height = `${orientation === "horizontal" ? cross : length}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Tokens come from CSS, so the canvas follows the active theme.
    const styles = getComputedStyle(document.documentElement);
    const isDark = theme === "dark";

    // Panel background.
    ctx.fillStyle = styles.getPropertyValue("--bg-panel").trim() || "#1b1c22";
    if (orientation === "horizontal") ctx.fillRect(0, 0, length, cross);
    else ctx.fillRect(0, 0, cross, length);

    // Highlight the document's on-screen extent (like Photoshop's shaded band).
    const docStart = origin;
    const docEnd = origin + imageSize * scale;
    ctx.fillStyle = isDark ? "rgba(255, 255, 255, 0.055)" : "rgba(15, 20, 30, 0.05)";
    if (orientation === "horizontal") {
      ctx.fillRect(Math.max(0, docStart), 0, Math.min(length, docEnd) - Math.max(0, docStart), cross);
    } else {
      ctx.fillRect(0, Math.max(0, docStart), cross, Math.min(length, docEnd) - Math.max(0, docStart));
    }

    // Choose a tick step whose on-screen spacing stays readable at any zoom.
    let step = 1;
    while (step * scale < MIN_MAJOR_SPACING_PX) step = nextStep(step);
    const minorStep = step / 5;
    const showMinor = minorStep * scale >= MIN_MINOR_SPACING_PX;
    const minorCount = 5;

    const from = Math.max(0, Math.floor((0 - origin) / scale / minorStep) * minorStep);
    const to = Math.min(imageSize, (length - origin) / scale);

    const ink = styles.getPropertyValue("--text-muted").trim() || "rgb(148, 163, 184)";
    ctx.strokeStyle = ink;
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = ink;
    ctx.font = "9px Inter, system-ui, sans-serif";
    ctx.lineWidth = 1;

    if (orientation === "horizontal") {
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      if (showMinor) {
        ctx.beginPath();
        for (let pos = from; pos <= to; pos += minorStep) {
          const x = Math.round(origin + pos * scale) + 0.5;
          if (x < 0 || x > length) continue;
          ctx.moveTo(x, cross - 5);
          ctx.lineTo(x, cross - 1);
        }
        ctx.stroke();
      }
      ctx.beginPath();
      for (let pos = from; pos <= to; pos += minorStep) {
        const isMajor = Math.abs(pos / step - Math.round(pos / step)) < 1e-6;
        if (!isMajor) continue;
        const x = Math.round(origin + pos * scale) + 0.5;
        if (x < 0 || x > length) continue;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, cross);
        ctx.moveTo(x, cross - 9);
        ctx.lineTo(x, cross);
        ctx.fillText(formatLabel(pos, step), x + 1, 3);
      }
      ctx.stroke();
      // Border edge facing the canvas.
      ctx.globalAlpha = 0.3;
      ctx.strokeStyle = ink;
      ctx.beginPath();
      ctx.moveTo(0, cross - 0.5);
      ctx.lineTo(length, cross - 0.5);
      ctx.stroke();
    } else {
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      if (showMinor) {
        ctx.beginPath();
        for (let pos = from; pos <= to; pos += minorStep) {
          const y = Math.round(origin + pos * scale) + 0.5;
          if (y < 0 || y > length) continue;
          ctx.moveTo(cross - 5, y);
          ctx.lineTo(cross - 1, y);
        }
        ctx.stroke();
      }
      ctx.beginPath();
      for (let pos = from; pos <= to; pos += minorStep) {
        const isMajor = Math.abs(pos / step - Math.round(pos / step)) < 1e-6;
        if (!isMajor) continue;
        const y = Math.round(origin + pos * scale) + 0.5;
        if (y < 0 || y > length) continue;
        ctx.moveTo(0, y);
        ctx.lineTo(cross, y);
        ctx.moveTo(cross - 9, y);
        ctx.lineTo(cross, y);
        ctx.save();
        ctx.translate(4, y + 1);
        ctx.fillText(formatLabel(pos, step), 0, 0);
        ctx.restore();
      }
      ctx.stroke();
      ctx.globalAlpha = 0.3;
      ctx.strokeStyle = ink;
      ctx.beginPath();
      ctx.moveTo(cross - 0.5, 0);
      ctx.lineTo(cross - 0.5, length);
      ctx.stroke();
    }

    ctx.globalAlpha = 1;

    // Hover position marker.
    if (hoverPos !== null) {
      const screen = origin + hoverPos * scale;
      ctx.strokeStyle = "rgba(96, 205, 255, 0.9)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (orientation === "horizontal") {
        ctx.moveTo(Math.round(screen) + 0.5, 0);
        ctx.lineTo(Math.round(screen) + 0.5, cross);
      } else {
        ctx.moveTo(0, Math.round(screen) + 0.5);
        ctx.lineTo(cross, Math.round(screen) + 0.5);
      }
      ctx.stroke();
    }
  }, [orientation, length, origin, scale, imageSize, hoverPos, theme]);

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const pos =
      orientation === "horizontal" ? event.clientX - rect.left : event.clientY - rect.top;
    setHoverPos((pos - origin) / scale);
  };

  const cursor =
    orientation === "horizontal" ? "cursor-ns-resize" : "cursor-ew-resize";

  return (
    <div
      role="presentation"
      aria-hidden="true"
      className={`relative shrink-0 overflow-hidden border-[var(--border-subtle)] bg-[var(--bg-panel)] ${
        disabled ? "" : cursor
      } ${orientation === "horizontal" ? "border-b" : "border-r"}`}
      style={
        orientation === "horizontal"
          ? { height: THICKNESS, width: length }
          : { width: THICKNESS, height: length }
      }
      onPointerMove={disabled ? undefined : handlePointerMove}
      onPointerLeave={disabled ? undefined : () => setHoverPos(null)}
      onPointerDown={
        disabled
          ? undefined
          : (event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              onGuideDragStart(event.clientX, event.clientY);
            }
      }
    >
      <canvas ref={canvasRef} className="block" />
    </div>
  );
}
