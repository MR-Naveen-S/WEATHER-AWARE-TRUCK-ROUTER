# Phase 0 Repository Audit (`AUDIT.md`)

**Scope**: Full-repo read-only audit of `backend/`, `frontend/`, `README.md`, and `render.yaml` (no code modified).  
**Severity Scale**: **P0** (misleads drivers or breaks production/policy), **P1** (reliability, performance, or operational gap), **P2** (maintainability or polish).

---

## 1. Where the Code Differs from `README.md`

| Area | `README.md` States | Actual Codebase | Severity |
|---|---|---|---|
| **Intentionally left out** | Lists *"HOS mandatory rest-stop insertion"* as left out (`README.md:146`). | Implemented in `planner.py` (`hos_enabled`, 11h drive / 10h rest) & `PlanForm.jsx`. | **P1** |
| **External providers** | Architecture diagram & text list only Nominatim, OSRM, Open-Meteo (`README.md:19-26`). | Also calls **Open-Meteo Geocoding** (`geocoding.py`), **MET Norway** (`weather.py`), **NWS Alerts** (`alerts.py`), and **Esri World Imagery** (`Corridor3DView.jsx`, `MapView.jsx`). | **P1** |
| **Frontend stack** | Describes `React 18 + Vite`, `Leaflet + HeatLayer` (`README.md:14`). | Also bundles **Three.js** (`Corridor3DView.jsx` with 3D globe, asphalt ribbons, animated truck, shattering gems). | **P2** |
| **Risk rules** | Documents wind/rain/snow + 30k/40k load rules (`README.md:34-45`). | `risk.py` also includes **crosswind**, **black-ice** (`<=34°F` + precip), **dense fog** (`<0.25 mi`), and `empty_van`/`hazmat`/`flatbed` rules. | **P1** |
| **API payload & features** | Omits multi-stop `waypoints[]`, `departure_advisor`, `fuel_cost_usd`, `weather_alerts`, `winds[]`, and **Light/Dark** + **Satellite** UI. | All present in `serializers.py`, `planner.py`, and `frontend/src/`. | **P2** |

---

## 2. External API Failure & Timeout Behavior

| Provider | Timeout | On Failure / Timeout / Rate Limit | Risk / Gap | Severity |
|---|---|---|---|---|
| **Nominatim** (`geocoding.py`) | `15s` (`HTTP_TIMEOUT_SEC`) | Any non-200 (e.g., `429`, `629`) or exception silently falls back to Open-Meteo Geocoding (`_fetch_open_meteo_geocode`). | Still called on **400 ms autocomplete** (`LocationInput.jsx:57`), violating [Nominatim's usage policy](https://operations.osmfoundation.org/policies/nominatim/) (forbids autocomplete, 1 req/s max). | **P0** |
| **Open-Meteo Geocoding** (`geocoding.py`) | `15s` × up to 3 token retries | Raises `GeocodingError` (HTTP `502`) on network/JSON error; returns `[]` on non-200. | Empty `results` (`[]`) is cached for **24 hours** (`geocoding.py:118`), so transient failures/typos stick for a day. | **P1** |
| **OSRM** (`routing.py`) | `15s` × up to 7 calls (1 primary + up to 6 via-points) | Primary failure raises `RoutingError` (`502`); `NoRoute`/`NoSegment` raises `NoRouteFoundError` (`400`). Failed via-waypoint calls are swallowed (`continue`). | Sequential via-waypoint calls can take >30s; no global 1 req/s rate limiter for OSRM demo server. | **P1** |
| **Open-Meteo Forecast** (`weather.py`) | `15s` × up to 3 parallel workers | `429` with `Retry-After > 15` fails fast and falls back to **MET Norway** (`_fetch_met_no_fallback`). Other errors raise `WeatherError` (`502`). | Fallback uses coarse `0.75°` (~50 mi) grid capped at 24 points; `MET Norway` lacks `visibility` and gusts, silently defaulting `visibility_mi = 10.0`. | **P0** |
| **MET Norway** (`weather.py`) | `15s` × 6 parallel workers | Raises `WeatherError` (`502`) on any error. | No `429` retry or circuit breaker; `next_6_hours` precipitation is divided by `6.0` (averaging peaks). | **P1** |
| **NWS Alerts** (`alerts.py`) | `4.0s` × up to 3 points | Swallows all HTTP/network/JSON errors and returns `[]`. | **"No active alerts" and "NWS failed/timed out" are indistinguishable** to the driver (`data_status` absent). | **P0** |
| **OSM / Esri Map Tiles** (`MapView.jsx`, `Corridor3DView.jsx`) | Browser default | Tiles fail silently (2D shows grey; 3D shows `#0b2632` canvas). | `Corridor3DView` fetches up to 64 tiles (`zoom=3`, `8x8`) for the idle globe on every mount/theme toggle. | **P2** |

---

## 3. Timezone Handling for ETAs

- **Backend (`serializers.py`, `planner.py`, `weather.py`)**:
  - `PlanRequestSerializer.validate_departure` normalizes naive datetimes to `timezone.utc` and enforces `[now - 24h, now + 14d]`.
  - All checkpoint `eta` strings, `arrival`, `hos_breaks`, `departure_advisor`, and `heatmap.times` are serialized as UTC ISO-8601 (`...Z`).
- **Frontend (`utils.js`)**:
  - `defaultDepartureLocal()` uses browser local time; `localInputToUtcIso()` converts via `new Date(localVal).toISOString()`.
  - `formatEta()` and `formatHeatmapReadout()` call `Date.toLocaleString(undefined, ...)` **without** a timezone abbreviation (`timeZoneName: "short"`).
- **Gaps**:
  - **P1**: A dispatcher in one timezone (e.g. EST) planning a cross-country route (e.g. Denver MST → Los Angeles PST) sees all checkpoint ETAs in **their own browser timezone**, not the checkpoint's local timezone, and without a zone label (`EST`/`MST`/`UTC`).
  - **P2**: `PlanForm` departure `datetime-local` is not re-validated on the client for the `[-24h, +14d]` window before submit.

---

## 4. Risk Computation When Weather Data Is Missing

- **Null values in Open-Meteo (`weather.py:100-112`)**:
  - `wind_speed_10m`, `wind_gusts_10m`, `rain`, `showers`, `snowfall`, and `temperature_2m` convert `None` to **`0.0`**.
  - `visibility` converts `None` to **`16093.4 m` (`10.0 mi`)**.
  - `risk.assess(None, None, None, ...)` treats `None` as **`0.0`**, returning **`RiskLevel.LOW` (`"Low"`)**.
- **Beyond Forecast Horizon (`weather.py:335-349`)**:
  - `sample_at_time()` clamps `idx` to `[0, len(series.times) - 1]`. If a long trip or HOS-extended trip arrives **after** the provider's forecast ends (e.g., MET Norway returns ~9–10 days, or a 14-day departure + 3-day trip), the last available hour is silently reused as if it were the real forecast.
- **No `UNKNOWN` state (`risk.py`, `planner.py`)**:
  - Missing/null/clamped/fallback data is **never** flagged as `UNKNOWN` or `stale`; it is scored and presented identically to live verified data (**P0**).
- **No-Travel Winner (`recommend.py`)**:
  - Even when **every** route has `no_travel_miles > 0`, `rank_routes()` still marks rank #1 as `recommended = True` (only adding a warning string) instead of returning a "Do not dispatch" state (**P0**).

---

## 5. Bundle Size & 3D Frame Rate

- **Frontend Production Bundle (`vite build`)**:
  - `dist/assets/index-Daii5nfW.js`: **`938.63 kB`** (`256.21 kB` gzipped) — triggers Vite's `> 500 kB` chunk warning because `three` and `OrbitControls` are eagerly imported in `App.jsx` → `Corridor3DView.jsx` instead of lazy-loaded (`React.lazy`). (**P1**)
  - `dist/assets/index-C_Vog3uD.css`: `37.16 kB` (`10.94 kB` gzipped).
- **3D Rendering & Frame Rate (`Corridor3DView.jsx`)**:
  - **Continuous `requestAnimationFrame` loop**: Renders at full monitor refresh rate even when `document.hidden` is true or the user is idle. (**P1**)
  - **Full WebGL context rebuild**: `[plan, previewLocations, selectedRouteId, theme, mapStyle]` tears down and recreates the entire `WebGLRenderer`, `OrbitControls`, terrain mesh, and tile textures on every route click or theme toggle. (**P1**)
  - **No WebGL fallback**: If WebGL context creation fails, `new THREE.WebGLRenderer()` throws an unhandled error instead of falling back to the 2D Leaflet view. (**P1**)
  - **Pixel ratio**: Already capped cleanly at `Math.min(window.devicePixelRatio || 1, 2)`.

---

## 6. Secrets, CORS, `DEBUG`, and Throttling Settings

- **`SECRET_KEY` (`settings.py:6-9`)**: Defaults to `"dev-only-insecure-key-change-in-production"` if `DJANGO_SECRET_KEY` is unset (auto-generated in `render.yaml:11-12`). (**P1** if deployed without `render.yaml`)
- **`DEBUG` & `CORS` (`settings.py:11, 62-67`)**: `DEBUG` defaults to `True` (`"1"`), which sets `CORS_ALLOW_ALL_ORIGINS = True` when `CORS_ALLOWED_ORIGINS` is unset. `render.yaml` sets `DJANGO_DEBUG="0"` and placeholder `CORS_ALLOWED_ORIGINS="https://your-frontend.vercel.app"`. (**P1**)
- **`NOMINATIM_USER_AGENT` (`settings.py:88-91`)**: Defaults to `"WeatherAwareTruckRouter/1.0 (https://github.com/example/weather-truck-router)"` (placeholder URL). (**P2**)
- **Cache & Throttling (`settings.py:46-51, 70-81`, `render.yaml:7`)**:
  - `CACHES` uses `LocMemCache`, which is **per-process**. `render.yaml` runs `gunicorn config.wsgi --workers 2 --threads 4`, meaning DRF's `AnonRateThrottle` (`120/min`) and the 24h/30m API caches are **not shared** across the 2 workers (effective rate limit is `240/min` and cache misses double). (**P1**)
- **CSV Export (`CheckpointTable.jsx:19-31`)**:
  - Quotes `reasons`, but does not sanitize leading `=`, `+`, `-`, `@` characters against CSV formula injection if upstream text contains them. (**P2**)

---

## Summary of Priority Findings

- **P0 (Fix First)**:
  1. Remove Nominatim from 400 ms autocomplete (`LocationInput.jsx` / `geocoding.py`) to comply with Nominatim's policy.
  2. Never treat missing/null/clamped weather or failed NWS alerts as `Low` / "no alerts" — add `UNKNOWN` risk state, `data_status` (`ok | stale | unavailable`), and `fetched_at`.
  3. Show **"Do not dispatch"** (instead of a `Recommended` winner) when all routes contain `No Travel` miles.
  4. Display permanent **"Not truck-legal routing"** notice while using OSRM car profile.
- **P1 (Reliability & Performance)**:
  5. Upgrade HOS engine (`hos.py`) to model 14h window, 30-min break after 8h, and 60/70h cycle.
  6. Display timezone abbreviations (`timeZoneName: "short"`) and origin/destination local time clarity.
  7. Lazy-load `Corridor3DView` (`React.lazy`), pause `rAF` when tab is hidden, and add WebGL fallback to 2D.
  8. Fix `LocMemCache` + `gunicorn --workers 2` split (use 1 worker with threads or Redis) and sync `README.md` with actual code.
- **P2 (Polish & Hardening)**:
  9. Update `NOMINATIM_USER_AGENT` default, sanitize CSV cells, and add client-side departure horizon feedback.
