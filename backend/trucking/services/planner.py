"""Orchestrates route discovery, ETA weather sampling, risk assessment, and heatmap generation."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Sequence

from . import alerts, geo, hos, recommend, risk, routing, weather
from .geo import Coord

HEATMAP_HOURS = 49  # hours 0..48 inclusive
MAX_HEATMAP_POINTS = 150
DUPLICATE_END_THRESHOLD_MI = 0.5
AVG_TRUCK_MPG = 6.5
DIESEL_USD_PER_GAL = 3.85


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
    truck_profile: str = "loaded_van",
    hos_enabled: bool = False,
    cycle_hours_used: float = 0.0,
    cycle_type: str = "70h_8d",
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

    # Precompute checkpoint miles/coords/ETAs per route (using full FMCSA HOS engine if enabled)
    route_cp_specs: list[list[tuple[int, float, Coord, datetime, float]]] = []
    route_hos_breaks: list[list[dict]] = []
    route_hos_disclaimers: list[str] = []
    route_total_secs: list[float] = []
    all_coords: list[Coord] = []
    max_eta = dep_utc

    for raw in raw_routes:
        cp_miles = _build_checkpoint_miles(raw.distance_mi, interval_miles)
        specs: list[tuple[int, float, Coord, datetime, float]] = []
        for idx, m in enumerate(cp_miles):
            pt = geo.point_at(raw.coords, raw.cum_miles, m)
            ahead_pt = geo.point_at(
                raw.coords,
                raw.cum_miles,
                min(raw.distance_mi, m + 0.5),
            )
            road_brng = (
                geo.bearing(pt[0], pt[1], ahead_pt[0], ahead_pt[1])
                if ahead_pt != pt
                else 0.0
            )
            drive_sec = geo.value_at(raw.cum_miles, raw.cum_times, m)
            if hos_enabled:
                cp_sched = hos.simulate_hos(
                    dep_utc,
                    drive_sec,
                    cycle_hours_used=cycle_hours_used,
                    cycle_type=cycle_type,
                )
                total_sec_at_cp = cp_sched.elapsed_sec
            else:
                total_sec_at_cp = drive_sec
            eta = dep_utc + timedelta(seconds=total_sec_at_cp)
            if eta > max_eta:
                max_eta = eta
            specs.append((idx, m, pt, eta, road_brng))
            all_coords.append(pt)

        if hos_enabled:
            full_sched = hos.simulate_hos(
                dep_utc,
                raw.duration_sec,
                cycle_hours_used=cycle_hours_used,
                cycle_type=cycle_type,
            )
            route_total_secs.append(full_sched.elapsed_sec)
            route_hos_breaks.append([
                {
                    "kind": b.kind,
                    "after_mile": round(geo.value_at(raw.cum_times, raw.cum_miles, b.at_drive_sec), 1),
                    "rest_hours": round(b.duration_sec / 3600.0, 1),
                    "start_eta": b.start_eta,
                    "resume_eta": b.resume_eta,
                    "note": b.note,
                }
                for b in full_sched.breaks
            ])
            route_hos_disclaimers.append(full_sched.disclaimer)
        else:
            route_total_secs.append(raw.duration_sec)
            route_hos_breaks.append([])
            route_hos_disclaimers.append("")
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

    min_fuel_usd = min((r.distance_mi / AVG_TRUCK_MPG) * DIESEL_USD_PER_GAL for r in raw_routes)

    for r_idx, (raw, specs, breaks, hos_note, total_dur_sec) in enumerate(
        zip(raw_routes, route_cp_specs, route_hos_breaks, route_hos_disclaimers, route_total_secs),
        start=1,
    ):
        route_id = f"route-{r_idx}"
        label = f"Route {r_idx}"
        checkpoints_out: list[dict] = []
        cp_risks: list[recommend.CheckpointRisk] = []

        for idx, mile, pt, eta, road_brng in specs:
            cell = weather.snap_to_grid(pt[0], pt[1])
            series = weather_grid[cell]
            wx = weather.sample_at_time(series, eta)
            crosswind = risk.compute_crosswind_mph(wx.wind_mph, wx.wind_dir_deg, road_brng)
            assessed = risk.assess(
                wx.wind_mph,
                wx.rain_in_hr,
                wx.snow_in_hr,
                load_weight_lb,
                temp_f=wx.temp_f,
                crosswind_mph=crosswind,
                visibility_mi=wx.visibility_mi,
                truck_profile=truck_profile,
                data_status=wx.data_status,
            )

            checkpoints_out.append({
                "index": idx,
                "mile": round(mile, 1),
                "lat": round(pt[0], 5),
                "lng": round(pt[1], 5),
                "eta": _iso_z(eta),
                "wind_mph": round(wx.wind_mph, 1),
                "crosswind_mph": round(crosswind, 1),
                "visibility_mi": round(wx.visibility_mi, 1),
                "elevation_ft": int(round(series.elevation_m * 3.28084)),
                "rain_in_hr": round(wx.rain_in_hr, 2),
                "snow_in_hr": round(wx.snow_in_hr, 2),
                "temp_f": round(wx.temp_f, 1),
                "level": int(assessed.level),
                "level_label": assessed.level_label,
                "reasons": assessed.reasons,
                "data_status": wx.data_status,
                "fetched_at": wx.fetched_at,
                "provider": wx.provider,
            })
            cp_risks.append(recommend.CheckpointRisk(mile=mile, level=assessed.level))

        summary = recommend.summarize_route(cp_risks, raw.distance_mi)
        segments = _build_segments(raw, checkpoints_out)
        arrival_dt = dep_utc + timedelta(seconds=total_dur_sec)
        fuel_usd = (raw.distance_mi / AVG_TRUCK_MPG) * DIESEL_USD_PER_GAL

        route_metrics.append(
            recommend.RouteMetrics(
                route_id=route_id,
                label=label,
                distance_mi=raw.distance_mi,
                duration_sec=total_dur_sec,
                summary=summary,
            )
        )
        route_records.append({
            "id": route_id,
            "label": label,
            "distance_mi": round(raw.distance_mi, 1),
            "duration_sec": int(round(total_dur_sec)),
            "arrival": _iso_z(arrival_dt),
            "fuel_cost_usd": round(fuel_usd, 2),
            "extra_fuel_usd": round(max(0.0, fuel_usd - min_fuel_usd), 2),
            "hos_breaks": breaks,
            "hos_disclaimer": hos_note,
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
        winds: list[int] = []
        for t in heatmap_times:
            wx = weather.sample_at_time(series, t)
            assessed = risk.assess(wx.wind_mph, wx.rain_in_hr, wx.snow_in_hr, load_weight_lb)
            scores.append(int(assessed.level))
            winds.append(int(round(wx.wind_mph)))
        heatmap_points_out.append({
            "lat": round(pt[0], 5),
            "lng": round(pt[1], 5),
            "scores": scores,
            "winds": winds,
        })

    # Departure Window Advisor: evaluate +0h, +3h, +6h, +12h, +24h on the best/first route
    rec_idx = next(
        (
            i
            for i, rm in enumerate(route_metrics)
            if rm.route_id == (rec.recommended_route_id or rec.ranked[0].route_id)
        ),
        0,
    )
    rec_raw = raw_routes[rec_idx]
    rec_specs = route_cp_specs[rec_idx]
    departure_advisor: list[dict] = []
    for offset_h in (0, 3, 6, 12, 24):
        shifted_dep = dep_utc + timedelta(hours=offset_h)
        shifted_cp_risks: list[recommend.CheckpointRisk] = []
        for _, mile, pt, eta, road_brng in rec_specs:
            cell = weather.snap_to_grid(pt[0], pt[1])
            wx = weather.sample_at_time(weather_grid[cell], eta + timedelta(hours=offset_h))
            crosswind = risk.compute_crosswind_mph(wx.wind_mph, wx.wind_dir_deg, road_brng)
            assessed = risk.assess(
                wx.wind_mph,
                wx.rain_in_hr,
                wx.snow_in_hr,
                load_weight_lb,
                temp_f=wx.temp_f,
                crosswind_mph=crosswind,
                visibility_mi=wx.visibility_mi,
                truck_profile=truck_profile,
                data_status=wx.data_status,
            )
            shifted_cp_risks.append(recommend.CheckpointRisk(mile=mile, level=assessed.level))
        shifted_sum = recommend.summarize_route(shifted_cp_risks, rec_raw.distance_mi)
        departure_advisor.append({
            "offset_hours": offset_h,
            "departure": _iso_z(shifted_dep),
            "avg_risk": round(shifted_sum.avg_risk, 2),
            "high_miles": round(shifted_sum.miles_by_level["high"], 1),
            "severe_miles": round(shifted_sum.miles_by_level["severe"], 1),
            "no_travel_miles": round(shifted_sum.miles_by_level["no_travel"], 1),
            "unknown_miles": round(shifted_sum.miles_by_level.get("unknown", 0.0), 1),
            "max_level": int(shifted_sum.max_level),
        })

    earliest_safer = next(
        (d["departure"] for d in departure_advisor if d["offset_hours"] > 0 and d["no_travel_miles"] == 0.0),
        None,
    )

    # Bounding box [south, west, north, east]
    lats = [pt[0] for raw in raw_routes for pt in raw.coords]
    lngs = [pt[1] for raw in raw_routes for pt in raw.coords]
    bbox = [
        round(min(lats), 5),
        round(min(lngs), 5),
        round(max(lats), 5),
        round(max(lngs), 5),
    ]

    # Fail-safe NWS severe weather alerts (US routes only, with honest status)
    sample_pts = [
        (cp["lat"], cp["lng"])
        for cp in (route_records[0]["checkpoints"][:: max(1, len(route_records[0]["checkpoints"]) // 3)] if route_records else [])
    ]
    alerts_info = alerts.fetch_nws_alerts(sample_pts)

    # Top-level decision state: GO | CAUTION | DELAY | UNKNOWN
    top_route = route_records[0] if route_records else None
    top_summary = top_route["summary"] if top_route else {"miles_by_level": {}, "max_level": 0}
    if rec.do_not_dispatch:
        decision = "DELAY"
    elif top_summary["miles_by_level"].get("unknown", 0.0) > 0.0:
        decision = "UNKNOWN"
    elif top_summary["max_level"] >= int(risk.RiskLevel.MODERATE):
        decision = "CAUTION"
    else:
        decision = "GO"

    return {
        "decision": decision,
        "do_not_dispatch": rec.do_not_dispatch,
        "earliest_safer_departure": earliest_safer,
        "recommended_route_id": rec.recommended_route_id,
        "explanation": rec.explanation,
        "warnings": warnings,
        "weather_alerts": alerts_info["alerts"],
        "alerts_status": alerts_info["status"],
        "alerts_fetched_at": alerts_info["fetched_at"],
        "routing_notice": "Not truck-legal routing: OSRM car profile scaled by 1.15x. Verify bridge heights, weight limits, and hazmat restrictions.",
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
        "departure_advisor": departure_advisor,
        "heatmap": {
            "start": _iso_z(start_hour),
            "times": [_iso_z(t) for t in heatmap_times],
            "points": heatmap_points_out,
        },
    }
