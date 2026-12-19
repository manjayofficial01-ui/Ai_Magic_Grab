import type { InpaintMode } from "@/types/project";

export interface InpaintEngineStatus {
  available: boolean;
  loaded?: boolean;
  detail: string;
}

export type InpaintEngineMap = Partial<Record<InpaintMode, InpaintEngineStatus>>;

/** Best first. The order is the recommendation a new user reads. */
export const INPAINT_ENGINES: ReadonlyArray<{ id: InpaintMode; label: string }> = [
  { id: "auto", label: "Auto — route by scene (recommended)" },
  { id: "lama", label: "LaMa (AI, on-device)" },
  { id: "flux_erase", label: "FLUX Erase (generative, cloud)" },
  { id: "flux_fill", label: "FLUX.1 Fill (prompted, cloud)" },
  { id: "telea", label: "OpenCV Telea (instant fallback)" },
];

export const isInpaintMode = (value: unknown): value is InpaintMode =>
  INPAINT_ENGINES.some((engine) => engine.id === value);

/**
 * One sentence under the engine selector: what the engine does, and what is
 * missing when it cannot run. The status comes from the backend health endpoint.
 * `dilationRadius` only matters to LaMa: with no margin, the removed object's
 * own edge pixels are the picture it is asked to continue.
 */
export function describeInpaintEngine(
  mode: InpaintMode,
  engines: InpaintEngineMap,
  dilationRadius?: number,
): string {
  const status = engines[mode];
  switch (mode) {
    case "auto":
      return "The backend inspects the pixels around the gap first: tiny defects get the instant OpenCV fill, plain areas get LaMa, repeated textures and architecture get the strongest local pass, and complex scenes use a cloud engine when a key is configured. You keep the same control as a manual pick — ranked alternatives land in the background strip either way.";
    case "lama": {
      if (status && !status.available) return `${status.detail} Grabs still work, with the OpenCV Telea fill.`;
      const margin = dilationRadius === 0 ? " At 0 px the object's edge pixels border the gap, so the fill can take their colour; 4 px or more fills cleaner." : "";
      return `Rebuilds the background's structure and texture on this device. Only the gap changes.${margin}`;
    }
    case "flux_erase":
      if (status && !status.available) return `${status.detail} Add it to the backend .env to use this engine.`;
      return "A generative model that rebuilds the scene behind the gap. Needs internet; billed per megapixel.";
    case "flux_fill":
      if (status && !status.available) return `${status.detail} Add it to the backend .env to use this engine.`;
      return "A generative fill guided by a prompt. Needs internet; best for large or complex gaps.";
    case "telea":
      return "The legacy fill. It drags edge colours into the gap, so textured backgrounds smear. Switch to LaMa and re-inpaint for a clean plate.";
  }
}
