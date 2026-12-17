from datetime import datetime, timezone
from django.test import SimpleTestCase

from trucking.services.hos import simulate_hos


class HosTests(SimpleTestCase):
    def test_under_8h_requires_no_breaks(self):
        dep = datetime(2026, 12, 17, 12, 0, tzinfo=timezone.utc)
        res = simulate_hos(dep, 7.5 * 3600)
        self.assertEqual(res.breaks, [])
        self.assertAlmostEqual(res.elapsed_sec, 7.5 * 3600)
        self.assertFalse(res.cycle_exhausted)

    def test_over_8h_inserts_30m_break(self):
        dep = datetime(2026, 12, 17, 12, 0, tzinfo=timezone.utc)
        res = simulate_hos(dep, 9.0 * 3600)
        self.assertEqual(len(res.breaks), 1)
        self.assertEqual(res.breaks[0].kind, "30m_break")
        self.assertAlmostEqual(res.elapsed_sec, 9.5 * 3600)

    def test_over_11h_inserts_10h_off_duty_reset(self):
        dep = datetime(2026, 12, 17, 12, 0, tzinfo=timezone.utc)
        res = simulate_hos(dep, 12.0 * 3600)
        kinds = [b.kind for b in res.breaks]
        self.assertEqual(kinds, ["30m_break", "10h_off_duty"])
        self.assertAlmostEqual(res.elapsed_sec, (12.0 + 0.5 + 10.0) * 3600)

    def test_cycle_limit_stops_at_70h(self):
        dep = datetime(2026, 12, 17, 12, 0, tzinfo=timezone.utc)
        res = simulate_hos(dep, 10.0 * 3600, cycle_hours_used=65.0, cycle_type="70h_8d")
        self.assertTrue(res.cycle_exhausted)
        self.assertEqual(res.breaks[-1].kind, "cycle_limit")
        self.assertAlmostEqual(res.elapsed_sec, 5.0 * 3600)
