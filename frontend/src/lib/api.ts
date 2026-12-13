import type {
  BatchStatusResponse,
  BoxPrompt,
  DepthPreview,
  Hotspot,
  InpaintMode,
  JobStatusResponse,
  PointPrompt,
  PolygonPrompt,
  ProjectDocument,
} from "@/types/project";
import type { InpaintEngineMap } from "@/lib/inpaintEngines";

declare global {
  interface Window {
    __LAYERCRAFT_API_URL__?: string;
    layercraftConfig?: {
      apiBaseUrl?: string;
    };
  }
}

export function getApiBaseUrl(): string {
  if (typeof window !== "undefined") {
    const injected = window.layercraftConfig?.apiBaseUrl || window.__LAYERCRAFT_API_URL__;
    if (injected) return injected.replace(/\/$/, "");
  }
  return process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, "") || "http://localhost:8000";
}

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, "") || "http://localhost:8000";

export interface HealthReport {
  status?: string;
  version?: string;
  segmentationEngine?: string;
  sam2Provider?: string;
  ocrProvider?: string;
  fontMatchProvider?: string;
  inpaintProvider?: string;
  inpaintEngines?: InpaintEngineMap;
  storageBackend?: string;
}

export async function fetchHealth(): Promise<HealthReport> {
  const resp = await fetch(`${getApiBaseUrl()}/api/health`, { cache: "no-store" });
  return handleResponse<HealthReport>(resp);
}

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

export class JobCancelledError extends Error {
  constructor() {
    super("Job cancelled");
    this.name = "JobCancelledError";
  }
}

async function handleResponse<T>(resp: Response): Promise<T> {
  if (!resp.ok) {
    let message = `Request failed (${resp.status})`;
    // Read the body exactly once: a failed resp.json() consumes the stream, so the
    // fallback resp.text() would reject with "Body has already been read" and mask
    // the real server message.
    const raw = await resp.text().catch(() => "");
    if (raw) {
      try {
        const data = JSON.parse(raw) as { detail?: unknown };
        if (typeof data?.detail === "string") {
          message = data.detail;
        } else {
          message = raw;
        }
      } catch {
        message = raw;
      }
    }
    throw new Error(message);
  }
  return (await resp.json()) as T;
}

export function validateImageFileClient(file: File): string | null {
  if (file.size === 0) return "Selected file is empty.";
  if (file.size > MAX_UPLOAD_BYTES) {
    return `File "${file.name}" exceeds the 15 MB upload limit.`;
  }
  if (file.type && !ALLOWED_MIME_TYPES.has(file.type)) {
    return `Unsupported file type "${file.type}". Please upload PNG, JPG, or WebP.`;
  }
  return null;
}

export async function uploadProjectImage(file: File): Promise<ProjectDocument> {
  const err = validateImageFileClient(file);
  if (err) throw new Error(err);

  const formData = new FormData();
  formData.append("file", file);

  const resp = await fetch(`${getApiBaseUrl()}/api/projects/upload`, {
    method: "POST",
    body: formData,
  });
  return handleResponse<ProjectDocument>(resp);
}

export async function getProject(projectId: string): Promise<ProjectDocument> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}`, {
    cache: "no-store",
  });
  return handleResponse<ProjectDocument>(resp);
}

export async function saveProject(project: ProjectDocument): Promise<ProjectDocument> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${project.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(project),
  });
  return handleResponse<ProjectDocument>(resp);
}

export async function startGrabObject(
  projectId: string,
  params: {
    point?: PointPrompt;
    points?: PointPrompt[];
    box?: BoxPrompt;
    polygon?: PolygonPrompt;
    stroke?: { points: { x: number; y: number }[]; width: number };
    sourceLayerId?: string;
    name?: string;
    autoInpaint?: boolean;
    discardLayer?: boolean;
    dilationRadius?: number;
    inpaintMode?: InpaintMode;
    /** PNG data URL at the project size: white may change, black is protected. */
    maskPng?: string;
  }
): Promise<JobStatusResponse> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/grab-object`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<JobStatusResponse>(resp);
}

export async function startTextSelect(
  projectId: string,
  params: {
    prompt: string;
    autoInpaint?: boolean;
    dilationRadius?: number;
    inpaintMode?: InpaintMode;
  }
): Promise<JobStatusResponse> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/select-by-text`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<JobStatusResponse>(resp);
}

export async function mergeLayers(
  projectId: string,
  layerIds: string[]
): Promise<ProjectDocument> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/merge-layers`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ layerIds }),
  });
  return handleResponse<ProjectDocument>(resp);
}

export interface DetectedPreviewBox {
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
  label?: string;
}

export interface SelectionPreviewResult {
  /** Grey mask PNG at project size, as a data URL. */
  maskPng: string;
  label: string;
  confidence: number;
  area: number;
  bbox: { x: number; y: number; width: number; height: number };
  note: string;
}

/** Show the object area a grab would use, so the user can refine it first. */
export async function previewSelection(
  projectId: string,
  params: {
    point?: PointPrompt;
    points?: PointPrompt[];
    box?: BoxPrompt;
    polygon?: PolygonPrompt;
    stroke?: { points: { x: number; y: number }[]; width: number };
    sourceLayerId?: string;
    maskPng?: string;
  }
): Promise<SelectionPreviewResult> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/preview-selection`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<SelectionPreviewResult>(resp);
}

export async function previewDetectObjects(
  projectId: string
): Promise<DetectedPreviewBox[]> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/preview-detect`, {
    method: "POST",
  });
  const data = await handleResponse<{ boxes?: DetectedPreviewBox[] }>(resp);
  return data.boxes ?? [];
}

export async function scanHotspots(
  projectId: string,
  params: { maxHotspots?: number } = {}
): Promise<{ hotspots: Hotspot[]; note: string }> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/hotspots/scan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ maxHotspots: params.maxHotspots ?? 6 }),
  });
  return handleResponse<{ hotspots: Hotspot[]; note: string }>(resp);
}

export async function addHotspot(
  projectId: string,
  params: { point: PointPrompt; label?: string }
): Promise<{ hotspots: Hotspot[]; note: string }> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/hotspots`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<{ hotspots: Hotspot[]; note: string }>(resp);
}

export async function placeSurfaceText(
  projectId: string,
  params: {
    hotspotId: string;
    text: string;
    fontFamily?: string;
    fontWeight?: number;
    fill?: string;
    topology?: "planar_angled" | "cylindrical" | "spherical" | "draped_fabric";
    finish?:
      | "screen_print_matte"
      | "glossy_ceramic_decal"
      | "metallic_foil_stamp"
      | "embossed_debossed"
      | "painted_signage"
      | "glowing_neon";
  }
): Promise<ProjectDocument> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/surface-text`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<ProjectDocument>(resp);
}

export async function removeHotspot(
  projectId: string,
  hotspotId: string
): Promise<ProjectDocument> {
  const resp = await fetch(
    `${getApiBaseUrl()}/api/projects/${projectId}/hotspots/${hotspotId}`,
    { method: "DELETE" }
  );
  return handleResponse<ProjectDocument>(resp);
}

export async function applyHotspots(
  projectId: string,
  params: {
    hotspotIds: string[];
    instruction?: string;
    autoInpaint?: boolean;
    dilationRadius?: number;
    inpaintMode?: InpaintMode;
  }
): Promise<JobStatusResponse> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/hotspots/apply`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<JobStatusResponse>(resp);
}

export async function removeObjectBackground(
  projectId: string,
  layerId: string
): Promise<ProjectDocument> {
  const resp = await fetch(
    `${getApiBaseUrl()}/api/projects/${projectId}/objects/${encodeURIComponent(layerId)}/remove-background`,
    { method: "POST" }
  );
  return handleResponse<ProjectDocument>(resp);
}

export async function previewDepth(projectId: string): Promise<DepthPreview> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/depth-preview`, {
    method: "POST",
  });
  return handleResponse<DepthPreview>(resp);
}

export async function startBatchExtract(
  files: File[],
  params: { maxObjects?: number; detectText?: boolean } = {}
): Promise<BatchStatusResponse> {
  const formData = new FormData();
  for (const file of files) formData.append("files", file, file.name);
  formData.append("maxObjects", String(params.maxObjects ?? 6));
  formData.append("detectText", String(params.detectText ?? true));

  const resp = await fetch(`${getApiBaseUrl()}/api/batch/extract`, {
    method: "POST",
    body: formData,
  });
  return handleResponse<BatchStatusResponse>(resp);
}

export async function getBatchStatus(batchId: string): Promise<BatchStatusResponse> {
  const resp = await fetch(`${getApiBaseUrl()}/api/batch/${batchId}`, { cache: "no-store" });
  return handleResponse<BatchStatusResponse>(resp);
}

export async function startRemoveBackground(
  projectId: string,
  params: {
    replacement?: "white" | "transparent";
    maxObjects?: number;
    keepExistingLayers?: boolean;
    dilationRadius?: number;
  }
): Promise<JobStatusResponse> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/remove-background`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<JobStatusResponse>(resp);
}

export async function startAutoDetectObjects(
  projectId: string,
  params: {
    maxObjects?: number;
    autoInpaint?: boolean;
    dilationRadius?: number;
    inpaintMode?: InpaintMode;
  }
): Promise<JobStatusResponse> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/auto-detect-objects`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<JobStatusResponse>(resp);
}

export async function startGrabText(
  projectId: string,
  params: {
    point?: PointPrompt;
    box?: BoxPrompt;
    autoInpaint?: boolean;
    dilationRadius?: number;
    inpaintMode?: InpaintMode;
  }
): Promise<JobStatusResponse> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/grab-text`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<JobStatusResponse>(resp);
}

export async function startExtractAll(
  projectId: string,
  params: {
    detectObjects?: boolean;
    detectText?: boolean;
    maxObjects?: number;
    dilationRadius?: number;
    inpaintMode?: InpaintMode;
  }
): Promise<JobStatusResponse> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/extract-all`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<JobStatusResponse>(resp);
}

export async function startReInpaint(
  projectId: string,
  params: {
    dilationRadius: number;
    inpaintMode: InpaintMode;
    excludedLayerIds?: string[];
  }
): Promise<JobStatusResponse> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/inpaint`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<JobStatusResponse>(resp);
}

export async function cancelJob(jobId: string): Promise<void> {
  const resp = await fetch(`${getApiBaseUrl()}/api/jobs/${jobId}/cancel`, {
    method: "POST",
  });
  await handleResponse(resp);
}

export async function pollJobUntilDone(
  jobId: string,
  onProgress: (status: JobStatusResponse) => void,
  intervalMs = 300,
  shouldStop?: () => boolean,
  timeoutMs = 15 * 60 * 1000
): Promise<ProjectDocument> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (shouldStop?.()) throw new JobCancelledError();
    // A job that never reaches "ready"/"error" must not poll forever.
    if (Date.now() > deadline) {
      throw new Error("The job did not finish within 15 minutes and was stopped.");
    }

    const resp = await fetch(`${getApiBaseUrl()}/api/jobs/${jobId}`, { cache: "no-store" });
    const status = await handleResponse<JobStatusResponse>(resp);
    onProgress(status);

    if (status.stage === "ready") {
      if (status.project) return status.project;
      return getProject(status.projectId);
    }
    if (status.stage === "error") {
      if (status.error === "Job cancelled") throw new JobCancelledError();
      throw new Error(status.error || status.message || "Job failed");
    }
    if (shouldStop?.()) throw new JobCancelledError();
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
