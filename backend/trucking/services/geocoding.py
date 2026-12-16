"""Nominatim geocoding client with 24-hour locmem caching."""

from __future__ import annotations

import hashlib
import requests
from django.conf import settings
from django.core.cache import cache

from .exceptions import GeocodingError

GEOCODE_CACHE_TTL_SEC = 24 * 60 * 60


def _cache_key(query: str) -> str:
    digest = hashlib.sha256(query.encode("utf-8")).hexdigest()[:24]
    return f"geocode:v1:{digest}"


def search_locations(query: str, limit: int = 5) -> list[dict]:
    """Search Nominatim for matching places, returning [{label, lat, lng}]."""
    normalized = " ".join(query.strip().lower().split())
    if len(normalized) < 2:
        return []

    key = _cache_key(normalized)
    cached = cache.get(key)
    if cached is not None:
        return cached

    url = f"{settings.NOMINATIM_BASE_URL}/search"
    params = {
        "q": query.strip(),
        "format": "jsonv2",
        "limit": limit,
        "addressdetails": 1,
    }
    headers = {
        "User-Agent": settings.NOMINATIM_USER_AGENT,
        "Accept": "application/json",
    }

    try:
        resp = requests.get(
            url,
            params=params,
            headers=headers,
            timeout=settings.HTTP_TIMEOUT_SEC,
        )
        resp.raise_for_status()
        data = resp.json()
    except (requests.RequestException, ValueError) as exc:
        raise GeocodingError(f"Geocoding service unavailable: {exc}") from exc

    results: list[dict] = []
    for item in data:
        try:
            lat = float(item["lat"])
            lng = float(item["lon"])
            label = str(item.get("display_name") or "").strip()
            if label:
                results.append({"label": label, "lat": lat, "lng": lng})
        except (KeyError, TypeError, ValueError):
            continue

    cache.set(key, results, timeout=GEOCODE_CACHE_TTL_SEC)
    return results
