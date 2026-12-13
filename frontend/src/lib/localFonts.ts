/**
 * Local font library. Uploaded font files never leave the computer: the bytes live in
 * IndexedDB, and each font is registered with the browser FontFace API so Konva,
 * canvas exports and PSD text all render with it.
 */
import { markFamilyAsLocal, unmarkFamilyAsLocal } from "@/lib/fonts";

export type LocalFontFormat = "truetype" | "opentype" | "woff" | "woff2";

export interface LocalFont {
  id: string;
  family: string;
  fileName: string;
  format: LocalFontFormat;
  size: number;
  createdAt: number;
}

interface StoredLocalFont extends LocalFont {
  data: ArrayBuffer;
}

const DB_NAME = "layercraft-fonts";
const DB_VERSION = 1;
const STORE_NAME = "fonts";
const MAX_FONT_BYTES = 8 * 1024 * 1024;

const FORMAT_BY_EXTENSION: Record<string, LocalFontFormat> = {
  ttf: "truetype",
  otf: "opentype",
  woff: "woff",
  woff2: "woff2",
};

const MIME_BY_FORMAT: Record<LocalFontFormat, string> = {
  truetype: "font/ttf",
  opentype: "font/otf",
  woff: "font/woff",
  woff2: "font/woff2",
};

const registeredFaces = new Map<string, FontFace>();
let registrationPromise: Promise<LocalFont[]> | null = null;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This browser does not support local font storage."));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open the local font store."));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Local font storage failed."));
  });
}

function metadata(record: StoredLocalFont): LocalFont {
  return {
    id: record.id,
    family: record.family,
    fileName: record.fileName,
    format: record.format,
    size: record.size,
    createdAt: record.createdAt,
  };
}

function familyFromFileName(fileName: string): string {
  const base = fileName
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (base || "Local Font").slice(0, 60);
}

function newFontId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `font_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function getStoredFont(id: string): Promise<StoredLocalFont | undefined> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE_NAME, "readonly");
    return await requestResult<StoredLocalFont | undefined>(
      tx.objectStore(STORE_NAME).get(id) as IDBRequest<StoredLocalFont | undefined>
    );
  } finally {
    db.close();
  }
}

export async function listLocalFonts(): Promise<LocalFont[]> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE_NAME, "readonly");
    const records = await requestResult<StoredLocalFont[]>(
      tx.objectStore(STORE_NAME).getAll() as IDBRequest<StoredLocalFont[]>
    );
    return records.map(metadata).sort((a, b) => a.family.localeCompare(b.family));
  } finally {
    db.close();
  }
}

async function uniqueFamily(base: string): Promise<string> {
  const existing = new Set((await listLocalFonts()).map((font) => font.family.toLowerCase()));
  if (!existing.has(base.toLowerCase())) return base;
  let index = 2;
  while (existing.has(`${base} ${index}`.toLowerCase())) index += 1;
  return `${base} ${index}`;
}

async function registerStoredFont(record: LocalFont): Promise<void> {
  if (registeredFaces.has(record.family)) return;
  const stored = await getStoredFont(record.id);
  if (!stored) return;
  const face = new FontFace(record.family, stored.data.slice(0), {
    weight: "100 900",
    style: "normal",
  });
  await face.load();
  document.fonts.add(face);
  registeredFaces.set(record.family, face);
  markFamilyAsLocal(record.family);
}

/** Register every stored font once per page, before saved projects render. */
export function loadLocalFonts(): Promise<LocalFont[]> {
  if (!registrationPromise) {
    registrationPromise = (async () => {
      const fonts = await listLocalFonts();
      await Promise.all(
        fonts.map((font) =>
          registerStoredFont(font).catch(() => {
            // A corrupt or unsupported file must not block the editor.
          })
        )
      );
      return fonts;
    })();
  }
  return registrationPromise;
}

export async function uploadLocalFont(file: File): Promise<LocalFont> {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const format = FORMAT_BY_EXTENSION[extension];
  if (!format) {
    throw new Error("Unsupported font file. Use TTF, OTF, WOFF or WOFF2.");
  }
  if (file.size === 0) {
    throw new Error("The font file is empty.");
  }
  if (file.size > MAX_FONT_BYTES) {
    throw new Error("The font file must be 8 MB or smaller.");
  }

  const data = await file.arrayBuffer();
  const family = await uniqueFamily(familyFromFileName(file.name));
  const face = new FontFace(family, data.slice(0), {
    weight: "100 900",
    style: "normal",
  });
  try {
    await face.load();
  } catch {
    throw new Error("This file is not a valid font that the browser can read.");
  }

  const record: StoredLocalFont = {
    id: newFontId(),
    family,
    fileName: file.name,
    format,
    size: file.size,
    createdAt: Date.now(),
    data,
  };

  const db = await openDb();
  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    await requestResult(tx.objectStore(STORE_NAME).put(record) as IDBRequest<IDBValidKey>);
  } catch (error) {
    registeredFaces.delete(family);
    unmarkFamilyAsLocal(family);
    document.fonts.delete(face);
    db.close();
    throw error;
  }
  db.close();

  document.fonts.add(face);
  registeredFaces.set(family, face);
  markFamilyAsLocal(family);
  return metadata(record);
}

export async function removeLocalFont(id: string): Promise<void> {
  const stored = await getStoredFont(id);
  const db = await openDb();
  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    await requestResult(tx.objectStore(STORE_NAME).delete(id) as IDBRequest<undefined>);
  } finally {
    db.close();
  }
  if (stored) {
    const face = registeredFaces.get(stored.family);
    if (face) document.fonts.delete(face);
    registeredFaces.delete(stored.family);
    unmarkFamilyAsLocal(stored.family);
  }
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

/** Data URL for embedding an uploaded font in an SVG export, or null if not local. */
export async function getLocalFontDataUrl(family: string): Promise<string | null> {
  const fonts = await listLocalFonts();
  const match = fonts.find((font) => font.family.toLowerCase() === family.toLowerCase());
  if (!match) return null;
  const stored = await getStoredFont(match.id);
  if (!stored) return null;
  return `data:${MIME_BY_FORMAT[stored.format]};base64,${toBase64(stored.data)}`;
}
