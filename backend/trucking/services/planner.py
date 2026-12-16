"""Orchestrates route discovery, ETA weather sampling, risk assessment, and heatmap generation."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Sequence

from . import geo, recommend, risk, routing, weather
from .geo import Coord

HEATMAP_HOURS = 49  # hours 0..48 inclusive
MAX_HEATMAP_POINTS = 150
DUPLICATE_END_THRESHOLD_MI = 0.5


def _iso_z(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _build_checkpoint_miles(total_distance_mi: float, interval_miles: int) -> list[float]:
    if total_distance_mi <= 0.0:
        return [0.0]
    miles: list[float] = [0.0]
    d = float(interval_miles)
    while d < total_distance_mi:
        miles.append(d)
        d += float(interval_miles)
    # Avoid leaving a near-duplicate checkpoint within 0.5 mi of destination
    if len(miles) > 1 and (total_distance_mi - miles[-1]) < DUPLICATE_END_THRESHOLD_MI:
        miles[-1] = total_distance_mi
    elif miles[-1] < total_distance_mi:
        miles.append(total_distance_mi)
    return miles


def _build_heatmap_points(routes: Sequence[routing.RawRoute]) -> list[Coord]:
    seen_cells: set[Coord] = set()
    points: list[Coord] = []
    for r in routes:
        spacing = max(10.0, r.distance_mi / 45.0)
        d = 0.0
        while d < r.distance_mi:
            pt = geo.point_at(r.coords, r.cum_miles, d)
            cell = weather.snap_to_grid(pt[0], pt[1])
            if cell not in seen_cells:
                seen_cells.add(cell)
                points.append(pt)
                if len(points) >= MAX_HEATMAP_POINTS:
                    return points
            d += spacing
        # Include destination
        end_pt = r.coords[-1]
        end_cell = weather.snap_to_grid(end_pt[0], end_pt[1])
        if end_cell not in seen_cells:
            seen_cells.add(end_cell)
            points.append(end_pt)
            if len(points) >= MAX_HEATMAP_POINTS:
                return points
    return points


def _build_segments(
    raw: routing.RawRoute,
    checkpoints: list[dict],
) -> list[dict]:
    """Merge adjacent same-level checkpoint spans into colored polyline segments."""
    if not checkpoints:
        return []
    cp_miles = [cp["mile"] for cp in checkpoints]
    owned_spans: list[tuple[float, float, int]] = []
    n = len(checkpoints)
    for i in range(n):
        left = 0.0 if i == 0 else 0.5 * (cp_miles[i - 1] + cp_miles[i])
        right = raw.distance_mi if i == n - 1 else 0.5 * (cp_miles[i] + cp_miles[i + 1])
        owned_spans.append((left, right, checkpoints[i]["level"]))

    # Merge adjacent spans with identical risk level
    merged: list[tuple[float, float, int]] = []
    for left, right, lvl in owned_spans:
        if merged and merged[-1][2] == lvl:
            prev_left, _, _ = merged[-1]
            merged[-1] = (prev_left, right, lvl)
        else:
            merged.append((left, right, lvl))

    segments: list[dict] = []
    for left, right, lvl in merged:
        pts = geo.slice_polyline(raw.coords, raw.cum_miles, left, right)
        segments.append({
            "level": lvl,
            "coords": [[round(lat, 5), round(lng, 5)] for lat, lng in pts],
        })
    return segments


def create_plan(
    origin: dict,
    destination: dict,
    departure: datetime,
    load_weight_lb: int,
    interval_miles: int = 25,
    waypoints: list[dict] | None = None,
) -> dict:
    """Plan up to 3 weather-aware truck routes and return the full API payload."""
    origin_coord: Coord = (float(origin["lat"]), float(origin["lng"]))
    dest_coord: Coord = (float(destination["lat"]), float(destination["lng"]))
    stop_list = list(waypoints or [])
    stop_coords: list[Coord] = [(float(w["lat"]), float(w["lng"])) for w in stop_list]
    dep_utc = departure.astimezone(timezone.utc)

    raw_routes, warnings = routing.find_routes(
        origin_coord,
        dest_coord,
        waypoints=stop_coords or None,
    )

    # Precompute checkpoint miles/coords/ETAs per route
    route_cp_specs: list[list[tuple[int, float, Coord, datetime]]] = []
    all_coords: list[Coord] = []
    max_eta = dep_utc

    for raw in raw_routes:
        cp_miles = _build_checkpoint_miles(raw.distance_mi, interval_miles)
        specs: list[tuple[int, float, Coord, datetime]] = []
        for idx, m in enumerate(cp_miles):
            pt = geo.point_at(raw.coords, raw.cum_miles, m)
            sec = geo.value_at(raw.cum_miles, raw.cum_times, m)
            eta = dep_utc + timedelta(seconds=sec)
            if eta > max_eta:
                max_eta = eta
            specs.append((idx, m, pt, eta))
            all_coords.append(pt)
        route_cp_specs.append(specs)

    heatmap_coords = _build_heatmap_points(raw_routes)
    all_coords.extend(heatmap_coords)

    start_hour = dep_utc.replace(minute=0, second=0, microsecond=0)
    end_window = max(max_eta, start_hour + timedelta(hours=48)) + timedelta(hours=1)

    # Single batched weather fetch covering all routes and heatmap points
    weather_grid = weather.fetch_weather_grid(all_coords, start_hour, end_window)

    # Assess checkpoints & summarize each route
    route_records: list[dict] = []
    route_metrics: list[recommend.RouteMetrics] = []

    for r_idx, (raw, specs) in enumerate(zip(raw_routes, route_cp_specs), start=1):
        route_id = f"route-{r_idx}"
        label = f"Route {r_idx}"
        checkpoints_out: list[dict] = []
        cp_risks: list[recommend.CheckpointRisk] = []

        for idx, mile, pt, eta in specs:
            cell = weather.snap_to_grid(pt[0], pt[1])
            series = weather_grid[cell]
            wx = weather.sample_at_time(series, eta)
            assessed = risk.assess(wx.wind_mph, wx.rain_in_hr, wx.snow_in_hr, load_weight_lb)

            checkpoints_out.append({
                "index": idx,
                "mile": round(mile, 1),
                "lat": round(pt[0], 5),
                "lng": round(pt[1], 5),
                "eta": _iso_z(eta),
                "wind_mph": round(wx.wind_mph, 1),
                "rain_in_hr": round(wx.rain_in_hr, 2),
                "snow_in_hr": round(wx.snow_in_hr, 2),
                "temp_f": round(wx.temp_f, 1),
                "level": int(assessed.level),
                "level_label": assessed.level_label,
                "reasons": assessed.reasons,
            })
            cp_risks.append(recommend.CheckpointRisk(mile=mile, level=assessed.level))

        summary = recommend.summarize_route(cp_risks, raw.distance_mi)
        segments = _build_segments(raw, checkpoints_out)
        arrival_dt = dep_utc + timedelta(seconds=raw.duration_sec)

        route_metrics.append(
            recommend.RouteMetrics(
                route_id=route_id,
                label=label,
                distance_mi=raw.distance_mi,
                duration_sec=raw.duration_sec,
                summary=summary,
            )
        )
        route_records.append({
            "id": route_id,
            "label": label,
            "distance_mi": round(raw.distance_mi, 1),
            "duration_sec": int(round(raw.duration_sec)),
            "arrival": _iso_z(arrival_dt),
            "summary": {
                "miles_by_level": {
                    k: round(v, 1) for k, v in summary.miles_by_level.items()
                },
                "avg_risk": round(summary.avg_risk, 2),
                "max_level": int(summary.max_level),
            },
            "segments": segments,
            "checkpoints": checkpoints_out,
        })

    # Rank and explain BEFORE returning
    rec = recommend.rank_routes(route_metrics)
    warnings.extend(rec.warnings)
    rank_lookup = {r.route_id: r for r in rec.ranked}

    for rec_item in route_records:
        rk = rank_lookup[rec_item["id"]]
        rec_item["rank"] = rk.rank
        rec_item["recommended"] = rk.recommended
        rec_item["tags"] = rk.tags

    route_records.sort(key=lambda r: r["rank"])

    # Build 0..48h heatmap
    heatmap_times = [start_hour + timedelta(hours=h) for h in range(HEATMAP_HOURS)]
    heatmap_points_out: list[dict] = []
    for pt in heatmap_coords:
        cell = weather.snap_to_grid(pt[0], pt[1])
        series = weather_grid[cell]
        scores: list[int] = []
        for t in heatmap_times:
            wx = weather.sample_at_time(series, t)
            assessed = risk.assess(wx.wind_mph, wx.rain_in_hr, wx.snow_in_hr, load_weight_lb)
            scores.append(int(assessed.level))
        heatmap_points_out.append({
            "lat": round(pt[0], 5),
            "lng": round(pt[1], 5),
            "scores": scores,
        })

    # Bounding box [south, west, north, east]
    lats = [pt[0] for raw in raw_routes for pt in raw.coords]
    lngs = [pt[1] for raw in raw_routes for pt in raw.coords]
    bbox = [
        round(min(lats), 5),
        round(min(lngs), 5),
        round(max(lats), 5),
        round(max(lngs), 5),
    ]

    return {
        "recommended_route_id": rec.recommended_route_id,
        "explanation": rec.explanation,
        "warnings": warnings,
        "bbox": bbox,
        "stops": [
            {
                "index": idx + 1,
                "lat": round(float(w["lat"]), 5),
                "lng": round(float(w["lng"]), 5),
                "label": str(w.get("label") or f"Stop {idx + 1}"),
            }
            for idx, w in enumerate(stop_list)
        ],
        "routes": route_records,
        "heatmap": {
            "start": _iso_z(start_hour),
            "times": [_iso_z(t) for t in heatmap_times],
            "points": heatmap_points_out,
        },
    }
