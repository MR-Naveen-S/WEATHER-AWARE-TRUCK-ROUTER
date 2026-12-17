"""Pure FMCSA Hours-of-Service (HOS) property-carrying schedule estimator (not an ELD)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

DRIVE_LIMIT_SEC = 11 * 3600       # 11-hour driving limit
WINDOW_LIMIT_SEC = 14 * 3600      # 14-hour on-duty window
BREAK_AFTER_DRIVE_SEC = 8 * 3600  # 30-min break required after 8h cumulative driving
BREAK_DURATION_SEC = 30 * 60
OFF_DUTY_RESET_SEC = 10 * 3600    # 10-hour off-duty resets 11h drive & 14h window
CYCLE_LIMITS_HOURS = {
    "70h_8d": 70.0,
    "60h_7d": 60.0,
}


@dataclass(frozen=True)
class HosBreak:
    kind: str  # "30m_break" | "10h_off_duty" | "cycle_limit"
    at_drive_sec: float
    duration_sec: int
    start_eta: str
    resume_eta: str
    note: str


@dataclass(frozen=True)
class HosScheduleResult:
    elapsed_sec: float
    breaks: list[HosBreak]
    cycle_exhausted: bool
    disclaimer: str = "Estimate only — not an ELD. Verify against official FMCSA logs."


def _iso_z(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def simulate_hos(
    departure_utc: datetime,
    drive_seconds: float,
    *,
    cycle_hours_used: float = 0.0,
    cycle_type: str = "70h_8d",
) -> HosScheduleResult:
    """Simulate FMCSA 11h drive, 14h window, 8h/30m break, 10h reset, and 60/70h cycle."""
    total_drive = max(0.0, float(drive_seconds))
    cycle_limit_sec = CYCLE_LIMITS_HOURS.get(cycle_type, 70.0) * 3600.0
    cycle_used_sec = max(0.0, float(cycle_hours_used) * 3600.0)

    drive_remaining = total_drive
    elapsed_sec = 0.0
    shift_drive_sec = 0.0
    shift_window_sec = 0.0
    since_break_drive_sec = 0.0
    breaks: list[HosBreak] = []
    cycle_exhausted = False

    while drive_remaining > 1e-6:
        # Check 60/70-hour cycle cap
        cycle_rem = cycle_limit_sec - cycle_used_sec
        if cycle_rem <= 1e-6:
            cycle_exhausted = True
            t_start = departure_utc + timedelta(seconds=elapsed_sec)
            breaks.append(
                HosBreak(
                    kind="cycle_limit",
                    at_drive_sec=total_drive - drive_remaining,
                    duration_sec=0,
                    start_eta=_iso_z(t_start),
                    resume_eta=_iso_z(t_start),
                    note=f"{cycle_type.replace('_', '/')} cycle limit reached ({cycle_hours_used:.1f}h used).",
                )
            )
            break

        # If 11h driving or 14h window is full, take a 10h off-duty reset
        if shift_drive_sec >= DRIVE_LIMIT_SEC - 1e-6 or shift_window_sec >= WINDOW_LIMIT_SEC - 1e-6:
            t_start = departure_utc + timedelta(seconds=elapsed_sec)
            elapsed_sec += OFF_DUTY_RESET_SEC
            t_end = departure_utc + timedelta(seconds=elapsed_sec)
            breaks.append(
                HosBreak(
                    kind="10h_off_duty",
                    at_drive_sec=total_drive - drive_remaining,
                    duration_sec=OFF_DUTY_RESET_SEC,
                    start_eta=_iso_z(t_start),
                    resume_eta=_iso_z(t_end),
                    note="10-hour off-duty rest (11h drive / 14h window reset).",
                )
            )
            shift_drive_sec = 0.0
            shift_window_sec = 0.0
            since_break_drive_sec = 0.0
            continue

        # If 8h driving since last break, take a 30-minute break
        if since_break_drive_sec >= BREAK_AFTER_DRIVE_SEC - 1e-6:
            t_start = departure_utc + timedelta(seconds=elapsed_sec)
            elapsed_sec += BREAK_DURATION_SEC
            shift_window_sec += BREAK_DURATION_SEC
            t_end = departure_utc + timedelta(seconds=elapsed_sec)
            breaks.append(
                HosBreak(
                    kind="30m_break",
                    at_drive_sec=total_drive - drive_remaining,
                    duration_sec=BREAK_DURATION_SEC,
                    start_eta=_iso_z(t_start),
                    resume_eta=_iso_z(t_end),
                    note="30-minute mandatory break after 8 hours of driving.",
                )
            )
            since_break_drive_sec = 0.0
            continue

        step = min(
            drive_remaining,
            DRIVE_LIMIT_SEC - shift_drive_sec,
            WINDOW_LIMIT_SEC - shift_window_sec,
            BREAK_AFTER_DRIVE_SEC - since_break_drive_sec,
            cycle_rem,
        )
        drive_remaining -= step
        elapsed_sec += step
        shift_drive_sec += step
        shift_window_sec += step
        since_break_drive_sec += step
        cycle_used_sec += step

    return HosScheduleResult(
        elapsed_sec=elapsed_sec,
        breaks=breaks,
        cycle_exhausted=cycle_exhausted,
    )
