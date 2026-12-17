"""Free, zero-key NWS Severe Weather Alerts client (US corridors, honest status)."""

from __future__ import annotations

from datetime import datetime, timezone
import requests
from django.conf import settings

from .geo import Coord

NWS_ALERTS_URL = "https://api.weather.gov/alerts/active"


def fetch_nws_alerts(sample_coords: list[Coord]) -> dict:
    """Fetch active NWS alerts for up to 3 sample points along US routes.

    Returns {"alerts": [...], "status": "ok"|"unavailable"|"not_applicable", "fetched_at": ISO}
    so the UI never confuses "no alerts" with "alerts unavailable".
    """
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    us_points = [
        (lat, lng)
        for lat, lng in sample_coords[:3]
        if 18.0 <= lat <= 72.0 and -170.0 <= lng <= -65.0
    ]
    if not us_points:
        return {"alerts": [], "status": "not_applicable", "fetched_at": now_iso}

    seen_ids: set[str] = set()
    alerts: list[dict] = []
    any_succeeded = False
    headers = {
        "User-Agent": settings.NOMINATIM_USER_AGENT,
        "Accept": "application/geo+json",
    }

    for lat, lng in us_points:
        try:
            resp = requests.get(
                NWS_ALERTS_URL,
                params={"point": f"{lat:.3f},{lng:.3f}"},
                headers=headers,
                timeout=4.0,
            )
            if resp.status_code != 200:
                continue
            data = resp.json()
            any_succeeded = True
            for feat in data.get("features") or []:
                props = feat.get("properties") or {}
                alert_id = str(props.get("id") or feat.get("id") or "")
                if alert_id and alert_id in seen_ids:
                    continue
                if alert_id:
                    seen_ids.add(alert_id)
                alerts.append({
                    "event": str(props.get("event") or "Weather Alert"),
                    "severity": str(props.get("severity") or "Unknown"),
                    "headline": str(props.get("headline") or ""),
                    "area": str(props.get("areaDesc") or ""),
                    "expires": str(props.get("expires") or ""),
                })
                if len(alerts) >= 6:
                    return {"alerts": alerts, "status": "ok", "fetched_at": now_iso}
        except (requests.RequestException, ValueError):
            continue

    return {
        "alerts": alerts,
        "status": "ok" if any_succeeded else "unavailable",
        "fetched_at": now_iso,
    }
