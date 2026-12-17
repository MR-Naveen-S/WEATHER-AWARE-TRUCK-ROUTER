"""Pure weather + load risk classification rules (no I/O)."""

from __future__ import annotations

from dataclasses import dataclass
from enum import IntEnum
import math


class RiskLevel(IntEnum):
    UNKNOWN = -1
    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4


LEVEL_LABELS: dict[RiskLevel, str] = {
    RiskLevel.UNKNOWN: "Unknown",
    RiskLevel.LOW: "Low",
    RiskLevel.MODERATE: "Moderate",
    RiskLevel.HIGH: "High",
    RiskLevel.SEVERE: "Severe",
    RiskLevel.NO_TRAVEL: "No Travel",
}

LEVEL_KEYS: dict[RiskLevel, str] = {
    RiskLevel.UNKNOWN: "unknown",
    RiskLevel.LOW: "low",
    RiskLevel.MODERATE: "moderate",
    RiskLevel.HIGH: "high",
    RiskLevel.SEVERE: "severe",
    RiskLevel.NO_TRAVEL: "no_travel",
}


@dataclass(frozen=True)
class RiskAssessment:
    level: RiskLevel
    level_label: str
    reasons: list[str]


def _wind_level(wind_mph: float) -> RiskLevel:
    # Bands: <25 Low, [25, 35) Moderate, [35, 45) High, [45, 55) Severe, >=55 No Travel
    if wind_mph >= 55.0:
        return RiskLevel.NO_TRAVEL
    if wind_mph >= 45.0:
        return RiskLevel.SEVERE
    if wind_mph >= 35.0:
        return RiskLevel.HIGH
    if wind_mph >= 25.0:
        return RiskLevel.MODERATE
    return RiskLevel.LOW


def _rain_level(rain_in_hr: float) -> RiskLevel:
    # Bands: <0.10 Low, [0.10, 0.25) Moderate, [0.25, 0.50) High, [0.50, 1.00] Severe, >1.00 No Travel
    if rain_in_hr > 1.00:
        return RiskLevel.NO_TRAVEL
    if rain_in_hr >= 0.50:
        return RiskLevel.SEVERE
    if rain_in_hr >= 0.25:
        return RiskLevel.HIGH
    if rain_in_hr >= 0.10:
        return RiskLevel.MODERATE
    return RiskLevel.LOW


def _snow_level(snow_in_hr: float) -> RiskLevel:
    # Bands: <0.5 Low, [0.5, 1.0) Moderate, [1.0, 2.0) High, [2.0, 3.0] Severe, >3.0 No Travel
    if snow_in_hr > 3.0:
        return RiskLevel.NO_TRAVEL
    if snow_in_hr >= 2.0:
        return RiskLevel.SEVERE
    if snow_in_hr >= 1.0:
        return RiskLevel.HIGH
    if snow_in_hr >= 0.5:
        return RiskLevel.MODERATE
    return RiskLevel.LOW


def compute_crosswind_mph(
    wind_mph: float,
    wind_dir_deg: float,
    road_bearing_deg: float,
) -> float:
    """Return perpendicular crosswind component in mph."""
    angle_rad = math.radians(wind_dir_deg - road_bearing_deg)
    return abs(float(wind_mph) * math.sin(angle_rad))


def assess(
    wind_mph: float | None,
    rain_in_hr: float | None,
    snow_in_hr: float | None,
    load_weight_lb: int = 0,
    *,
    temp_f: float | None = None,
    crosswind_mph: float | None = None,
    visibility_mi: float | None = None,
    truck_profile: str = "loaded_van",
    data_status: str = "ok",
) -> RiskAssessment:
    """Assess checkpoint risk from weather metrics, hazards, and truck load/profile.

    If data_status == "unavailable", returns RiskLevel.UNKNOWN (never Low).
    """
    if data_status == "unavailable":
        return RiskAssessment(
            level=RiskLevel.UNKNOWN,
            level_label=LEVEL_LABELS[RiskLevel.UNKNOWN],
            reasons=["Weather data unavailable or beyond forecast horizon: Unknown"],
        )
    wind = max(0.0, float(wind_mph or 0.0))
    rain = max(0.0, float(rain_in_hr or 0.0))
    snow = max(0.0, float(snow_in_hr or 0.0))
    load = max(0, int(load_weight_lb or 0))

    w_lvl = _wind_level(wind)
    r_lvl = _rain_level(rain)
    s_lvl = _snow_level(snow)

    reasons: list[str] = []
    if w_lvl > RiskLevel.LOW:
        reasons.append(f"Wind {wind:.1f} mph: {LEVEL_LABELS[w_lvl]}")
    if r_lvl > RiskLevel.LOW:
        reasons.append(f"Rain {rain:.2f} in/hr: {LEVEL_LABELS[r_lvl]}")
    if s_lvl > RiskLevel.LOW:
        reasons.append(f"Snow {snow:.2f} in/hr: {LEVEL_LABELS[s_lvl]}")

    level = max(w_lvl, r_lvl, s_lvl)

    # Load escalation rules (strictly greater than thresholds 30,000 and 40,000 lb)
    if 45.0 <= wind < 55.0 and load > 30000:
        if level < RiskLevel.NO_TRAVEL:
            level = RiskLevel.NO_TRAVEL
        reasons.append(
            f"Load {load:,} lb > 30,000 lb in 45-54 mph wind: No Travel"
        )
    elif 35.0 <= wind < 45.0 and load > 40000:
        if level < RiskLevel.SEVERE:
            level = RiskLevel.SEVERE
        reasons.append(
            f"Load {load:,} lb > 40,000 lb in 35-44 mph wind: Severe"
        )

    # Empty high-profile trailer rollover risk in strong crosswinds
    if truck_profile == "empty_van":
        eff_wind = crosswind_mph if crosswind_mph is not None else wind
        if eff_wind >= 45.0 and level < RiskLevel.NO_TRAVEL:
            level = RiskLevel.NO_TRAVEL
            reasons.append(f"Empty high-profile trailer in {eff_wind:.0f} mph crosswind: No Travel")
        elif eff_wind >= 35.0 and level < RiskLevel.SEVERE:
            level = RiskLevel.SEVERE
            reasons.append(f"Empty high-profile trailer in {eff_wind:.0f} mph crosswind: Severe")
    elif truck_profile == "hazmat":
        # Hazmat requires stricter rain/snow/visibility safety margins
        if (rain >= 0.25 or snow >= 1.0) and level < RiskLevel.SEVERE:
            level = RiskLevel.SEVERE
            reasons.append("Hazmat cargo in heavy precipitation: Severe")
        elif (rain >= 0.10 or snow >= 0.5) and level < RiskLevel.HIGH:
            level = RiskLevel.HIGH
            reasons.append("Hazmat cargo in wet/snowy conditions: High")
    elif truck_profile == "flatbed":
        if wind >= 30.0 and level < RiskLevel.HIGH:
            level = RiskLevel.HIGH
            reasons.append(f"Flatbed cargo in {wind:.0f} mph wind: High")

    # Black-ice hazard: freezing temperature with active precipitation
    if temp_f is not None and temp_f <= 34.0 and (rain >= 0.05 or snow >= 0.1):
        target = RiskLevel.SEVERE if temp_f <= 32.0 and rain >= 0.10 else RiskLevel.HIGH
        if level < target:
            level = target
        reasons.append(f"Black-ice hazard: {temp_f:.0f}°F with precipitation")

    # Dense fog hazard: visibility < 0.25 mi
    if visibility_mi is not None and visibility_mi < 0.25:
        if level < RiskLevel.HIGH:
            level = RiskLevel.HIGH
        reasons.append(f"Dense fog: visibility {visibility_mi:.2f} mi < 0.25 mi")

    return RiskAssessment(
        level=level,
        level_label=LEVEL_LABELS[level],
        reasons=reasons,
    )
