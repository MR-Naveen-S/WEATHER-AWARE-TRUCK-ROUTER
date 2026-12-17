from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from django.core.cache import cache
from django.test import SimpleTestCase
from rest_framework.test import APIClient

from trucking.services import geo, routing, weather
from trucking.services.exceptions import WeatherError


def _mock_route() -> routing.RawRoute:
    coords = [(32.8, -97.0), (32.8, -96.5), (32.8, -96.0)]
    cum_mi = geo.cumulative_miles(coords)
    total_sec = (cum_mi[-1] / 55.0) * 3600.0
    cum_times = [total_sec * (m / cum_mi[-1]) for m in cum_mi]
    return routing.RawRoute(
        coords=coords,
        cum_miles=cum_mi,
        cum_times=cum_times,
        distance_mi=cum_mi[-1],
        duration_sec=total_sec,
    )


def _mock_weather(coords, start_dt, end_dt):
    times = [start_dt + timedelta(hours=h) for h in range(72)]
    series = weather.WeatherSeries(
        times=times,
        wind_mph=[12.0] * 72,
        rain_in_hr=[0.0] * 72,
        snow_in_hr=[0.0] * 72,
        temp_f=[70.0] * 72,
    )
    return {weather.snap_to_grid(lat, lng): series for lat, lng in coords}


class ApiTests(SimpleTestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()

    def test_health_endpoint(self):
        resp = self.client.get("/api/health")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json(), {"status": "ok"})

    def test_geocode_validation_and_success(self):
        bad = self.client.get("/api/geocode?q=a")
        self.assertEqual(bad.status_code, 400)
        self.assertIn("detail", bad.json())

        with patch(
            "trucking.services.geocoding.search_locations",
            return_value=[{"label": "Dallas, TX", "lat": 32.7767, "lng": -96.7970}],
        ) as mock_search:
            ok = self.client.get("/api/geocode?q=Dallas")
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(len(ok.json()["results"]), 1)
        mock_search.assert_called_once_with("Dallas", mode="autocomplete")

    def test_plan_success(self):
        dep = (datetime.now(timezone.utc) + timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M:%SZ")
        body = {
            "origin": {"lat": 32.8, "lng": -97.0, "label": "Fort Worth"},
            "destination": {"lat": 32.8, "lng": -96.0, "label": "Dallas"},
            "departure": dep,
            "load_weight_lb": 35000,
            "interval_miles": 25,
        }
        with patch("trucking.services.routing.find_routes", return_value=([_mock_route()], [])), \
             patch("trucking.services.weather.fetch_weather_grid", side_effect=_mock_weather):
            resp = self.client.post("/api/plan", body, format="json")

        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["recommended_route_id"], "route-1")
        self.assertEqual(len(data["heatmap"]["times"]), 49)

    def test_plan_validation_error_shape_and_horizon(self):
        # Missing fields -> 400 with {"detail": ...}
        bad = self.client.post("/api/plan", {}, format="json")
        self.assertEqual(bad.status_code, 400)
        self.assertIn("detail", bad.json())
        self.assertIsInstance(bad.json()["detail"], str)

        # Departure > 14 days ahead -> 400 with {"detail": ...}
        far_future = (datetime.now(timezone.utc) + timedelta(days=16)).strftime("%Y-%m-%dT%H:%M:%SZ")
        body = {
            "origin": {"lat": 32.8, "lng": -97.0},
            "destination": {"lat": 32.8, "lng": -96.0},
            "departure": far_future,
            "load_weight_lb": 20000,
            "interval_miles": 25,
        }
        resp = self.client.post("/api/plan", body, format="json")
        self.assertEqual(resp.status_code, 400)
        self.assertIn("14 days", resp.json()["detail"])

    def test_plan_upstream_failure_returns_502(self):
        dep = (datetime.now(timezone.utc) + timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M:%SZ")
        body = {
            "origin": {"lat": 32.8, "lng": -97.0},
            "destination": {"lat": 32.8, "lng": -96.0},
            "departure": dep,
            "load_weight_lb": 20000,
            "interval_miles": 25,
        }
        with patch("trucking.services.routing.find_routes", return_value=([_mock_route()], [])), \
             patch("trucking.services.weather.fetch_weather_grid", side_effect=WeatherError("Open-Meteo timeout")):
            resp = self.client.post("/api/plan", body, format="json")

        self.assertEqual(resp.status_code, 502)
        self.assertEqual(resp.json(), {"detail": "Open-Meteo timeout"})
