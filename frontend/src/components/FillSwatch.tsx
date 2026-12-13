"use client";

import type { CSSProperties } from "react";

/**
 * Colour swatch that opens the native picker, with the standard design-app
 * "None" treatment: a red diagonal over a checkerboard.
 *
 * Both inspectors need the same swatch, and a bare <input type="color"> cannot
 * express None at all — Chromium renders it as a tiny inset chip that collapses
 * when the flex row is tight. Drawing the swatch ourselves and laying an
 * invisible input over it keeps the hit area and the visual identical in both
 * panels.
 */
export function FillSwatch({
  label,
  value,
  fallback = "#111827",
  className = "h-8 w-9",
  onChange,
}: {
  label: string;
  value: string | null;
  /** Colour the picker starts from when the fill is None. */
  fallback?: string;
  /** Size utilities; the swatch is always a rounded rectangle. */
  className?: string;
  onChange: (value: string) => void;
}) {
  const none = value === null;
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md border border-[var(--border-strong)] ${className}`}
    >
      <span
        aria-hidden="true"
        className="absolute inset-0 shadow-[inset_0_0_0_1px_rgb(15_23_42_/_0.14)]"
        style={
          {
            backgroundColor: none ? "var(--bg-panel)" : value,
            backgroundImage: none
              ? "repeating-conic-gradient(var(--checker-a) 0% 25%, var(--bg-panel) 0% 50%)"
              : undefined,
            backgroundSize: none ? "8px 8px" : undefined,
          } as CSSProperties
        }
      />
      {none ? (
        <svg viewBox="0 0 24 24" aria-hidden="true" className="relative h-full w-full text-[var(--danger)]">
          <line x1="2" y1="22" x2="22" y2="2" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      ) : null}
      <input
        type="color"
        value={value ?? fallback}
        onChange={(event) => onChange(event.target.value)}
        aria-label={`${label} swatch`}
        title="Pick a colour"
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      />
    </span>
  );
}
