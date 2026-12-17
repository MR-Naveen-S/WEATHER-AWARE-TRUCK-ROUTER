from django.test import SimpleTestCase

from trucking.services.risk import RiskLevel, assess, compute_crosswind_mph


class RiskTests(SimpleTestCase):
    def test_wind_band_edges(self):
        self.assertEqual(assess(0.0, 0.0, 0.0).level, RiskLevel.LOW)
        self.assertEqual(assess(24.9, 0.0, 0.0).level, RiskLevel.LOW)
        self.assertEqual(assess(25.0, 0.0, 0.0).level, RiskLevel.MODERATE)
        self.assertEqual(assess(34.9, 0.0, 0.0).level, RiskLevel.MODERATE)
        self.assertEqual(assess(35.0, 0.0, 0.0).level, RiskLevel.HIGH)
        self.assertEqual(assess(44.9, 0.0, 0.0).level, RiskLevel.HIGH)
        self.assertEqual(assess(45.0, 0.0, 0.0).level, RiskLevel.SEVERE)
        self.assertEqual(assess(54.9, 0.0, 0.0).level, RiskLevel.SEVERE)
        self.assertEqual(assess(55.0, 0.0, 0.0).level, RiskLevel.NO_TRAVEL)

    def test_rain_band_edges(self):
        self.assertEqual(assess(0.0, 0.09, 0.0).level, RiskLevel.LOW)
        self.assertEqual(assess(0.0, 0.10, 0.0).level, RiskLevel.MODERATE)
        self.assertEqual(assess(0.0, 0.24, 0.0).level, RiskLevel.MODERATE)
        self.assertEqual(assess(0.0, 0.25, 0.0).level, RiskLevel.HIGH)
        self.assertEqual(assess(0.0, 0.49, 0.0).level, RiskLevel.HIGH)
        self.assertEqual(assess(0.0, 0.50, 0.0).level, RiskLevel.SEVERE)
        self.assertEqual(assess(0.0, 1.00, 0.0).level, RiskLevel.SEVERE)
        self.assertEqual(assess(0.0, 1.01, 0.0).level, RiskLevel.NO_TRAVEL)

    def test_snow_band_edges(self):
        self.assertEqual(assess(0.0, 0.0, 0.49).level, RiskLevel.LOW)
        self.assertEqual(assess(0.0, 0.0, 0.5).level, RiskLevel.MODERATE)
        self.assertEqual(assess(0.0, 0.0, 0.99).level, RiskLevel.MODERATE)
        self.assertEqual(assess(0.0, 0.0, 1.0).level, RiskLevel.HIGH)
        self.assertEqual(assess(0.0, 0.0, 1.99).level, RiskLevel.HIGH)
        self.assertEqual(assess(0.0, 0.0, 2.0).level, RiskLevel.SEVERE)
        self.assertEqual(assess(0.0, 0.0, 3.0).level, RiskLevel.SEVERE)
        self.assertEqual(assess(0.0, 0.0, 3.01).level, RiskLevel.NO_TRAVEL)

    def test_worst_condition_wins(self):
        res = assess(wind_mph=26.0, rain_in_hr=0.60, snow_in_hr=0.1)
        self.assertEqual(res.level, RiskLevel.SEVERE)
        self.assertEqual(res.level_label, "Severe")
        self.assertTrue(any("Wind" in r for r in res.reasons))
        self.assertTrue(any("Rain" in r for r in res.reasons))

    def test_load_rules_and_exact_thresholds(self):
        # Wind >= 55 -> No Travel for ANY load (including 0)
        self.assertEqual(assess(55.0, 0.0, 0.0, load_weight_lb=0).level, RiskLevel.NO_TRAVEL)

        # Wind 45-54 AND load > 30,000 -> No Travel; exact 30,000 stays Severe
        self.assertEqual(assess(45.0, 0.0, 0.0, load_weight_lb=30000).level, RiskLevel.SEVERE)
        res_45_heavy = assess(45.0, 0.0, 0.0, load_weight_lb=30001)
        self.assertEqual(res_45_heavy.level, RiskLevel.NO_TRAVEL)
        self.assertTrue(any("30,000 lb" in r for r in res_45_heavy.reasons))

        # Wind 35-44 AND load > 40,000 -> at least Severe; exact 40,000 stays High
        self.assertEqual(assess(35.0, 0.0, 0.0, load_weight_lb=40000).level, RiskLevel.HIGH)
        res_35_heavy = assess(35.0, 0.0, 0.0, load_weight_lb=40001)
        self.assertEqual(res_35_heavy.level, RiskLevel.SEVERE)
        self.assertTrue(any("40,000 lb" in r for r in res_35_heavy.reasons))

    def test_load_never_lowers_risk(self):
        # Rain > 1.00 is NO_TRAVEL even with light load and 35 mph wind
        res = assess(35.0, 1.2, 0.0, load_weight_lb=45000)
        self.assertEqual(res.level, RiskLevel.NO_TRAVEL)

        # None inputs treated as 0
        self.assertEqual(assess(None, None, None, 50000).level, RiskLevel.LOW)

    def test_crosswind_black_ice_fog_and_empty_van_rules(self):
        # Broadside 90 deg crosswind equals full wind speed; headwind 0 deg gives ~0 crosswind
        self.assertAlmostEqual(compute_crosswind_mph(40.0, 90.0, 0.0), 40.0, delta=0.01)
        self.assertAlmostEqual(compute_crosswind_mph(40.0, 0.0, 0.0), 0.0, delta=0.01)

        # Empty high-profile van in 38 mph crosswind escalates to Severe
        empty_res = assess(20.0, 0.0, 0.0, 15000, crosswind_mph=38.0, truck_profile="empty_van")
        self.assertEqual(empty_res.level, RiskLevel.SEVERE)

        # Black-ice hazard: 31°F with 0.12 in/hr rain -> Severe
        ice_res = assess(5.0, 0.12, 0.0, 35000, temp_f=31.0)
        self.assertEqual(ice_res.level, RiskLevel.SEVERE)
        self.assertTrue(any("Black-ice" in r for r in ice_res.reasons))

        # Dense fog: visibility < 0.25 mi -> High
        fog_res = assess(5.0, 0.0, 0.0, 35000, visibility_mi=0.15)
        self.assertEqual(fog_res.level, RiskLevel.HIGH)
        self.assertTrue(any("Dense fog" in r for r in fog_res.reasons))

        # Unavailable data must return UNKNOWN, never Low
        unk_res = assess(0.0, 0.0, 0.0, 35000, data_status="unavailable")
        self.assertEqual(unk_res.level, RiskLevel.UNKNOWN)
        self.assertEqual(unk_res.level_label, "Unknown")
