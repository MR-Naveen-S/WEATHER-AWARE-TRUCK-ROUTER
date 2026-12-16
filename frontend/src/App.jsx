import React, { useEffect, useState } from "react";
import { createPlan } from "./api.js";
import PlanForm from "./components/PlanForm.jsx";
import RouteCards from "./components/RouteCards.jsx";
import CheckpointTable from "./components/CheckpointTable.jsx";
import MapView from "./components/MapView.jsx";
import Corridor3DView from "./components/Corridor3DView.jsx";

export default function App() {
  const [plan, setPlan] = useState(null);
  const [selectedRouteId, setSelectedRouteId] = useState(null);
  const [focusedCheckpoint, setFocusedCheckpoint] = useState(null);
  const [viewMode, setViewMode] = useState("3d");
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem("theme") || "light";
    } catch {
      return "light";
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

  async function handlePlanSubmit(payload) {
    setLoading(true);
    setError("");
    setHeatPlaying(false);
    try {
      const result = await createPlan(payload);
      setPlan(result);
      setSelectedRouteId(result.recommended_route_id || result.routes?.[0]?.id || null);
      setFocusedCheckpoint(null);
      setHeatHour(0);
    } catch (err) {
      setError(err.message || "Failed to generate route plan.");
    } finally {
      setLoading(false);
    }
  }

  const selectedRoute = plan?.routes?.find((r) => r.id === selectedRouteId) || null;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <header className="brand-header">
          <div className="brand-header-row">
            <div>
              <div className="brand-eyebrow">DISPATCH SAFETY PLANNER</div>
              <h1 className="brand-title">Weather-Aware Truck Router</h1>
            </div>
            <button
              type="button"
              className="theme-toggle-btn"
              onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
              title={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
            >
              {theme === "light" ? (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                </svg>
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <circle cx="12" cy="12" r="5" />
                  <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
                </svg>
              )}
              <span>{theme === "light" ? "Dark" : "Light"}</span>
            </button>
          </div>
        </header>

        <PlanForm onSubmit={handlePlanSubmit} loading={loading} />

        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}

        {!plan && !loading && !error && (
          <div className="empty-state">
            Select an origin, destination, departure time, and load weight to compare up to
            3 routes with ETA-aligned weather risk.
          </div>
        )}

        <RouteCards
          plan={plan}
          selectedRouteId={selectedRouteId}
          onSelectRoute={(id) => {
            setSelectedRouteId(id);
            setFocusedCheckpoint(null);
          }}
        />

        <CheckpointTable
          route={selectedRoute}
          onSelectCheckpoint={(cp) => setFocusedCheckpoint({ ...cp, _ts: Date.now() })}
        />
      </aside>

      <main className="map-pane">
        <div className="view-mode-switcher" role="group" aria-label="Map view mode">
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
        </div>

        {viewMode === "3d" ? (
          <Corridor3DView
            plan={plan}
            selectedRouteId={selectedRouteId}
            onSelectRoute={(id) => {
              setSelectedRouteId(id);
              setFocusedCheckpoint(null);
            }}
            focusedCheckpoint={focusedCheckpoint}
            theme={theme}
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
        ) : (
          <MapView
            plan={plan}
            selectedRouteId={selectedRouteId}
            onSelectRoute={(id) => {
              setSelectedRouteId(id);
              setFocusedCheckpoint(null);
            }}
            focusedCheckpoint={focusedCheckpoint}
            theme={theme}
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
    </div>
  );
}
