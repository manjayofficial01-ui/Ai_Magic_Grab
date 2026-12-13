from __future__ import annotations

import argparse
import os
import sys

import uvicorn


def main() -> None:
    parser = argparse.ArgumentParser(description="LayerCraft Standalone Backend Server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--storage-dir", default="./storage")
    parser.add_argument("--offline-engine", choices=("true", "false"), default=None)
    args = parser.parse_args()

    if args.offline_engine is not None:
        os.environ["OFFLINE_ENGINE"] = args.offline_engine
    os.environ["BACKEND_HOST"] = args.host
    os.environ["BACKEND_PORT"] = str(args.port)
    os.environ["LOCAL_STORAGE_DIR"] = os.path.abspath(args.storage_dir)
    os.environ["PUBLIC_BACKEND_URL"] = f"http://{args.host}:{args.port}"
    # No wildcard CORS: the Electron renderer is served from http://127.0.0.1:<port>,
    # which the default `cors_origin_regex` already allows.

    # Clear cached settings if already imported
    from app.config import get_settings

    get_settings.cache_clear()

    from app.main import app

    uvicorn.run(
        app,
        host=args.host,
        port=args.port,
        log_level="info",
        access_log=False,
    )


if __name__ == "__main__":
    if getattr(sys, "frozen", False):
        # Ensure multiprocessing / frozen resources work cleanly on Windows
        import multiprocessing

        multiprocessing.freeze_support()
    main()
