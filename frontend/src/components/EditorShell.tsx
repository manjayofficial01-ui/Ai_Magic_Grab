"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, ImagePlus, X } from "lucide-react";
import { AiAssistantDialog } from "@/components/AiAssistantDialog";
import { BatchDialog } from "@/components/BatchDialog";
import { ColorWheelDialog, type ApplyResult, type ApplyTarget } from "@/components/ColorWheelDialog";
import { CommandPalette, type CommandItem } from "@/components/CommandPalette";
import { McpDialog } from "@/components/McpDialog";
import { HelpDialog } from "@/components/HelpDialog";
import { HotspotDock } from "@/components/HotspotDock";
import { MinimalActionBar } from "@/components/MinimalActionBar";
import { MinimalInspector } from "@/components/MinimalInspector";
import { BackgroundVariationsStrip } from "@/components/BackgroundVariationsStrip";
import { PositionPanel, type LayerBounds } from "@/components/PositionPanel";
import { FloatingPositionPanel } from "@/components/FloatingPositionPanel";
import { FloatingShapeDefaults, SHAPE_TOOLS } from "@/components/FloatingShapeDefaults";
import type { AlignMode } from "@/store/editorStore";
import { MinimalLayerPanel } from "@/components/MinimalLayerPanel";
import { MinimalStatusBanner } from "@/components/MinimalStatusBanner";
import { MinimalToolRail } from "@/components/MinimalToolRail";
import {
  MinimalTopBar,
  type ExportStatus,
  type SaveStatus,
} from "@/components/MinimalTopBar";
import { PreferencesDialog } from "@/components/PreferencesDialog";
import { PreflightDialog } from "@/components/PreflightDialog";
import { RecentProjectsDialog } from "@/components/RecentProjectsDialog";
import { StepTimelineDialog } from "@/components/StepTimelineDialog";
import { EditHistoryDialog } from "@/components/EditHistoryDialog";
import { UnflattenDialog } from "@/components/UnflattenDialog";
import { DEFAULT_SMART3D_LIGHTING, renderSmart3D } from "@/lib/smart3d/engine";
import {
  SMART3D_ADDABLE_MODELS,
  SMART3D_MODELS,
  getSmart3DModel,
} from "@/lib/smart3d/registry";
import {
  SILHOUETTE_MODEL_ID,
  loadCutoutImage,
  primeSilhouetteTexture,
  sampleCutoutImage,
} from "@/lib/smart3d/silhouette";
import { displayConfidence } from "@/lib/smart3d/types";
import { contextTitle, type ExtractionAction, type PropertiesContext } from "@/components/toolbarContext";
import {
  addHotspot,
  applyHotspots,
  cancelJob,
  getProject,
  JobCancelledError,
  mergeLayers,
  pollJobUntilDone,
  perspectiveScale,
  placeSurfaceText,
  previewDetectObjects,
  previewSelection,
  removeHotspot,
  removeObjectBackground,
  rerunExtractionStep,
  saveProject,
  scanHotspots,
  applyBackgroundVariation,
  applyShadowLayer,
  harmonizeLayer,
  startAutoDetectObjects,
  startExtractAll,
  startGrabObject,
  startGrabText,
  startRemoveBackground,
  startReInpaint,
  startTextSelect,
  uploadProjectImage,
  isLocalBackendMode,
  validateImageFileClient,
  type DetectedPreviewBox,
  type HarmonizeLayerRequest,
  type SelectionPreviewResult,
  type ShadowLayerRequest,
  type StepParamEdits,
} from "@/lib/api";
import { trapDialogFocus } from "@/lib/dialogFocus";
import { loadLocalFonts } from "@/lib/localFonts";
import { recognizeTextInBox } from "@/lib/ocrEngine";
import { rasterizeShapeLayers } from "@/lib/mergeShapes";
import {
  DEFAULT_TOOLBAR_LAYOUTS,
  loadPreferences,
  savePreferences,
  type AppPreferences,
  type ToolbarId,
} from "@/lib/preferences";
import { runPreflightAudit, type PreflightIssue } from "@/lib/preflight";
import { restoreProjectBeforeStep } from "@/lib/stepHistory";
import { mergeJobProject } from "@/lib/jobProjectMerge";
import { createBlankProject, isBlankProject } from "@/lib/blankProject";
import { samplePaintColour } from "@/lib/styleCopy";
import { useFullscreen } from "@/lib/useFullscreen";
import {
  clearActiveProjectPointer,
  exportProjectArchive,
  listRecentProjects,
  loadProjectFromDb,
  parseProjectArchive,
  restoreInitialProject,
  saveProjectToDb,
  type StoredProjectSummary,
} from "@/lib/projectStorage";
import {
  exportFlattenedImage,
  exportLayeredPsd,
  exportSvg,
  type ExportFormat,
} from "@/lib/export";
import { useEditorStore, type EditorTool, type ToolMode } from "@/store/editorStore";
import type {
  BoxPrompt,
  CopiedLayerStyle,
  ExtractionStep,
  JobStatusResponse,
  ObjectLayer,
  OcrGrabDetection,
  PointPrompt,
  PolygonPrompt,
  ProjectDocument,
  ShapeKind,
  Smart3DLayerData,
  TextLayer,
  UnflattenStageResponse,
} from "@/types/project";

/** One selection prompt the user drew and wants to check before the grab runs. */
type SelectionPrompt =
  | { point: PointPrompt }
  | { points: PointPrompt[] }
  | { box: BoxPrompt }
  | { polygon: PolygonPrompt }
  | { stroke: { points: { x: number; y: number }[]; width: number } };

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the mask file."));
    reader.readAsDataURL(file);
  });
}

function readImageSize(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new window.Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error("Could not read the mask image."));
    image.src = url;
  });
}

const CanvasStage = dynamic(
  () => import("@/components/CanvasStage").then((module) => module.CanvasStage),
  {
    ssr: false,
    loading: () => (
      <div className="flex flex-1 items-center justify-center bg-(--bg-canvas) text-xs text-(--text-muted)">
        Initializing Konva canvas...
      </div>
    ),
  }
);

interface ConfirmState {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  extraAction?: { label: string; onClick: () => void };
}

interface ToastState {
  kind: "success" | "error";
  message: string;
}

function ConfirmDialog({ state, onCancel }: { state: ConfirmState; onCancel: () => void }) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    cancelRef.current?.focus();
    // Keyboard focus must not walk out into the editor behind the scrim.
    const releaseTrap = dialogRef.current ? trapDialogFocus(dialogRef.current) : undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      releaseTrap?.();
    };
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-(--scrim) p-4"
      onMouseDown={onCancel}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-message"
        onMouseDown={(event) => event.stopPropagation()}
        className="w-full max-w-md rounded-xl border border-(--border-subtle) bg-(--bg-overlay) p-5 shadow-(--shadow-e3)"
      >
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-(--warning)" />
          <div>
            <h2 id="confirm-title" className="text-base font-bold text-(--text-primary)">
              {state.title}
            </h2>
            <p id="confirm-message" className="mt-2 text-sm text-(--text-secondary)">
              {state.message}
            </p>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          {state.extraAction ? (
            <button
              type="button"
              onClick={state.extraAction.onClick}
              className="min-h-10 rounded-md border border-(--border-subtle) bg-(--bg-elevated) px-3 text-xs font-medium text-(--text-secondary) hover:text-(--text-primary)"
            >
              {state.extraAction.label}
            </button>
          ) : null}
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="min-h-10 rounded-md border border-(--border-subtle) bg-(--bg-elevated) px-3 text-xs font-medium text-(--text-primary)"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={state.onConfirm}
            className="min-h-10 rounded-md bg-(--accent) px-3 text-xs font-medium text-white hover:bg-(--accent-hover)"
          >
            {state.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function Toast({ toast, onDismiss }: { toast: ToastState; onDismiss: () => void }) {
  return (
    <div
      role={toast.kind === "error" ? "alert" : "status"}
      className={`fixed bottom-4 right-4 z-50 flex max-w-sm items-start gap-2 rounded-xl border bg-(--bg-overlay) px-3 py-2.5 text-xs shadow-(--shadow-e3) ${
        toast.kind === "error"
          ? "border-(--danger)/60 text-(--text-primary)"
          : "border-(--success)/60 text-(--text-primary)"
      }`}
    >
      {toast.kind === "error" ? (
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-(--danger)" />
      ) : (
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-(--success)" />
      )}
      <span className="min-w-0 flex-1">{toast.message}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-(--text-muted) hover:text-(--text-primary)"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

export function EditorShell() {
  const {
    project,
    past,
    future,
    selectedLayerId,
    selectedLayerIds,
    editingTextId,
    toolMode,
    editorTool,
    shapeStyle,
    setSelectedLayerIds,
    setEditorTool,
    setShapeStyle,
    zoom,
    pan,
    showOriginalOverlay,
    jobProgress,
    setProject,
    resetProject,
    setSelectedLayerId,
    toggleLayerSelection,
    selectLayerRange,
    clearLayerSelection,
    setEditingTextId,
    setToolMode,
    setZoom,
    setPan,
    setShowOriginalOverlay,
    setJobProgress,
    updateObjectLayer,
    updateTextLayer,
    updateBackground,
    toggleLayerVisibility,
    toggleLayerLock,
    deleteLayer,
    moveLayerOrder,
    setDilationRadius,
    setInpaintMode,
    setQualityMode,
    undo,
    redo,
    clearEditorHistory,
    alignLayers,
    distributeLayers,
    reorderLayerRelative,
    guides,
    loadGuidesForProject,
    addGuide,
    moveGuide,
    removeGuide,
    clearGuides,
    setLayerOrder,
    copiedStyle,
    setCopiedStyle,
  } = useEditorStore();

  const [uploading, setUploading] = useState(false);
  // True while a file is hovering the window, so the drop target can announce
  // itself. Depth counting keeps child dragenter/leave pairs from flickering it.
  const [dropActive, setDropActive] = useState(false);
  const dragDepth = useRef(0);
  const archiveInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
  const [exportStatus, setExportStatus] = useState<ExportStatus>("idle");
  const [toast, setToast] = useState<ToastState | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [merging, setMerging] = useState(false);
  const [detectPreview, setDetectPreview] = useState<DetectedPreviewBox[] | null>(null);
  const [selectionPreview, setSelectionPreview] = useState<SelectionPreviewResult | null>(
    null
  );
  const [selectionBusy, setSelectionBusy] = useState(false);
  const selectionPromptRef = useRef<SelectionPrompt | null>(null);
  // Ranked selection candidates (report §12.5): Tab cycles the shown mask without
  // re-running the segmentation.
  const selectionPreviewRef = useRef<SelectionPreviewResult | null>(null);
  const candidateIndexRef = useRef(0);
  const [shadowBusy, setShadowBusy] = useState(false);
  const [harmonizeBusy, setHarmonizeBusy] = useState(false);
  const [depthBusy, setDepthBusy] = useState(false);
  const [variationsBusy, setVariationsBusy] = useState(false);
  const [variationsDismissed, setVariationsDismissed] = useState(false);
  // A new plate revision brings new ranked candidates: show the strip again.
  const plateRevision = project?.background.plateRevision ?? 0;
  useEffect(() => {
    setVariationsDismissed(false);
  }, [plateRevision]);
  const [batchOpen, setBatchOpen] = useState(false);
  const [commandsOpen, setCommandsOpen] = useState(false);
  const { isFullscreen, toggle: toggleFullscreen } = useFullscreen();
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [preflightOpen, setPreflightOpen] = useState(false);
  const [recentOpen, setRecentOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [editHistoryOpen, setEditHistoryOpen] = useState(false);
  const [unflattenOpen, setUnflattenOpen] = useState(false);
  const [mobileDrawer, setMobileDrawer] = useState<"none" | "layers" | "inspector">("none");
  const [preferences, setPreferences] = useState<AppPreferences>(() => loadPreferences());
  const [recentProjects, setRecentProjects] = useState<StoredProjectSummary[]>([]);
  const [maskLock, setMaskLock] = useState<{ name: string; dataUrl: string } | null>(null);
  const [selectedHotspotIds, setSelectedHotspotIds] = useState<string[]>([]);
  const [showHotspots, setShowHotspots] = useState(true);
  const [hotspotBusy, setHotspotBusy] = useState(false);
  const [hotspotNotice, setHotspotNotice] = useState<string | null>(null);
  const [editInstruction, setEditInstruction] = useState("");
  const [aiOpen, setAiOpen] = useState(false);
  const [mcpOpen, setMcpOpen] = useState(false);
  const [colorWheelOpen, setColorWheelOpen] = useState(false);
  // Defined before the hydrated/project early return so hook order stays stable.
  const dismissJobError = useCallback(() => setJobProgress({ error: null }), [setJobProgress]);
  const [objectBgBusy, setObjectBgBusy] = useState(false);
  const [propertiesContext, setPropertiesContext] = useState<PropertiesContext | null>(null);
  // The Position panel belongs to the Position tool. It opens when that tool is
  // clicked and closes when any other tool is chosen.
  const [positionToolOpen, setPositionToolOpen] = useState(false);
  // The canvas area that the floating text / shape toolbar moves within.
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  // Choosing any tool other than Position closes its panel.
  useEffect(() => {
    setPositionToolOpen(false);
  }, [toolMode, editorTool]);
  const [clipboardLayers, setClipboardLayers] = useState<(ObjectLayer | TextLayer)[]>([]);
  const [spacePanning, setSpacePanning] = useState(false);
  const cancelledJobRef = useRef(false);
  const activeJobIdRef = useRef<string | null>(null);
  // Monotonic token identifying the most recent job run. A superseded run must not
  // write its result over the document produced by a newer job.
  const jobRunRef = useRef(0);
  // Last document known to match the backend's copy. It is the merge baseline
  // when a job returns, so any editor edit made after this point (including one
  // made while a job is in flight) wins over the backend's older snapshot.
  const syncedProjectRef = useRef<ProjectDocument | null>(null);
  const detectPreviewProjectRef = useRef<string | null>(null);
  const preflightReport = useMemo(
    () => (project ? runPreflightAudit(project) : null),
    [project]
  );

  const projectId = project?.id ?? null;

  // The rebuilt UI uses one calm light theme; advanced theme switching stays in Preferences data only.
  useEffect(() => {
    document.documentElement.dataset.theme = "light";
  }, []);

  // Load the canvas guides saved for this project whenever the active project changes.
  useEffect(() => {
    if (!projectId) return;
    loadGuidesForProject(projectId);
  }, [projectId, loadGuidesForProject]);

  // A pending selection belongs to one tool and one project. Drop it when either changes.
  useEffect(() => {
    setSelectionPreview(null);
    selectionPromptRef.current = null;
    setSelectionBusy(false);
  }, [toolMode, projectId]);

  // Fetch auto-detect candidates once per project so the Click Grab tool can show
  // Photoshop-style hover previews before the user commits to a grab.
  useEffect(() => {
    if (!project || toolMode !== "click_grab" || showOriginalOverlay) return;
    if (detectPreviewProjectRef.current === project.id) return;
    detectPreviewProjectRef.current = project.id;
    previewDetectObjects(project.id)
      .then((boxes) => setDetectPreview(boxes.length > 0 ? boxes : null))
      .catch(() => setDetectPreview(null));
  }, [project, toolMode, showOriginalOverlay]);

  const refreshRecents = useCallback(() => {
    void listRecentProjects()
      .then(setRecentProjects)
      .catch(() => setRecentProjects([]));
  }, []);

  const handleUpdatePreferences = useCallback((next: AppPreferences) => {
    setPreferences(next);
    savePreferences(next);
  }, []);

  const showInspector = useCallback(() => {
    setPreferences((current) => {
      if (current.toolbars.inspector.visible && !current.toolbars.inspector.collapsed) return current;
      const next: AppPreferences = {
        ...current,
        toolbars: {
          ...current.toolbars,
          inspector: { ...current.toolbars.inspector, visible: true, collapsed: false },
        },
      };
      savePreferences(next);
      return next;
    });
  }, []);

  const handleCaptureToolSelect = useCallback(
    (mode: ToolMode) => {
      // setEditorTool resets toolMode to "select" in the store, so it must run
      // BEFORE setToolMode(mode); the reverse order silently reverts every
      // capture tool back to Select and the canvas ignores its clicks.
      setEditorTool("select");
      setToolMode(mode);
      setPropertiesContext({ kind: "capture", tool: mode });
      showInspector();
    },
    [setToolMode, setEditorTool, showInspector]
  );

  const handleEditorToolSelect = useCallback(
    (tool: EditorTool) => {
      setEditorTool(tool);
      setToolMode("select");
      setPropertiesContext({ kind: "editor", tool });
      showInspector();
    },
    [setEditorTool, setToolMode, showInspector]
  );

  const handleOpenProperties = useCallback(
    (context?: PropertiesContext) => {
      const next =
        context ??
        (editorTool !== "select"
          ? ({ kind: "editor", tool: editorTool } as PropertiesContext)
          : ({ kind: "capture", tool: toolMode } as PropertiesContext));
      setPropertiesContext(next);
      showInspector();
      window.requestAnimationFrame(() => {
        document.querySelector("[data-editor-inspector]")?.scrollIntoView({ behavior: "smooth" });
      });
    },
    [editorTool, toolMode, showInspector]
  );

  useEffect(() => {
    // Register uploaded fonts and restore active IndexedDB project (or legacy localStorage copy).
    let cancelled = false;
    loadLocalFonts()
      .catch(() => [])
      .then(() => restoreInitialProject())
      .then((restored) => {
        if (cancelled) return;
        // The workspace always opens on a document. With nothing stored that
        // document is a blank canvas the user can drop an image onto.
        setProject(restored ?? createBlankProject(), false);
        refreshRecents();
        setHydrated(true);
      })
      .catch(() => {
        if (!cancelled) setHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshRecents, setProject]);

  useEffect(() => {
    if (!hydrated) return;
    // An untouched blank canvas has nothing worth restoring, and saving it would
    // clutter Recent projects with an empty entry every time the app opens.
    if (!project || isBlankProject(project)) {
      setSaveStatus("saved");
      return;
    }
    setSaveStatus("saving");
    const timeout = window.setTimeout(() => {
      saveProjectToDb(project)
        .then(() => {
          setSaveStatus("saved");
          refreshRecents();
        })
        .catch(() => setSaveStatus("unsaved"));
    }, 350);
    return () => window.clearTimeout(timeout);
  }, [project, hydrated, refreshRecents]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  // Pins that the scoped edit consumed disappear from the project; drop them from the chips.
  useEffect(() => {
    if (!project) return;
    const ids = new Set((project.hotspots ?? []).map((item) => item.id));
    setSelectedHotspotIds((prev) => {
      const next = prev.filter((id) => ids.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [project]);

  const runJob = useCallback(
    async (starter: () => Promise<JobStatusResponse>, selectNewestLayer = false) => {
      const runToken = ++jobRunRef.current;
      cancelledJobRef.current = false;
      activeJobIdRef.current = null;
      // Read before this run marks the job active: a job that is already running
      // still holds the backend's project lock.
      const otherJobRunning = useEditorStore.getState().jobProgress.active;
      setCancelling(false);
      try {
        setJobProgress({
          active: true,
          stage: "queued",
          progress: 5,
          message: "Starting pipeline...",
          error: null,
        });
        // The backend pipeline works on its own copy of the project. Push the
        // editor's current document first, so layers the user already moved,
        // edited or deleted are not replaced by the backend's stale copy when
        // this job's result comes back.
        const clientProject = useEditorStore.getState().project;
        if (clientProject && !otherJobRunning) {
          await saveProject(clientProject);
          syncedProjectRef.current = clientProject;
        }
        const initialJob = await starter();
        activeJobIdRef.current = initialJob.jobId;
        const updatedProject: ProjectDocument = await pollJobUntilDone(
          initialJob.jobId,
          (status) => {
            if (runToken !== jobRunRef.current) return;
            setJobProgress({
              active: status.stage !== "ready" && status.stage !== "error",
              stage: status.stage,
              progress: status.progress,
              message: status.message,
              error: status.error,
            });
          },
          300,
          () => cancelledJobRef.current
        );
        // A newer job took over while this one was running. Its result is stale:
        // applying it would replace the newer document and discard the user's edits.
        if (runToken !== jobRunRef.current) return;
        // Keep any layer the user moved or edited while the job was in flight.
        const mergedProject = mergeJobProject(
          updatedProject,
          syncedProjectRef.current,
          useEditorStore.getState().project
        );
        // The backend now holds the job's document; edits kept only on the
        // editor side differ from it and are pushed again with the next job.
        syncedProjectRef.current = updatedProject;
        setProject(mergedProject, true);
        if (selectNewestLayer && mergedProject.layerOrder.length > 0) {
          setSelectedLayerId(mergedProject.layerOrder[mergedProject.layerOrder.length - 1]);
        }
        setToolMode("select");
        setPropertiesContext(null);
        setJobProgress({
          active: false,
          stage: "ready",
          progress: 100,
          message: "Complete",
          error: null,
        });
      } catch (error) {
        if (runToken !== jobRunRef.current) return;
        if (error instanceof JobCancelledError) {
          setJobProgress({ active: false, stage: null, progress: 0, message: "", error: null });
          setToast({ kind: "success", message: "Job stopped. The project was left unchanged." });
        } else {
          const message = error instanceof Error ? error.message : "Unexpected pipeline error";
          setJobProgress({
            active: false,
            stage: "error",
            progress: 100,
            message,
            error: message,
          });
          setToast({ kind: "error", message });
        }
      } finally {
        if (runToken === jobRunRef.current) {
          activeJobIdRef.current = null;
          setCancelling(false);
        }
      }
    },
    [setJobProgress, setProject, setSelectedLayerId, setToolMode]
  );

  const handleUnflattenApplied = useCallback(
    (updated: ProjectDocument, stage: UnflattenStageResponse) => {
      // One history entry for the whole Unflatten apply, so Undo reverts it in one click.
      setProject(updated, true);
      setUnflattenOpen(false);
      setToolMode("select");
      setPropertiesContext(null);
      const newest = updated.layerOrder[updated.layerOrder.length - 1];
      if (newest) setSelectedLayerId(newest);
      setToast({
        kind: "success",
        message:
          stage.mode === "text"
            ? `Unflatten added ${stage.metrics.textCount} live text layers. Undo reverts it in one step.`
            : `Unflatten added ${stage.metrics.layerCount} raster layers. Undo reverts it in one step.`,
      });
    },
    [setProject, setSelectedLayerId, setToolMode]
  );

  const handleCancelJob = useCallback(async () => {
    cancelledJobRef.current = true;
    setCancelling(true);
    if (!activeJobIdRef.current) return;
    try {
      await cancelJob(activeJobIdRef.current);
    } catch {
      // Local polling will still stop; the cancel API failure is not worth blocking the user.
    }
  }, []);

  const handleUpload = async (file: File) => {
    setUploading(true);
    try {
      const document = await uploadProjectImage(file);
      document.dilationRadius = preferences.defaultDilationRadius;
      document.inpaintMode = preferences.defaultInpaintMode;
      document.qualityMode = preferences.defaultQualityMode;
      setProject(document, false);
      setMaskLock(null);
      setSelectedLayerId(null);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setToast({
        kind: "success",
        message: isLocalBackendMode()
          ? "Image opened locally. Drawing, layers and exports are ready; AI tools need a backend connection."
          : "Image ready. Choose a tool or run an AI action.",
      });
    } catch (error) {
      setToast({
        kind: "error",
        message: error instanceof Error ? error.message : "Failed to open that image.",
      });
    } finally {
      setUploading(false);
    }
  };

  const handleImportArchive = async (file: File) => {
    setUploading(true);
    try {
      const doc = await parseProjectArchive(file);
      setProject(doc, false);
      setMaskLock(null);
      setSelectedLayerId(null);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setToast({ kind: "success", message: `Opened project "${doc.name}".` });
    } catch (error) {
      setToast({
        kind: "error",
        message: error instanceof Error ? error.message : "Could not open project archive.",
      });
    } finally {
      setUploading(false);
    }
  };

  const handleOpenRecent = async (id: string) => {
    const doc = await loadProjectFromDb(id);
    if (!doc) {
      setToast({ kind: "error", message: "Saved project could not be loaded." });
      refreshRecents();
      return;
    }
    setProject(doc, false);
    setMaskLock(null);
    setSelectedLayerId(null);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setToast({ kind: "success", message: `Restored "${doc.name}".` });
  };

  const handleOpenMigratedProject = (doc: ProjectDocument) => {
    setProject(doc, false);
    setMaskLock(null);
    setSelectedLayerId(null);
    setSelectedLayerIds([]);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    refreshRecents();
    setToast({ kind: "success", message: `Opened migrated project "${doc.name}".` });
  };

  const handleRestoreStep = (step: ExtractionStep) => {
    if (!project) return;
    const restored = restoreProjectBeforeStep(project, step);
    setProject(restored, true);
    setSelectedLayerId(null);
    setSelectedLayerIds([]);
    setToast({ kind: "success", message: `Restored the state before “${step.label}”.` });
  };

  const handleReplayStep = (step: ExtractionStep, edits: StepParamEdits) => {
    if (!project) return;
    const restored = restoreProjectBeforeStep(project, step);
    setProject(restored, true);
    setSelectedLayerId(null);
    setSelectedLayerIds([]);
    setPropertiesContext(null);
    // The editor's restored document is pushed to the backend before the job runs.
    void runJob(() => rerunExtractionStep(restored.id, step, edits), true);
  };

  const selectedLayerCopies = (): (ObjectLayer | TextLayer)[] => {
    if (!project) return [];
    return [
      ...project.objects.filter((layer) => selectedLayerIds.includes(layer.id)),
      ...project.texts.filter((layer) => selectedLayerIds.includes(layer.id)),
    ];
  };

  const copySelectedLayers = (cut = false) => {
    if (!project) return false;
    const copies = selectedLayerCopies();
    if (copies.length === 0) return false;
    setClipboardLayers(copies);
    if (cut) {
      const ids = new Set(copies.map((layer) => layer.id));
      const next = JSON.parse(JSON.stringify(project)) as ProjectDocument;
      next.objects = next.objects.filter((layer) => !ids.has(layer.id));
      next.texts = next.texts.filter((layer) => !ids.has(layer.id));
      next.layerOrder = next.layerOrder.filter((id) => !ids.has(id));
      setProject(next, true);
      setSelectedLayerId(null);
      setSelectedLayerIds([]);
      setToast({
        kind: "success",
        message: `${copies.length} layer${copies.length === 1 ? "" : "s"} cut to clipboard.`,
      });
    } else {
      setToast({
        kind: "success",
        message: `${copies.length} layer${copies.length === 1 ? "" : "s"} copied.`,
      });
    }
    return true;
  };

  const pasteClipboardLayers = () => {
    if (!project || clipboardLayers.length === 0) return false;
    const next = JSON.parse(JSON.stringify(project)) as ProjectDocument;
    const newIds: string[] = [];
    for (const source of clipboardLayers) {
      const layer = JSON.parse(JSON.stringify(source)) as ObjectLayer | TextLayer;
      layer.x += 24;
      layer.y += 24;
      layer.id =
        layer.type === "object"
          ? `obj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
          : `txt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      layer.name = `${source.name} copy`;
      if (layer.type === "object") next.objects.push(layer as ObjectLayer);
      else next.texts.push(layer as TextLayer);
      next.layerOrder.push(layer.id);
      newIds.push(layer.id);
    }
    setProject(next, true);
    setSelectedLayerIds(newIds);
    setToast({
      kind: "success",
      message: `${newIds.length} layer${newIds.length === 1 ? "" : "s"} pasted.`,
    });
    return true;
  };

  const duplicateSelectedLayers = () => {
    if (copySelectedLayers(false)) pasteClipboardLayers();
  };

  const spacePanRestoreToolRef = useRef<ToolMode | null>(null);

  useEffect(() => {
    if (!spacePanning) return;
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.repeat) return;
      if (spacePanRestoreToolRef.current) setToolMode(spacePanRestoreToolRef.current);
      spacePanRestoreToolRef.current = null;
      setSpacePanning(false);
    };
    window.addEventListener("keyup", onKeyUp);
    return () => window.removeEventListener("keyup", onKeyUp);
  }, [setToolMode, spacePanning]);

  // Full screen works in every state, including while a dialog is open. F11 is
  // intercepted so the browser's own full-screen toggle does not fire on top of
  // ours.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "F11") {
        event.preventDefault();
        toggleFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleFullscreen]);

  useEffect(() => {
    if (
      !project ||
      confirmState ||
      commandsOpen ||
      prefsOpen ||
      helpOpen ||
      batchOpen ||
      preflightOpen ||
      aiOpen ||
      mcpOpen
    ) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const element = event.target as HTMLElement | null;
      const tag = element?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || element?.isContentEditable) return;

      if (event.code === "Space" && !spacePanRestoreToolRef.current) {
        event.preventDefault();
        spacePanRestoreToolRef.current = toolMode === "pan" ? "select" : toolMode;
        setToolMode("pan");
        setSpacePanning(true);
        return;
      }

      if (event.ctrlKey || event.metaKey) {
        const key = event.key.toLowerCase();
        if (key === "c" && copySelectedLayers(false)) {
          event.preventDefault();
          return;
        }
        if (key === "x" && copySelectedLayers(true)) {
          event.preventDefault();
          return;
        }
        if (key === "v" && pasteClipboardLayers()) {
          event.preventDefault();
          return;
        }
        if (key === "d") {
          event.preventDefault();
          duplicateSelectedLayers();
          return;
        }
        if (key === "a") {
          event.preventDefault();
          const ids = project.layerOrder.filter((id) => id !== "background");
          setSelectedLayerIds(ids);
          return;
        }
        if (key === "s") {
          event.preventDefault();
          void exportProjectArchive(project)
            .then(() => setToast({ kind: "success", message: "Project archive saved." }))
            .catch(() => setToast({ kind: "error", message: "Could not save the project archive." }));
          return;
        }
        if (key === "k") {
          event.preventDefault();
          setCommandsOpen(true);
          return;
        }
        if (key === "z") {
          event.preventDefault();
          if (event.shiftKey) redo();
          else undo();
          return;
        }
        if (key === "y") {
          event.preventDefault();
          redo();
          return;
        }
        if (key === "r") {
          event.preventDefault();
          handleUpdatePreferences({ ...preferences, showRulers: !preferences.showRulers });
          return;
        }
        if (key === "0") {
          event.preventDefault();
          setZoom(1);
          setPan({ x: 0, y: 0 });
          return;
        }
        if (key === "=" || key === "+") {
          event.preventDefault();
          setZoom(zoom + 0.15);
          return;
        }
        if (key === "-") {
          event.preventDefault();
          setZoom(zoom - 0.15);
          return;
        }
      }

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandsOpen(true);
        return;
      }
      if (event.key === "?") {
        event.preventDefault();
        setHelpOpen(true);
        return;
      }
      if (event.key === "Tab" && (selectionPreviewRef.current?.candidates.length ?? 0) > 1) {
        // Report §12.5: cycle the ranked candidate masks instead of forcing one guess.
        event.preventDefault();
        const preview = selectionPreviewRef.current;
        if (!preview) return;
        const nextIndex = (candidateIndexRef.current + 1) % preview.candidates.length;
        candidateIndexRef.current = nextIndex;
        const next = preview.candidates[nextIndex];
        const updated = {
          ...preview,
          maskPng: next.maskPng,
          label: next.label,
          confidence: next.score,
          selectedIndex: nextIndex,
        };
        selectionPreviewRef.current = updated;
        setSelectionPreview(updated);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        if (copiedStyle) {
          // The Style copy tool is holding a sampled style: Escape drops the
          // style first, so a new source can be picked without leaving the
          // tool and without wiping the selection.
          setCopiedStyle(null);
          setToast({ kind: "success", message: "Style copy cancelled." });
          return;
        }
        clearLayerSelection();
        handleCaptureToolSelect("select");
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        const deletableIds = selectedLayerIds.filter((id) => id !== "background");
        if (deletableIds.length > 0) {
          event.preventDefault();
          for (const id of deletableIds) deleteLayer(id);
        } else if (selectedLayerId && selectedLayerId !== "background") {
          event.preventDefault();
          deleteLayer(selectedLayerId);
        }
        return;
      }

      if (
        toolMode === "select" &&
        selectedLayerId &&
        selectedLayerId !== "background" &&
        !editingTextId &&
        !element?.closest('[role="toolbar"]') &&
        ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)
      ) {
        const step = event.shiftKey ? 10 : 1;
        const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
        const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
        const obj = project.objects.find((item) => item.id === selectedLayerId);
        if (obj && !obj.locked) {
          event.preventDefault();
          updateObjectLayer(obj.id, { x: obj.x + dx, y: obj.y + dy }, true);
          return;
        }
        const txt = project.texts.find((item) => item.id === selectedLayerId);
        if (txt && !txt.locked) {
          event.preventDefault();
          updateTextLayer(txt.id, { x: txt.x + dx, y: txt.y + dy }, true);
          return;
        }
      }

      if (!preferences.singleKeyShortcutsEnabled || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      const pressed = event.key.toLowerCase();
      for (const [mode, shortcutKey] of Object.entries(preferences.toolShortcuts) as [
        ToolMode,
        string,
      ][]) {
        if (shortcutKey === pressed) {
          handleCaptureToolSelect(mode);
          break;
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    project,
    selectedLayerId,
    selectedLayerIds,
    clipboardLayers,
    zoom,
    editingTextId,
    toolMode,
    confirmState,
    commandsOpen,
    prefsOpen,
    helpOpen,
    batchOpen,
    preflightOpen,
    aiOpen,
    mcpOpen,
    preferences,
    clearLayerSelection,
    deleteLayer,
    redo,
    handleCaptureToolSelect,
    setSelectedLayerIds,
    setToolMode,
    setZoom,
    setPan,
    undo,
    updateObjectLayer,
    updateTextLayer,
    handleUpdatePreferences,
    copiedStyle,
    setCopiedStyle,
  ]);

  /**
   * Style copy — sample a layer's appearance, then apply it to another layer.
   *
   * The colour is the part every layer kind can take, so it travels between
   * shapes, text layers and cutouts alike. The stroke and the shape geometry
   * travel only between vector shapes. Opacity always travels.
   *
   * A cutout keeps its colour in its own pixels, so its paint colour is
   * sampled from the image unless a tint already covers it.
   */
  const readLayerStyle = async (layerId: string): Promise<CopiedLayerStyle | null> => {
    const object = project?.objects.find((item) => item.id === layerId);
    if (object) {
      const shape = object.shape ?? undefined;
      if (shape) {
        return {
          fill: shape.fill,
          opacity: object.opacity,
          shape: {
            stroke: shape.stroke,
            strokeWidth: shape.strokeWidth,
            cornerRadius: shape.cornerRadius,
            sides: shape.sides,
            dash: [...shape.dash],
          },
        };
      }
      const fill = object.tint ?? (await samplePaintColour(object.imageUrl));
      if (!fill) return null;
      return {
        fill,
        opacity: object.opacity,
        tintStrength: object.tint ? (object.tintStrength ?? 1) : 1,
      };
    }
    const text = project?.texts.find((item) => item.id === layerId);
    if (text) return { fill: text.fill, opacity: text.opacity };
    return null;
  };

  const applyLayerStyle = (layerId: string, style: CopiedLayerStyle) => {
    const object = project?.objects.find((item) => item.id === layerId);
    if (object) {
      if (object.shape) {
        updateObjectLayer(layerId, {
          shape: {
            ...object.shape,
            ...(style.shape ?? {}),
            ...(style.fill ? { fill: style.fill } : {}),
          },
          opacity: style.opacity,
        });
        return;
      }
      updateObjectLayer(layerId, {
        ...(style.fill ? { tint: style.fill, tintStrength: style.tintStrength ?? 1 } : {}),
        opacity: style.opacity,
      });
      return;
    }
    const text = project?.texts.find((item) => item.id === layerId);
    if (text) {
      // Fill: None is a real instruction when copied from a text layer, so it
      // must clear the ink instead of being skipped like an absent colour.
      updateTextLayer(layerId, {
        fill: style.fill,
        opacity: style.opacity,
      });
    }
  };

  /**
   * Color Wheel plugin bridge — apply a picked colour to the current selection.
   * Shapes take it as a fill, cutouts as a tint (keeping their own pixels), and
   * text as its ink colour. Every kind of selected layer can therefore receive it.
   */
  const applyPluginColor = (color: string, target: ApplyTarget): ApplyResult => {
    const ids = selectedLayerIds.length > 0
      ? selectedLayerIds
      : selectedLayerId ? [selectedLayerId] : [];
    let applied = 0;
    let skipped = 0;
    for (const id of ids) {
      const object = project?.objects.find((item) => item.id === id);
      if (object) {
        if (object.shape) {
          // Vector shapes can take either colour channel directly.
          updateObjectLayer(id, {
            shape: { ...object.shape, ...(target === "fill" ? { fill: color } : { stroke: color }) },
          });
          applied += 1;
        } else if (target === "fill") {
          // A cutout keeps its pixels; the tint is its paint colour.
          updateObjectLayer(id, { tint: color, tintStrength: object.tintStrength ?? 1 });
          applied += 1;
        } else {
          skipped += 1;
        }
        continue;
      }
      const text = project?.texts.find((item) => item.id === id);
      if (text) {
        if (target === "fill") {
          updateTextLayer(id, { fill: color });
          applied += 1;
        } else {
          skipped += 1;
        }
      }
    }
    const label = target === "fill" ? "fill" : "stroke";
    return {
      applied,
      message: applied > 0
        ? `Applied ${color.toUpperCase()} ${label} to ${applied} layer${applied === 1 ? "" : "s"}.${skipped > 0 ? ` ${skipped} layer(s) have no stroke.` : ""}`
        : skipped > 0
          ? "Only vector shapes have a stroke. Select a shape to apply a stroke colour."
          : "Select one or more layers on the canvas first.",
    };
  };

  const handleStyleCopyPick = useCallback(
    async (layerId: string | null) => {
      if (!layerId) {
        setToast({ kind: "error", message: "Click a layer to sample its style." });
        return;
      }
      const layer =
        project?.objects.find((item) => item.id === layerId) ??
        project?.texts.find((item) => item.id === layerId);
      if (!layer) return;
      if (!copiedStyle) {
        const style = await readLayerStyle(layerId);
        if (!style) {
          setToast({ kind: "error", message: `There is no colour to copy from "${layer.name}".` });
          return;
        }
        setCopiedStyle(style);
        setToast({
          kind: "success",
          message: `Style copied from "${layer.name}". Click another layer to apply it — Esc cancels.`,
        });
        return;
      }
      applyLayerStyle(layerId, copiedStyle);
      setToast({ kind: "success", message: `Style applied to "${layer.name}".` });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, copiedStyle, setCopiedStyle]
  );

  const toggleRulers = useCallback(() => {
    handleUpdatePreferences({ ...preferences, showRulers: !preferences.showRulers });
  }, [handleUpdatePreferences, preferences]);

  // Hooks must run unconditionally, so every useCallback above stays before the
  // `hydrated` / `project` early returns below.
  // Hydration always installs a document (a blank canvas at minimum), so this
  // is a loading state rather than a start screen. It also narrows `project`
  // for everything below.
  if (!hydrated || !project) {
    return (
      <main className="flex min-h-screen w-full items-center justify-center bg-(--bg-canvas) text-xs text-(--text-muted)">
        Restoring workspace...
      </main>
    );
  }

  const performExport = async (format: ExportFormat) => {
    setExportStatus("exporting");
    try {
      if (format === "psd") await exportLayeredPsd(project);
      else if (format === "svg") await exportSvg(project);
      else if (format === "png2x") await exportFlattenedImage(project, "png", 2);
      else await exportFlattenedImage(project, format);
      setExportStatus("success");
      const label: Record<ExportFormat, string> = {
        png: "PNG",
        jpeg: "JPG",
        webp: "Optimized WebP",
        psd: "Layered PSD",
        svg: "Editable SVG (objects stay raster)",
        png2x: "PNG 2× upscale (no new detail)",
      };
      setToast({ kind: "success", message: `${label[format]} export downloaded.` });
    } catch (error) {
      setExportStatus("error");
      setToast({
        kind: "error",
        message: error instanceof Error ? `Export failed: ${error.message}` : "Export failed.",
      });
    }
  };

  const handleExport = async (format: ExportFormat) => {
    if (preflightReport && preflightReport.issues.length > 0) {
      setConfirmState({
        title: "Pre-flight found issues",
        message: `${preflightReport.issues.length} issue(s) were found (${
          preflightReport.issues.filter((issue) => issue.severity === "fail").length
        } blocking). Review them before export, or continue with the current layout.`,
        confirmLabel: "Export anyway",
        extraAction: {
          label: "Review issues",
          onClick: () => {
            setConfirmState(null);
            setPreflightOpen(true);
          },
        },
        onConfirm: () => {
          setConfirmState(null);
          void performExport(format);
        },
      });
      return;
    }
    await performExport(format);
  };

  const handleApplyPreflightFix = (issue: PreflightIssue) => {
    const action = issue.fixAction;
    if (action.type === "reset_scale") {
      updateObjectLayer(action.layerId, { scaleX: 1, scaleY: 1 }, true);
    } else if (action.type === "nudge_safe") {
      updateObjectLayer(action.layerId, { x: action.x, y: action.y }, true);
    } else {
      updateTextLayer(action.layerId, { fill: action.fill }, true);
    }
    setToast({ kind: "success", message: `Applied fix: ${issue.fixLabel}.` });
  };

  const handleMaskLockChange = async (file: File | null) => {
    if (!file) {
      setMaskLock(null);
      return;
    }
    if (file.type && file.type !== "image/png") {
      setToast({ kind: "error", message: "Use a PNG mask. Lossless pixels keep the lock exact." });
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setToast({ kind: "error", message: "The mask must be 8 MB or smaller." });
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const size = await readImageSize(dataUrl);
      if (size.width !== project.width || size.height !== project.height) {
        setToast({
          kind: "error",
          message: `Mask is ${size.width}×${size.height} px. Use ${project.width}×${project.height} px to match the image.`,
        });
        return;
      }
      setMaskLock({ name: file.name, dataUrl });
      setToast({
        kind: "success",
        message: `Mask lock on. White pixels may change; black pixels stay protected.`,
      });
    } catch (error) {
      setToast({
        kind: "error",
        message: error instanceof Error ? error.message : "Could not read the mask.",
      });
    }
  };

  const handleOpenBatchProject = async (projectId: string) => {
    try {
      const doc = await getProject(projectId);
      setProject(doc, false);
      setSelectedLayerId(null);
      setEditingTextId(null);
      setMaskLock(null);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setBatchOpen(false);
      setToast({ kind: "success", message: "Batch result opened in the editor." });
    } catch (error) {
      setToast({
        kind: "error",
        message: error instanceof Error ? error.message : "Could not open the batch result.",
      });
    }
  };

  const handleNewProject = () => {
    if (isBlankProject(project)) {
      setToast({ kind: "success", message: "Already on a blank canvas." });
      return;
    }
    setConfirmState({
      title: "Start a new canvas?",
      message:
        "This clears the workspace and leaves you on a blank canvas. Your current project stays in Recent projects unless you delete it.",
      confirmLabel: "Start blank canvas",
      extraAction: {
        label: "Save .json archive",
        onClick: () => {
          void exportProjectArchive(project)
            .then(() => setToast({ kind: "success", message: "Project archive downloaded." }))
            .catch(() => setToast({ kind: "error", message: "Could not save the project archive." }));
        },
      },
      onConfirm: () => {
        clearActiveProjectPointer();
        resetProject();
        refreshRecents();
        setConfirmState(null);
        setToast({ kind: "success", message: "Blank canvas ready. Drop an image to begin." });
      },
    });
  };

  const runWithOverwriteCheck = (options: {
    existingCount: number;
    noun: string;
    starter: () => Promise<JobStatusResponse>;
  }) => {
    if (options.existingCount === 0) {
      void runJob(options.starter, true);
      return;
    }
    setConfirmState({
      title: `Replace ${options.existingCount} ${options.noun}?`,
      message:
        "This action replaces existing layers. You can undo it afterwards, but any inline text edits made since the last save will be replaced.",
      confirmLabel: "Replace layers",
      onConfirm: () => {
        setConfirmState(null);
        void runJob(options.starter, true);
      },
    });
  };

  const handleToolbarLayoutChange = (
    id: ToolbarId,
    patch: Partial<AppPreferences["toolbars"][ToolbarId]>
  ) => {
    handleUpdatePreferences({
      ...preferences,
      toolbars: {
        ...preferences.toolbars,
        [id]: { ...preferences.toolbars[id], ...patch },
      },
    });
  };

  const handleResetToolbarLayouts = () => {
    handleUpdatePreferences({
      ...preferences,
      toolbars: JSON.parse(JSON.stringify(DEFAULT_TOOLBAR_LAYOUTS)),
    });
    setToast({ kind: "success", message: "Floating toolbars restored to their default layout." });
  };

  const sourceLayerId =
    selectedLayerId && selectedLayerId !== "background" ? selectedLayerId : "background";

  /** Detect the object area and show it before anything changes in the project. */
  const requestSelectionPreview = async (prompt: SelectionPrompt) => {
    if (selectionBusy) return;
    setSelectionBusy(true);
    try {
      const result = await previewSelection(project.id, {
        ...prompt,
        sourceLayerId,
        maskPng: maskLock?.dataUrl,
      });
      selectionPromptRef.current = prompt;
      selectionPreviewRef.current = result;
      candidateIndexRef.current = 0;
      setSelectionPreview(result);
    } catch (error) {
      setSelectionPreview(null);
      selectionPromptRef.current = null;
      setToast({
        kind: "error",
        message:
          error instanceof Error ? error.message : "Could not find an object in that area.",
      });
    } finally {
      setSelectionBusy(false);
    }
  };

  const handleGrabPoint = (point: PointPrompt) => {
    void requestSelectionPreview({ point });
  };

  const handleGrabPoints = (points: PointPrompt[]) => {
    void requestSelectionPreview({ points });
  };

  const handleGrabStroke = (stroke: { points: { x: number; y: number }[]; width: number }) => {
    void requestSelectionPreview({ stroke });
  };

  const handleSelectionMaskChange = (maskDataUrl: string) => {
    const next = selectionPreviewRef.current
      ? { ...selectionPreviewRef.current, maskPng: maskDataUrl }
      : null;
    selectionPreviewRef.current = next;
    setSelectionPreview(next);
  };

  const handleCancelSelection = () => {
    setSelectionPreview(null);
    selectionPreviewRef.current = null;
    selectionPromptRef.current = null;
  };

  /** The user confirmed the area: grab exactly that mask, not a fresh guess. */
  const handleCommitSelection = () => {
    const preview = selectionPreview;
    const prompt = selectionPromptRef.current;
    if (!preview || !prompt) return;
    setSelectionPreview(null);
    selectionPromptRef.current = null;
    void runJob(
      () =>
        startGrabObject(project.id, {
          ...prompt,
          sourceLayerId,
          autoInpaint: true,
          dilationRadius: project.dilationRadius,
          inpaintMode: project.inpaintMode,
          maskPng: preview.maskPng,
        }),
      true
    );
  };

  /** Report §16: create/restyle/remove the object's synthetic shadow layer. */
  const handleApplyShadow = async (params: ShadowLayerRequest) => {
    setShadowBusy(true);
    try {
      const updated = await applyShadowLayer(project.id, params);
      setProject(updated, true);
      setToast({ kind: "success", message: params.remove ? "Shadow removed." : "Shadow updated." });
    } catch (error) {
      setToast({
        kind: "error",
        message: error instanceof Error ? error.message : "Could not update the shadow.",
      });
    } finally {
      setShadowBusy(false);
    }
  };

  /** Report §16.5: reversible scene tone match on a cutout (original preserved). */
  const handleHarmonize = async (params: HarmonizeLayerRequest) => {
    setHarmonizeBusy(true);
    try {
      const updated = await harmonizeLayer(project.id, params);
      setProject(updated, true);
      setToast({
        kind: "success",
        message: params.remove ? "Lighting match reverted." : "Lighting matched to the scene.",
      });
    } catch (error) {
      setToast({
        kind: "error",
        message: error instanceof Error ? error.message : "Could not match the lighting.",
      });
    } finally {
      setHarmonizeBusy(false);
    }
  };

  /** Report §15.5: suggest a depth-matched scale for the object where it sits now. */
  const handleMatchDepth = async (layerId: string) => {
    const obj = project.objects.find((item) => item.id === layerId);
    if (!obj) return;
    const sourceX = obj.originalBbox.x + obj.originalBbox.width / 2;
    const sourceY = obj.originalBbox.y + obj.originalBbox.height / 2;
    const destX = obj.x + (obj.width * (obj.scaleX || 1)) / 2;
    const destY = obj.y + (obj.height * (obj.scaleY || 1)) / 2;
    setDepthBusy(true);
    try {
      const result = await perspectiveScale(
        project.id,
        { x: sourceX, y: sourceY },
        { x: destX, y: destY }
      );
      const clamped = Math.min(3, Math.max(0.3, result.suggestedScale));
      updateObjectLayer(obj.id, { scaleX: clamped, scaleY: clamped }, true);
      setToast({
        kind: "success",
        message: `Scale set to ${Math.round(clamped * 100)}% — ${result.note}`,
      });
    } catch (error) {
      setToast({
        kind: "error",
        message: error instanceof Error ? error.message : "Could not estimate a depth scale.",
      });
    } finally {
      setDepthBusy(false);
    }
  };

  /** Report §14.9: switch the plate to a ranked alternative reconstruction. */
  const handleApplyVariation = async (variationId: string) => {
    setVariationsBusy(true);
    try {
      const updated = await applyBackgroundVariation(project.id, variationId);
      setProject(updated, true);
      setToast({ kind: "success", message: "Background switched." });
    } catch (error) {
      setToast({
        kind: "error",
        message: error instanceof Error ? error.message : "Could not switch the background.",
      });
    } finally {
      setVariationsBusy(false);
    }
  };

  const handleGrabTextBox = (box: BoxPrompt) => {
    const originalImageUrl = project.originalImageUrl;
    void runJob(async () => {
      // Read the boxed words with the local Tesseract engine first. The text
      // and its line boxes go to the backend, which builds editable text
      // layers. If the browser OCR cannot start or reads nothing, fall back to
      // the backend OCR.
      let detections: OcrGrabDetection[] | undefined;
      try {
        setJobProgress({
          active: true,
          stage: "ocr",
          progress: 15,
          message: "Reading text in the box (local OCR)...",
          error: null,
        });
        detections = await recognizeTextInBox(originalImageUrl, box);
        if (detections.length === 0) {
          // Nothing legible to the local English pass (for example Chinese
          // text or a very stylised font). Let the backend's PP-OCRv4 models
          // try the same box; the job reports a clear error if they find
          // nothing either.
          console.warn("Local OCR found no words in the box; trying backend OCR.");
          detections = undefined;
        }
      } catch (error) {
        console.warn("Local OCR failed; using backend OCR instead.", error);
        detections = undefined;
      }
      return startGrabText(project.id, {
        box,
        detections,
        autoInpaint: true,
        dilationRadius: project.dilationRadius,
        inpaintMode: project.inpaintMode,
      });
    }, true);
  };

  const handleRemoveBackground = (replacement: "white" | "transparent") => {
    void runJob(
      () =>
        startRemoveBackground(project.id, {
          replacement,
          keepExistingLayers: true,
          dilationRadius: project.dilationRadius,
        }),
      true
    );
  };

  const handleEraseObject = (point: PointPrompt) => {
    void runJob(
      () =>
        startGrabObject(project.id, {
          point,
          discardLayer: true,
          autoInpaint: true,
          dilationRadius: project.dilationRadius,
          inpaintMode: project.inpaintMode,
          maskPng: maskLock?.dataUrl,
        })
    );
  };

  const handleGrabBox = (box: BoxPrompt) => {
    void requestSelectionPreview({ box });
  };

  const handleGrabPolygon = (polygon: PolygonPrompt) => {
    void requestSelectionPreview({ polygon });
  };

  const createTextLayer = (x: number, y: number): TextLayer => ({
    id: `txt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    type: "text",
    name: "Text",
    text: "Your text",
    x: Math.max(0, x - 90),
    y: Math.max(0, y - 18),
    width: 240,
    height: 44,
    polygon: [],
    rotation: 0,
    fontSize: 32,
    fontFamily: "Inter",
    fontWeight: 700,
    fontStyle: "normal",
    fill: "#111827",
    align: "left",
    lineHeight: 1.2,
    letterSpacing: 0,
    opacity: 1,
    visible: true,
    locked: false,
    maskUrl: "",
    confidence: 1,
    matchedFonts: [],
    warp: null,
  });

  const createShapeLayer = (kind: ShapeKind, x: number, y: number): ObjectLayer => {
    // The ellipse tool is presented as "Circle", so it starts square — the same
    // way a circle tool behaves in the other editors.
    const circle = kind === "ellipse";
    const width = kind === "line" ? 220 : circle ? 160 : 180;
    const height = kind === "line" ? 8 : circle ? 160 : 140;
    const name = kind === "ellipse" ? "Circle" : `${kind[0].toUpperCase()}${kind.slice(1)}`;
    return {
      id: `shape_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      type: "object",
      name,
      imageUrl: "",
      maskUrl: "",
      x: Math.max(0, x - width / 2),
      y: Math.max(0, y - height / 2),
      width,
      height,
      originalBbox: { x: Math.max(0, x - width / 2), y: Math.max(0, y - height / 2), width, height },
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      opacity: 1,
      visible: true,
      locked: false,
      confidence: 1,
      tint: null,
      tintStrength: 0.8,
      sourcePrompt: "editor_tool",
      shape: { ...shapeStyle, kind },
      origin: "shape",
    };
  };

  const commitNewLayer = (layer: ObjectLayer | TextLayer) => {
    const next = JSON.parse(JSON.stringify(project)) as ProjectDocument;
    if (layer.type === "object") next.objects.push(layer as ObjectLayer);
    else next.texts.push(layer as TextLayer);
    next.layerOrder.push(layer.id);
    setProject(next, true);
    setSelectedLayerId(layer.id);
    setEditorTool("select");
    setPropertiesContext({ kind: "editor", tool: "select" });
    // Must come after setEditorTool — the store's setEditorTool resets
    // editingTextId to null, which would close the editor we just opened.
    if (layer.type === "text") setEditingTextId(layer.id);
    setToast({
      kind: "success",
      message:
        layer.type === "text"
          ? `${layer.name} added. Type to replace the copy.`
          : `${layer.name} added. Refine it in Properties.`,
    });
  };

  const handleAddNewLayer = () => {
    const transparentPixel =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const index = project.objects.filter((layer) => layer.origin === "shape" && !layer.shape).length + 1;
    const layer: ObjectLayer = {
      id: `layer_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      type: "object",
      name: `Layer ${index}`,
      imageUrl: transparentPixel,
      maskUrl: "",
      x: 0,
      y: 0,
      width: project.width,
      height: project.height,
      originalBbox: { x: 0, y: 0, width: project.width, height: project.height },
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      opacity: 1,
      visible: true,
      locked: false,
      confidence: 1,
      tint: null,
      tintStrength: 0,
      sourcePrompt: "new_layer",
      shape: null,
      origin: "shape",
    };
    commitNewLayer(layer);
  };

  /**
   * The selected cutout that can be turned into a silhouette-based 3D layer.
   * Plain lookup, not a hook: this code sits after an early return.
   */
  const convertibleObject =
    project && selectedLayerId
      ? project.objects.find(
          (o) => o.id === selectedLayerId && !o.smart3d && !o.shape && Boolean(o.imageUrl)
        ) ?? null
      : null;

  /**
   * Converts any selected object cutout into a 3D Smart Layer: sample its
   * alpha silhouette and colours locally, prime the front-face texture, then
   * add a layer at the same bounds with the original kept but hidden.
   */
  const handleConvertObjectTo3D = async () => {
    const obj = convertibleObject;
    const def = getSmart3DModel(SILHOUETTE_MODEL_ID);
    if (!obj || !def) return;
    try {
      const image = await loadCutoutImage(obj.imageUrl);
      const sampled = sampleCutoutImage(image);
      if (sampled.spec.contour.length < 6) {
        setToast({ kind: "error", message: "The selected layer has no usable cutout outline to extrude." });
        return;
      }
      await primeSilhouetteTexture(obj.imageUrl);

      const partConfidence: Record<string, number> = {};
      const regionConfidence: Smart3DLayerData["regionConfidence"] = {};
      for (const partId of def.parts) {
        const evidence = def.partEvidence[partId];
        partConfidence[partId] = evidence?.confidence ?? 0;
        regionConfidence[partId] = displayConfidence(evidence);
      }

      const data: Smart3DLayerData = {
        modelId: SILHOUETTE_MODEL_ID,
        spec: { ...sampled.spec, textureUrl: obj.imageUrl },
        camera: {
          position: [...def.defaultCamera.position] as [number, number, number],
          target: [...def.defaultCamera.target] as [number, number, number],
          fov: def.defaultCamera.fov,
        },
        explodeFactor: 0,
        partOverrides: {},
        regionConfidence,
        partConfidence,
        selectedPartId: null,
        revision: 1,
        lighting: { ...DEFAULT_SMART3D_LIGHTING },
        contractVersion: def.provenance.contractVersion,
      };
      const imageUrl = renderSmart3D(data, obj.width, obj.height);
      if (!imageUrl) {
        setToast({ kind: "error", message: "3D rendering is unavailable: WebGL could not start." });
        return;
      }

      const layer: ObjectLayer = {
        id: `smart3d_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        type: "object",
        name: `${obj.name} (3D)`,
        imageUrl,
        maskUrl: "",
        x: obj.x,
        y: obj.y,
        width: obj.width,
        height: obj.height,
        originalBbox: { ...obj.originalBbox },
        rotation: obj.rotation,
        scaleX: obj.scaleX,
        scaleY: obj.scaleY,
        opacity: obj.opacity,
        visible: true,
        locked: false,
        confidence: Math.min(obj.confidence, sampled.componentRatio),
        tint: null,
        tintStrength: 0,
        sourcePrompt: "smart3d-silhouette",
        shape: null,
        smart3d: data,
        origin: "smart3d",
      };
      commitNewLayer(layer);
      showInspector();
      updateObjectLayer(obj.id, { visible: false }, true);
      setToast({
        kind: "success",
        message:
          "3D silhouette proxy added — orbit, relight and explode it in Properties. The original cutout is kept but hidden.",
      });
    } catch (error) {
      setToast({
        kind: "error",
        message: error instanceof Error ? error.message : "Could not build a 3D layer from this object.",
      });
    }
  };

  const handleAddSmart3DLayer = (modelId: string) => {
    const def = SMART3D_MODELS[modelId];
    if (!def) return;
    const size = Math.max(240, Math.min(460, Math.round(Math.min(project.width, project.height) * 0.55)));
    const partConfidence: Record<string, number> = {};
    const regionConfidence: Smart3DLayerData["regionConfidence"] = {};
    for (const partId of def.parts) {
      const evidence = def.partEvidence[partId];
      partConfidence[partId] = evidence?.confidence ?? 0;
      regionConfidence[partId] = displayConfidence(evidence);
    }
    const data: Smart3DLayerData = {
      modelId,
      spec: { ...def.defaultSpec },
      camera: {
        position: [...def.defaultCamera.position] as [number, number, number],
        target: [...def.defaultCamera.target] as [number, number, number],
        fov: def.defaultCamera.fov,
      },
      explodeFactor: 0,
      partOverrides: {},
      regionConfidence,
      partConfidence,
      selectedPartId: null,
      revision: 1,
      lighting: { ...DEFAULT_SMART3D_LIGHTING },
      contractVersion: def.provenance.contractVersion,
    };
    const imageUrl = renderSmart3D(data, size, size);
    if (!imageUrl) {
      setToast({ kind: "error", message: "3D rendering is unavailable: WebGL could not start in this browser." });
      return;
    }
    const x = Math.max(0, Math.round((project.width - size) / 2));
    const y = Math.max(0, Math.round((project.height - size) / 2));
    const layer: ObjectLayer = {
      id: `smart3d_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      type: "object",
      name: def.label,
      imageUrl,
      maskUrl: "",
      x,
      y,
      width: size,
      height: size,
      originalBbox: { x, y, width: size, height: size },
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      opacity: 1,
      visible: true,
      locked: false,
      confidence: 1,
      tint: null,
      tintStrength: 0,
      sourcePrompt: "smart3d",
      shape: null,
      smart3d: data,
      origin: "smart3d",
    };
    commitNewLayer(layer);
    showInspector();
    setToast({
      kind: "success",
      message: `${def.label} 3D Smart Layer added. Orbit, explode and recolour its parts in Properties.`,
    });
  };

  const handleEditorCreate = (tool: EditorTool, x: number, y: number) => {
    if (!project || tool === "select" || tool === "image") return;
    commitNewLayer(tool === "text" ? createTextLayer(x, y) : createShapeLayer(tool as ShapeKind, x, y));
  };

  const handleAddImageFile = async (file: File) => {
    const error = validateImageFileClient(file);
    if (error) {
      setToast({ kind: "error", message: error });
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const size = await readImageSize(dataUrl);
      const maxW = Math.min(project.width, 480);
      const scale = Math.min(1, maxW / size.width);
      const width = Math.max(8, Math.round(size.width * scale));
      const height = Math.max(8, Math.round(size.height * scale));
      const layer: ObjectLayer = {
        id: `img_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        type: "object",
        name: file.name.replace(/\.[^.]+$/, "").slice(0, 48) || "Image",
        imageUrl: dataUrl,
        maskUrl: dataUrl,
        x: Math.round((project.width - width) / 2),
        y: Math.round((project.height - height) / 2),
        width,
        height,
        originalBbox: { x: 0, y: 0, width, height },
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        opacity: 1,
        visible: true,
        locked: false,
        confidence: 1,
        tint: null,
        tintStrength: 0.8,
        sourcePrompt: "user_upload",
        origin: "upload",
      };
      commitNewLayer(layer);
    } catch (err) {
      setToast({ kind: "error", message: err instanceof Error ? err.message : "Could not add that image." });
    }
  };

  const handleRemoveObjectBackground = async () => {
    if (!project || !selectedLayerId || selectedLayerId === "background") return;
    setObjectBgBusy(true);
    try {
      setProject(await removeObjectBackground(project.id, selectedLayerId), true);
      setToast({ kind: "success", message: "Background removed from the selected object." });
    } catch (err) {
      setToast({ kind: "error", message: err instanceof Error ? err.message : "Could not remove the object background." });
    } finally {
      setObjectBgBusy(false);
    }
  };

  const handleScanHotspots = async () => {
    if (!project || hotspotBusy) return;
    setHotspotBusy(true);
    setHotspotNotice(null);
    try {
      const data = await scanHotspots(project.id, { maxHotspots: 6 });
      setProject({ ...project, hotspots: data.hotspots }, false);
      setSelectedHotspotIds([]);
      setShowHotspots(true);
      handleCaptureToolSelect("hotspot_edit");
      setHotspotNotice(
        data.hotspots.length > 0
          ? `${data.hotspots.length} pins placed. ${data.note}`
          : "No objects found. Click the image to add a pin."
      );
    } catch (error) {
      setToast({
        kind: "error",
        message: error instanceof Error ? `Scan failed: ${error.message}` : "Scan failed.",
      });
    } finally {
      setHotspotBusy(false);
    }
  };

  const handleAddHotspotPoint = async (point: PointPrompt) => {
    if (!project || hotspotBusy) return;
    setHotspotBusy(true);
    try {
      const data = await addHotspot(project.id, { point });
      setProject({ ...project, hotspots: data.hotspots }, false);
      setHotspotNotice("Pin added. Click it to select it.");
    } catch (error) {
      setToast({
        kind: "error",
        message: error instanceof Error ? `Could not add the pin: ${error.message}` : "Could not add the pin.",
      });
    } finally {
      setHotspotBusy(false);
    }
  };

  const handleToggleHotspot = (id: string) => {
    setSelectedHotspotIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleRemoveHotspot = async (id: string) => {
    if (!project) return;
    try {
      const doc = await removeHotspot(project.id, id);
      setProject(doc, true);
      setSelectedHotspotIds((prev) => prev.filter((item) => item !== id));
      setHotspotNotice("Pin dismissed.");
    } catch (error) {
      setToast({
        kind: "error",
        message: error instanceof Error ? `Could not dismiss the pin: ${error.message}` : "Could not dismiss the pin.",
      });
    }
  };

  const handleAddSurfaceText = async () => {
    if (!project) return;
    if (selectedHotspotIds.length !== 1) {
      setToast({ kind: "error", message: "Select one white circle to place text on it." });
      return;
    }
    setHotspotBusy(true);
    try {
      const doc = await placeSurfaceText(project.id, {
        hotspotId: selectedHotspotIds[0],
        text: "YOUR TEXT",
        fontFamily: "Inter",
        fontWeight: 800,
        fill: "#FFFFFF",
      });
      const created = doc.texts[doc.texts.length - 1];
      setProject(doc, true);
      setSelectedLayerId(created ? created.id : null);
      setToolMode("select");
      setPropertiesContext({ kind: "editor", tool: "select" });
      setHotspotNotice("Text placed on the object. Edit the copy and curve handles now.");
      setToast({ kind: "success", message: "Warped text added. It bends with the object." });
    } catch (error) {
      setToast({
        kind: "error",
        message:
          error instanceof Error ? `Could not place text: ${error.message}` : "Could not place text.",
      });
    } finally {
      setHotspotBusy(false);
    }
  };

  const handleApplyHotspots = () => {
    if (!project) return;
    if (selectedHotspotIds.length === 0) {
      setToast({ kind: "error", message: "Click one or more white circles first." });
      return;
    }
    setHotspotNotice("Scoped edit queued. Only the pinned area changes.");
    void runJob(
      () =>
        applyHotspots(project.id, {
          hotspotIds: selectedHotspotIds,
          instruction: editInstruction,
          autoInpaint: true,
          dilationRadius: project.dilationRadius,
          inpaintMode: project.inpaintMode,
        }),
      true
    );
  };

  const handleAiSelect = () => {
    const prompt = aiPrompt.trim();
    if (prompt.length < 2) {
      setToast({ kind: "error", message: "Describe the object you want to select." });
      return;
    }
    void runJob(
      () =>
        startTextSelect(project.id, {
          prompt,
          autoInpaint: true,
          dilationRadius: project.dilationRadius,
          inpaintMode: project.inpaintMode,
        }),
      true
    );
  };

  const handleLayerSelect = (
    id: string,
    modifiers?: { additive?: boolean; range?: boolean }
  ) => {
    if (modifiers?.range) selectLayerRange(id);
    else if (modifiers?.additive) toggleLayerSelection(id);
    else {
      setSelectedLayerId(id);
      setEditingTextId(null);
    }
  };

  // Canvas clicks: shift / ctrl / cmd adds (or toggles) the clicked layer in the
  // multi-selection, so two objects can be selected directly on the canvas and
  // then aligned relative to each other.
  const handleCanvasSelect = (
    id: string | null,
    modifiers?: { additive?: boolean }
  ) => {
    if (id === null) {
      setSelectedLayerId(null);
      setEditingTextId(null);
      return;
    }
    if (modifiers?.additive) toggleLayerSelection(id);
    else {
      setSelectedLayerId(id);
      setEditingTextId(null);
    }
  };

  const handleMergeSelected = async () => {
    if (selectedLayerIds.length < 2) {
      setToast({ kind: "error", message: "Select at least two layers to merge." });
      return;
    }
    // Vector shapes have no backend asset, so the API cannot see them. Merge
    // shape selections locally into one bitmap instead of failing silently.
    const selectedShapes = project.objects.filter(
      (item) => selectedLayerIds.includes(item.id) && item.shape
    );
    if (selectedShapes.length > 0) {
      const rasterized = rasterizeShapeLayers(selectedShapes, project.width, project.height);
      if (!rasterized) {
        setToast({ kind: "error", message: "Those shapes could not be merged." });
        return;
      }
      const mergedId = `shape_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const mergedLayer: ObjectLayer = {
        id: mergedId,
        type: "object",
        name: "Merged Shapes",
        imageUrl: rasterized.dataUrl,
        maskUrl: "",
        x: rasterized.bbox.x,
        y: rasterized.bbox.y,
        width: rasterized.bbox.width,
        height: rasterized.bbox.height,
        originalBbox: rasterized.bbox,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        opacity: 1,
        visible: true,
        locked: false,
        confidence: 1,
        tint: null,
        tintStrength: 0.8,
        sourcePrompt: "merged",
        origin: "shape",
        shape: null,
        mergedLayerIds: selectedShapes.map((item) => item.id),
      };
      const next = JSON.parse(JSON.stringify(project)) as ProjectDocument;
      const insertAt = Math.min(
        ...selectedShapes.map((item) => Math.max(0, next.layerOrder.indexOf(item.id)))
      );
      next.objects = next.objects.filter((item) => !selectedLayerIds.includes(item.id));
      next.texts = next.texts.filter((item) => !selectedLayerIds.includes(item.id));
      next.layerOrder = next.layerOrder.filter((id) => !selectedLayerIds.includes(id));
      next.layerOrder.splice(Math.min(insertAt, next.layerOrder.length), 0, mergedId);
      next.objects.push(mergedLayer);
      setProject(next, true);
      setSelectedLayerId(mergedId);
      setToast({
        kind: "success",
        message: `Merged ${selectedShapes.length} shapes into one editable layer.`,
      });
      return;
    }

    setMerging(true);
    try {
      const merged = await mergeLayers(project.id, selectedLayerIds);
      setProject(merged, true);
      setSelectedLayerId(merged.layerOrder[merged.layerOrder.length - 1] ?? null);
      setToast({
        kind: "success",
        message: `Merged ${selectedLayerIds.length} layers into one editable object.`,
      });
    } catch (error) {
      setToast({
        kind: "error",
        message: error instanceof Error ? `Merge failed: ${error.message}` : "Merge failed.",
      });
    } finally {
      setMerging(false);
    }
  };

  const handleReInpaint = () => {
    const activeIds = new Set(project.layerOrder);
    void runJob(() =>
      startReInpaint(project.id, {
        dilationRadius: project.dilationRadius,
        inpaintMode: project.inpaintMode,
        excludedLayerIds: [...project.objects, ...project.texts]
          .filter((layer) => !activeIds.has(layer.id))
          .map((layer) => layer.id),
      })
    );
  };

  const handleAutoDetect = () => {
    setPropertiesContext({ kind: "action", action: "autoDetect" });    void runJob(
      () =>
        startAutoDetectObjects(project.id, {
          maxObjects: 6,
          autoInpaint: true,
          dilationRadius: project.dilationRadius,
          inpaintMode: project.inpaintMode,
        }),
      true
    );
  };

  /** Grab Text is a drag-box tool: the user selects the words to read. */
  const handleGrabTextTool = () => {
    handleCaptureToolSelect("text_grab");
  };

  const handleExtractAll = () => {
    setPropertiesContext({ kind: "action", action: "extractAll" });
    runWithOverwriteCheck({
      existingCount: project.objects.length + project.texts.length,
      noun: "editable layers",
      starter: () =>
        startExtractAll(project.id, {
          detectObjects: true,
          detectText: true,
          maxObjects: 6,
          dilationRadius: project.dilationRadius,
          inpaintMode: project.inpaintMode,
        }),
    });
  };

  const handleOpenBatch = () => {
    setPropertiesContext({ kind: "action", action: "batch" });
    setBatchOpen(true);
  };

  const handleOpenUnflatten = () => {
    if (isLocalBackendMode()) {
      setToast({
        kind: "error",
        message: "Unflatten needs the local backend. Open the desktop app or connect the backend.",
      });
      return;
    }
    setUnflattenOpen(true);
  };


  const runExtractionAction = (action: ExtractionAction) => {
    if (action === "autoDetect") handleAutoDetect();
    else if (action === "grabText") handleGrabTextTool();
    else if (action === "extractAll") handleExtractAll();
    else handleOpenBatch();
  };

  const renderInspector = () => (
    <MinimalInspector
      project={project}
      selectedLayerId={selectedLayerId}
      selectedLayerIds={selectedLayerIds}
      toolMode={toolMode}
      busy={jobProgress.active || merging}
      aiPrompt={aiPrompt}
      aiBusy={jobProgress.active}
      onAiPromptChange={setAiPrompt}
      onAiSelect={handleAiSelect}
      onMerge={() => void handleMergeSelected()}
      onClearSelection={clearLayerSelection}
      onUpdateObject={(id, patch) => updateObjectLayer(id, patch, true)}
      onUpdateText={(id, patch) => updateTextLayer(id, patch, true)}
      onUpdateBackground={(patch) => updateBackground(patch, true)}
      onChangeDilation={setDilationRadius}
      onChangeInpaintMode={setInpaintMode}
      onChangeQualityMode={setQualityMode}
      onReInpaint={handleReInpaint}
      onRemoveBackground={handleRemoveBackground}
      onRemoveObjectBackground={() => void handleRemoveObjectBackground()}
      objectBgBusy={objectBgBusy}
      onApplyShadow={(params) => void handleApplyShadow(params)}
      shadowBusy={shadowBusy}
      onHarmonize={(params) => void handleHarmonize(params)}
      harmonizeBusy={harmonizeBusy}
      onMatchDepth={(id) => void handleMatchDepth(id)}
      depthBusy={depthBusy}
      maskLockName={maskLock?.name ?? null}
      onMaskLockChange={(file) => void handleMaskLockChange(file)}
      onCloseDrawer={() => setMobileDrawer("none")}
      side="right"
      context={propertiesContext}
      onCloseProperties={propertiesContext ? () => setPropertiesContext(null) : undefined}
      onAddImage={(file) => void handleAddImageFile(file)}
      onRunExtractionAction={runExtractionAction}
      // While the Position panel is open it owns align/distribute/order, so the
      // inspector withdraws its own Arrange row instead of repeating it.
      onAlign={positionToolOpen ? undefined : handleAlign}
      selectionCount={selectedLayerIds.length}
      onOrder={
        positionToolOpen
          ? undefined
          : (direction) => reorderLayerRelative(selectedLayerIds[0] ?? selectedLayerId ?? "", direction)
      }
      onDuplicate={duplicateSelectedLayers}
      onToggleLock={toggleLayerLock}
      onToggleVisibility={toggleLayerVisibility}
      onDelete={deleteLayer}
      className={
        mobileDrawer === "inspector"
          ? "fixed inset-x-0 bottom-0 z-40 flex h-[60vh] max-h-[60vh] rounded-t-xl border-t border-(--border-subtle) shadow-(--shadow-e3) sm:inset-y-0 sm:right-0 sm:left-auto sm:h-auto sm:max-h-none sm:rounded-none sm:border-l sm:border-t-0 lg:static lg:shadow-none"
          : "hidden lg:flex"
      }
    />
  );

  const hasLayers = project.objects.length > 0 || project.texts.length > 0;

  /*
   * The only floating bar left is the shape-tool default style. Layer
   * properties — text typography, shape fill/stroke, opacity, alignment — are
   * owned by the inspector, so nothing is offered twice on screen. Once a
   * shape exists and is selected, the inspector describes it and the bar goes
   * away.
   */
  const shapeToolActive =
    toolMode === "select" && (SHAPE_TOOLS as readonly string[]).includes(editorTool);
  const shapeDefaultsVisible =
    shapeToolActive &&
    !jobProgress.active &&
    !project.objects.some((item) => item.id === selectedLayerId && item.shape);

  /** Open the Position panel; if nothing is selected, the first layer becomes the alignment target. */
  const openPositionTool = () => {
    if (selectedLayerIds.length === 0 && !selectedLayerId && project.layerOrder.length > 0) {
      const first = project.layerOrder.find((id) => id !== "background");
      if (first) setSelectedLayerId(first);
    }
    setPositionToolOpen(true);
  };

  // Position tool: collect image-space bounds of every selected layer.
  const collectBounds = (ids: string[]): LayerBounds[] => {
    if (!project) return [];
    const wanted = new Set(ids.filter((id) => id !== "background"));
    const bounds: LayerBounds[] = [];
    for (const obj of project.objects) {
      if (wanted.has(obj.id)) {
        bounds.push({
          x: obj.x,
          y: obj.y,
          // Visual size: objects store their resize as scale factors.
          width: obj.width * (obj.scaleX || 1),
          height: obj.height * (obj.scaleY || 1),
        });
      }
    }
    for (const txt of project.texts) {
      if (wanted.has(txt.id)) bounds.push({ x: txt.x, y: txt.y, width: txt.width, height: txt.height });
    }
    return bounds;
  };

  const positionBounds = collectBounds(selectedLayerIds.length > 0 ? selectedLayerIds : selectedLayerId ? [selectedLayerId] : []);
  const handleAlign = (mode: AlignMode) => {
    const ids = (selectedLayerIds.length > 0 ? selectedLayerIds : selectedLayerId ? [selectedLayerId] : []).filter((id) => id !== "background");
    if (ids.length === 0) return;
    const bounds = collectBounds(ids);
    // Relative modes need a selection frame; canvas modes ignore it.
    const relativeModes = ["left", "center-h", "right", "top", "center-v", "bottom"];
    const target = relativeModes.includes(mode)
      ? {
          x: Math.min(...bounds.map((b) => b.x)),
          y: Math.min(...bounds.map((b) => b.y)),
          width: Math.max(...bounds.map((b) => b.x + b.width)) - Math.min(...bounds.map((b) => b.x)),
          height: Math.max(...bounds.map((b) => b.y + b.height)) - Math.min(...bounds.map((b) => b.y)),
        }
      : { x: 0, y: 0, width: project.width, height: project.height };
    alignLayers(ids, target, mode);
  };
  const handleDistribute = (axis: "horizontal" | "vertical") => {
    const ids = (selectedLayerIds.length > 0 ? selectedLayerIds : selectedLayerId ? [selectedLayerId] : []).filter((id) => id !== "background");
    if (ids.length < 3) return;
    distributeLayers(ids, axis);
  };
  const toggleMobileDrawer = (drawer: "layers" | "inspector") => {
    setMobileDrawer((current) => (current === drawer ? "none" : drawer));
    if (drawer === "inspector" && mobileDrawer !== "inspector" && !propertiesContext) {
      setPropertiesContext({ kind: "editor", tool: "select" });
      showInspector();
    }
  };

  const commandItems: CommandItem[] = [
    { id: "tool-select", label: "Tool: Select", category: "Tool", shortcut: preferences.toolShortcuts.select.toUpperCase(), onRun: () => handleCaptureToolSelect("select") },
    { id: "tool-click", label: "Tool: Click Grab", category: "Tool", shortcut: preferences.toolShortcuts.click_grab.toUpperCase(), onRun: () => handleCaptureToolSelect("click_grab") },
    { id: "tool-box", label: "Tool: Box Grab", category: "Tool", shortcut: preferences.toolShortcuts.box_grab.toUpperCase(), onRun: () => handleCaptureToolSelect("box_grab") },
    { id: "tool-brush", label: "Tool: Brush Grab", category: "Tool", shortcut: preferences.toolShortcuts.brush_grab.toUpperCase(), onRun: () => handleCaptureToolSelect("brush_grab") },
    { id: "tool-lasso", label: "Tool: Free Lasso", category: "Tool", shortcut: preferences.toolShortcuts.free_lasso.toUpperCase(), onRun: () => handleCaptureToolSelect("free_lasso") },
    { id: "tool-poly", label: "Tool: Polygon Lasso", category: "Tool", shortcut: preferences.toolShortcuts.polygon_lasso.toUpperCase(), onRun: () => handleCaptureToolSelect("polygon_lasso") },
    { id: "tool-ai", label: "Tool: AI Select", category: "Tool", shortcut: preferences.toolShortcuts.ai_select.toUpperCase(), onRun: () => handleCaptureToolSelect("ai_select") },
    { id: "tool-hotspot", label: "Tool: Object Hotspots", category: "Tool", shortcut: preferences.toolShortcuts.hotspot_edit.toUpperCase(), onRun: () => handleCaptureToolSelect("hotspot_edit") },
    { id: "tool-text", label: "Tool: Grab Text Here", category: "Tool", shortcut: preferences.toolShortcuts.text_grab.toUpperCase(), onRun: () => handleCaptureToolSelect("text_grab") },
    { id: "tool-erase", label: "Tool: Erase Object", category: "Tool", shortcut: preferences.toolShortcuts.eraser_click.toUpperCase(), onRun: () => handleCaptureToolSelect("eraser_click") },
    { id: "tool-style", label: "Tool: Style Copy", category: "Tool", shortcut: preferences.toolShortcuts.style_copy.toUpperCase(), onRun: () => handleCaptureToolSelect("style_copy") },
    { id: "tool-pan", label: "Tool: Pan", category: "Tool", shortcut: preferences.toolShortcuts.pan.toUpperCase(), onRun: () => handleCaptureToolSelect("pan") },
    {
      id: "ai-extract-all",
      label: "Extract All Objects & Text",
      category: "AI",
      disabled: jobProgress.active,
      onRun: handleExtractAll,
    },
    {
      id: "ai-detect",
      label: "Auto-Detect Objects",
      category: "AI",
      disabled: jobProgress.active,
      onRun: handleAutoDetect,
    },
    { id: "ai-scan-hotspots", label: "Scan Object Hotspots", category: "AI", disabled: hotspotBusy, onRun: () => void handleScanHotspots() },
    { id: "ai-batch", label: "Open Batch Extraction", category: "AI", onRun: handleOpenBatch },
    {
      id: "smart3d-convert-cutout",
      label: "Convert Selected Object to 3D Smart Layer (silhouette proxy)",
      category: "3D",
      disabled: !convertibleObject,
      onRun: () => void handleConvertObjectTo3D(),
    },
    ...SMART3D_ADDABLE_MODELS.map((model) => ({
      id: `smart3d-${model.id}`,
      label: `Add 3D Smart Layer: ${model.label}`,
      category: "3D",
      onRun: () => handleAddSmart3DLayer(model.id),
    })),
    { id: "edit-history", label: "Open Edit History", category: "Edit", onRun: () => setEditHistoryOpen(true) },
    { id: "view-properties", label: "Open Tool Properties (left panel)", category: "View", onRun: () => handleOpenProperties() },
    { id: "view-reset-toolbars", label: "Reset Floating Toolbar Layout", category: "View", onRun: handleResetToolbarLayouts },
    { id: "view-original", label: "Toggle Original Image Overlay", category: "View", onRun: () => setShowOriginalOverlay(!showOriginalOverlay) },
    { id: "view-fit", label: "Reset Zoom to Fit", category: "View", onRun: () => { setZoom(1); setPan({ x: 0, y: 0 }); } },
    { id: "view-fullscreen", label: isFullscreen ? "Exit Full Screen" : "Enter Full Screen", category: "View", shortcut: "F11", onRun: toggleFullscreen },
    { id: "view-rulers", label: preferences.showRulers ? "Hide Rulers" : "Show Rulers", category: "View", shortcut: "Ctrl+R", onRun: toggleRulers },
    { id: "view-clear-guides", label: "Clear Canvas Guides", category: "View", disabled: guides.length === 0, onRun: clearGuides },
    { id: "export-png", label: "Export Flattened PNG", category: "Export", disabled: !hasLayers, onRun: () => void handleExport("png") },
    { id: "export-psd", label: "Export Layered PSD", category: "Export", disabled: !hasLayers, onRun: () => void handleExport("psd") },
    { id: "export-svg", label: "Export Editable SVG", category: "Export", disabled: !hasLayers, onRun: () => void handleExport("svg") },
    { id: "export-archive", label: "Save Project Archive (.layercraft.json)", category: "Project", onRun: () => { void exportProjectArchive(project).then(() => setToast({ kind: "success", message: "Project archive downloaded." })); } },
    { id: "open-prefs", label: "Open Preferences & Provider Status", category: "Settings", onRun: () => setPrefsOpen(true) },
    { id: "manage-projects", label: "Manage Saved Projects (restore, archive, download)", category: "Project", onRun: () => setRecentOpen(true) },
    { id: "step-history", label: "Open Extraction History (restore or replay AI steps)", category: "Project", onRun: () => setHistoryOpen(true) },
    { id: "open-ai", label: "Open AI Assistant & Providers", category: "Settings", onRun: () => setAiOpen(true) },
    { id: "open-mcp", label: "Open MCP Servers & Tools", category: "Settings", onRun: () => setMcpOpen(true) },
    { id: "open-help", label: "Open Shortcuts & Help", category: "Help", shortcut: "?", onRun: () => setHelpOpen(true) },
    { id: "new-project", label: "Start New Project", category: "Project", onRun: handleNewProject },
    { id: "open-archive", label: "Open Project Archive (.layercraft.json)", category: "Project", onRun: () => archiveInputRef.current?.click() },
    // Recents moved off the old start screen and into the palette, so switching
    // projects does not need a screen of its own.
    ...recentProjects.slice(0, 5).map((recent) => ({
      id: `open-recent-${recent.id}`,
      label: `Open Recent: ${recent.name}`,
      category: "Project" as const,
      onRun: () => void handleOpenRecent(recent.id),
    })),
  ];

  /*
   * Dropping a file anywhere in the workspace is the primary way in, now that
   * there is no upload screen. An image dropped on a blank canvas becomes the
   * document; dropped on existing work it is placed as a layer, the way
   * Photoshop treats a drop on an open document. A .layercraft.json archive
   * opens that project.
   */
  const dragHasFiles = (event: React.DragEvent) =>
    Array.from(event.dataTransfer?.types ?? []).includes("Files");

  const handleDragEnter = (event: React.DragEvent) => {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDropActive(true);
  };

  const handleDragOver = (event: React.DragEvent) => {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (event: React.DragEvent) => {
    if (!dragHasFiles(event)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDropActive(false);
  };

  const handleDrop = (event: React.DragEvent) => {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDropActive(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void handleDroppedFile(file);
  };

  const handleDroppedFile = async (file: File) => {
    if (file.name.toLowerCase().endsWith(".json")) {
      await handleImportArchive(file);
      return;
    }
    if (!file.type.startsWith("image/")) {
      setToast({
        kind: "error",
        message: "Drop an image (PNG, JPG, WebP) or a .layercraft.json project.",
      });
      return;
    }
    if (isBlankProject(project)) await handleUpload(file);
    else await handleAddImageFile(file);
  };

  return (
    <>
      <div
        className="flex h-dvh w-full flex-col overflow-hidden bg-(--bg-canvas) text-(--text-primary)"
        data-app-root="true"
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <MinimalTopBar
          projectName={project.name}
          zoom={zoom}
          canUndo={past.length > 0}
          canRedo={future.length > 0}
          saveStatus={saveStatus}
          exportStatus={exportStatus}
          exportFormat={preferences.defaultExportFormat}
          preflightIssueCount={preflightReport?.issues.length ?? 0}
          showOriginal={showOriginalOverlay}
          showRulers={preferences.showRulers}
          printGuide={preferences.printGuide}
          mobileDrawer={mobileDrawer}
          onToggleMobileDrawer={toggleMobileDrawer}
          onUndo={undo}
          onRedo={redo}
          onZoomChange={setZoom}
          onFitView={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
          isFullscreen={isFullscreen}
          onToggleFullscreen={toggleFullscreen}
          onExport={(format) => void handleExport(format)}
          onSaveArchive={() => {
            void exportProjectArchive(project)
              .then(() => setToast({ kind: "success", message: "Project archive downloaded." }))
              .catch(() => setToast({ kind: "error", message: "Could not save the project archive." }));
          }}
          onNewProject={handleNewProject}
          onToggleOriginal={() => setShowOriginalOverlay(!showOriginalOverlay)}
          onToggleRulers={toggleRulers}
          onPrintGuideChange={(printGuide) => handleUpdatePreferences({ ...preferences, printGuide })}
          onOpenBatch={handleOpenBatch}
          onOpenPreflight={() => setPreflightOpen(true)}
          onOpenCommands={() => setCommandsOpen(true)}
          onOpenPreferences={() => setPrefsOpen(true)}
          onOpenAI={() => setAiOpen(true)}
          onOpenMCP={() => setMcpOpen(true)}
          onOpenColorWheel={() => setColorWheelOpen(true)}
          onOpenHelp={() => setHelpOpen(true)}
        />

        <div className="relative flex min-h-0 flex-1">
          <MinimalToolRail
            toolMode={toolMode}
            editorTool={editorTool}
            onSelectCapture={handleCaptureToolSelect}
            onSelectEditor={handleEditorToolSelect}
            onAddImage={(file) => void handleAddImageFile(file)}
            disabled={jobProgress.active || merging}
            positionActive={positionToolOpen}
            onOpenPosition={positionToolOpen ? () => setPositionToolOpen(false) : openPositionTool}
            onOpenHistory={() => setEditHistoryOpen(true)}
          />

          {preferences.toolbars.layers.visible ? (
            <MinimalLayerPanel
              project={project}
              selectedLayerId={selectedLayerId}
              selectedLayerIds={selectedLayerIds}
              onSelect={handleLayerSelect}
              onToggleVisibility={toggleLayerVisibility}
              onToggleLock={toggleLayerLock}
              onMove={moveLayerOrder}
              onReorder={setLayerOrder}
              onDelete={deleteLayer}
              onMerge={() => void handleMergeSelected()}
              onClearSelection={clearLayerSelection}
              onAddLayer={handleAddNewLayer}
              stepCount={project.steps?.length ?? 0}
              onOpenHistory={() => setHistoryOpen(true)}
              onCloseDrawer={() => setMobileDrawer("none")}
              collapsed={preferences.toolbars.layers.collapsed}
              onToggleCollapsed={() =>
                handleToolbarLayoutChange("layers", {
                  collapsed: !preferences.toolbars.layers.collapsed,
                })
              }
              className={
              mobileDrawer === "layers"
                ? "fixed inset-x-0 bottom-0 z-40 h-[60vh] max-h-[60vh] rounded-t-xl border-t border-(--border-subtle) shadow-(--shadow-e3) sm:inset-y-0 sm:left-0 sm:right-auto sm:h-auto sm:max-h-none sm:rounded-none sm:border-t-0 lg:static lg:shadow-none"
                : "hidden lg:flex"
              }
            />
          ) : null}

          <main className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            <MinimalActionBar
              busy={jobProgress.active || merging}
              disabled={isBlankProject(project)}
              hasLayers={hasLayers}
              toolHint={propertiesContext ? contextTitle(propertiesContext) : "Select a tool, then click the image."}
              onAutoDetect={handleAutoDetect}
              onGrabText={handleGrabTextTool}
              onExtractAll={handleExtractAll}
              onUnflatten={handleOpenUnflatten}
              onAddSmart3D={handleAddSmart3DLayer}
              canConvertTo3D={Boolean(convertibleObject)}
              onConvertTo3D={() => void handleConvertObjectTo3D()}
            />

            <div ref={canvasHostRef} className="relative min-h-0 flex-1">
              {/*
                Empty canvas. The prompt sits over the artboard instead of on a
                separate start screen, and ignores the pointer so the canvas
                underneath stays clickable.
              */}
              {isBlankProject(project) && !dropActive ? (
                <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center px-6">
                  <div className="pointer-events-auto w-full max-w-sm rounded-xl border border-dashed border-(--border-strong) bg-(--bg-panel)/95 px-6 py-5 text-center shadow-(--shadow-e2)">
                    <p className="text-sm font-medium text-(--text-primary)">
                      {uploading ? "Opening image…" : "Drop an image to start"}
                    </p>
                    <p className="mt-1 text-xs leading-5 text-(--text-muted)">
                      PNG, JPG or WebP becomes the canvas.
                    </p>
                    <button
                      type="button"
                      disabled={uploading}
                      aria-busy={uploading}
                      onClick={() => imageInputRef.current?.click()}
                      className="mt-3 inline-flex h-10 items-center gap-1.5 rounded-md border border-(--accent) bg-(--accent) px-4 text-xs font-medium text-white shadow-(--shadow-e1) hover:border-(--accent-hover) hover:bg-(--accent-hover) disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <ImagePlus className="h-4 w-4" />
                      {uploading ? "Opening…" : "Import image"}
                    </button>
                    <p className="mt-2 text-xs leading-4 text-(--text-muted)">
                      …or drag and drop anywhere. You can also draw with the tools on the left.
                    </p>
                  </div>
                </div>
              ) : null}
              <MinimalStatusBanner
                job={jobProgress}
                onCancel={jobProgress.active ? handleCancelJob : undefined}
                onDismissError={dismissJobError}
                cancelling={cancelling}
              />
              <CanvasStage
                project={project}
                selectedLayerId={selectedLayerId}
                selectedLayerIds={selectedLayerIds}
                editingTextId={editingTextId}
                toolMode={toolMode}
                editorTool={editorTool}
                onEditorCreate={handleEditorCreate}
                zoom={zoom}
                pan={pan}
                showOriginalOverlay={showOriginalOverlay}
                onSelectLayer={handleCanvasSelect}
                onStartEditText={setEditingTextId}
                onUpdateObject={updateObjectLayer}
                onUpdateText={updateTextLayer}
                onZoomChange={setZoom}
                onPanChange={setPan}
                onGrabPoint={handleGrabPoint}
                onGrabPoints={handleGrabPoints}
                onGrabBox={handleGrabBox}
                onGrabPolygon={handleGrabPolygon}
                onGrabStroke={handleGrabStroke}
                onGrabTextBox={handleGrabTextBox}
                onGrabErase={handleEraseObject}
                onStyleCopyPick={handleStyleCopyPick}
                theme="light"
                showCheckerboard={preferences.showCanvasGrid}
                detectPreview={detectPreview}
                selectionMaskUrl={selectionPreview?.maskPng ?? null}
                selectionLabel={selectionPreview?.label}
                selectionConfidence={selectionPreview?.confidence}
                selectionBusy={selectionBusy}
                onSelectionMaskChange={handleSelectionMaskChange}
                onCommitSelection={handleCommitSelection}
                onCancelSelection={handleCancelSelection}
                hotspots={project.hotspots ?? []}
                selectedHotspotIds={selectedHotspotIds}
                showHotspots={showHotspots}
                onToggleHotspot={handleToggleHotspot}
                onAddHotspotPoint={(point) => void handleAddHotspotPoint(point)}
                printGuide={preferences.printGuide}
                bookPages={preferences.bookPages}
                paperCaliperMm={preferences.paperCaliperMm}
                guides={guides}
                showRulers={preferences.showRulers}
                onAddGuide={addGuide}
                onMoveGuide={moveGuide}
                onRemoveGuide={removeGuide}
                interactionLocked={Boolean(
                  confirmState || commandsOpen || prefsOpen || helpOpen || batchOpen || preflightOpen || aiOpen || mcpOpen || historyOpen || unflattenOpen
                )}
              />
              {(project.background.variations?.length ?? 0) > 0 && !variationsDismissed ? (
                <BackgroundVariationsStrip
                  variations={project.background.variations}
                  busy={variationsBusy || jobProgress.active}
                  onApply={(id) => void handleApplyVariation(id)}
                  onDismiss={() => setVariationsDismissed(true)}
                />
              ) : null}
              {shapeDefaultsVisible ? (
                <FloatingShapeDefaults
                  hostRef={canvasHostRef}
                  tool={editorTool}
                  style={shapeStyle}
                  onChange={setShapeStyle}
                />
              ) : null}
              {positionToolOpen ? (
                <FloatingPositionPanel
                  hostRef={canvasHostRef}
                  resetKey={selectedLayerIds.length > 0 ? selectedLayerIds.join("|") : selectedLayerId ?? "none"}
                  onClose={() => setPositionToolOpen(false)}
                >
                  <PositionPanel
                    bounds={positionBounds}
                    canvas={{ width: project.width, height: project.height }}
                    onAlign={handleAlign}
                    onDistribute={handleDistribute}
                    onOrder={(direction) => reorderLayerRelative(selectedLayerIds[0] ?? selectedLayerId ?? "", direction)}
                  />
                </FloatingPositionPanel>
              ) : null}
              {toolMode === "hotspot_edit" || (project.hotspots ?? []).length > 0 ? (
                <HotspotDock
                  hotspots={project.hotspots ?? []}
                  selectedIds={selectedHotspotIds}
                  showHotspots={showHotspots}
                  busy={hotspotBusy || jobProgress.active}
                  notice={hotspotNotice}
                  instruction={editInstruction}
                  onToggleShow={() => setShowHotspots((value) => !value)}
                  onScan={() => void handleScanHotspots()}
                  onToggle={handleToggleHotspot}
                  onRemove={(id) => void handleRemoveHotspot(id)}
                  onInstructionChange={setEditInstruction}
                  onApply={handleApplyHotspots}
                  onAddText={() => void handleAddSurfaceText()}
                />
              ) : null}
            </div>
          </main>

          {renderInspector()}
        </div>
      </div>

      {/* Drop target feedback. Covers the window so a drop is never a miss. */}
      {dropActive ? (
        <div className="pointer-events-none fixed inset-0 z-70 flex items-center justify-center bg-(--scrim) p-8 backdrop-blur-[2px]">
          <div className="rounded-2xl border-2 border-dashed border-(--accent) bg-(--bg-overlay) px-10 py-8 text-center shadow-(--shadow-e3)">
            <p className="text-sm font-medium text-(--text-primary)">Drop to open</p>
            <p className="mt-1 text-xs leading-5 text-(--text-muted)">
              {isBlankProject(project)
                ? "The image becomes your canvas."
                : "The image is placed as a new layer."}
            </p>
          </div>
        </div>
      ) : null}

      <input
        ref={archiveInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleImportArchive(file);
          event.target.value = "";
        }}
      />
      <input
        ref={imageInputRef}
        id="blank-canvas-image-input"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleUpload(file);
          event.target.value = "";
        }}
      />

      {confirmState ? (
        <ConfirmDialog state={confirmState} onCancel={() => setConfirmState(null)} />
      ) : null}
      {toast ? <Toast toast={toast} onDismiss={() => setToast(null)} /> : null}
      {batchOpen ? (
        <BatchDialog
          onClose={() => setBatchOpen(false)}
          onOpenProject={(projectId) => void handleOpenBatchProject(projectId)}
          onOpenLocalProject={handleOpenMigratedProject}
        />
      ) : null}
      {commandsOpen ? (
        <CommandPalette items={commandItems} onClose={() => setCommandsOpen(false)} />
      ) : null}
      {recentOpen ? (
        <RecentProjectsDialog
          onClose={() => setRecentOpen(false)}
          onOpen={(id) => void handleOpenRecent(id)}
          onChanged={refreshRecents}
        />
      ) : null}
      {editHistoryOpen ? (
        <EditHistoryDialog
          past={past}
          future={future}
          project={project ? { id: project.id, width: project.width, height: project.height } : null}
          canRedo={future.length > 0}
          onClose={() => setEditHistoryOpen(false)}
          onUndo={undo}
          onRedo={redo}
          onClear={() => clearEditorHistory()}
        />
      ) : null}
      {historyOpen ? (
        <StepTimelineDialog
          steps={project.steps ?? []}
          busy={jobProgress.active}
          disabled={isLocalBackendMode()}
          onClose={() => setHistoryOpen(false)}
          onRestore={handleRestoreStep}
          onRerun={handleReplayStep}
        />
      ) : null}
      {unflattenOpen && !isLocalBackendMode() ? (
        <UnflattenDialog
          project={project}
          onClose={() => setUnflattenOpen(false)}
          onApplied={handleUnflattenApplied}
        />
      ) : null}
      {prefsOpen ? (
        <PreferencesDialog
          preferences={preferences}
          onChange={handleUpdatePreferences}
          onClose={() => setPrefsOpen(false)}
          onOpenAI={() => setAiOpen(true)}
          onOpenMCP={() => setMcpOpen(true)}
          onToolbarLayoutChange={handleToolbarLayoutChange}
          onResetToolbarLayouts={handleResetToolbarLayouts}
        />
      ) : null}
      {preflightOpen && preflightReport ? (
        <PreflightDialog
          report={preflightReport}
          onClose={() => setPreflightOpen(false)}
          onApplyFix={handleApplyPreflightFix}
        />
      ) : null}
      {helpOpen ? (
        <HelpDialog
          preferences={preferences}
          onOpenPreferences={() => setPrefsOpen(true)}
          onClose={() => setHelpOpen(false)}
        />
      ) : null}
      {aiOpen && project ? (
        <AiAssistantDialog
          projectId={project.id}
          selectedLayerIds={selectedLayerIds}
          onClose={() => setAiOpen(false)}
        />
      ) : null}
      {mcpOpen ? <McpDialog onClose={() => setMcpOpen(false)} /> : null}
      {colorWheelOpen ? (
        <ColorWheelDialog
          onClose={() => setColorWheelOpen(false)}
          selectionCount={selectedLayerIds.length || (selectedLayerId ? 1 : 0)}
          onApplyColor={applyPluginColor}
        />
      ) : null}
    </>
  );
}
