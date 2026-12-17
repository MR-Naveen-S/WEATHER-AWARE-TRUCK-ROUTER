"""OSRM routing client with distinct-route fallback via perpendicular waypoints."""

from __future__ import annotations

from dataclasses import dataclass
import requests
from django.conf import settings

from .exceptions import NoRouteFoundError, RoutingError
from .geo import (
    Coord,
    METERS_PER_MILE,
    bearing,
    cumulative_miles,
    decimate,
    haversine,
    offset_point,
    overlap_fraction,
)

MAX_ROUTES = 3
MAX_DURATION_RATIO = 1.6
OVERLAP_THRESHOLD = 0.90
OVERLAP_RADIUS_MI = 1.0
OFFSET_FRACTIONS = (0.15, 0.25, 0.35)


@dataclass(frozen=True)
class RawRoute:
    coords: list[Coord]
    cum_miles: list[float]
    cum_times: list[float]
    distance_mi: float
    duration_sec: float


def _parse_osrm_route(route_obj: dict, truck_factor: float) -> RawRoute | None:
    geometry = route_obj.get("geometry") or {}
    raw_coords = geometry.get("coordinates") or []
    if len(raw_coords) < 2:
        return None

    # GeoJSON coordinates are [lng, lat]
    coords: list[Coord] = [(float(pt[1]), float(pt[0])) for pt in raw_coords]
    cum_mi = cumulative_miles(coords)
    total_mi_from_geom = cum_mi[-1] if cum_mi else 0.0
    api_distance_mi = float(route_obj.get("distance", 0.0)) / METERS_PER_MILE
    total_mi = api_distance_mi if api_distance_mi > 0 else total_mi_from_geom

    # Scale cumulative miles to match OSRM's exact reported distance if available
    if total_mi_from_geom > 0 and api_distance_mi > 0:
        scale = api_distance_mi / total_mi_from_geom
        cum_mi = [m * scale for m in cum_mi]

    api_duration_sec = float(route_obj.get("duration", 0.0))

    # Extract per-segment durations from legs[*].annotation.duration when aligned
    seg_durations: list[float] = []
    legs = route_obj.get("legs") or []
    for leg in legs:
        ann = leg.get("annotation") or {}
        durs = ann.get("duration")
        if isinstance(durs, list):
            seg_durations.extend(float(d or 0.0) for d in durs)

    if len(seg_durations) == len(coords) - 1:
        cum_times = [0.0]
        acc = 0.0
        for d in seg_durations:
            acc += d * truck_factor
            cum_times.append(acc)
        total_dur = cum_times[-1] if cum_times[-1] > 0 else api_duration_sec * truck_factor
    else:
        # Constant-speed fallback when annotations are missing or misaligned
        total_dur = api_duration_sec * truck_factor
        if total_mi > 0:
            cum_times = [total_dur * (m / total_mi) for m in cum_mi]
        else:
            cum_times = [0.0 for _ in cum_mi]

    d_coords, d_miles, d_times = decimate(coords, cum_mi, cum_times, min_step_mi=0.1)
    return RawRoute(
        coords=d_coords,
        cum_miles=d_miles,
        cum_times=d_times,
        distance_mi=total_mi,
        duration_sec=total_dur,
    )


def _call_osrm(waypoints: list[Coord], alternatives: int = 1) -> list[dict]:
    coord_str = ";".join(f"{lng:.6f},{lat:.6f}" for lat, lng in waypoints)
    url = f"{settings.OSRM_BASE_URL}/route/v1/driving/{coord_str}"
    params = {
        "alternatives": alternatives,
        "overview": "full",
        "geometries": "geojson",
        "annotations": "duration",
    }
    try:
        resp = requests.get(
            url,
            params=params,
            headers={"User-Agent": settings.NOMINATIM_USER_AGENT},
            timeout=settings.HTTP_TIMEOUT_SEC,
        )
        if resp.status_code == 400:
            data = resp.json()
            if data.get("code") in {"NoRoute", "NoSegment"}:
                return []
        resp.raise_for_status()
        data = resp.json()
    except (requests.RequestException, ValueError) as exc:
        raise RoutingError(f"Routing service unavailable: {exc}") from exc

    code = data.get("code")
    if code in {"NoRoute", "NoSegment"}:
        return []
    if code != "Ok":
        raise RoutingError(f"Routing service error: {data.get('message') or code}")
    return data.get("routes") or []


def _is_distinct_and_viable(
    candidate: RawRoute,
    accepted: list[RawRoute],
    fastest_duration: float,
    origin: Coord,
    destination: Coord,
) -> bool:
    if haversine(candidate.coords[0][0], candidate.coords[0][1], origin[0], origin[1]) > 5.0:
        return False
    if haversine(candidate.coords[-1][0], candidate.coords[-1][1], destination[0], destination[1]) > 5.0:
        return False
    if fastest_duration > 0 and candidate.duration_sec > MAX_DURATION_RATIO * fastest_duration:
        return False
    for existing in accepted:
        if overlap_fraction(candidate.coords, existing.coords, threshold_mi=OVERLAP_RADIUS_MI) >= OVERLAP_THRESHOLD:
            return False
    return True


def find_routes(
    origin: Coord,
    destination: Coord,
    waypoints: list[Coord] | None = None,
) -> tuple[list[RawRoute], list[str]]:
    """Find up to 3 distinct drivable routes between origin, optional stops, and destination.

    OSRM's public profile is a passenger car; durations are scaled by
    TRUCK_TIME_FACTOR (default 1.15) to approximate commercial truck speeds.
    """
    stops = list(waypoints or [])
    base_points: list[Coord] = [origin, *stops, destination]
    straight_mi = sum(
        haversine(a[0], a[1], b[0], b[1])
        for a, b in zip(base_points, base_points[1:])
    )
    if straight_mi < 0.05:
        raise NoRouteFoundError("Origin and destination are too close to plan a route.")

    truck_factor = settings.TRUCK_TIME_FACTOR
    primary_raw = _call_osrm(base_points, alternatives=MAX_ROUTES if not stops else 1)
    if not primary_raw:
        raise NoRouteFoundError("No drivable route found between origin and destination.")

    parsed = [
        r for r in (_parse_osrm_route(obj, truck_factor) for obj in primary_raw)
        if r is not None
    ]
    if not parsed:
        raise NoRouteFoundError("No drivable route geometry returned by routing service.")

    parsed.sort(key=lambda r: r.duration_sec)
    fastest_dur = parsed[0].duration_sec
    accepted: list[RawRoute] = [parsed[0]]

    for cand in parsed[1:]:
        if len(accepted) >= MAX_ROUTES:
            break
        if _is_distinct_and_viable(cand, accepted, fastest_dur, origin, destination):
            accepted.append(cand)

    # Generate missing alternatives via perpendicular midpoint waypoints on the longest leg
    if len(accepted) < MAX_ROUTES:
        leg_pairs = list(zip(base_points, base_points[1:]))
        longest_idx = max(
            range(len(leg_pairs)),
            key=lambda i: haversine(
                leg_pairs[i][0][0], leg_pairs[i][0][1],
                leg_pairs[i][1][0], leg_pairs[i][1][1],
            ),
        )
        leg_a, leg_b = leg_pairs[longest_idx]
        leg_mi = haversine(leg_a[0], leg_a[1], leg_b[0], leg_b[1])
        brng = bearing(leg_a[0], leg_a[1], leg_b[0], leg_b[1])
        midpoint = offset_point(leg_a[0], leg_a[1], leg_mi * 0.5, brng)
        perp_left = (brng - 90.0) % 360.0
        perp_right = (brng + 90.0) % 360.0

        for frac in OFFSET_FRACTIONS:
            if len(accepted) >= MAX_ROUTES:
                break
            offset_mi = leg_mi * frac
            for perp_brng in (perp_right, perp_left):
                if len(accepted) >= MAX_ROUTES:
                    break
                via = offset_point(midpoint[0], midpoint[1], offset_mi, perp_brng)
                cand_points = [
                    *base_points[: longest_idx + 1],
                    via,
                    *base_points[longest_idx + 1 :],
                ]
                try:
                    via_routes = _call_osrm(cand_points, alternatives=1)
                except RoutingError:
                    # Skip failed via-waypoint attempt as long as we already have a primary route
                    continue
                for obj in via_routes:
                    cand = _parse_osrm_route(obj, truck_factor)
                    if cand and _is_distinct_and_viable(cand, accepted, fastest_dur, origin, destination):
                        accepted.append(cand)
                        break

    warnings: list[str] = []
    if len(accepted) < MAX_ROUTES:
        warnings.append(
            f"Only {len(accepted)} distinct drivable route(s) found within "
            f"{MAX_DURATION_RATIO:.1f}x of the fastest travel time."
        )

    return accepted, warnings
