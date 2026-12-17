"""Geocoding client: Open-Meteo primary for autocomplete; Nominatim only for explicit search."""

from __future__ import annotations

import hashlib
import threading
import time
import requests
from django.conf import settings
from django.core.cache import cache

from .exceptions import GeocodingError

GEOCODE_CACHE_TTL_SEC = 24 * 60 * 60
OPEN_METEO_GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search"
PHOTON_GEOCODE_URL = "https://photon.komoot.io/api/"

_nominatim_lock = threading.Lock()
_last_nominatim_ts = 0.0


def _cache_key(query: str, mode: str) -> str:
    digest = hashlib.sha256(f"{mode}:{query}".encode("utf-8")).hexdigest()[:24]
    return f"geocode:v2:{digest}"


def _fetch_open_meteo_geocode(query: str, limit: int) -> list[dict]:
    candidates = [query.strip()]
    first_comma = query.split(",")[0].strip()
    if first_comma and first_comma not in candidates:
        candidates.append(first_comma)
    first_word = first_comma.split()[0].strip() if first_comma else ""
    if len(first_word) >= 2 and first_word not in candidates:
        candidates.append(first_word)

    for term in candidates:
        resp = requests.get(
            OPEN_METEO_GEOCODE_URL,
            params={"name": term, "count": limit, "language": "en", "format": "json"},
            timeout=settings.HTTP_TIMEOUT_SEC,
        )
        if resp.status_code != 200:
            continue
        data = resp.json()
        raw_results = data.get("results") or []
        if not raw_results:
            continue

        out: list[dict] = []
        for item in raw_results:
            try:
                lat = float(item["latitude"])
                lng = float(item["longitude"])
                parts = [
                    str(item.get(k) or "").strip()
                    for k in ("name", "admin2", "admin1", "country")
                ]
                label = ", ".join(dict.fromkeys(p for p in parts if p))
                if label:
                    out.append({"label": label, "lat": lat, "lng": lng})
            except (KeyError, TypeError, ValueError):
                continue
        if out:
            return out
    return []


def _fetch_photon_geocode(query: str, limit: int) -> list[dict]:
    resp = requests.get(
        PHOTON_GEOCODE_URL,
        params={"q": query.strip(), "limit": limit, "lang": "en"},
        headers={"User-Agent": settings.NOMINATIM_USER_AGENT},
        timeout=settings.HTTP_TIMEOUT_SEC,
    )
    if resp.status_code != 200:
        return []
    data = resp.json()
    out: list[dict] = []
    for feat in data.get("features") or []:
        try:
            coords = feat["geometry"]["coordinates"]
            props = feat.get("properties") or {}
            parts = [
                str(props.get(k) or "").strip()
                for k in ("name", "city", "state", "country")
            ]
            label = ", ".join(dict.fromkeys(p for p in parts if p))
            if label:
                out.append({"label": label, "lat": float(coords[1]), "lng": float(coords[0])})
        except (KeyError, IndexError, TypeError, ValueError):
            continue
    return out


def _fetch_nominatim_explicit(query: str, limit: int) -> list[dict]:
    """Rate-limited (>= 1.1s global spacing) Nominatim search for explicit requests only."""
    global _last_nominatim_ts
    with _nominatim_lock:
        elapsed = time.monotonic() - _last_nominatim_ts
        if elapsed < 1.1:
            time.sleep(1.1 - elapsed)
        _last_nominatim_ts = time.monotonic()

    url = f"{settings.NOMINATIM_BASE_URL}/search"
    resp = requests.get(
        url,
        params={"q": query.strip(), "format": "jsonv2", "limit": limit, "addressdetails": 1},
        headers={"User-Agent": settings.NOMINATIM_USER_AGENT, "Accept": "application/json"},
        timeout=settings.HTTP_TIMEOUT_SEC,
    )
    if resp.status_code != 200:
        raise GeocodingError(f"Nominatim returned HTTP {resp.status_code}")
    data = resp.json()
    if not isinstance(data, list):
        raise GeocodingError("Invalid Nominatim response")
    parsed: list[dict] = []
    for item in data:
        try:
            lat = float(item["lat"])
            lng = float(item["lon"])
            label = str(item.get("display_name") or "").strip()
            if label:
                parsed.append({"label": label, "lat": lat, "lng": lng})
        except (KeyError, TypeError, ValueError):
            continue
    return parsed


def search_locations(query: str, limit: int = 5, mode: str = "autocomplete") -> list[dict]:
    """Search places. Autocomplete uses Open-Meteo -> Photon (never Nominatim)."""
    normalized = " ".join(query.strip().lower().split())
    if len(normalized) < 2:
        return []

    key = _cache_key(normalized, mode)
    cached = cache.get(key)
    if cached is not None:
        return cached

    results: list[dict] | None = None
    last_exc: Exception | None = None

    if mode == "explicit":
        try:
            results = _fetch_nominatim_explicit(query, limit)
        except (requests.RequestException, ValueError, GeocodingError) as exc:
            last_exc = exc

    if results is None:
        try:
            results = _fetch_open_meteo_geocode(query, limit)
        except (requests.RequestException, ValueError) as exc:
            last_exc = exc

    if not results:
        try:
            photon_res = _fetch_photon_geocode(query, limit)
            if photon_res:
                results = photon_res
        except (requests.RequestException, ValueError) as exc:
            last_exc = exc

    if results is None:
        raise GeocodingError(f"Geocoding service unavailable: {last_exc}")

    # Only cache non-empty results so transient upstream misses don't stick for 24h
    if results:
        cache.set(key, results, timeout=GEOCODE_CACHE_TTL_SEC)
    return results
