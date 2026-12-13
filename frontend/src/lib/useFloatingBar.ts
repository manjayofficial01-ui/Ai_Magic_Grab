"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

export interface FloatingBarPosition {
  x: number;
  y: number;
}

interface DragState {
  pointerX: number;
  pointerY: number;
  left: number;
  top: number;
}

/**
 * Makes a bar that overlays a canvas draggable inside that canvas.
 *
 * The bar starts docked wherever its own CSS places it. Dragging the handle
 * switches it to `left` / `top` coordinates measured from the canvas corner, and
 * it is clamped so it can never be pushed out of the canvas. The bar docks again
 * whenever `resetKey` changes, so a new selection or layer starts from the
 * default place.
 */
export function useFloatingBar(hostRef: RefObject<HTMLElement | null>, resetKey: unknown) {
  const [pos, setPos] = useState<FloatingBarPosition | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const clamp = useCallback(
    (x: number, y: number) => {
      const host = hostRef.current;
      const bar = barRef.current;
      if (!host || !bar) return { x, y };
      return {
        x: Math.min(Math.max(0, x), Math.max(0, host.clientWidth - bar.offsetWidth)),
        y: Math.min(Math.max(0, y), Math.max(0, host.clientHeight - bar.offsetHeight)),
      };
    },
    [hostRef]
  );

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      const host = hostRef.current;
      const bar = barRef.current;
      if (!host || !bar) return;
      // The drag must not select text or start a scroll on touch screens.
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      const hostRect = host.getBoundingClientRect();
      const barRect = bar.getBoundingClientRect();
      dragRef.current = {
        pointerX: event.clientX,
        pointerY: event.clientY,
        left: pos?.x ?? barRect.left - hostRect.left + host.scrollLeft,
        top: pos?.y ?? barRect.top - hostRect.top + host.scrollTop,
      };
    },
    [hostRef, pos]
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      const drag = dragRef.current;
      if (!drag) return;
      setPos(clamp(drag.left + (event.clientX - drag.pointerX), drag.top + (event.clientY - drag.pointerY)));
    },
    [clamp]
  );

  const onPointerUp = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);

  useEffect(() => {
    setPos(null);
  }, [resetKey]);

  // A resized canvas keeps a moved bar inside the visible area.
  useEffect(() => {
    if (!pos) return;
    const keepInView = () => setPos((current) => (current ? clamp(current.x, current.y) : current));
    window.addEventListener("resize", keepInView);
    return () => window.removeEventListener("resize", keepInView);
  }, [pos, clamp]);

  const dragHandleProps = {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel: onPointerUp,
    onDoubleClick: () => setPos(null),
  };

  return { barRef, pos, setPos, docked: pos === null, dragHandleProps };
}

/** Class names for a bar that is docked at the top centre, or floating where it was dropped. */
export function floatingBarClass(pos: FloatingBarPosition | null, extra = ""): string {
  return pos ? `left-0 top-0 ${extra}` : `left-1/2 top-3 -translate-x-1/2 ${extra}`;
}

/** Inline position for a floating bar; nothing when it is docked. */
export function floatingBarStyle(pos: FloatingBarPosition | null, maxWidth = "calc(100% - 16px)") {
  return pos ? { left: pos.x, top: pos.y, width: "max-content", maxWidth } : undefined;
}
