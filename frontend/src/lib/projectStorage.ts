import { assetToDataUrl, isAssetRef, putAsset, resolveAssetUrl } from "@/lib/assetStore";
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
  archived: boolean;
}

interface StoredProjectRecord {
  id: string;
  updatedAt: string;
  project: ProjectDocument;
  /** Archived projects are hidden from Recents but never auto-deleted (audit S2). */
  archived?: boolean;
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

/**
 * Keep the Recents list manageable without destroying work. Beyond the limit,
 * projects are marked archived — recoverable from the manager dialog — and
 * deletion always requires an explicit user action (audit S2).
 */
async function archiveOverflowProjects(db: IDBDatabase, keepActiveId: string): Promise<void> {
  const all = await new Promise<StoredProjectRecord[]>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve((req.result as StoredProjectRecord[]) ?? []);
    req.onerror = () => reject(req.error ?? new Error("Could not read the project store."));
  });
  const active = all.filter((item) => !item.archived && item.id === keepActiveId);
  const others = all
    .filter((item) => !item.archived && item.id !== keepActiveId)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const overflow = others.slice(Math.max(0, MAX_RECENT_PROJECTS - active.length));
  if (overflow.length === 0) return;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    for (const item of overflow) store.put({ ...item, archived: true });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("A project store transaction failed."));
  });
}

/** Explicit archive/unarchive — never called automatically in the delete direction. */
export async function setProjectArchived(id: string, archived: boolean): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => {
        const record = req.result as StoredProjectRecord | undefined;
        if (record) store.put({ ...record, archived });
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Could not update the project."));
    });
  } finally {
    db.close();
  }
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
    await archiveOverflowProjects(db, project.id);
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

export async function listRecentProjects(
  options: { includeArchived?: boolean } = {}
): Promise<StoredProjectSummary[]> {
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
      const visible = options.includeArchived ? all : all.filter((item) => !item.archived);
      return await Promise.all(
        visible.map(async (record) => ({
          id: record.project.id,
          name: record.project.name,
          width: record.project.width,
          height: record.project.height,
          layerCount: record.project.objects.length + record.project.texts.length,
          updatedAt: record.updatedAt,
          archived: Boolean(record.archived),
          thumbnailUrl: await resolveAssetUrl(
            record.project.originalImageUrl || record.project.background.imageUrl
          ),
        }))
      );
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

export async function exportProjectArchive(project: ProjectDocument): Promise<void> {
  // Archives must be portable: inline `asset://` refs back to data URLs so the
  // file opens on another machine, while the live document stays compact.
  const inlined: ProjectDocument = JSON.parse(JSON.stringify(project));
  const refs = new Set<string>();
  const collect = (value: string | null | undefined) => {
    if (isAssetRef(value)) refs.add(value as string);
  };
  collect(inlined.originalImageUrl);
  collect(inlined.background?.imageUrl);
  collect(inlined.background?.cleanPlateUrl);
  collect(inlined.background?.combinedMaskUrl);
  inlined.background?.erasedMaskUrls?.forEach(collect);
  inlined.objects?.forEach((obj) => { collect(obj.imageUrl); collect(obj.maskUrl); });
  inlined.texts?.forEach((txt) => collect(txt.maskUrl));
  const replacements = new Map<string, string>();
  await Promise.all([...refs].map(async (ref) => replacements.set(ref, await assetToDataUrl(ref))));
  const swap = (value: string | null | undefined): string | null | undefined =>
    value && replacements.has(value) ? replacements.get(value)! : value;
  inlined.originalImageUrl = swap(inlined.originalImageUrl) as string;
  if (inlined.background) {
    inlined.background.imageUrl = swap(inlined.background.imageUrl) as string;
    inlined.background.cleanPlateUrl = swap(inlined.background.cleanPlateUrl) as string | null;
    inlined.background.combinedMaskUrl = swap(inlined.background.combinedMaskUrl) as string | null;
    inlined.background.erasedMaskUrls = inlined.background.erasedMaskUrls.map(swap) as string[];
  }
  inlined.objects?.forEach((obj) => { obj.imageUrl = swap(obj.imageUrl) as string; obj.maskUrl = swap(obj.maskUrl) as string; });
  inlined.texts?.forEach((txt) => { txt.maskUrl = swap(txt.maskUrl) as string; });

  const payload = JSON.stringify(
    {
      schema: "layercraft-project-archive",
      version: 1,
      exportedAt: new Date().toISOString(),
      project: inlined,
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
  // Imported archives carry portable data URLs. Re-ingest them once into the
  // content-addressed store so the live document stays tiny again.
  const ingest = async (value: string | null | undefined): Promise<string | null | undefined> => {
    if (!value || !value.startsWith("data:")) return value;
    return await putAsset(value);
  };
  candidate.originalImageUrl = (await ingest(candidate.originalImageUrl)) as string;
  if (candidate.background) {
    candidate.background.imageUrl = (await ingest(candidate.background.imageUrl)) as string;
    candidate.background.cleanPlateUrl = (await ingest(candidate.background.cleanPlateUrl)) as string | null;
    candidate.background.combinedMaskUrl = (await ingest(candidate.background.combinedMaskUrl)) as string | null;
    candidate.background.erasedMaskUrls = await Promise.all(
      (candidate.background.erasedMaskUrls ?? []).map(async (url) => (await ingest(url)) as string)
    );
  }
  for (const obj of candidate.objects ?? []) {
    obj.imageUrl = (await ingest(obj.imageUrl)) as string;
    obj.maskUrl = (await ingest(obj.maskUrl)) as string;
  }
  for (const txt of candidate.texts ?? []) {
    txt.maskUrl = (await ingest(txt.maskUrl)) as string;
  }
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
  if (isAssetRef(value)) return true;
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
