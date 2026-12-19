import type {
  BatchStatusResponse,
  BoxPrompt,
  BridgeManifestResponse,
  DepthPreview,
  ExtractionStep,
  Hotspot,
  InpaintMode,
  JobStatusResponse,
  OcrGrabDetection,
  PerspectiveScaleResponse,
  PointPrompt,
  PolygonPrompt,
  HarmonizeLayerRequest,
  ProjectDocument,
  SelectionCandidate,
  ShadowLayerRequest,
  UnflattenCapabilities,
  UnflattenStageResponse,
} from "@/types/project";
import type { InpaintEngineMap } from "@/lib/inpaintEngines";

export type { HarmonizeLayerRequest, ShadowLayerRequest };
import { createLocalProjectFromFile } from "@/lib/localProject";

declare global {
  interface Window {
    __LAYERCRAFT_API_URL__?: string;
    layercraftConfig?: {
      apiBaseUrl?: string;
      isElectron?: boolean;
      useBackend?: boolean;
      backendConfigured?: boolean;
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

export class BackendUnavailableError extends Error {
  constructor() {
    super("Browser-local mode: no backend connected.");
    this.name = "BackendUnavailableError";
  }
}

export async function fetchHealth(): Promise<HealthReport> {
  // Avoid a doomed request (and its console error) on the hosted web build.
  if (!backendEnabled()) throw new BackendUnavailableError();
  const resp = await fetch(`${getApiBaseUrl()}/api/health`, { cache: "no-store" });
  return handleResponse<HealthReport>(resp);
}

/** Machine-readable contract for hosted web AI bridges (audit U3). */
export async function fetchBridgeManifest(): Promise<BridgeManifestResponse> {
  if (!backendEnabled()) throw new BackendUnavailableError();
  const resp = await fetch(`${getApiBaseUrl()}/api/bridge/manifest`, { cache: "no-store" });
  return handleResponse<BridgeManifestResponse>(resp);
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

/*
 * Backend reachability for the web build.
 *
 * GitHub Pages is a public HTTPS origin; Chromium's Private Network Access
 * refuses its requests to a plain-HTTP loopback backend. A single short probe
 * tells us whether uploads should go to the backend (Electron, or a configured
 * remote API) or be created locally in the browser. The result is cached for
 * the session; a failed upload later can still flip it back to local mode.
 */
let backendAvailable: boolean | null = null;
let backendProbe: Promise<boolean> | null = null;

/** True once we have positively determined the backend cannot be reached. */
export function isLocalBackendMode(): boolean {
  return backendAvailable === false;
}

function markBackendUnavailable(): void {
  backendAvailable = false;
  backendProbe = Promise.resolve(false);
}

function backendEnabled(): boolean {
  if (typeof window === "undefined") return true;
  // Older preloads do not carry the flag; they are Electron builds with a
  // backend, so default to true for them.
  return window.layercraftConfig?.useBackend !== false;
}

export interface BackendConfig {
  enabled: boolean;
  apiBaseUrl: string;
  isElectron: boolean;
  localMode: boolean;
  backendConfigured: boolean;
}

/** What the runtime config decided, for status UI. */
export function getBackendConfig(): BackendConfig {
  const enabled = backendEnabled();
  return {
    enabled,
    apiBaseUrl: getApiBaseUrl(),
    isElectron: typeof window !== "undefined" && window.layercraftConfig?.isElectron === true,
    localMode: !enabled || isLocalBackendMode(),
    backendConfigured:
      typeof window !== "undefined" && window.layercraftConfig?.backendConfigured === true,
  };
}

/** Probe a user-supplied backend URL (used by the Preferences connection panel). */
export async function probeBackendUrl(apiBaseUrl: string): Promise<HealthReport> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 6000);
  try {
    const resp = await fetch(`${apiBaseUrl.replace(/\/$/, "")}/api/health`, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as HealthReport;
  } finally {
    window.clearTimeout(timer);
  }
}

/** Adopt a backend for the running session and clear cached "unavailable" state. */
export function configureBackend(apiBaseUrl: string): void {
  window.layercraftConfig = {
    ...(window.layercraftConfig ?? {}),
    apiBaseUrl,
    useBackend: true,
    backendConfigured: true,
  };
  try {
    window.localStorage.setItem("amg.apiBaseUrl", apiBaseUrl);
  } catch {
    // Private browsing: the session still works, just not across reloads.
  }
  backendAvailable = true;
  backendProbe = Promise.resolve(true);
}

async function probeBackend(): Promise<boolean> {
  if (backendAvailable !== null) return backendAvailable;
  if (!backendEnabled()) {
    backendAvailable = false;
    backendProbe = Promise.resolve(false);
    return false;
  }
  if (!backendProbe) {
    backendProbe = (async () => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 2500);
      try {
        const resp = await fetch(`${getApiBaseUrl()}/api/health`, {
          cache: "no-store",
          signal: controller.signal,
        });
        backendAvailable = resp.ok;
      } catch {
        // Network error, CORS rejection, or PNA/loopback denial.
        backendAvailable = false;
      } finally {
        window.clearTimeout(timer);
      }
      return backendAvailable;
    })();
  }
  return backendProbe;
}

/**
 * Open an image as a new document. Uses the backend when it is reachable
 * (identical to Electron) and falls back to a browser-native document when it
 * is not, so "Import image" and drag/drop work in the hosted web version too.
 */
export async function uploadProjectImage(file: File): Promise<ProjectDocument> {
  const err = validateImageFileClient(file);
  if (err) throw new Error(err);

  if (!(await probeBackend())) return createLocalProjectFromFile(file);

  const formData = new FormData();
  formData.append("file", file);

  let resp: Response;
  try {
    resp = await fetch(`${getApiBaseUrl()}/api/projects/upload`, {
      method: "POST",
      body: formData,
    });
  } catch (error) {
    // A CORS/PNA rejection or a backend that disappeared shows up as a fetch
    // TypeError before there is any HTTP response to report.
    if (error instanceof TypeError) {
      markBackendUnavailable();
      return createLocalProjectFromFile(file);
    }
    throw error;
  }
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
    /** Synthetic contact/cast shadow layer generation (report §16). */
    generateShadow?: boolean;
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
  /** Ranked alternatives (report §12.5); first entry is the shown proposal. */
  candidates: SelectionCandidate[];
  selectedIndex: number;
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

/** Create, restyle or remove the synthetic shadow of one object layer (report §16). */
export async function applyShadowLayer(
  projectId: string,
  params: ShadowLayerRequest
): Promise<ProjectDocument> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/shadow`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<ProjectDocument>(resp);
}

/** Reversible tone match of one object toward the scene behind it (report §16.5). */
export async function harmonizeLayer(
  projectId: string,
  params: HarmonizeLayerRequest
): Promise<ProjectDocument> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/harmonize`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<ProjectDocument>(resp);
}

/** Depth-aware scale suggestion between two scene points (report §15.5). */
export async function perspectiveScale(
  projectId: string,
  sourcePoint: PointPrompt,
  destPoint: PointPrompt
): Promise<PerspectiveScaleResponse> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/perspective-scale`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sourcePoint, destPoint }),
  });
  return handleResponse<PerspectiveScaleResponse>(resp);
}

/** Switch the plate to one of the ranked alternative reconstructions (report §14.9). */
export async function applyBackgroundVariation(
  projectId: string,
  variationId: string
): Promise<ProjectDocument> {
  const resp = await fetch(
    `${getApiBaseUrl()}/api/projects/${projectId}/background-variations/${variationId}/apply`,
    { method: "POST" }
  );
  return handleResponse<ProjectDocument>(resp);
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
    detections?: OcrGrabDetection[];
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

export async function getUnflattenCapabilities(): Promise<UnflattenCapabilities> {
  if (!backendEnabled()) throw new BackendUnavailableError();
  const resp = await fetch(`${getApiBaseUrl()}/api/unflatten/capabilities`, { cache: "no-store" });
  return handleResponse<UnflattenCapabilities>(resp);
}

export async function stageUnflatten(
  projectId: string,
  params: {
    mode: "text" | "design";
    engine?: string;
    prompt?: string;
    consent?: boolean;
    includeLiveText?: boolean;
    maxLayers?: number;
    dilationRadius?: number;
    inpaintMode?: InpaintMode;
  }
): Promise<UnflattenStageResponse> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/unflatten/stage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<UnflattenStageResponse>(resp);
}

export async function applyUnflatten(
  projectId: string,
  stageId: string
): Promise<ProjectDocument> {
  const resp = await fetch(`${getApiBaseUrl()}/api/projects/${projectId}/unflatten/apply`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ stageId }),
  });
  return handleResponse<ProjectDocument>(resp);
}

export async function discardUnflatten(projectId: string, stageId: string): Promise<void> {
  try {
    const resp = await fetch(
      `${getApiBaseUrl()}/api/projects/${projectId}/unflatten/${encodeURIComponent(stageId)}`,
      { method: "DELETE" }
    );
    if (!resp.ok && resp.status !== 404) await handleResponse<unknown>(resp);
  } catch {
    // Discarding a preview is best-effort cleanup; a missed delete expires on its own.
  }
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
    if (resp.status === 410) {
      throw new Error("That job expired or the backend restarted. Your project is saved — run the action again.");
    }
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

export interface StepParamEdits {
  autoInpaint?: boolean;
  dilationRadius?: number;
  inpaintMode?: InpaintMode;
  maxObjects?: number;
  prompt?: string;
  replacement?: "white" | "transparent";
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the saved step mask."));
    reader.readAsDataURL(blob);
  });
}

/** Re-run a recorded AI step. Callers restore the step baseline first. */
export async function rerunExtractionStep(
  projectId: string,
  step: ExtractionStep,
  edits: StepParamEdits = {}
): Promise<JobStatusResponse> {
  const supplied = Object.fromEntries(
    Object.entries(edits).filter(([, value]) => value !== undefined)
  ) as Record<string, unknown>;
  const params: Record<string, unknown> = { ...step.params, ...supplied };

  const maskRef = params.maskRef;
  if (typeof maskRef === "string" && maskRef) {
    const url = maskRef.startsWith("http")
      ? maskRef
      : `${getApiBaseUrl()}${maskRef.startsWith("/") ? "" : "/"}${maskRef}`;
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error("The saved mask for this step is no longer available.");
    params.maskPng = await blobToDataUrl(await response.blob());
  }
  delete params.maskRef;
  delete params.maskAttached;

  switch (step.tool) {
    case "grab_object":
    case "erase_object":
      return startGrabObject(projectId, params as Parameters<typeof startGrabObject>[1]);
    case "grab_text":
      return startGrabText(projectId, params as Parameters<typeof startGrabText>[1]);
    case "text_select":
      return startTextSelect(projectId, params as Parameters<typeof startTextSelect>[1]);
    case "auto_detect_objects":
      return startAutoDetectObjects(projectId, params as Parameters<typeof startAutoDetectObjects>[1]);
    case "remove_background":
      return startRemoveBackground(projectId, params as Parameters<typeof startRemoveBackground>[1]);
    case "extract_all":
      return startExtractAll(projectId, params as Parameters<typeof startExtractAll>[1]);
    case "re_inpaint":
      return startReInpaint(projectId, params as Parameters<typeof startReInpaint>[1]);
    default:
      throw new Error(`This step type (${step.tool}) cannot be re-run automatically yet.`);
  }
}
