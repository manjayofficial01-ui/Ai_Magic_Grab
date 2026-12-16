from __future__ import annotations

import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import router
from app.config import get_settings
from app.services.ai_provider import AISettingsStore
from app.services.inpainting import preload_lama_runtime
from app.services.mcp import MCPManager
from app.services.pipeline import PipelineOrchestrator
from app.services.storage import build_storage_service
from app.services.unflatten import UnflattenService


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    storage = build_storage_service(settings)
    app.state.settings = settings
    app.state.storage = storage
    app.state.orchestrator = PipelineOrchestrator(settings, storage)
    await app.state.orchestrator.load_persisted_jobs()
    app.state.unflatten = UnflattenService(app.state.orchestrator)
    app.state.ai_settings = AISettingsStore(settings)
    app.state.mcp = MCPManager(settings)
    if settings.inpaint_provider == "lama":
        # Loading the inpainting model takes about a second. Do it now, beside
        # the upload, instead of inside the first grab.
        threading.Thread(
            target=preload_lama_runtime, args=(settings,), name="lama-warmup", daemon=True
        ).start()
    yield
    await app.state.mcp.close_all()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Ai Magic Grab AI Backend",
        version=settings.app_version,
        description=(
            "Interactive object segmentation, OCR + font matching, clean-plate "
            "inpainting, hard-mask locking, depth preview and batch extraction API."
        ),
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_origin_regex=settings.cors_origin_regex,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        # Chrome Private Network Access: GitHub Pages (public) -> local backend
        # (loopback) requires the preflight to opt in. Electron's local origin
        # never triggers this check.
        allow_private_network=True,
    )
    app.include_router(router)
    return app


app = create_app()
