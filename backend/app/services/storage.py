from __future__ import annotations

import asyncio
from abc import ABC, abstractmethod
from pathlib import Path

import boto3
from botocore.client import Config as BotoConfig
from botocore.exceptions import ClientError

from app.config import Settings

ASSET_ROOT = "projects"
"""The only subtree of the storage root that may be served over HTTP."""


def normalize_asset_key(key: str) -> str:
    """Validate a key that is about to be served by the asset endpoint.

    Returns the normalized `projects/<id>/<file>` key. Anything else - an empty key,
    a traversal attempt or a file outside the project tree - raises `ValueError` so
    the route can answer 404 instead of exposing a file.
    """
    if not isinstance(key, str):
        raise ValueError("Invalid asset key: the key is not a string.")
    normalized = key.strip().replace("\\", "/").lstrip("/")
    parts = [part for part in normalized.split("/") if part not in ("", ".")]
    if not parts:
        raise ValueError("Invalid asset key: the key is empty.")
    if ".." in parts:
        raise ValueError("Invalid asset key: path traversal is not allowed.")
    if parts[0] != ASSET_ROOT:
        raise ValueError(f"Invalid asset key: only '{ASSET_ROOT}/' assets are served.")
    if len(parts) < 2:
        raise ValueError(f"Invalid asset key: expected '{ASSET_ROOT}/<id>/<file>'.")
    return "/".join(parts)


class StorageService(ABC):
    """Abstract storage backend for uploaded assets, masks, cutouts, clean plates, and metadata."""

    @abstractmethod
    async def put_bytes(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
        """Persist bytes at `key` and return the accessible URL."""

    @abstractmethod
    async def get_bytes(self, key: str) -> bytes:
        """Retrieve bytes stored at `key`."""

    @abstractmethod
    async def read_asset(self, key: str) -> bytes:
        """Retrieve bytes for a key that is about to be served over HTTP.

        Only project-scoped keys are allowed, so a credential file can never be
        served even if it sits next to the assets.
        """

    @abstractmethod
    async def exists(self, key: str) -> bool:
        """Check whether `key` exists in storage."""

    @abstractmethod
    async def delete(self, key: str) -> None:
        """Delete `key` if it exists."""

    @abstractmethod
    def public_url(self, key: str) -> str:
        """Return public URL for an object key."""


class LocalStorageService(StorageService):
    """Local filesystem storage served via FastAPI `/api/assets/{key}` endpoint."""

    def __init__(self, root_dir: str, public_backend_url: str) -> None:
        self.root = Path(root_dir).resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.public_backend_url = public_backend_url.rstrip("/")

    def _safe_path(self, key: str) -> Path:
        normalized = key.lstrip("/").replace("\\", "/")
        target = (self.root / normalized).resolve()
        if target != self.root and self.root not in target.parents:
            raise ValueError(f"Invalid storage key path traversal attempt: {key}")
        return target

    def _safe_asset_path(self, key: str) -> Path:
        """Resolve an asset key and prove it stays inside the served project tree."""
        target = self._safe_path(normalize_asset_key(key))
        project_root = (self.root / ASSET_ROOT).resolve()
        if project_root not in target.parents:
            raise ValueError(f"Invalid storage key outside the project tree: {key}")
        return target

    async def put_bytes(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
        target = self._safe_path(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        await asyncio.to_thread(target.write_bytes, data)
        return self.public_url(key)

    async def get_bytes(self, key: str) -> bytes:
        target = self._safe_path(key)
        if not target.is_file():
            raise FileNotFoundError(f"Asset not found: {key}")
        return await asyncio.to_thread(target.read_bytes)

    async def read_asset(self, key: str) -> bytes:
        target = self._safe_asset_path(key)
        if not target.is_file():
            raise FileNotFoundError(f"Asset not found: {key}")
        return await asyncio.to_thread(target.read_bytes)

    async def exists(self, key: str) -> bool:
        target = self._safe_path(key)
        return target.is_file()

    async def delete(self, key: str) -> None:
        target = self._safe_path(key)
        if target.is_file():
            await asyncio.to_thread(target.unlink)

    def public_url(self, key: str) -> str:
        clean_key = key.lstrip("/")
        return f"{self.public_backend_url}/api/assets/{clean_key}"


class S3R2StorageService(StorageService):
    """S3 / Cloudflare R2 compatible object storage backend."""

    def __init__(self, settings: Settings) -> None:
        self.bucket = settings.s3_bucket_name
        self.public_base = settings.s3_public_base_url.rstrip("/")
        self.fallback_base = settings.public_backend_url.rstrip("/")

        client_kwargs: dict[str, object] = {
            "service_name": "s3",
            "region_name": settings.s3_region or "auto",
            "aws_access_key_id": settings.s3_access_key_id,
            "aws_secret_access_key": settings.s3_secret_access_key,
            "config": BotoConfig(signature_version="s3v4"),
        }
        if settings.s3_endpoint_url:
            client_kwargs["endpoint_url"] = settings.s3_endpoint_url

        self.client = boto3.client(**client_kwargs)

    async def put_bytes(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
        clean_key = key.lstrip("/")
        await asyncio.to_thread(
            self.client.put_object,
            Bucket=self.bucket,
            Key=clean_key,
            Body=data,
            ContentType=content_type,
        )
        return self.public_url(clean_key)

    async def get_bytes(self, key: str) -> bytes:
        clean_key = key.lstrip("/")
        try:
            resp = await asyncio.to_thread(
                self.client.get_object,
                Bucket=self.bucket,
                Key=clean_key,
            )
            return await asyncio.to_thread(resp["Body"].read)
        except ClientError as exc:
            raise FileNotFoundError(f"S3 asset not found: {clean_key}") from exc

    async def read_asset(self, key: str) -> bytes:
        return await self.get_bytes(normalize_asset_key(key))

    async def exists(self, key: str) -> bool:
        clean_key = key.lstrip("/")
        try:
            await asyncio.to_thread(self.client.head_object, Bucket=self.bucket, Key=clean_key)
            return True
        except ClientError:
            return False

    async def delete(self, key: str) -> None:
        clean_key = key.lstrip("/")
        await asyncio.to_thread(self.client.delete_object, Bucket=self.bucket, Key=clean_key)

    def public_url(self, key: str) -> str:
        clean_key = key.lstrip("/")
        if self.public_base:
            return f"{self.public_base}/{clean_key}"
        return f"{self.fallback_base}/api/assets/{clean_key}"


def build_storage_service(settings: Settings) -> StorageService:
    if settings.storage_backend == "s3":
        if not settings.s3_bucket_name or not settings.s3_access_key_id:
            raise ValueError("STORAGE_BACKEND=s3 requires S3_BUCKET_NAME and S3_ACCESS_KEY_ID.")
        return S3R2StorageService(settings)
    return LocalStorageService(settings.local_storage_dir, settings.public_backend_url)
