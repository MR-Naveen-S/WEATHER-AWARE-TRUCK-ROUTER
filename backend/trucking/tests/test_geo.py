from django.test import SimpleTestCase

from trucking.services.geo import (
    bearing,
    cumulative_miles,
    decimate,
    haversine,
    offset_point,
    overlap_fraction,
    point_at,
    slice_polyline,
    value_at,
)


class GeoTests(SimpleTestCase):
    def test_haversine_known_distance(self):
        # Dallas (32.7767, -96.7970) to Fort Worth (32.7555, -97.3308) ~ 31 miles
        d = haversine(32.7767, -96.7970, 32.7555, -97.3308)
        self.assertAlmostEqual(d, 31.1, delta=1.0)
        self.assertEqual(haversine(32.0, -96.0, 32.0, -96.0), 0.0)

    def test_bearing_and_offset_point(self):
        b = bearing(32.0, -96.0, 33.0, -96.0)
        self.assertAlmostEqual(b, 0.0, delta=0.1)
        lat2, lng2 = offset_point(32.0, -96.0, 69.09, 0.0)
        self.assertAlmostEqual(lat2, 33.0, delta=0.05)
        self.assertAlmostEqual(lng2, -96.0, delta=0.05)

    def test_cumulative_and_interpolation(self):
        coords = [(32.0, -96.0), (33.0, -96.0), (34.0, -96.0)]
        cum = cumulative_miles(coords)
        self.assertEqual(cum[0], 0.0)
        self.assertGreater(cum[1], 68.0)
        self.assertAlmostEqual(cum[2], cum[1] * 2, delta=0.2)

        mid = point_at(coords, cum, cum[1] * 0.5)
        self.assertAlmostEqual(mid[0], 32.5, delta=0.01)
        self.assertAlmostEqual(mid[1], -96.0, delta=0.01)

        t = value_at(cum, [0.0, 100.0, 200.0], cum[1] * 0.5)
        self.assertAlmostEqual(t, 50.0, delta=0.01)

    def test_slice_polyline_and_decimate(self):
        coords = [(32.0 + i * 0.001, -96.0) for i in range(100)]
        cum = cumulative_miles(coords)
        times = [m * 60.0 for m in cum]
        d_coords, d_miles, d_times = decimate(coords, cum, times, min_step_mi=0.5)
        self.assertEqual(d_coords[0], coords[0])
        self.assertEqual(d_coords[-1], coords[-1])
        self.assertLess(len(d_coords), len(coords))
        self.assertEqual(len(d_coords), len(d_miles))
        self.assertEqual(len(d_coords), len(d_times))

        sliced = slice_polyline(coords, cum, 1.0, 3.0)
        self.assertGreaterEqual(len(sliced), 2)
        self.assertAlmostEqual(haversine(sliced[0][0], sliced[0][1], sliced[-1][0], sliced[-1][1]), 2.0, delta=0.1)

    def test_overlap_fraction(self):
        route_a = [(32.0 + i * 0.05, -96.0) for i in range(20)]
        route_b = [(32.0 + i * 0.05, -96.001) for i in range(20)]  # ~0.06 mi apart
        route_c = [(32.0 + i * 0.05, -97.0) for i in range(20)]  # ~58 mi apart
        self.assertGreaterEqual(overlap_fraction(route_a, route_b, threshold_mi=1.0), 0.99)
        self.assertEqual(overlap_fraction(route_a, route_c, threshold_mi=1.0), 0.0)
