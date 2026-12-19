from __future__ import annotations

import mimetypes

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile, status
from fastapi.responses import JSONResponse

from app.schemas.project import (
    AIChatRequest,
    AIProviderConfigRequest,
    AIProviderRequest,
    AutoDetectObjectsRequest,
    BatchStatusResponse,
    BridgeManifestResponse,
    DepthPreviewResponse,
    DetectPreviewResponse,
    FullExtractRequest,
    GrabObjectRequest,
    GrabTextRequest,
    HarmonizeLayerRequest,
    HotspotPointRequest,
    HotspotScanRequest,
    HotspotScanResponse,
    JobStatusResponse,
    MCPServerRequest,
    MCPToolCallRequest,
    MergeLayersRequest,
    ObjectBackgroundRequest,
    PerspectiveScaleRequest,
    PerspectiveScaleResponse,
    ProjectDocument,
    ReInpaintRequest,
    RemoveBackgroundRequest,
    Sand3DValidateRequest,
    Sand3DValidateResponse,
    ScopedEditRequest,
    SelectionPreviewRequest,
    SelectionPreviewResponse,
    ShadowLayerRequest,
    SmartContextRequest,
    SurfaceTextRequest,
    TextSelectRequest,
    UnflattenApplyRequest,
    UnflattenCapabilitiesResponse,
    UnflattenRequest,
    UnflattenStageResponse,
)
from app.services.ai_provider import (
    AISettingsStore,
    ProviderError,
    PROVIDER_MAP,
    build_smart_context,
    chat,
    fetch_models,
    provider_list,
    test_connection,
)
from app.services.inpainting import inpainting_status
from app.services.dust_views import prepare_dust_view_png
from app.services.mcp import MCPManager
from app.services.pipeline import JobExpiredError, PipelineOrchestrator
from app.services.sand3d_policy import check_sand3d_program
from app.services.unflatten import (
    StageExpiredError,
    StageStaleError,
    UnflattenError,
    UnflattenService,
)
from app.utils.image_ops import ImageValidationError

router = APIRouter(prefix="/api", tags=["layercraft"])


def get_orchestrator(request: Request) -> PipelineOrchestrator:
    return request.app.state.orchestrator


def get_ai_store(request: Request) -> AISettingsStore:
    return request.app.state.ai_settings


def get_mcp_manager(request: Request) -> MCPManager:
    return request.app.state.mcp


def get_unflatten(request: Request) -> UnflattenService:
    return request.app.state.unflatten


@router.get("/health")
async def health_check(request: Request) -> dict[str, object]:
    settings = request.app.state.settings
    engine = "opencv" if settings.use_offline_engine else settings.sam2_provider
    orchestrator = request.app.state.orchestrator
    return {
        "status": "ok",
        "version": settings.app_version,
        "segmentationEngine": engine,
        "objectDetector": orchestrator.segmentation.detector_name or "none",
        "sam2Provider": settings.sam2_provider,
        "ocrProvider": settings.ocr_provider,
        "fontMatchProvider": settings.font_match_provider,
        "inpaintProvider": settings.inpaint_provider,
        # Which engines can run right now and why, so the UI never offers a
        # dead choice without saying what it needs.
        "inpaintEngines": inpainting_status(settings),
        "storageBackend": settings.storage_backend,
    }


@router.get("/bridge/manifest", response_model=BridgeManifestResponse)
async def bridge_manifest(request: Request) -> BridgeManifestResponse:
    """Describe the contract a stateless HTTPS bridge must implement (U3)."""
    return BridgeManifestResponse(
        baseUrl=str(request.base_url).rstrip("/"),
        endpoints=[
            "GET /api/health",
            "GET /api/bridge/manifest",
            "POST /api/projects/upload",
            "GET/PUT /api/projects/{project_id}",
            "POST /api/projects/{project_id}/grab-object",
            "POST /api/projects/{project_id}/grab-text",
            "POST /api/projects/{project_id}/select-by-text",
            "POST /api/projects/{project_id}/extract-all",
            "GET /api/unflatten/capabilities",
            "POST /api/projects/{project_id}/unflatten/stage",
            "POST /api/projects/{project_id}/unflatten/apply",
            "DELETE /api/projects/{project_id}/unflatten/{stage_id}",
            "POST /api/projects/{project_id}/auto-detect-objects",
            "POST /api/projects/{project_id}/remove-background",
            "POST /api/projects/{project_id}/inpaint",
            "POST /api/batch/extract",
            "GET /api/batch/{batch_id}",
            "GET /api/jobs/{job_id}",
            "POST /api/jobs/{job_id}/cancel",
        ],
    )


@router.post("/projects/upload", response_model=ProjectDocument, status_code=status.HTTP_201_CREATED)
async def upload_project_image(
    file: UploadFile = File(...),
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> ProjectDocument:
    data = await file.read()
    try:
        return await orchestrator.create_project_from_upload(file.filename or "upload.png", data)
    except ImageValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.get("/projects/{project_id}", response_model=ProjectDocument)
async def get_project(
    project_id: str,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> ProjectDocument:
    try:
        return await orchestrator.get_project(project_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.put("/projects/{project_id}", response_model=ProjectDocument)
async def update_project(
    project_id: str,
    payload: ProjectDocument,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> ProjectDocument:
    try:
        return await orchestrator.update_project(project_id, payload)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post(
    "/projects/{project_id}/grab-object",
    response_model=JobStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def grab_object(
    project_id: str,
    req: GrabObjectRequest,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> JobStatusResponse:
    try:
        return await orchestrator.start_grab_object(project_id, req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post(
    "/projects/{project_id}/preview-detect",
    response_model=DetectPreviewResponse,
)
async def preview_detect_objects(
    project_id: str,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> DetectPreviewResponse:
    try:
        return await orchestrator.preview_auto_detect(project_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post(
    "/projects/{project_id}/preview-selection",
    response_model=SelectionPreviewResponse,
)
async def preview_selection(
    project_id: str,
    req: SelectionPreviewRequest,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> SelectionPreviewResponse:
    try:
        return await orchestrator.preview_selection(project_id, req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post(
    "/projects/{project_id}/shadow",
    response_model=ProjectDocument,
)
async def apply_shadow_layer(
    project_id: str,
    req: ShadowLayerRequest,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> ProjectDocument:
    try:
        return await orchestrator.apply_shadow_layer(project_id, req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post(
    "/projects/{project_id}/harmonize",
    response_model=ProjectDocument,
)
async def harmonize_layer(
    project_id: str,
    req: HarmonizeLayerRequest,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> ProjectDocument:
    try:
        return await orchestrator.harmonize_layer(project_id, req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post(
    "/projects/{project_id}/perspective-scale",
    response_model=PerspectiveScaleResponse,
)
async def perspective_scale(
    project_id: str,
    req: PerspectiveScaleRequest,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> PerspectiveScaleResponse:
    try:
        return await orchestrator.perspective_scale(project_id, req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post(
    "/projects/{project_id}/background-variations/{variation_id}/apply",
    response_model=ProjectDocument,
)
async def apply_background_variation(
    project_id: str,
    variation_id: str,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> ProjectDocument:
    try:
        return await orchestrator.apply_background_variation(project_id, variation_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post(
    "/projects/{project_id}/hotspots/scan",
    response_model=HotspotScanResponse,
)
async def scan_hotspots(
    project_id: str,
    req: HotspotScanRequest,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> HotspotScanResponse:
    try:
        return await orchestrator.scan_hotspots(project_id, req.max_hotspots)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post(
    "/projects/{project_id}/hotspots",
    response_model=HotspotScanResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_hotspot(
    project_id: str,
    req: HotspotPointRequest,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> HotspotScanResponse:
    try:
        return await orchestrator.add_hotspot(project_id, req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.delete("/projects/{project_id}/hotspots/{hotspot_id}", response_model=ProjectDocument)
async def remove_hotspot(
    project_id: str,
    hotspot_id: str,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> ProjectDocument:
    try:
        return await orchestrator.remove_hotspot(project_id, hotspot_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post(
    "/projects/{project_id}/surface-text",
    response_model=ProjectDocument,
    status_code=status.HTTP_201_CREATED,
)
async def place_surface_text(
    project_id: str,
    req: SurfaceTextRequest,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> ProjectDocument:
    try:
        return await orchestrator.place_surface_text(project_id, req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post(
    "/projects/{project_id}/hotspots/apply",
    response_model=JobStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def apply_hotspots(
    project_id: str,
    req: ScopedEditRequest,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> JobStatusResponse:
    try:
        return await orchestrator.start_scoped_edit(project_id, req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post(
    "/projects/{project_id}/depth-preview",
    response_model=DepthPreviewResponse,
)
async def depth_preview(
    project_id: str,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> DepthPreviewResponse:
    try:
        return await orchestrator.preview_depth(project_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post(
    "/projects/{project_id}/remove-background",
    response_model=JobStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def remove_background(
    project_id: str,
    req: RemoveBackgroundRequest,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> JobStatusResponse:
    try:
        return await orchestrator.start_remove_background(project_id, req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post(
    "/projects/{project_id}/auto-detect-objects",
    response_model=JobStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def auto_detect_objects(
    project_id: str,
    req: AutoDetectObjectsRequest,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> JobStatusResponse:
    try:
        return await orchestrator.start_auto_detect_objects(project_id, req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post(
    "/projects/{project_id}/select-by-text",
    response_model=JobStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def select_by_text(
    project_id: str,
    req: TextSelectRequest,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> JobStatusResponse:
    try:
        return await orchestrator.start_text_select(project_id, req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/projects/{project_id}/merge-layers", response_model=ProjectDocument)
async def merge_layers(
    project_id: str,
    req: MergeLayersRequest,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> ProjectDocument:
    try:
        return await orchestrator.merge_layers(project_id, req.layer_ids)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post(
    "/projects/{project_id}/grab-text",
    response_model=JobStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def grab_text(
    project_id: str,
    req: GrabTextRequest,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> JobStatusResponse:
    try:
        return await orchestrator.start_grab_text(project_id, req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post(
    "/projects/{project_id}/extract-all",
    response_model=JobStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def extract_all(
    project_id: str,
    req: FullExtractRequest,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> JobStatusResponse:
    try:
        return await orchestrator.start_full_extract(project_id, req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.get("/unflatten/capabilities", response_model=UnflattenCapabilitiesResponse)
async def unflatten_capabilities(
    unflatten: UnflattenService = Depends(get_unflatten),
) -> UnflattenCapabilitiesResponse:
    return await unflatten.capabilities()


@router.post(
    "/projects/{project_id}/unflatten/stage",
    response_model=UnflattenStageResponse,
)
async def stage_unflatten(
    project_id: str,
    req: UnflattenRequest,
    unflatten: UnflattenService = Depends(get_unflatten),
) -> UnflattenStageResponse:
    try:
        return await unflatten.stage(project_id, req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except UnflattenError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/projects/{project_id}/unflatten/apply", response_model=ProjectDocument)
async def apply_unflatten(
    project_id: str,
    req: UnflattenApplyRequest,
    unflatten: UnflattenService = Depends(get_unflatten),
) -> ProjectDocument:
    try:
        return await unflatten.apply(project_id, req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except StageExpiredError as exc:
        raise HTTPException(status_code=status.HTTP_410_GONE, detail=str(exc)) from exc
    except StageStaleError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except UnflattenError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.delete(
    "/projects/{project_id}/unflatten/{stage_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def discard_unflatten(
    project_id: str,
    stage_id: str,
    unflatten: UnflattenService = Depends(get_unflatten),
) -> Response:
    await unflatten.discard(project_id, stage_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/projects/{project_id}/inpaint",
    response_model=JobStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def re_inpaint_background(
    project_id: str,
    req: ReInpaintRequest,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> JobStatusResponse:
    try:
        return await orchestrator.start_re_inpaint(project_id, req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post(
    "/batch/extract",
    response_model=BatchStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def start_batch_extract(
    files: list[UploadFile] = File(...),
    max_objects: int = Form(6, alias="maxObjects"),
    detect_text: bool = Form(True, alias="detectText"),
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> BatchStatusResponse:
    if not files:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Add at least one image.")
    if not 1 <= max_objects <= 20:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="maxObjects must be between 1 and 20.",
        )
    payload: list[tuple[str, bytes]] = []
    for upload in files:
        payload.append((upload.filename or "image", await upload.read()))
    try:
        return await orchestrator.start_batch_extract(
            payload,
            FullExtractRequest(
                detectObjects=True,
                detectText=detect_text,
                maxObjects=max_objects,
            ),
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.get("/batch/{batch_id}", response_model=BatchStatusResponse)
async def get_batch_status(
    batch_id: str,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> BatchStatusResponse:
    try:
        return orchestrator.get_batch(batch_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.get("/jobs/{job_id}", response_model=JobStatusResponse)
async def get_job_status(
    job_id: str,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> JobStatusResponse:
    try:
        return orchestrator.get_job(job_id)
    except JobExpiredError as exc:
        raise HTTPException(status_code=status.HTTP_410_GONE, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/jobs/{job_id}/cancel", response_model=JobStatusResponse)
async def cancel_job_status(
    job_id: str,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> JobStatusResponse:
    try:
        return orchestrator.cancel_job(job_id)
    except JobExpiredError as exc:
        raise HTTPException(status_code=status.HTTP_410_GONE, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post(
    "/projects/{project_id}/objects/{layer_id}/remove-background",
    response_model=ProjectDocument,
)
async def remove_object_background(
    project_id: str,
    layer_id: str,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> ProjectDocument:
    try:
        return await orchestrator.remove_object_background(
            project_id, ObjectBackgroundRequest(layerId=layer_id)
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.get("/ai/providers")
async def ai_providers() -> dict[str, object]:
    return {"providers": provider_list()}


@router.get("/ai/settings")
async def ai_settings(store: AISettingsStore = Depends(get_ai_store)) -> dict[str, object]:
    return store.public()


@router.put("/ai/settings")
async def update_ai_settings(
    req: AIProviderConfigRequest,
    store: AISettingsStore = Depends(get_ai_store),
) -> dict[str, object]:
    try:
        saved = store.save({"activeProvider": req.active_provider, "providers": req.providers})
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return {
        "activeProvider": saved["activeProvider"],
        "providers": {
            key: {
                **value,
                "apiKey": "••••••••" if value.get("apiKey") else "",
                "configured": bool(value.get("apiKey")) or not PROVIDER_MAP[key].key_required,
            }
            for key, value in saved["providers"].items()
        },
    }


@router.post("/ai/models")
async def ai_models(
    req: AIProviderRequest,
    store: AISettingsStore = Depends(get_ai_store),
) -> dict[str, object]:
    try:
        return await fetch_models(
            store,
            req.provider,
            {"apiKey": req.api_key, "baseUrl": req.base_url, "model": req.model},
        )
    except ProviderError as exc:
        # Sanitised message plus a stable code: upstream text can contain the key.
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": exc.message, "code": exc.code},
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="The provider request failed.",
        ) from exc


@router.post("/ai/test")
async def ai_test(
    req: AIProviderRequest,
    store: AISettingsStore = Depends(get_ai_store),
) -> dict[str, object]:
    """Connection test: base URL check, model listing and one chat round trip.

    A failed test is a normal 200 result with ok=false, because the outcome is the
    answer the user asked for; only a malformed request is an error response.
    """
    try:
        return await test_connection(
            store,
            req.provider,
            {"apiKey": req.api_key, "baseUrl": req.base_url, "model": req.model},
        )
    except ValueError as exc:
        return {
            "provider": req.provider,
            "ok": False,
            "step": "url",
            "models": [],
            "reply": "",
            "latencyMs": 0,
            "message": str(exc),
        }


@router.post("/ai/smart-context")
async def ai_smart_context(
    req: SmartContextRequest,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> dict[str, object]:
    try:
        project = await orchestrator.get_project(req.project_id)
        options = {
            "includeProject": req.include_project,
            "includeLayers": req.include_layers,
            "includeSelection": req.include_selection,
            "includeDetection": req.include_detection,
            "includeSettings": req.include_settings,
            "selectedLayerIds": req.selected_layer_ids,
            "customNotes": req.custom_notes,
        }
        return build_smart_context(project.model_dump(by_alias=True), options)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/ai/chat")
async def ai_chat(
    req: AIChatRequest,
    store: AISettingsStore = Depends(get_ai_store),
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> dict[str, object]:
    messages = [{"role": item["role"], "content": item["content"]} for item in req.messages]
    try:
        if req.project_id:
            project = await orchestrator.get_project(req.project_id)
            context = build_smart_context(project.model_dump(by_alias=True), {
                "includeProject": True,
                "includeLayers": True,
                "includeSelection": True,
                "includeDetection": True,
                "selectedLayerIds": req.selected_layer_ids,
                "customNotes": req.context_notes,
            })
            if context["summary"]:
                messages.insert(0, {
                    "role": "system",
                    "content": (
                        "You are the assistant inside Ai Magic Grab, an image layer editor. "
                        "Use the following current document context when answering. "
                        "Never claim an edit was applied unless the app performs it.\n\n"
                        + context["summary"]
                    ),
                })
        return await chat(
            store,
            messages,
            req.provider,
            {"apiKey": req.api_key, "baseUrl": req.base_url, "model": req.model},
        )
    except ProviderError as exc:
        # Sanitised message plus a stable code: upstream text can contain the key.
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": exc.message, "code": exc.code},
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.get("/mcp/servers")
async def mcp_servers(manager: MCPManager = Depends(get_mcp_manager)) -> dict[str, object]:
    return {"servers": manager.list_servers()}


@router.put("/mcp/servers")
async def save_mcp_server(
    req: MCPServerRequest,
    manager: MCPManager = Depends(get_mcp_manager),
) -> dict[str, object]:
    try:
        return {"server": await manager.save_server(req.model_dump())}
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.delete("/mcp/servers/{server_id}")
async def delete_mcp_server(
    server_id: str,
    manager: MCPManager = Depends(get_mcp_manager),
) -> dict[str, object]:
    return {"removed": await manager.remove_server(server_id)}


@router.get("/mcp/tools")
async def mcp_tools(manager: MCPManager = Depends(get_mcp_manager)) -> dict[str, object]:
    return {"tools": await manager.all_tools()}


@router.post("/mcp/servers/{server_id}/test")
async def test_mcp_server(
    server_id: str,
    manager: MCPManager = Depends(get_mcp_manager),
) -> dict[str, object]:
    try:
        return await manager.test_server(server_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.post("/mcp/servers/{server_id}/tools/{tool_name}/call")
async def call_mcp_tool(
    server_id: str,
    tool_name: str,
    req: MCPToolCallRequest,
    manager: MCPManager = Depends(get_mcp_manager),
) -> dict[str, object]:
    try:
        return await manager.call_tool(server_id, tool_name, req.arguments)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.post("/smart3d/validate-program", response_model=Sand3DValidateResponse)
async def validate_sand3d_program(req: Sand3DValidateRequest) -> Sand3DValidateResponse:
    verdict = check_sand3d_program(req.source)
    return Sand3DValidateResponse(
        ok=verdict.ok,
        errors=verdict.errors,
        warnings=verdict.warnings,
        imports=verdict.imports,
        form=verdict.form,
        nodeCount=verdict.node_count,
    )


@router.post("/smart3d/prepare-view")
async def prepare_smart3d_view(
    file: UploadFile = File(...),
    preserve_resolution: bool = Form(default=False),
) -> Response:
    data = await file.read()
    try:
        png_bytes, width, height = prepare_dust_view_png(
            data, preserve_resolution=preserve_resolution
        )
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={
            "X-Dust-View-Width": str(width),
            "X-Dust-View-Height": str(height),
        },
    )


@router.get("/assets/{asset_key:path}")
async def serve_asset(
    asset_key: str,
    orchestrator: PipelineOrchestrator = Depends(get_orchestrator),
) -> Response:
    try:
        # `read_asset` only serves project-scoped keys, so a credential file stored
        # next to the assets can never be read through this route.
        data = await orchestrator.storage.read_asset(asset_key)
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    mime, _ = mimetypes.guess_type(asset_key)
    return Response(
        content=data,
        media_type=mime or "application/octet-stream",
        headers={
            "Cache-Control": "no-cache, must-revalidate",
        },
    )
