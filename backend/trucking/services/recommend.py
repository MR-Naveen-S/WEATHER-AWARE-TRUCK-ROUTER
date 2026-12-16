"""Pure route summarization, ranking, and plain-English explanation (no I/O)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Sequence

from .risk import LEVEL_KEYS, RiskLevel


@dataclass(frozen=True)
class CheckpointRisk:
    mile: float
    level: RiskLevel


@dataclass(frozen=True)
class RouteSummary:
    miles_by_level: dict[str, float]
    avg_risk: float
    max_level: RiskLevel


@dataclass(frozen=True)
class RouteMetrics:
    route_id: str
    label: str
    distance_mi: float
    duration_sec: float
    summary: RouteSummary


@dataclass(frozen=True)
class RankedRoute:
    route_id: str
    rank: int
    recommended: bool
    tags: list[str]


@dataclass(frozen=True)
class RecommendationResult:
    recommended_route_id: str
    ranked: list[RankedRoute]
    explanation: str
    warnings: list[str]


def compute_owned_miles(
    checkpoint_miles: Sequence[float],
    total_distance_mi: float,
) -> list[float]:
    """Assign each checkpoint the road span halfway to its neighbors.

    First checkpoint starts at mile 0; last ends at total_distance_mi.
    Invariant: sum(owned) == total_distance_mi.
    """
    n = len(checkpoint_miles)
    if n == 0:
        return []
    if n == 1:
        return [max(0.0, float(total_distance_mi))]

    total = max(0.0, float(total_distance_mi))
    owned: list[float] = []
    for i in range(n):
        left = 0.0 if i == 0 else 0.5 * (checkpoint_miles[i - 1] + checkpoint_miles[i])
        right = total if i == n - 1 else 0.5 * (checkpoint_miles[i] + checkpoint_miles[i + 1])
        owned.append(max(0.0, right - left))
    return owned


def summarize_route(
    checkpoints: Sequence[CheckpointRisk],
    total_distance_mi: float,
) -> RouteSummary:
    """Compute miles_by_level, mile-weighted avg_risk, and max_level for a route."""
    miles_by_level = {k: 0.0 for k in LEVEL_KEYS.values()}
    if not checkpoints or total_distance_mi <= 0.0:
        return RouteSummary(
            miles_by_level=miles_by_level,
            avg_risk=0.0,
            max_level=RiskLevel.LOW,
        )

    cp_miles = [cp.mile for cp in checkpoints]
    owned = compute_owned_miles(cp_miles, total_distance_mi)

    weighted_sum = 0.0
    max_lvl = RiskLevel.LOW
    for cp, span in zip(checkpoints, owned):
        key = LEVEL_KEYS[cp.level]
        miles_by_level[key] += span
        weighted_sum += float(cp.level) * span
        if cp.level > max_lvl:
            max_lvl = cp.level

    avg_risk = weighted_sum / total_distance_mi if total_distance_mi > 0.0 else 0.0
    return RouteSummary(
        miles_by_level=miles_by_level,
        avg_risk=avg_risk,
        max_level=max_lvl,
    )


def _rank_key(route: RouteMetrics) -> tuple[float, float, float, float, float]:
    """Deterministic ranking key with rounding to avoid float-noise tiebreaks.

    Order:
    1. No-Travel miles (hard disqualifier: closure-level conditions must never beat clear routes)
    2. Severe miles
    3. High miles
    4. Average mile-weighted risk (0-4)
    5. Shortest travel time (seconds)
    """
    m = route.summary.miles_by_level
    return (
        round(m["no_travel"], 1),
        round(m["severe"], 1),
        round(m["high"], 1),
        round(route.summary.avg_risk, 2),
        round(route.duration_sec, 1),
    )


def _format_duration_diff(diff_sec: float) -> str:
    mins = int(round(diff_sec / 60.0))
    if mins <= 0:
        return "0 min"
    hrs, rem = divmod(mins, 60)
    if hrs and rem:
        return f"{hrs} hr {rem} min"
    if hrs:
        return f"{hrs} hr"
    return f"{rem} min"


def _build_explanation(
    winner: RouteMetrics,
    all_routes: Sequence[RouteMetrics],
    fastest: RouteMetrics,
) -> str:
    wm = winner.summary.miles_by_level
    time_diff = winner.duration_sec - fastest.duration_sec

    if winner.route_id == fastest.route_id:
        if round(wm["no_travel"], 1) == 0 and round(wm["severe"], 1) == 0 and round(wm["high"], 1) == 0:
            return (
                f"{winner.label} is recommended: it is both the fastest option and has "
                f"no High, Severe, or No-Travel risk miles (avg risk {winner.summary.avg_risk:.2f})."
            )
        return (
            f"{winner.label} is recommended: it offers the lowest overall weather risk "
            f"(avg risk {winner.summary.avg_risk:.2f}) while also being the fastest route."
        )

    # Winner is slower than fastest — explain the safety tradeoff
    fm = fastest.summary.miles_by_level
    avoided: list[str] = []
    if round(fm["no_travel"], 1) > round(wm["no_travel"], 1):
        avoided.append(
            f"reduces No-Travel miles from {fm['no_travel']:.1f} to {wm['no_travel']:.1f} mi"
        )
    if round(fm["severe"], 1) > round(wm["severe"], 1):
        avoided.append(
            f"cuts Severe miles from {fm['severe']:.1f} to {wm['severe']:.1f} mi"
        )
    if round(fm["high"], 1) > round(wm["high"], 1):
        avoided.append(
            f"cuts High-risk miles from {fm['high']:.1f} to {wm['high']:.1f} mi"
        )

    if not avoided:
        avoided.append(
            f"lowers average risk from {fastest.summary.avg_risk:.2f} to {winner.summary.avg_risk:.2f}"
        )

    reason_str = ", ".join(avoided)
    diff_str = _format_duration_diff(time_diff)
    return (
        f"{winner.label} is recommended because it {reason_str} compared to the fastest "
        f"route ({fastest.label}), adding {diff_str} of travel time."
    )


def rank_routes(routes: Sequence[RouteMetrics]) -> RecommendationResult:
    """Rank routes by safety first, then travel time, and generate explanation/warnings."""
    if not routes:
        raise ValueError("At least one route is required for ranking")

    sorted_routes = sorted(routes, key=_rank_key)
    winner = sorted_routes[0]

    fastest = min(routes, key=lambda r: (round(r.duration_sec, 1), r.route_id))
    shortest = min(routes, key=lambda r: (round(r.distance_mi, 1), r.route_id))

    ranked: list[RankedRoute] = []
    for idx, r in enumerate(sorted_routes, start=1):
        tags: list[str] = []
        if r.route_id == fastest.route_id:
            tags.append("Fastest")
        if r.route_id == shortest.route_id:
            tags.append("Shortest")
        ranked.append(
            RankedRoute(
                route_id=r.route_id,
                rank=idx,
                recommended=(idx == 1),
                tags=tags,
            )
        )

    warnings: list[str] = []
    if round(winner.summary.miles_by_level["no_travel"], 1) > 0.0:
        warnings.append(
            "Even the safest route encounters No-Travel conditions. "
            "Consider delaying departure to let severe weather pass."
        )

    explanation = _build_explanation(winner, sorted_routes, fastest)
    return RecommendationResult(
        recommended_route_id=winner.route_id,
        ranked=ranked,
        explanation=explanation,
        warnings=warnings,
    )
