import type { ProjectDocument } from "@/types/project";
import { getApiBaseUrl } from "@/lib/api";

const DB_NAME = "layercraft-projects";
const DB_VERSION = 1;
const STORE_NAME = "projects";
const ACTIVE_ID_KEY = "layercraft.activeProjectId.v1";
export const LEGACY_STORAGE_KEY = "layercraft.project.v1";
const MAX_RECENT_PROJECTS = 20;

export interface StoredProjectSummary {
  id: string;
  name: string;
  width: number;
  height: number;
  layerCount: number;
  updatedAt: string;
  thumbnailUrl: string;
}

interface StoredProjectRecord {
  id: string;
  updatedAt: string;
  project: ProjectDocument;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !("indexedDB" in window)) {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open project store."));
  });
}

async function pruneOldProjects(db: IDBDatabase): Promise<void> {
  const all = await new Promise<StoredProjectRecord[]>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve((req.result as StoredProjectRecord[]) ?? []);
    req.onerror = () => reject(req.error ?? new Error("Could not read the project store."));
  });
  if (all.length <= MAX_RECENT_PROJECTS) return;
  all.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const stale = all.slice(MAX_RECENT_PROJECTS);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    for (const item of stale) store.delete(item.id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("A project store transaction failed."));
  });
}

export async function saveProjectToDb(project: ProjectDocument): Promise<void> {
  const record: StoredProjectRecord = {
    id: project.id,
    updatedAt: project.updatedAt || new Date().toISOString(),
    project,
  };
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed to save project."));
    });
    await pruneOldProjects(db);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(ACTIVE_ID_KEY, project.id);
    }
  } finally {
    db.close();
  }
}

export async function loadProjectFromDb(id: string): Promise<ProjectDocument | null> {
  const db = await openDatabase();
  try {
    const rec = await new Promise<StoredProjectRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result as StoredProjectRecord | undefined);
      req.onerror = () => reject(req.error ?? new Error("Could not read the project store."));
    });
    return rec?.project ?? null;
  } finally {
    db.close();
  }
}

export async function deleteProjectFromDb(id: string): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("A project store transaction failed."));
    });
    if (typeof window !== "undefined" && window.localStorage.getItem(ACTIVE_ID_KEY) === id) {
      window.localStorage.removeItem(ACTIVE_ID_KEY);
    }
  } finally {
    db.close();
  }
}

export async function listRecentProjects(): Promise<StoredProjectSummary[]> {
  try {
    const db = await openDatabase();
    try {
      const all = await new Promise<StoredProjectRecord[]>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve((req.result as StoredProjectRecord[]) ?? []);
        req.onerror = () => reject(req.error ?? new Error("Could not read the project store."));
      });
      all.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      return all.map(({ project, updatedAt }) => ({
        id: project.id,
        name: project.name,
        width: project.width,
        height: project.height,
        layerCount: project.objects.length + project.texts.length,
        updatedAt,
        thumbnailUrl: project.originalImageUrl || project.background.imageUrl,
      }));
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

export async function restoreInitialProject(): Promise<ProjectDocument | null> {
  if (typeof window === "undefined") return null;

  // Migrate legacy single-project localStorage entry if present.
  try {
    const legacyRaw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacyRaw) {
      const parsed = JSON.parse(legacyRaw) as ProjectDocument;
      if (parsed && parsed.id && parsed.background) {
        await saveProjectToDb(parsed).catch(() => undefined);
        window.localStorage.removeItem(LEGACY_STORAGE_KEY);
        return parsed;
      }
      window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    }
  } catch {
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
  }

  const activeId = window.localStorage.getItem(ACTIVE_ID_KEY);
  if (!activeId) return null;
  try {
    return await loadProjectFromDb(activeId);
  } catch {
    return null;
  }
}

export function clearActiveProjectPointer(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(ACTIVE_ID_KEY);
  window.localStorage.removeItem(LEGACY_STORAGE_KEY);
}

export function exportProjectArchive(project: ProjectDocument): void {
  const payload = JSON.stringify(
    {
      schema: "layercraft-project-archive",
      version: 1,
      exportedAt: new Date().toISOString(),
      project,
    },
    null,
    2
  );
  const blob = new Blob([payload], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${project.name || "layercraft-project"}.layercraft.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function parseProjectArchive(file: File): Promise<ProjectDocument> {
  const text = await file.text();
  let parsed: { schema?: string; project?: ProjectDocument } | ProjectDocument;
  try {
    parsed = JSON.parse(text) as { schema?: string; project?: ProjectDocument } | ProjectDocument;
  } catch {
    throw new Error("That file is not valid JSON and cannot be opened as a project.");
  }
  const candidate =
    parsed && typeof parsed === "object" && "project" in parsed && parsed.project
      ? parsed.project
      : (parsed as ProjectDocument);
  if (
    !candidate ||
    typeof candidate !== "object" ||
    typeof candidate.id !== "string" ||
    !candidate.background ||
    !Array.isArray(candidate.objects) ||
    !Array.isArray(candidate.texts) ||
    !Array.isArray(candidate.layerOrder)
  ) {
    throw new Error("Invalid Ai Magic Grab project archive (.layercraft.json).");
  }
  assertSafeAssetUrls(candidate);
  return candidate;
}

/**
 * A project archive is untrusted input. Its asset URLs are fetched by the renderer
 * and embedded in exports, so a crafted archive could otherwise turn the app into a
 * request proxy for internal hosts. Only the backend the app talks to, loopback
 * literals, and in-memory data/blob URLs are accepted.
 */
function assertSafeAssetUrls(project: ProjectDocument): void {
  const offenders: string[] = [];
  const check = (value: unknown, field: string) => {
    if (!isAllowedAssetUrl(value)) offenders.push(field);
  };
  check(project.background?.imageUrl, "background.imageUrl");
  check(project.background?.cleanPlateUrl, "background.cleanPlateUrl");
  (project.objects ?? []).forEach((obj, index) => check(obj?.imageUrl, `objects[${index}].imageUrl`));
  (project.texts ?? []).forEach((txt, index) => check(txt?.maskUrl, `texts[${index}].maskUrl`));
  if (offenders.length > 0) {
    throw new Error(
      `This archive points at disallowed asset URLs (${offenders.join(", ")}). ` +
        "Only images served by this app's own backend can be opened."
    );
  }
}

function isAllowedAssetUrl(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  if (typeof value !== "string") return false;
  if (value.startsWith("data:") || value.startsWith("blob:")) return true;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  let allowedOrigin = "";
  try {
    allowedOrigin = new URL(getApiBaseUrl()).origin;
  } catch {
    allowedOrigin = "";
  }
  if (allowedOrigin && parsed.origin === allowedOrigin) return true;
  const host = parsed.hostname.toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}
