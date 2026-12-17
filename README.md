# Weather-Aware Truck Router

A React + Django web application that helps commercial truck drivers and dispatchers choose the safest route by evaluating **arrival-time (ETA) weather** along up to 3 distinct routes, factoring in **load weight**, and visualizing corridor risk with an interactive **0–48 hour weather heatmap**.

- **Live Frontend**: `<PASTE_VERCEL_URL_HERE>`
- **Live Backend API**: `<PASTE_RENDER_URL_HERE>`

---

## Architecture

```
+-----------------------+       HTTPS / JSON       +----------------------------------+
|   React 18 + Vite     | -----------------------> |   Django 5.2 + DRF (Stateless)   |
|   Leaflet + HeatLayer | <----------------------- |   LocMemCache (no database)      |
+-----------------------+                          +----------------------------------+
                                                      |             |              |
                                           24h cache  |             |              | 30m cache
                                                      v             v              v
                                               +-----------+  +----------+  +-------------+
                                               | Nominatim |  |   OSRM   |  | Open-Meteo  |
                                               | (Geocode) |  | (Routes) |  |  (Weather)  |
                                               +-----------+  +----------+  +-------------+
```

All third-party providers are **free and require no API keys**.

---

## Risk Rules & Boundary Decisions

Bands are **lower-inclusive and upper-exclusive**, except for the upper bounds of Severe Rain and Severe Snow:

| Condition | Low (0) | Moderate (1) | High (2) | Severe (3) | No Travel (4) |
|---|---|---|---|---|---|
| **Wind (mph)** | `< 25` | `25 – <35` | `35 – <45` | `45 – <55` | `>= 55` |
| **Rain (in/hr)** | `< 0.10` | `0.10 – <0.25` | `0.25 – <0.50` | `0.50 – 1.00` | `> 1.00` |
| **Snow (in/hr)** | `< 0.5` | `0.5 – <1.0` | `1.0 – <2.0` | `2.0 – 3.0` | `> 3.0` |

- **Boundary precision**: Wind `54.9 mph` is **Severe**; `55.0 mph` is **No Travel**. Rain `1.00 in/hr` and Snow `3.0 in/hr` are **Severe**; strictly greater (`> 1.00` / `> 3.0`) is **No Travel**.
- **Load weight rules (lb)**:
  - `wind >= 55 mph` → **No Travel** for any load.
  - `45 <= wind < 55 mph` AND `load > 30,000 lb` → **No Travel** (`30,000 lb` exact stays Severe).
  - `35 <= wind < 45 mph` AND `load > 40,000 lb` → at least **Severe** (`40,000 lb` exact stays High).
- **Worst-condition-wins**: Checkpoint risk is `max(wind_level, rain_level, snow_level)` after load escalation. Load can only raise risk, never lower it.

---

## ETA-Based Weather Sampling

1. OSRM returns up to 3 routes (`alternatives=3`, `overview=full`, `annotations=duration`). If fewer than 3 distinct routes are returned, `routing.py` generates candidates via perpendicular midpoint waypoints at `±15%`, `±25%`, and `±35%` of straight-line distance, rejecting routes `> 1.6x` slower than the fastest or with `>= 90%` mutual overlap within `1 mile`.
2. Because OSRM's public `driving` profile models passenger cars, segment durations are multiplied by `TRUCK_TIME_FACTOR` (default `1.15`).
3. Geometry is decimated to vertices `>= 0.1 mi` apart while keeping cumulative distance and time arrays aligned.
4. Checkpoints are placed every `10`, `25`, or `50` miles plus the destination (suppressing a near-duplicate within `0.5 mi` of the destination).
5. At each checkpoint, `(lat, lng)` and `cumulative_seconds` are linearly interpolated along the polyline, and `ETA = departure + cumulative_seconds`. Open-Meteo's hourly forecast is sampled at the hour nearest to each checkpoint's **ETA**, not departure time.

---

## Route Ranking & Recommendation

- Each checkpoint "owns" the road halfway to its neighbors (first starts at mile `0`, last ends at total distance), so `sum(miles_by_level) == route_distance`.
- Routes are ranked ascending by:
  1. **No-Travel miles** *(deliberate hard disqualifier so a route crossing closure-level conditions never beats a passable route)*
  2. **Severe miles**
  3. **High miles**
  4. **Mile-weighted average risk (`0–4`)**
  5. **Travel time (seconds)**
- Values are rounded (`0.1 mi`, `0.01` avg risk) before comparison to prevent floating-point noise from deciding ties.
- If even the recommended route has No-Travel miles, a warning is added suggesting a later departure.

---

## Heatmap & Performance Design

- **Single weather fetch per plan**: Checkpoints for all routes and up to `150` corridor heatmap points (`max(10 mi, distance / 45)`) are snapped to a `0.05°` grid (~3.5 mi), deduplicated, and fetched in chunks of `50` with `3` parallel workers (`ThreadPoolExecutor`), `30-minute` locmem caching, and HTTP `429` retry backoff.
- **Zero-network scrubbing**: The API returns `49` hourly risk scores (`0..4`, hours `0..48` starting at the departure hour) per corridor point. The frontend creates **one** `L.heatLayer` instance and updates it via `requestAnimationFrame` + `setLatLngs()` as the slider moves.

---

## Local Development & Testing

### Backend
```powershell
cd backend
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\python manage.py test trucking.tests -v 2
.venv\Scripts\python manage.py runserver 127.0.0.1:8000
```

### Frontend
```powershell
cd frontend
npm install
npm run dev
```

Production build:
```powershell
cd frontend
npm run build
```

---

## Deployment

### Backend (Render)
1. Push this repo to GitHub.
2. In Render, create a new **Blueprint** (using `render.yaml`) or **Web Service** with root directory `backend`:
   - Build command: `pip install -r requirements.txt`
   - Start command: `gunicorn config.wsgi --workers 2 --threads 4 --timeout 120`
3. Set `CORS_ALLOWED_ORIGINS` to your Vercel frontend URL.

### Frontend (Vercel)
1. Import the GitHub repo in Vercel with **Root Directory** set to `frontend`.
2. Framework preset: **Vite** (`npm run build`, output `dist`).
3. Set environment variable `VITE_API_BASE_URL` to your Render backend URL (no trailing slash).

---

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `DJANGO_SECRET_KEY` | dev key | Django secret key (auto-generated on Render) |
| `DJANGO_DEBUG` | `1` | Set `0` in production |
| `DJANGO_ALLOWED_HOSTS` | `localhost,127.0.0.1` | Comma-separated allowed hosts |
| `CORS_ALLOWED_ORIGINS` | *(allow all in debug)* | Comma-separated frontend origins |
| `API_RATE_LIMIT` | `120/min` | DRF anonymous throttle rate |
| `OSRM_BASE_URL` | `https://router.project-osrm.org` | OSRM server base URL |
| `NOMINATIM_BASE_URL` | `https://nominatim.openstreetmap.org` | Nominatim base URL |
| `NOMINATIM_USER_AGENT` | `WeatherAwareTruckRouter/1.0 ...` | Descriptive User-Agent for Nominatim/OSRM |
| `OPEN_METEO_BASE_URL` | `https://api.open-meteo.com/v1/forecast` | Open-Meteo forecast endpoint |
| `TRUCK_TIME_FACTOR` | `1.15` | Multiplier applied to OSRM car durations |
| `WIND_USE_GUSTS` | `0` | Set `1` to score `wind_gusts_10m` instead of `wind_speed_10m` |
| `VITE_API_BASE_URL` | `http://127.0.0.1:8000` | Frontend API base URL |

---

## Assumptions, Trade-offs & Scope

- **Car-profile OSRM + `TRUCK_TIME_FACTOR=1.15`**: Public OSRM routes passenger cars (no bridge height, weight, or hazmat restrictions). A permanent **"Not truck-legal routing"** notice is shown in the UI.
- **Free-API fair-use & attribution**:
  - **Open-Meteo** ([terms](https://open-meteo.com/en/terms)): Non-commercial free tier (<10,000 calls/day, CC-BY attribution); `0.05°` grid snapping and 30-min caching minimize calls, with automatic fallback to **MET Norway (`api.met.no`)** on HTTP 429.
  - **Geocoding**: Autocomplete uses **Open-Meteo Geocoding** → **Photon** (never Nominatim); **Nominatim** ([policy](https://operations.osmfoundation.org/policies/nominatim/)) is reserved for explicit searches only with a global `1.1s` rate limiter and 24h cache.
  - **NWS Alerts (`api.weather.gov`)**: US corridors only, surfaced with explicit `ok | unavailable | not_applicable` status so missing alerts are never shown as "none active".
- **Data honesty (`UNKNOWN`)**: Missing weather metrics or ETAs beyond the provider's forecast horizon are scored as `UNKNOWN` (`-1`), never `Low`. When all routes contain `No Travel` miles, the app displays **Do Not Dispatch** and the earliest safer departure window.
- **FMCSA HOS Estimator (`hos.py`)**: Estimates 11h driving, 14h window, 30-min break after 8h driving, 10h off-duty reset, and 60h/7d or 70h/8d cycles (estimate only — not an ELD).
- **Forecast horizon & timezones**: Departures are validated to `[now - 24h, now + 14d]`. Backend stores UTC ISO-8601; frontend displays local time with timezone abbreviations (`timeZoneName: "short"`).
- **Deployment worker model**: `render.yaml` runs `gunicorn --workers 1 --threads 8` so `LocMemCache` and DRF anonymous rate limits are shared in one process.
