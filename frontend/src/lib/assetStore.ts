/**
 * Content-addressed binary assets for browser-local projects.
 *
 * Problem this solves (audit S1/P0): a 4096px PNG used to be embedded twice as a
 * base64 data URL in ProjectDocument, and the 40-entry undo history deep-cloned
 * the whole document. That multiplied multi-megabyte strings in JS heap.
 *
 * Here the document only ever holds a tiny `asset://<sha256>` reference. The
 * bytes live once in IndexedDB, deduplicated by content hash. Non-asset strings
 * (legacy data URLs, backend `/api/assets/...` URLs) pass through unchanged, so
 * existing saved projects and backend projects continue to work.
 */

import { useEffect, useState } from "react";

const DB_NAME = "layercraft-assets";
const DB_VERSION = 1;
const STORE_NAME = "assets";
export const ASSET_PREFIX = "asset://";

interface AssetRecord {
  hash: string;
  blob: Blob;
  createdAt: string;
}

/** Object URLs are cheap but must be cached per hash and revoked on eviction. */
const objectUrlCache = new Map<string, string>();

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
        db.createObjectStore(STORE_NAME, { keyPath: "hash" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open asset store."));
  });
}

export function isAssetRef(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith(ASSET_PREFIX);
}

export function assetHashFromRef(ref: string): string {
  return ref.slice(ASSET_PREFIX.length);
}

async function sha256(data: ArrayBuffer): Promise<string> {
  if (typeof crypto === "undefined" || !crypto.subtle) {
    // Non-secure browser contexts still need to work (e.g. http://localhost is
    // secure, but a LAN IP is not). Fall back to a stable non-crypto hash.
    const bytes = new Uint8Array(data);
    let hash = 2166136261;
    for (let i = 0; i < bytes.length; i += 1) {
      hash ^= bytes[i];
      hash = Math.imul(hash, 16777619);
    }
    return `fnv_${(hash >>> 0).toString(16)}`;
  }
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Store bytes once and return a compact document reference. */
export async function putAsset(input: Blob | ArrayBuffer | string): Promise<string> {
  const blob = typeof input === "string" ? await (await fetch(input)).blob() : input;
  const buffer = blob instanceof Blob ? await blob.arrayBuffer() : blob;
  const hash = await sha256(buffer);
  const storedBlob = blob instanceof Blob ? blob : new Blob([blob]);

  const db = await openDatabase();
  try {
    // put() is idempotent for the same hash: the second copy is deduplicated.
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put({
        hash,
        blob: storedBlob,
        createdAt: new Date().toISOString(),
      } satisfies AssetRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed to store asset."));
    });
  } finally {
    db.close();
  }
  return `${ASSET_PREFIX}${hash}`;
}

/** Resolve a document image string into something an <img>/canvas can load. */
export async function resolveAssetUrl(ref: string | null | undefined): Promise<string> {
  if (!ref) return "";
  if (!isAssetRef(ref)) return ref;

  const hash = assetHashFromRef(ref);
  const cached = objectUrlCache.get(hash);
  if (cached) return cached;

  const db = await openDatabase();
  let blob: Blob | undefined;
  try {
    blob = await new Promise<Blob | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(hash);
      req.onsuccess = () => resolve((req.result as AssetRecord | undefined)?.blob);
      req.onerror = () => reject(req.error ?? new Error("Failed to read asset."));
    });
  } finally {
    db.close();
  }
  if (!blob) throw new Error(`Asset not found: ${hash}`);
  const url = URL.createObjectURL(blob);
  objectUrlCache.set(hash, url);
  return url;
}

/** Export only: turn an asset ref back into a portable data URL. */
export async function assetToDataUrl(ref: string): Promise<string> {
  const hash = assetHashFromRef(ref);
  const db = await openDatabase();
  let blob: Blob | undefined;
  try {
    blob = await new Promise<Blob | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(hash);
      req.onsuccess = () => resolve((req.result as AssetRecord | undefined)?.blob);
      req.onerror = () => reject(req.error ?? new Error("Failed to read asset."));
    });
  } finally {
    db.close();
  }
  if (!blob) throw new Error(`Asset not found: ${hash}`);
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Failed to encode asset for archive."));
    reader.readAsDataURL(blob);
  });
}

/** React-friendly resolver for <img src> and other synchronous consumers. */
export function useAssetUrl(ref: string | null | undefined): string {
  const [resolved, setResolved] = useState<string>(() => (ref && !isAssetRef(ref) ? ref : ""));
  useEffect(() => {
    let cancelled = false;
    if (!ref) {
      setResolved("");
      return;
    }
    resolveAssetUrl(ref)
      .then((url) => {
        if (!cancelled) setResolved(url);
      })
      .catch(() => {
        if (!cancelled) setResolved("");
      });
    return () => {
      cancelled = true;
    };
  }, [ref]);
  return resolved;
}

/** Remove an asset and release its object URL. Call only when unreferenced. */
export async function deleteAsset(ref: string): Promise<void> {
  if (!isAssetRef(ref)) return;
  const hash = assetHashFromRef(ref);
  const cached = objectUrlCache.get(hash);
  if (cached) {
    URL.revokeObjectURL(cached);
    objectUrlCache.delete(hash);
  }
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(hash);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed to delete asset."));
    });
  } finally {
    db.close();
  }
}

/** List every stored asset hash — used by the reference-aware cleaner. */
export async function listAssetHashes(): Promise<string[]> {
  const db = await openDatabase();
  try {
    return await new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAllKeys();
      req.onsuccess = () => resolve((req.result as string[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error("Failed to list assets."));
    });
  } finally {
    db.close();
  }
}

/** Collect every asset reference used by a document. */
export function collectAssetRefs(project: {
  originalImageUrl?: string;
  background?: {
    imageUrl?: string | null;
    cleanPlateUrl?: string | null;
    combinedMaskUrl?: string | null;
    erasedMaskUrls?: string[];
  };
  objects?: { imageUrl?: string; maskUrl?: string }[];
  texts?: { maskUrl?: string }[];
}): Set<string> {
  const refs = new Set<string>();
  const add = (value?: string | null) => {
    if (isAssetRef(value)) refs.add(value as string);
  };
  add(project.originalImageUrl);
  add(project.background?.imageUrl);
  add(project.background?.cleanPlateUrl);
  add(project.background?.combinedMaskUrl);
  project.background?.erasedMaskUrls?.forEach(add);
  project.objects?.forEach((obj) => {
    add(obj.imageUrl);
    add(obj.maskUrl);
  });
  project.texts?.forEach((txt) => add(txt.maskUrl));
  return refs;
}
