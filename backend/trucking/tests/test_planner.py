from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from django.core.cache import cache
from django.test import SimpleTestCase

from trucking.services import geo, planner, routing, weather


def _make_raw_route(lat_offset: float, distance_mi: float = 100.0, speed_mph: float = 50.0) -> routing.RawRoute:
    # Straight-ish line of ~100 miles along longitude from -97.0 to -95.28 at lat 32.8 + lat_offset
    n_pts = 50
    coords = [(32.8 + lat_offset, -97.0 + i * (1.72 / (n_pts - 1))) for i in range(n_pts)]
    cum_mi = geo.cumulative_miles(coords)
    scale = distance_mi / cum_mi[-1]
    cum_mi = [m * scale for m in cum_mi]
    total_sec = (distance_mi / speed_mph) * 3600.0
    cum_times = [total_sec * (m / distance_mi) for m in cum_mi]
    return routing.RawRoute(
        coords=coords,
        cum_miles=cum_mi,
        cum_times=cum_times,
        distance_mi=distance_mi,
        duration_sec=total_sec,
    )


def _make_weather_series(start_dt: datetime, wind_mph: float = 10.0) -> weather.WeatherSeries:
    times = [start_dt + timedelta(hours=h) for h in range(72)]
    return weather.WeatherSeries(
        times=times,
        wind_mph=[wind_mph] * 72,
        rain_in_hr=[0.0] * 72,
        snow_in_hr=[0.0] * 72,
        temp_f=[65.0] * 72,
    )


class PlannerTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    def test_planner_response_shape_invariants_and_load_impact(self):
        dep = datetime(2026, 12, 16, 15, 0, tzinfo=timezone.utc)
        r1 = _make_raw_route(0.0, distance_mi=100.0, speed_mph=60.0)
        r2 = _make_raw_route(0.5, distance_mi=110.0, speed_mph=55.0)
        r3 = _make_raw_route(-0.5, distance_mi=120.0, speed_mph=55.0)

        def fake_weather(coords, start_dt, end_dt):
            grid = {}
            for lat, lng in coords:
                cell = weather.snap_to_grid(lat, lng)
                # Route 1 (lat ~32.8) has 48 mph wind; Routes 2 & 3 have 12 mph wind
                w = 48.0 if abs(lat - 32.8) < 0.2 else 12.0
                grid[cell] = _make_weather_series(start_dt, wind_mph=w)
            return grid

        with patch("trucking.services.routing.find_routes", return_value=([r1, r2, r3], [])), \
             patch("trucking.services.weather.fetch_weather_grid", side_effect=fake_weather):
            light_plan = planner.create_plan(
                origin={"lat": 32.8, "lng": -97.0},
                destination={"lat": 32.8, "lng": -95.28},
                departure=dep,
                load_weight_lb=20000,
                interval_miles=25,
            )
            heavy_plan = planner.create_plan(
                origin={"lat": 32.8, "lng": -97.0},
                destination={"lat": 32.8, "lng": -95.28},
                departure=dep,
                load_weight_lb=35000,
                interval_miles=25,
            )

        # Response shape
        for key in ("recommended_route_id", "explanation", "warnings", "bbox", "routes", "heatmap"):
            self.assertIn(key, heavy_plan)
        self.assertEqual(len(heavy_plan["routes"]), 3)
        self.assertEqual(len(heavy_plan["bbox"]), 4)

        # Exactly one recommended route
        rec_flags = [r["recommended"] for r in heavy_plan["routes"]]
        self.assertEqual(sum(1 for f in rec_flags if f), 1)

        # Checkpoints: spacing, monotonically increasing ETAs, miles sum to distance
        for route in heavy_plan["routes"]:
            cps = route["checkpoints"]
            self.assertEqual(cps[0]["mile"], 0.0)
            self.assertAlmostEqual(cps[-1]["mile"], route["distance_mi"], delta=0.1)
            etas = [datetime.fromisoformat(cp["eta"].replace("Z", "+00:00")) for cp in cps]
            for a, b in zip(etas, etas[1:]):
                self.assertGreater(b, a)
            total_summary_miles = sum(route["summary"]["miles_by_level"].values())
            self.assertAlmostEqual(total_summary_miles, route["distance_mi"], delta=0.3)

        # Heavier load (> 30,000 lb in 48 mph wind) produces more No-Travel miles on route-1
        r1_light = next(r for r in light_plan["routes"] if r["id"] == "route-1")
        r1_heavy = next(r for r in heavy_plan["routes"] if r["id"] == "route-1")
        self.assertEqual(r1_light["summary"]["miles_by_level"]["no_travel"], 0.0)
        self.assertGreater(r1_heavy["summary"]["miles_by_level"]["no_travel"], 0.0)

        # Heatmap has 49 hours per point
        hm = heavy_plan["heatmap"]
        self.assertEqual(len(hm["times"]), 49)
        self.assertGreater(len(hm["points"]), 0)
        for pt in hm["points"]:
            self.assertEqual(len(pt["scores"]), 49)

        # Departure advisor has 5 offset windows
        self.assertEqual(len(heavy_plan["departure_advisor"]), 5)
        self.assertEqual([d["offset_hours"] for d in heavy_plan["departure_advisor"]], [0, 3, 6, 12, 24])
        self.assertIn("weather_alerts", heavy_plan)
        self.assertIn("fuel_cost_usd", heavy_plan["routes"][0])
        self.assertIn("crosswind_mph", heavy_plan["routes"][0]["checkpoints"][0])

    def test_weather_batching_and_single_dict_response(self):
        dep = datetime(2026, 12, 16, 15, 0, tzinfo=timezone.utc)
        single_payload = {
            "hourly": {
                "time": ["2026-12-16T15:00", "2026-12-16T16:00"],
                "wind_speed_10m": [15.0, None],
                "wind_gusts_10m": [22.0, 25.0],
                "rain": [0.1, None],
                "showers": [0.05, 0.0],
                "snowfall": [0.0, 0.5],
                "temperature_2m": [40.0, 38.0],
            }
        }

        class FakeResp:
            status_code = 200
            def raise_for_status(self):
                pass
            def json(self):
                return single_payload

        with patch("trucking.services.weather.requests.get", return_value=FakeResp()) as mock_get:
            res = weather.fetch_weather_grid([(32.8, -97.0)], dep, dep + timedelta(hours=1))
            # Second call should hit cache
            res2 = weather.fetch_weather_grid([(32.8, -97.0)], dep, dep + timedelta(hours=1))

        self.assertEqual(mock_get.call_count, 1)
        self.assertEqual(len(res), 1)
        self.assertEqual(len(res2), 1)
        series = next(iter(res.values()))
        self.assertAlmostEqual(series.rain_in_hr[0], 0.15)
        self.assertEqual(series.wind_mph[1], 0.0)
        self.assertEqual(series.snow_in_hr[1], 0.5)
