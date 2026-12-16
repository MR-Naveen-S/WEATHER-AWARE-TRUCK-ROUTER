"""Pure geometric helpers for polyline interpolation, decimation, and overlap."""

from __future__ import annotations

import math
from typing import Sequence

EARTH_RADIUS_MI = 6371000.0 / 1609.344  # ~3958.756 miles
METERS_PER_MILE = 1609.344

Coord = tuple[float, float]


def haversine(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Return great-circle distance in miles between two (lat, lng) points."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lng2 - lng1)
    a = (
        math.sin(dphi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
    return EARTH_RADIUS_MI * c


def bearing(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Return initial bearing in degrees [0, 360) from point 1 to point 2."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dlam = math.radians(lng2 - lng1)
    y = math.sin(dlam) * math.cos(phi2)
    x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(dlam)
    deg = math.degrees(math.atan2(y, x))
    return (deg + 360.0) % 360.0


def offset_point(lat: float, lng: float, distance_mi: float, bearing_deg: float) -> Coord:
    """Return (lat, lng) offset from start by distance_mi along bearing_deg."""
    if distance_mi == 0.0:
        return (lat, lng)
    ang = distance_mi / EARTH_RADIUS_MI
    brng = math.radians(bearing_deg)
    phi1 = math.radians(lat)
    lam1 = math.radians(lng)

    phi2 = math.asin(
        math.sin(phi1) * math.cos(ang)
        + math.cos(phi1) * math.sin(ang) * math.cos(brng)
    )
    lam2 = lam1 + math.atan2(
        math.sin(brng) * math.sin(ang) * math.cos(phi1),
        math.cos(ang) - math.sin(phi1) * math.sin(phi2),
    )
    # Normalize longitude to [-180, 180]
    lng2 = (math.degrees(lam2) + 540.0) % 360.0 - 180.0
    return (math.degrees(phi2), lng2)


def cumulative_miles(coords: Sequence[Coord]) -> list[float]:
    """Return cumulative distance in miles for each vertex in coords."""
    if not coords:
        return []
    cum = [0.0]
    total = 0.0
    for i in range(1, len(coords)):
        total += haversine(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1])
        cum.append(total)
    return cum


def _locate_segment(cum_miles: Sequence[float], target_mile: float) -> tuple[int, float]:
    """Return (segment_start_index, fraction_t) for target_mile along cum_miles."""
    if len(cum_miles) <= 1 or target_mile <= cum_miles[0]:
        return (0, 0.0)
    if target_mile >= cum_miles[-1]:
        return (len(cum_miles) - 2, 1.0)

    lo, hi = 0, len(cum_miles) - 1
    while lo + 1 < hi:
        mid = (lo + hi) // 2
        if cum_miles[mid] <= target_mile:
            lo = mid
        else:
            hi = mid
    span = cum_miles[lo + 1] - cum_miles[lo]
    if span <= 0.0:
        return (lo, 0.0)
    t = (target_mile - cum_miles[lo]) / span
    return (lo, max(0.0, min(1.0, t)))


def point_at(coords: Sequence[Coord], cum_miles: Sequence[float], target_mile: float) -> Coord:
    """Interpolate (lat, lng) along polyline at target_mile."""
    if not coords:
        raise ValueError("coords must not be empty")
    if len(coords) == 1:
        return coords[0]
    idx, t = _locate_segment(cum_miles, target_mile)
    lat1, lng1 = coords[idx]
    lat2, lng2 = coords[idx + 1]
    return (lat1 + t * (lat2 - lat1), lng1 + t * (lng2 - lng1))


def value_at(cum_miles: Sequence[float], values: Sequence[float], target_mile: float) -> float:
    """Interpolate scalar values along cum_miles at target_mile."""
    if not values:
        raise ValueError("values must not be empty")
    if len(values) == 1:
        return float(values[0])
    idx, t = _locate_segment(cum_miles, target_mile)
    v1 = float(values[idx])
    v2 = float(values[idx + 1])
    return v1 + t * (v2 - v1)


def slice_polyline(
    coords: Sequence[Coord],
    cum_miles: Sequence[float],
    start_mi: float,
    end_mi: float,
) -> list[Coord]:
    """Return sub-polyline from start_mi to end_mi, interpolating endpoints."""
    if not coords:
        return []
    if len(coords) == 1 or end_mi <= start_mi:
        pt = point_at(coords, cum_miles, start_mi)
        return [pt]

    start_mi = max(0.0, start_mi)
    end_mi = min(cum_miles[-1], end_mi)
    if end_mi <= start_mi:
        return [point_at(coords, cum_miles, start_mi)]

    result: list[Coord] = [point_at(coords, cum_miles, start_mi)]
    for i, m in enumerate(cum_miles):
        if start_mi < m < end_mi:
            pt = coords[i]
            if pt != result[-1]:
                result.append(pt)
    end_pt = point_at(coords, cum_miles, end_mi)
    if end_pt != result[-1]:
        result.append(end_pt)
    return result


def decimate(
    coords: Sequence[Coord],
    cum_miles: Sequence[float],
    cum_times: Sequence[float],
    min_step_mi: float = 0.1,
) -> tuple[list[Coord], list[float], list[float]]:
    """Keep vertices at least min_step_mi apart (preserving first and last) with aligned arrays."""
    n = len(coords)
    if n <= 2:
        return list(coords), list(cum_miles), list(cum_times)

    out_coords: list[Coord] = [coords[0]]
    out_miles: list[float] = [cum_miles[0]]
    out_times: list[float] = [cum_times[0]]
    last_kept_mile = cum_miles[0]

    for i in range(1, n - 1):
        if cum_miles[i] - last_kept_mile >= min_step_mi:
            out_coords.append(coords[i])
            out_miles.append(cum_miles[i])
            out_times.append(cum_times[i])
            last_kept_mile = cum_miles[i]

    # Always keep final vertex
    out_coords.append(coords[-1])
    out_miles.append(cum_miles[-1])
    out_times.append(cum_times[-1])
    return out_coords, out_miles, out_times


def _sample_polyline(coords: Sequence[Coord], step_mi: float = 2.0) -> list[Coord]:
    """Sample points evenly along a polyline every step_mi (including endpoints)."""
    if len(coords) <= 1:
        return list(coords)
    cum = cumulative_miles(coords)
    total = cum[-1]
    if total <= 0.0:
        return [coords[0]]
    samples: list[Coord] = [coords[0]]
    d = step_mi
    while d < total:
        samples.append(point_at(coords, cum, d))
        d += step_mi
    samples.append(coords[-1])
    return samples


def overlap_fraction(
    coords_a: Sequence[Coord],
    coords_b: Sequence[Coord],
    threshold_mi: float = 1.0,
    sample_step_mi: float = 2.0,
) -> float:
    """Return mutual overlap fraction in [0, 1] within threshold_mi in BOTH directions.

    Uses min(frac_a_in_b, frac_b_in_a) so a route is only considered a near-duplicate
    when both routes overlap heavily along their full lengths.
    """
    if not coords_a or not coords_b:
        return 0.0

    samples_a = _sample_polyline(coords_a, sample_step_mi)
    samples_b = _sample_polyline(coords_b, sample_step_mi)

    def _one_way(src: Sequence[Coord], dst: Sequence[Coord]) -> float:
        hits = 0
        for lat1, lng1 in src:
            for lat2, lng2 in dst:
                # Fast bounding check (~69 mi/deg lat) before trig
                if abs(lat1 - lat2) * 69.1 > threshold_mi:
                    continue
                if haversine(lat1, lng1, lat2, lng2) <= threshold_mi:
                    hits += 1
                    break
        return hits / len(src)

    frac_ab = _one_way(samples_a, samples_b)
    frac_ba = _one_way(samples_b, samples_a)
    return min(frac_ab, frac_ba)
