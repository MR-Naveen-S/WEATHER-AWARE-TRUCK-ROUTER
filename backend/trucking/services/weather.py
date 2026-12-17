"""Open-Meteo weather client with 0.05-deg grid snapping, batching, caching, and MET Norway fallback."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import math
import time
from typing import Sequence

import requests
from django.conf import settings
from django.core.cache import cache

from .exceptions import WeatherError
from .geo import Coord

GRID_STEP_DEG = 0.05
BATCH_SIZE = 50
MAX_WORKERS = 3
MAX_RETRIES_429 = 3
WEATHER_CACHE_TTL_SEC = 30 * 60
MET_NO_URL = "https://api.met.no/weatherapi/locationforecast/2.0/compact"
MET_NO_COARSE_STEP = 0.75  # ~50 mi coarse grid when falling back to 1-loc/req provider


@dataclass(frozen=True)
class WeatherSeries:
    times: list[datetime]
    wind_mph: list[float]
    rain_in_hr: list[float]
    snow_in_hr: list[float]
    temp_f: list[float]
    wind_dir_deg: list[float] | None = None
    visibility_mi: list[float] | None = None
    elevation_m: float = 0.0
    fetched_at: str = ""
    provider: str = "open-meteo"
    missing_flags: list[bool] | None = None


@dataclass(frozen=True)
class WeatherPoint:
    wind_mph: float
    rain_in_hr: float
    snow_in_hr: float
    temp_f: float
    wind_dir_deg: float = 0.0
    visibility_mi: float = 10.0
    data_status: str = "ok"
    fetched_at: str = ""
    provider: str = "open-meteo"


def snap_to_grid(lat: float, lng: float, step: float = GRID_STEP_DEG) -> Coord:
    """Snap coordinates to a grid (default 0.05 deg ~3.5 mi) for cache reuse and batching."""
    s_lat = round(round(lat / step) * step, 2)
    s_lng = round(round(lng / step) * step, 2)
    return (s_lat, s_lng)


def _cell_cache_key(cell: Coord, start_date: str, end_date: str) -> str:
    gust_flag = "g" if settings.WIND_USE_GUSTS else "s"
    return f"weather:v1:{gust_flag}:{cell[0]:.2f}:{cell[1]:.2f}:{start_date}:{end_date}"


def _parse_series(payload: dict) -> WeatherSeries:
    hourly = payload.get("hourly") or {}
    raw_times = hourly.get("time") or []
    if not raw_times:
        raise WeatherError("Weather provider returned empty hourly time series.")

    times: list[datetime] = []
    for t_str in raw_times:
        dt = datetime.fromisoformat(t_str)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        else:
            dt = dt.astimezone(timezone.utc)
        times.append(dt)

    use_gusts = settings.WIND_USE_GUSTS
    winds_raw = hourly.get("wind_gusts_10m" if use_gusts else "wind_speed_10m") or []
    wdir_raw = hourly.get("wind_direction_10m") or []
    vis_raw = hourly.get("visibility") or []
    rain_raw = hourly.get("rain") or []
    showers_raw = hourly.get("showers") or []
    snow_raw = hourly.get("snowfall") or []
    temp_raw = hourly.get("temperature_2m") or []
    elevation_m = float(payload.get("elevation") or 0.0)

    n = len(times)
    wind_mph: list[float] = []
    wind_dir_deg: list[float] = []
    visibility_mi: list[float] = []
    rain_in_hr: list[float] = []
    snow_in_hr: list[float] = []
    temp_f: list[float] = []
    missing_flags: list[bool] = []

    for i in range(n):
        raw_w = winds_raw[i] if i < len(winds_raw) else None
        raw_r = rain_raw[i] if i < len(rain_raw) else None
        raw_sn = snow_raw[i] if i < len(snow_raw) else None
        is_missing = raw_w is None and raw_r is None and raw_sn is None

        w = raw_w if raw_w is not None else 0.0
        wd = wdir_raw[i] if i < len(wdir_raw) and wdir_raw[i] is not None else 0.0
        vm = vis_raw[i] if i < len(vis_raw) and vis_raw[i] is not None else 16093.4
        r = raw_r if raw_r is not None else 0.0
        sh = showers_raw[i] if i < len(showers_raw) and showers_raw[i] is not None else 0.0
        sn = raw_sn if raw_sn is not None else 0.0
        tp = temp_raw[i] if i < len(temp_raw) and temp_raw[i] is not None else 0.0

        wind_mph.append(float(w))
        wind_dir_deg.append(float(wd))
        visibility_mi.append(float(vm) / 1609.344)
        rain_in_hr.append(float(r) + float(sh))
        snow_in_hr.append(float(sn))
        temp_f.append(float(tp))
        missing_flags.append(is_missing)

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return WeatherSeries(
        times=times,
        wind_mph=wind_mph,
        rain_in_hr=rain_in_hr,
        snow_in_hr=snow_in_hr,
        temp_f=temp_f,
        wind_dir_deg=wind_dir_deg,
        visibility_mi=visibility_mi,
        elevation_m=elevation_m,
        fetched_at=now_iso,
        provider="open-meteo",
        missing_flags=missing_flags,
    )


def _fetch_met_no_point(cell: Coord) -> WeatherSeries:
    """Fetch a single location from MET Norway (free, global, no API key)."""
    headers = {"User-Agent": settings.NOMINATIM_USER_AGENT}
    try:
        resp = requests.get(
            MET_NO_URL,
            params={"lat": f"{cell[0]:.3f}", "lon": f"{cell[1]:.3f}"},
            headers=headers,
            timeout=settings.HTTP_TIMEOUT_SEC,
        )
        resp.raise_for_status()
        data = resp.json()
    except (requests.RequestException, ValueError) as exc:
        raise WeatherError(f"Fallback weather service unavailable: {exc}") from exc

    raw_ts = (data.get("properties") or {}).get("timeseries") or []
    if not raw_ts:
        raise WeatherError("Fallback weather provider returned empty timeseries.")

    times: list[datetime] = []
    wind_mph: list[float] = []
    rain_in_hr: list[float] = []
    snow_in_hr: list[float] = []
    temp_f: list[float] = []

    for entry in raw_ts:
        dt = datetime.fromisoformat(entry["time"].replace("Z", "+00:00")).astimezone(timezone.utc)
        d = entry.get("data") or {}
        inst = (d.get("instant") or {}).get("details") or {}
        w_ms = float(inst.get("wind_speed") or 0.0)
        t_c = float(inst.get("air_temperature") or 0.0)

        next1 = d.get("next_1_hours") or {}
        next6 = d.get("next_6_hours") or {}
        if next1:
            precip_mm = float((next1.get("details") or {}).get("precipitation_amount") or 0.0)
            symbol = str((next1.get("summary") or {}).get("symbol_code") or "")
        elif next6:
            precip_mm = float((next6.get("details") or {}).get("precipitation_amount") or 0.0) / 6.0
            symbol = str((next6.get("summary") or {}).get("symbol_code") or "")
        else:
            precip_mm = 0.0
            symbol = ""

        precip_in = precip_mm / 25.4
        is_snow = ("snow" in symbol or "sleet" in symbol) and t_c <= 2.0
        times.append(dt)
        wind_mph.append(w_ms * 2.236936)
        temp_f.append(t_c * 9.0 / 5.0 + 32.0)
        rain_in_hr.append(0.0 if is_snow else precip_in)
        snow_in_hr.append(precip_in * 10.0 if is_snow else 0.0)

    # Interpolate/expand to contiguous hourly series so sample_at_time works uniformly
    if len(times) >= 2:
        h_times: list[datetime] = []
        h_wind: list[float] = []
        h_rain: list[float] = []
        h_snow: list[float] = []
        h_temp: list[float] = []
        cur = times[0].replace(minute=0, second=0, microsecond=0)
        end = times[-1]
        idx = 0
        while cur <= end:
            while idx + 1 < len(times) and abs((times[idx + 1] - cur).total_seconds()) <= abs((times[idx] - cur).total_seconds()):
                idx += 1
            h_times.append(cur)
            h_wind.append(wind_mph[idx])
            h_rain.append(rain_in_hr[idx])
            h_snow.append(snow_in_hr[idx])
            h_temp.append(temp_f[idx])
            cur += timedelta(hours=1)
        return WeatherSeries(h_times, h_wind, h_rain, h_snow, h_temp)

    return WeatherSeries(times, wind_mph, rain_in_hr, snow_in_hr, temp_f)


def _fetch_met_no_fallback(
    cells: list[Coord],
    start_date: str,
    end_date: str,
) -> dict[Coord, WeatherSeries]:
    """Fetch coarse grid from MET Norway and map each fine 0.05-deg cell to nearest sample."""
    coarse_cells = list(dict.fromkeys(snap_to_grid(c[0], c[1], step=MET_NO_COARSE_STEP) for c in cells))
    # Cap at 24 coarse points so even 2000-mile routes resolve in ~2-3 seconds
    if len(coarse_cells) > 24:
        stride = math.ceil(len(coarse_cells) / 24)
        coarse_cells = coarse_cells[::stride]

    coarse_series: dict[Coord, WeatherSeries] = {}
    with ThreadPoolExecutor(max_workers=6) as pool:
        futs = {c: pool.submit(_fetch_met_no_point, c) for c in coarse_cells}
        for c, fut in futs.items():
            coarse_series[c] = fut.result()

    out: dict[Coord, WeatherSeries] = {}
    for cell in cells:
        nearest = min(
            coarse_cells,
            key=lambda cc: (cc[0] - cell[0]) ** 2 + (cc[1] - cell[1]) ** 2,
        )
        series = coarse_series[nearest]
        out[cell] = series
        cache.set(_cell_cache_key(cell, start_date, end_date), series, timeout=WEATHER_CACHE_TTL_SEC)
    return out


def _fetch_batch(
    cells: list[Coord],
    start_date: str,
    end_date: str,
) -> dict[Coord, WeatherSeries]:
    params = {
        "latitude": ",".join(f"{c[0]:.2f}" for c in cells),
        "longitude": ",".join(f"{c[1]:.2f}" for c in cells),
        "hourly": "wind_speed_10m,wind_gusts_10m,wind_direction_10m,visibility,rain,showers,snowfall,temperature_2m",
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "temperature_unit": "fahrenheit",
        "timezone": "UTC",
        "start_date": start_date,
        "end_date": end_date,
    }
    headers = {"User-Agent": settings.NOMINATIM_USER_AGENT}

    last_exc: Exception | None = None
    data = None
    for attempt in range(MAX_RETRIES_429 + 1):
        try:
            resp = requests.get(
                settings.OPEN_METEO_BASE_URL,
                params=params,
                headers=headers,
                timeout=settings.HTTP_TIMEOUT_SEC,
            )
            if resp.status_code == 429:
                retry_after = resp.headers.get("Retry-After")
                # If daily quota is exhausted (Retry-After > 15s), fail fast to fallback
                if retry_after and retry_after.isdigit() and int(retry_after) > 15:
                    raise WeatherError("Weather service rate limit exceeded (HTTP 429).")
                if attempt < MAX_RETRIES_429:
                    delay = float(retry_after) if retry_after and retry_after.isdigit() else 1.5 * (2 ** attempt)
                    time.sleep(min(delay, 10.0))
                    continue
                raise WeatherError("Weather service rate limit exceeded (HTTP 429).")
            resp.raise_for_status()
            data = resp.json()
            break
        except WeatherError:
            raise
        except (requests.RequestException, ValueError) as exc:
            last_exc = exc
            break

    if data is None:
        raise WeatherError(f"Weather service unavailable: {last_exc}")

    # Open-Meteo returns a dict for a single location and a list for multiple locations
    items = data if isinstance(data, list) else [data]
    if len(items) != len(cells):
        raise WeatherError(
            f"Weather provider returned {len(items)} series for {len(cells)} locations."
        )

    out: dict[Coord, WeatherSeries] = {}
    for cell, item in zip(cells, items):
        series = _parse_series(item)
        out[cell] = series
        cache.set(_cell_cache_key(cell, start_date, end_date), series, timeout=WEATHER_CACHE_TTL_SEC)
    return out


def fetch_weather_grid(
    coords: Sequence[Coord],
    start_dt: datetime,
    end_dt: datetime,
) -> dict[Coord, WeatherSeries]:
    """Fetch hourly weather for all coords in a single batched, grid-snapped pass."""
    start_date = start_dt.astimezone(timezone.utc).strftime("%Y-%m-%d")
    end_date = end_dt.astimezone(timezone.utc).strftime("%Y-%m-%d")

    unique_cells = list(dict.fromkeys(snap_to_grid(lat, lng) for lat, lng in coords))
    result: dict[Coord, WeatherSeries] = {}
    missing: list[Coord] = []

    for cell in unique_cells:
        cached = cache.get(_cell_cache_key(cell, start_date, end_date))
        if cached is not None:
            result[cell] = cached
        else:
            missing.append(cell)

    if not missing:
        return result

    chunks = [missing[i : i + BATCH_SIZE] for i in range(0, len(missing), BATCH_SIZE)]
    try:
        if len(chunks) == 1:
            result.update(_fetch_batch(chunks[0], start_date, end_date))
        else:
            with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
                futures = [pool.submit(_fetch_batch, chunk, start_date, end_date) for chunk in chunks]
                for fut in futures:
                    result.update(fut.result())
    except WeatherError as exc:
        if "429" in str(exc):
            result.update(_fetch_met_no_fallback(missing, start_date, end_date))
        else:
            raise

    return result


def sample_at_time(series: WeatherSeries, target_dt: datetime) -> WeatherPoint:
    """Select the forecast hour nearest to target_dt; flag beyond-horizon or missing as unavailable."""
    target_utc = target_dt.astimezone(timezone.utc)
    t0 = series.times[0]
    t_end = series.times[-1]
    hours_diff = (target_utc - t0).total_seconds() / 3600.0
    idx = int(round(hours_diff))
    idx = max(0, min(len(series.times) - 1, idx))

    beyond_horizon = target_utc > t_end + timedelta(hours=1) or target_utc < t0 - timedelta(hours=1)
    is_missing = bool(series.missing_flags and idx < len(series.missing_flags) and series.missing_flags[idx])
    if beyond_horizon or is_missing:
        status = "unavailable"
    elif series.provider == "met-no":
        status = "stale" if target_utc > t0 + timedelta(hours=48) else "ok"
    else:
        status = "ok"

    return WeatherPoint(
        wind_mph=series.wind_mph[idx],
        rain_in_hr=series.rain_in_hr[idx],
        snow_in_hr=series.snow_in_hr[idx],
        temp_f=series.temp_f[idx],
        wind_dir_deg=series.wind_dir_deg[idx] if series.wind_dir_deg else 0.0,
        visibility_mi=series.visibility_mi[idx] if series.visibility_mi else 10.0,
        data_status=status,
        fetched_at=series.fetched_at,
        provider=series.provider,
    )
