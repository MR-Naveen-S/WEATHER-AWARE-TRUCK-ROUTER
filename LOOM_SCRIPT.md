# 7-Minute Loom Walkthrough Script

## 0:00 – 2:00 | Live Demo & Core UX
- **Goal**: Show how a dispatcher plans a weather-aware truck trip in ~15 seconds.
- **Actions**:
  1. Open the app, point out the clean dispatcher layout (controls on the left, full-height interactive map on the right).
  2. Type `Dallas, TX` in Origin and `Denver, CO` in Destination (mention debounced 400 ms Nominatim autocomplete with stale-request cancellation).
  3. Set Load Weight to `35,000 lb`, interval to `25 mi`, keep default next-hour departure, and click **Plan Safest Route**.
  4. Walk through the **Dispatch Recommendation** banner and the 3 sorted route cards (Recommended badge, Fastest/Shortest tags, stacked risk bar, and mile breakdown).
  5. Click a non-recommended route on the map or card list to show selection, then click a checkpoint row in the table to fly the map and open a checkpoint popup showing **ETA**, wind, rain, snow, temperature, and load-escalated risk reasons.

## 2:00 – 3:00 | 0–48h Corridor Heatmap
- **Actions**:
  1. Scrub the **Corridor Weather Heatmap** slider from `+0 h` to `+48 h` and press **Play**.
  2. Highlight the key engineering detail: **zero network requests** occur while scrubbing. The backend precomputes 49 hourly risk scores per corridor point in a single batched pass, and the frontend updates **one** `L.heatLayer` instance via `requestAnimationFrame` + `setLatLngs()`.

## 3:00 – 6:00 | Backend Architecture & Logic
- **Open `backend/trucking/services/risk.py`**:
  - Pure functions, no I/O, `IntEnum` levels (`0–4`).
  - Explain exact boundary rules (wind `54.9` Severe vs `55.0` No Travel; rain `1.00` and snow `3.0` Severe vs strictly greater No Travel) and load escalation (`> 30,000 lb` at `45–54 mph`, `> 40,000 lb` at `35–44 mph`).
- **Open `backend/trucking/services/routing.py` & `planner.py`**:
  - Explain OSRM `alternatives=3` + perpendicular midpoint via-waypoints (`±15%, ±25%, ±35%`) with `1.6x` duration and `>= 90%` mutual overlap rejection.
  - Explain `TRUCK_TIME_FACTOR=1.15`, `0.1 mi` geometry decimation, and **ETA-based sampling** (`departure + interpolated cumulative seconds`).
- **Open `backend/trucking/services/recommend.py`**:
  - Explain checkpoint owned-miles invariant (`sum == total_distance`), ranking tuple (`no_travel` hard disqualifier -> `severe` -> `high` -> `avg_risk` -> `duration_sec`), and rounding before comparison.
- **Run tests in terminal**:
  - `backend\.venv\Scripts\python.exe backend\manage.py test trucking.tests -v 2` (23 `SimpleTestCase` tests covering every risk boundary, ranking tie-break, mocked planner, and DRF API validation/502 handling).

## 6:00 – 7:00 | Trade-offs & Production Readiness
- **Key trade-offs**:
  - Free no-key APIs (OSRM car profile + `1.15x` truck factor, Open-Meteo `0.05°` grid snapping + 30-min cache + 429 retry backoff, Nominatim 24h cache).
  - Stateless Django API (`dummy` DB + `LocMemCache`), DRF throttling, custom `{"detail": ...}` error handler, and Render + Vercel deployment configs.
