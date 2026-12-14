"use client";

import { useCallback, useEffect, useState } from "react";

const FALLBACK_CLASS = "amg-fullscreen-fallback";

/**
 * Full-screen state and toggle for the whole application.
 *
 * Uses the browser Fullscreen API on the app root when the browser allows it.
 * When the request is rejected (no user gesture, an iframe without
 * allowfullscreen, an embedded web view) it falls back to a CSS full screen, so
 * the button always does something. Escape leaves full screen in both modes.
 */
export function useFullscreen(rootSelector = "[data-app-root]") {
  const [isFullscreen, setIsFullscreen] = useState(false);
  /** True while the CSS fallback is in use; the API path is tracked by the browser. */
  const [usingFallback, setUsingFallback] = useState(false);

  useEffect(() => {
    const sync = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const leaveFallback = useCallback(() => {
    document.querySelector(rootSelector)?.classList.remove(FALLBACK_CLASS);
    setUsingFallback(false);
    setIsFullscreen(false);
  }, [rootSelector]);

  const toggle = useCallback(() => {
    const root = document.querySelector<HTMLElement>(rootSelector);
    if (!root) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
      return;
    }
    if (usingFallback) {
      leaveFallback();
      return;
    }
    const request = root.requestFullscreen?.();
    const enterFallback = () => {
      root.classList.add(FALLBACK_CLASS);
      setUsingFallback(true);
      setIsFullscreen(true);
    };
    if (request) request.catch(enterFallback);
    else enterFallback();
  }, [leaveFallback, rootSelector, usingFallback]);

  // The browser handles Escape for its own full screen; the CSS fallback needs
  // the key handled here.
  useEffect(() => {
    if (!usingFallback) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") leaveFallback();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [leaveFallback, usingFallback]);

  return { isFullscreen, toggle };
}
