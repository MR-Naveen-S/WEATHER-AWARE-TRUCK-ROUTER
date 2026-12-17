import React, { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { createPlan } from "./api.js";
import PlanForm from "./components/PlanForm.jsx";
import RouteCards from "./components/RouteCards.jsx";
import CheckpointTable from "./components/CheckpointTable.jsx";
import MapView from "./components/MapView.jsx";

const Corridor3DView = lazy(() => import("./components/Corridor3DView.jsx"));

class WebGLErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

export default function App() {
  const [plan, setPlan] = useState(null);
  const [lastPayload, setLastPayload] = useState(null);
  const [previewLocations, setPreviewLocations] = useState({
    origin: null,
    stops: [],
    destination: null,
  });
  const [selectedRouteId, setSelectedRouteId] = useState(null);
  const [focusedCheckpoint, setFocusedCheckpoint] = useState(null);
  const [viewMode, setViewMode] = useState("3d");
  const [mapStyle, setMapStyle] = useState("satellite");
  const [activeTab, setActiveTab] = useState("plan");
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [copiedShare, setCopiedShare] = useState(false);
  const [recentTrips, setRecentTrips] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("recentTrips") || "[]");
    } catch {
      return [];
    }
  });
  const [initialPreset] = useState(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      const o = sp.get("o");
      const d = sp.get("d");
      if (!o || !d) return null;
      const [oLat, oLng, ...oLbl] = o.split(",");
      const [dLat, dLng, ...dLbl] = d.split(",");
      return {
        origin: { lat: Number(oLat), lng: Number(oLng), label: oLbl.join(",") || "Origin" },
        destination: { lat: Number(dLat), lng: Number(dLng), label: dLbl.join(",") || "Destination" },
        loadWeight: sp.get("w") || "35000",
        intervalMiles: Number(sp.get("i") || 25),
        truckProfile: sp.get("p") || "loaded_van",
        hosEnabled: sp.get("hos") === "1",
      };
    } catch {
      return null;
    }
  });
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem("theme") || "dark";
    } catch {
      return "dark";
    }
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [heatHour, setHeatHour] = useState(0);
  const [heatPlaying, setHeatPlaying] = useState(false);
  const [heatVisible, setHeatVisible] = useState(true);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("theme", theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    if (!heatPlaying || !plan?.heatmap?.times?.length) return;
    const maxHour = plan.heatmap.times.length - 1;
    const id = setInterval(() => {
      setHeatHour((prev) => (prev >= maxHour ? 0 : prev + 1));
    }, 450);
    return () => clearInterval(id);
  }, [heatPlaying, plan]);

  const handlePlanSubmit = useCallback(async (payload) => {
    setLastPayload(payload);
    setLoading(true);
    setError("");
    setHeatPlaying(false);
    try {
      const result = await createPlan(payload);
      setPlan(result);
      setSelectedRouteId(result.recommended_route_id || result.routes?.[0]?.id || null);
      setFocusedCheckpoint(null);
      setHeatHour(0);
      setActiveTab("routes");
      setDrawerOpen(true);

      const title = `${payload.origin?.label?.split(",")[0] || "Origin"} → ${payload.destination?.label?.split(",")[0] || "Dest"}`;
      setRecentTrips((prev) => {
        const next = [
          {
            title,
            origin: payload.origin,
            destination: payload.destination,
            stops: payload.waypoints || [],
          },
          ...prev.filter((t) => t.title !== title),
        ].slice(0, 5);
        try {
          localStorage.setItem("recentTrips", JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    } catch (err) {
      setError(err.message || "Failed to generate route plan.");
    } finally {
      setLoading(false);
    }
  }, []);

  function handleSelectDeparture(newIso) {
    if (!lastPayload || loading) return;
    handlePlanSubmit({ ...lastPayload, departure: newIso });
  }

  function handleShareTrip() {
    if (!lastPayload) return;
    const sp = new URLSearchParams();
    sp.set("o", `${lastPayload.origin.lat},${lastPayload.origin.lng},${lastPayload.origin.label || ""}`);
    sp.set("d", `${lastPayload.destination.lat},${lastPayload.destination.lng},${lastPayload.destination.label || ""}`);
    sp.set("w", String(lastPayload.load_weight_lb));
    sp.set("i", String(lastPayload.interval_miles));
    if (lastPayload.truck_profile) sp.set("p", lastPayload.truck_profile);
    if (lastPayload.hos_enabled) sp.set("hos", "1");
    const url = `${window.location.origin}${window.location.pathname}?${sp.toString()}`;
    navigator.clipboard?.writeText(url);
    setCopiedShare(true);
    setTimeout(() => setCopiedShare(false), 2000);
  }

  const selectedRoute = plan?.routes?.find((r) => r.id === selectedRouteId) || null;

  return (
    <div className="command-shell">
      {/* Full-bleed Map / 3D Canvas */}
      <main className="command-canvas">
        {loading && (
          <div className="map-loading-overlay" role="status" aria-live="polite">
            <span className="map-loading-spinner" aria-hidden="true" />
            <span>Loading routes &amp; weather corridor...</span>
          </div>
        )}

        {viewMode === "3d" ? (
          <WebGLErrorBoundary
            fallback={
              <MapView
                plan={plan}
                previewLocations={previewLocations}
                selectedRouteId={selectedRouteId}
                onSelectRoute={(id) => {
                  setSelectedRouteId(id);
                  setFocusedCheckpoint(null);
                }}
                focusedCheckpoint={focusedCheckpoint}
                theme={theme}
                mapStyle={mapStyle}
                heatHour={heatHour}
                onHeatHourChange={(h) => {
                  setHeatPlaying(false);
                  setHeatHour(h);
                }}
                heatPlaying={heatPlaying}
                onToggleHeatPlay={() => setHeatPlaying((p) => !p)}
                heatVisible={heatVisible}
                onToggleHeatVisible={setHeatVisible}
              />
            }
          >
            <Suspense
              fallback={
                <div className="map-loading-overlay" role="status">
                  <span className="map-loading-spinner" aria-hidden="true" />
                  <span>Loading 3D engine...</span>
                </div>
              }
            >
              <Corridor3DView
                plan={plan}
                previewLocations={previewLocations}
                selectedRouteId={selectedRouteId}
                onSelectRoute={(id) => {
                  setSelectedRouteId(id);
                  setFocusedCheckpoint(null);
                }}
                focusedCheckpoint={focusedCheckpoint}
                theme={theme}
                mapStyle={mapStyle}
                heatHour={heatHour}
                onHeatHourChange={(h) => {
                  setHeatPlaying(false);
                  setHeatHour(h);
                }}
                heatPlaying={heatPlaying}
                onToggleHeatPlay={() => setHeatPlaying((p) => !p)}
                heatVisible={heatVisible}
                onToggleHeatVisible={setHeatVisible}
              />
            </Suspense>
          </WebGLErrorBoundary>
        ) : (
          <MapView
            plan={plan}
            previewLocations={previewLocations}
            selectedRouteId={selectedRouteId}
            onSelectRoute={(id) => {
              setSelectedRouteId(id);
              setFocusedCheckpoint(null);
            }}
            focusedCheckpoint={focusedCheckpoint}
            theme={theme}
            mapStyle={mapStyle}
            heatHour={heatHour}
            onHeatHourChange={(h) => {
              setHeatPlaying(false);
              setHeatHour(h);
            }}
            heatPlaying={heatPlaying}
            onToggleHeatPlay={() => setHeatPlaying((p) => !p)}
            heatVisible={heatVisible}
            onToggleHeatVisible={setHeatVisible}
          />
        )}
      </main>

      {/* Top Floating Command Bar */}
      <header className="top-command-bar">
        <div className="top-brand">
          <span className="brand-mark" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M3 17h2l2-5h9l3 5h2" />
              <circle cx="7" cy="17" r="2" />
              <circle cx="17" cy="17" r="2" />
              <path d="M5 12V7a2 2 0 0 1 2-2h7l3 4" />
            </svg>
          </span>
          <div>
            <div className="brand-title-compact">Weather-Aware Truck Router</div>
            <div className="brand-sub-compact">ETA Weather &bull; Load Risk &bull; 3D Corridor</div>
          </div>
        </div>

        <div className="view-mode-switcher" role="group" aria-label="Map view mode and style">
          <button
            type="button"
            className={`view-mode-btn ${viewMode === "3d" ? "is-active" : ""}`}
            onClick={() => setViewMode("3d")}
            aria-pressed={viewMode === "3d"}
          >
            3D Corridor
          </button>
          <button
            type="button"
            className={`view-mode-btn ${viewMode === "2d" ? "is-active" : ""}`}
            onClick={() => setViewMode("2d")}
            aria-pressed={viewMode === "2d"}
          >
            2D Map
          </button>
          <span className="switcher-divider" aria-hidden="true" />
          <button
            type="button"
            className={`view-mode-btn ${mapStyle === "street" ? "is-active" : ""}`}
            onClick={() => setMapStyle("street")}
            aria-pressed={mapStyle === "street"}
          >
            Street
          </button>
          <button
            type="button"
            className={`view-mode-btn ${mapStyle === "satellite" ? "is-active" : ""}`}
            onClick={() => setMapStyle("satellite")}
            aria-pressed={mapStyle === "satellite"}
          >
            Satellite
          </button>
        </div>

        <div className="top-actions">
          {lastPayload && (
            <button
              type="button"
              className="top-pill-btn"
              onClick={handleShareTrip}
              title="Copy shareable trip link"
            >
              {copiedShare ? "Copied!" : "Share"}
            </button>
          )}
          <button
            type="button"
            className="top-pill-btn"
            onClick={() => setDrawerOpen((o) => !o)}
          >
            {drawerOpen ? "Hide Panel" : "Show Panel"}
          </button>
          <button
            type="button"
            className="top-pill-btn"
            onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
            aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
          >
            {theme === "light" ? "Dark" : "Light"}
          </button>
        </div>
      </header>

      {/* Floating Left Glass Drawer with Clean Tabs */}
      {drawerOpen && (
        <aside className="floating-drawer" aria-label="Trip planner and route details">
          <nav className="drawer-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "plan"}
              className={`drawer-tab ${activeTab === "plan" ? "is-active" : ""}`}
              onClick={() => setActiveTab("plan")}
            >
              Trip Setup
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "routes"}
              disabled={!plan}
              className={`drawer-tab ${activeTab === "routes" ? "is-active" : ""}`}
              onClick={() => setActiveTab("routes")}
            >
              Routes {plan ? `(${plan.routes.length})` : ""}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "checkpoints"}
              disabled={!selectedRoute}
              className={`drawer-tab ${activeTab === "checkpoints" ? "is-active" : ""}`}
              onClick={() => setActiveTab("checkpoints")}
            >
              Checkpoints {selectedRoute ? `(${selectedRoute.checkpoints.length})` : ""}
            </button>
          </nav>

          <div className="drawer-body">
            {error && (
              <div className="error-banner" role="alert">
                {error}
              </div>
            )}

            <div style={{ display: activeTab === "plan" ? "block" : "none" }}>
              <PlanForm
                onSubmit={handlePlanSubmit}
                onPreviewLocations={setPreviewLocations}
                recentTrips={recentTrips}
                initialPreset={initialPreset}
                loading={loading}
              />
            </div>

            {activeTab === "routes" && plan && (
              <RouteCards
                plan={plan}
                selectedRouteId={selectedRouteId}
                onSelectRoute={(id) => {
                  setSelectedRouteId(id);
                  setFocusedCheckpoint(null);
                }}
                onSelectDeparture={handleSelectDeparture}
                onSelectCheckpoint={(cp) => setFocusedCheckpoint({ ...cp, _ts: Date.now() })}
                loading={loading}
              />
            )}

            {activeTab === "checkpoints" && selectedRoute && (
              <CheckpointTable
                route={selectedRoute}
                onSelectCheckpoint={(cp) => setFocusedCheckpoint({ ...cp, _ts: Date.now() })}
              />
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
