from __future__ import annotations

import asyncio
import base64
from abc import ABC, abstractmethod
from dataclasses import dataclass
from urllib.parse import quote_plus

import cv2
import httpx
import numpy as np

from app.config import Settings
from app.schemas.project import FontCandidate
from app.utils.image_ops import encode_png


@dataclass(frozen=True, slots=True)
class GoogleFontEntry:
    family: str
    category: str  # sans | display | serif | mono
    weight: int
    stroke_bias: float  # 0.0 (thin) -> 1.0 (heavy)


GOOGLE_FONT_CATALOG: list[GoogleFontEntry] = [
    GoogleFontEntry("Inter", "sans", 600, 0.45),
    GoogleFontEntry("Montserrat", "sans", 700, 0.60),
    GoogleFontEntry("Poppins", "sans", 600, 0.55),
    GoogleFontEntry("Space Grotesk", "sans", 700, 0.62),
    GoogleFontEntry("DM Sans", "sans", 500, 0.42),
    GoogleFontEntry("Roboto", "sans", 500, 0.44),
    GoogleFontEntry("Open Sans", "sans", 600, 0.46),
    GoogleFontEntry("Bebas Neue", "display", 400, 0.78),
    GoogleFontEntry("Oswald", "display", 600, 0.72),
    GoogleFontEntry("Syne", "display", 700, 0.80),
    GoogleFontEntry("Playfair Display", "serif", 700, 0.56),
    GoogleFontEntry("Merriweather", "serif", 700, 0.54),
    GoogleFontEntry("Lora", "serif", 600, 0.46),
    GoogleFontEntry("JetBrains Mono", "mono", 600, 0.50),
]


def build_google_font_url(family: str, weight: int = 400) -> str:
    encoded = quote_plus(family)
    return f"https://fonts.googleapis.com/css2?family={encoded}:wght@400;500;600;700;800&display=swap"


def _map_external_name_to_google(font_name: str) -> tuple[str, str | None]:
    lower = font_name.lower()
    for entry in GOOGLE_FONT_CATALOG:
        if entry.family.lower() in lower:
            return entry.family, build_google_font_url(entry.family, entry.weight)

    # Heuristic mapping for popular commercial fonts -> closest Google Font
    aliases = {
        "helvetica": "Inter",
        "arial": "Inter",
        "futura": "Montserrat",
        "gotham": "Montserrat",
        "proxima": "Montserrat",
        "avenir": "Poppins",
        "circular": "DM Sans",
        "impact": "Oswald",
        "din": "Oswald",
        "times": "Merriweather",
        "georgia": "Lora",
        "garamond": "Playfair Display",
        "bodoni": "Playfair Display",
        "courier": "JetBrains Mono",
        "consolas": "JetBrains Mono",
    }
    for key, mapped in aliases.items():
        if key in lower:
            return mapped, build_google_font_url(mapped, 600)

    return "Inter", build_google_font_url("Inter", 600)


class FontMatchService(ABC):
    """Pluggable font recognition service returning ranked FontCandidate items."""

    @abstractmethod
    async def match_font(
        self,
        crop_bgr: np.ndarray,
        text_hint: str = "",
        estimated_size: float = 24.0,
    ) -> list[FontCandidate]:
        """Match the cropped text image to candidate font families."""


class GoogleFontsResolver(FontMatchService):
    """Visual stroke/aspect analyzer mapping text crops to Google Fonts."""

    def _analyze_sync(
        self, crop_bgr: np.ndarray, text_hint: str, estimated_size: float
    ) -> list[FontCandidate]:
        if crop_bgr.size == 0:
            return [
                FontCandidate(
                    family="Inter",
                    source="google",
                    weight=600,
                    style="normal",
                    confidence=0.80,
                    googleFontUrl=build_google_font_url("Inter", 600),
                )
            ]

        gray = cv2.cvtColor(crop_bgr, cv2.COLOR_BGR2GRAY)
        _, binary = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)
        fg_ratio = float(np.count_nonzero(binary)) / max(1, binary.size)
        if fg_ratio > 0.65:
            # Inverted polarity (light text on dark background)
            binary = 255 - binary
            fg_ratio = float(np.count_nonzero(binary)) / max(1, binary.size)

        # Estimate stroke density and edge complexity
        edges = cv2.Canny(gray, 50, 150)
        edge_density = float(np.count_nonzero(edges)) / max(1, edges.size)
        h, w = crop_bgr.shape[:2]
        char_count = max(1, len(text_hint.strip()))
        char_aspect = (w / char_count) / max(1.0, float(h))

        # Classify category heuristically
        target_cat = "sans"
        if estimated_size >= 38.0 and (fg_ratio > 0.28 or char_aspect < 0.65):
            target_cat = "display"
        elif edge_density > 0.22 and fg_ratio < 0.25:
            target_cat = "serif"
        elif text_hint.strip().isupper() and char_aspect > 0.72 and 0.15 < fg_ratio < 0.30:
            target_cat = "mono"

        scored: list[tuple[float, GoogleFontEntry]] = []
        for entry in GOOGLE_FONT_CATALOG:
            cat_bonus = 0.28 if entry.category == target_cat else (0.12 if entry.category == "sans" else 0.0)
            stroke_diff = abs(entry.stroke_bias - min(1.0, fg_ratio * 2.2))
            score = max(0.45, min(0.96, 0.65 + cat_bonus - stroke_diff * 0.35))
            scored.append((score, entry))

        scored.sort(key=lambda pair: pair[0], reverse=True)
        return [
            FontCandidate(
                family=entry.family,
                source="google",
                weight=entry.weight,
                style="normal",
                confidence=round(score, 3),
                googleFontUrl=build_google_font_url(entry.family, entry.weight),
            )
            for score, entry in scored[:4]
        ]

    async def match_font(
        self,
        crop_bgr: np.ndarray,
        text_hint: str = "",
        estimated_size: float = 24.0,
    ) -> list[FontCandidate]:
        return await asyncio.to_thread(self._analyze_sync, crop_bgr, text_hint, estimated_size)


class WhatFontIsAdapter(FontMatchService):
    """WhatFontIs API 2.2 adapter with Google Fonts webfont fallback."""

    def __init__(self, settings: Settings) -> None:
        self.api_key = settings.whatfontis_api_key
        self.api_url = settings.whatfontis_api_url
        self.fallback = GoogleFontsResolver()

    async def match_font(
        self,
        crop_bgr: np.ndarray,
        text_hint: str = "",
        estimated_size: float = 24.0,
    ) -> list[FontCandidate]:
        fallback_candidates = await self.fallback.match_font(crop_bgr, text_hint, estimated_size)
        if not self.api_key:
            return fallback_candidates

        try:
            png_bytes = encode_png(crop_bgr)
            b64 = base64.b64encode(png_bytes).decode("ascii")
            payload = {
                "API_KEY": self.api_key,
                "IMAGEBASE64": 1,
                "NOTTEXTBOX": 0,
                "urlimagebase64": b64,
                "limit": 5,
            }
            async with httpx.AsyncClient(timeout=20.0) as client:
                resp = await client.post(self.api_url, data=payload)
                resp.raise_for_status()
                items = resp.json()

            candidates: list[FontCandidate] = []
            if isinstance(items, list):
                for idx, item in enumerate(items[:4]):
                    title = str(item.get("title") or item.get("font") or "").strip()
                    if not title:
                        continue
                    mapped_family, gf_url = _map_external_name_to_google(title)
                    candidates.append(
                        FontCandidate(
                            family=mapped_family,
                            source="whatfontis",
                            weight=600,
                            style="italic" if "italic" in title.lower() else "normal",
                            confidence=round(max(0.55, 0.94 - idx * 0.08), 3),
                            googleFontUrl=gf_url,
                        )
                    )
            return candidates or fallback_candidates
        except Exception:
            return fallback_candidates


class MixfontAdapter(FontMatchService):
    """Mixfont API adapter with Google Fonts webfont fallback."""

    def __init__(self, settings: Settings) -> None:
        self.api_key = settings.mixfont_api_key
        self.api_url = settings.mixfont_api_url
        self.fallback = GoogleFontsResolver()

    async def match_font(
        self,
        crop_bgr: np.ndarray,
        text_hint: str = "",
        estimated_size: float = 24.0,
    ) -> list[FontCandidate]:
        fallback_candidates = await self.fallback.match_font(crop_bgr, text_hint, estimated_size)
        if not self.api_key:
            return fallback_candidates

        try:
            png_bytes = encode_png(crop_bgr)
            b64 = base64.b64encode(png_bytes).decode("ascii")
            async with httpx.AsyncClient(timeout=20.0) as client:
                resp = await client.post(
                    self.api_url,
                    headers={"Authorization": f"Bearer {self.api_key}"},
                    json={"image": b64, "text": text_hint, "limit": 5},
                )
                resp.raise_for_status()
                data = resp.json()

            matches = data.get("matches") if isinstance(data, dict) else data
            candidates: list[FontCandidate] = []
            if isinstance(matches, list):
                for idx, item in enumerate(matches[:4]):
                    name = str(item.get("family") or item.get("name") or "").strip()
                    if not name:
                        continue
                    mapped_family, gf_url = _map_external_name_to_google(name)
                    candidates.append(
                        FontCandidate(
                            family=mapped_family,
                            source="mixfont",
                            weight=int(item.get("weight", 600)),
                            style="normal",
                            confidence=float(item.get("confidence", max(0.55, 0.92 - idx * 0.08))),
                            googleFontUrl=gf_url,
                        )
                    )
            return candidates or fallback_candidates
        except Exception:
            return fallback_candidates


def build_font_match_service(settings: Settings) -> FontMatchService:
    if settings.use_offline_engine or settings.font_match_provider == "google_fallback":
        return GoogleFontsResolver()
    if settings.font_match_provider == "whatfontis":
        return WhatFontIsAdapter(settings)
    if settings.font_match_provider == "mixfont":
        return MixfontAdapter(settings)
    return GoogleFontsResolver()
