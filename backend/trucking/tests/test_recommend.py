from django.test import SimpleTestCase

from trucking.services.recommend import (
    CheckpointRisk,
    RouteMetrics,
    RouteSummary,
    compute_owned_miles,
    rank_routes,
    summarize_route,
)
from trucking.services.risk import RiskLevel


class RecommendTests(SimpleTestCase):
    def test_owned_miles_sum_to_total_distance(self):
        owned = compute_owned_miles([0.0, 25.0, 50.0, 60.0], 60.0)
        self.assertAlmostEqual(sum(owned), 60.0, places=6)
        self.assertEqual(owned, [12.5, 25.0, 17.5, 5.0])

    def test_summarize_route(self):
        cps = [
            CheckpointRisk(0.0, RiskLevel.LOW),
            CheckpointRisk(25.0, RiskLevel.HIGH),
            CheckpointRisk(50.0, RiskLevel.LOW),
        ]
        summary = summarize_route(cps, 50.0)
        self.assertAlmostEqual(sum(summary.miles_by_level.values()), 50.0, places=6)
        self.assertAlmostEqual(summary.miles_by_level["high"], 25.0, places=6)
        self.assertAlmostEqual(summary.miles_by_level["low"], 25.0, places=6)
        self.assertEqual(summary.max_level, RiskLevel.HIGH)
        self.assertAlmostEqual(summary.avg_risk, 1.0, places=6)

    def test_no_travel_disqualifier_beats_shorter_severe_free_route(self):
        r1 = RouteMetrics(
            route_id="r1",
            label="Route 1 (Fastest)",
            distance_mi=100.0,
            duration_sec=3600.0,
            summary=RouteSummary(
                miles_by_level={"low": 95.0, "moderate": 0.0, "high": 0.0, "severe": 0.0, "no_travel": 5.0},
                avg_risk=0.20,
                max_level=RiskLevel.NO_TRAVEL,
            ),
        )
        r2 = RouteMetrics(
            route_id="r2",
            label="Route 2 (Detour)",
            distance_mi=120.0,
            duration_sec=4500.0,
            summary=RouteSummary(
                miles_by_level={"low": 80.0, "moderate": 20.0, "high": 10.0, "severe": 10.0, "no_travel": 0.0},
                avg_risk=0.75,
                max_level=RiskLevel.SEVERE,
            ),
        )
        res = rank_routes([r1, r2])
        self.assertEqual(res.recommended_route_id, "r2")
        self.assertEqual(res.warnings, [])
        self.assertIn("Route 2", res.explanation)
        self.assertIn("15 min", res.explanation)

    def test_priority_order_and_float_noise_tie_handling(self):
        # Difference of 0.04 miles in severe rounds to 0.0 at 0.1 precision -> tiebroken by duration
        r1 = RouteMetrics(
            route_id="r1",
            label="Route A",
            distance_mi=100.0,
            duration_sec=5000.0,
            summary=RouteSummary(
                miles_by_level={"low": 99.98, "moderate": 0.0, "high": 0.0, "severe": 0.02, "no_travel": 0.0},
                avg_risk=0.001,
                max_level=RiskLevel.SEVERE,
            ),
        )
        r2 = RouteMetrics(
            route_id="r2",
            label="Route B",
            distance_mi=105.0,
            duration_sec=4000.0,
            summary=RouteSummary(
                miles_by_level={"low": 99.96, "moderate": 0.0, "high": 0.0, "severe": 0.04, "no_travel": 0.0},
                avg_risk=0.002,
                max_level=RiskLevel.SEVERE,
            ),
        )
        res = rank_routes([r1, r2])
        self.assertEqual(res.recommended_route_id, "r2")
        r2_ranked = next(r for r in res.ranked if r.route_id == "r2")
        self.assertTrue(r2_ranked.recommended)
        self.assertIn("Fastest", r2_ranked.tags)

    def test_all_routes_have_no_travel_adds_warning(self):
        r1 = RouteMetrics(
            route_id="r1",
            label="Route 1",
            distance_mi=100.0,
            duration_sec=3600.0,
            summary=RouteSummary(
                miles_by_level={"low": 80.0, "moderate": 0.0, "high": 0.0, "severe": 0.0, "no_travel": 20.0},
                avg_risk=0.80,
                max_level=RiskLevel.NO_TRAVEL,
            ),
        )
        res = rank_routes([r1])
        self.assertTrue(res.do_not_dispatch)
        self.assertIsNone(res.recommended_route_id)
        self.assertFalse(res.ranked[0].recommended)
        self.assertIn("Do not dispatch", res.explanation)
        self.assertGreaterEqual(len(res.warnings), 1)
        self.assertIn("delaying departure", res.warnings[0])
