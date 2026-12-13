import type { FontCandidate } from "@/types/project";

export const CURATED_GOOGLE_FONTS = [
  "Inter",
  "Montserrat",
  "Poppins",
  "Space Grotesk",
  "DM Sans",
  "Roboto",
  "Open Sans",
  "Bebas Neue",
  "Oswald",
  "Syne",
  "Playfair Display",
  "Merriweather",
  "Lora",
  "JetBrains Mono",
];

const loadedFamilies = new Set<string>();
const pendingLoads = new Map<string, Promise<void>>();
// Families registered from an uploaded font file must not trigger a Google Fonts request.
const localFamilies = new Set<string>();

export function markFamilyAsLocal(family: string): void {
  localFamilies.add(family);
}

export function unmarkFamilyAsLocal(family: string): void {
  localFamilies.delete(family);
}

export function isLocalFontFamily(family: string): boolean {
  return localFamilies.has(family);
}

export function googleFontStylesheetUrl(family: string): string {
  const encoded = encodeURIComponent(family).replace(/%20/g, "+");
  return `https://fonts.googleapis.com/css2?family=${encoded}:ital,wght@0,400;0,500;0,600;0,700;0,800;1,400;1,700&display=swap`;
}

export async function ensureWebFontLoaded(
  family: string,
  weight = 400,
  style: "normal" | "italic" = "normal",
  explicitUrl?: string | null
): Promise<void> {
  if (typeof window === "undefined" || !family) return;
  const key = `${family}:${weight}:${style}`;
  if (loadedFamilies.has(key)) return;

  if (localFamilies.has(family)) {
    try {
      if (document.fonts && typeof document.fonts.load === "function") {
        await document.fonts.load(`${style} ${weight} 24px "${family}"`);
      }
    } catch {
      // The uploaded face stays registered; the browser falls back if it cannot load.
    }
    loadedFamilies.add(key);
    return;
  }

  const existing = pendingLoads.get(key);
  if (existing) return existing;

  const task = (async () => {
    try {
      const href = explicitUrl || googleFontStylesheetUrl(family);
      const linkId = `layercraft-gf-${family.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
      if (!document.getElementById(linkId)) {
        const link = document.createElement("link");
        link.id = linkId;
        link.rel = "stylesheet";
        link.href = href;
        document.head.appendChild(link);
      }

      if (document.fonts && typeof document.fonts.load === "function") {
        await Promise.race([
          document.fonts.load(`${style} ${weight} 24px "${family}"`),
          new Promise((resolve) => setTimeout(resolve, 2500)),
        ]);
      }
      loadedFamilies.add(key);
    } catch {
      // Graceful fallback to system sans-serif if offline
    } finally {
      pendingLoads.delete(key);
    }
  })();

  pendingLoads.set(key, task);
  return task;
}

export async function preloadMatchedFonts(candidates: FontCandidate[]): Promise<void> {
  await Promise.all(
    candidates.map((c) => ensureWebFontLoaded(c.family, c.weight, c.style, c.googleFontUrl))
  );
}
