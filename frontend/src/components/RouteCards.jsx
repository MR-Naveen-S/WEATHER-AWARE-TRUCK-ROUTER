import React from "react";
import { RISK_LEVELS, UNKNOWN_META, formatDuration, formatEta, getRiskMeta } from "../utils.js";
import DecisionCard from "./DecisionCard.jsx";
import RouteTimeline from "./RouteTimeline.jsx";

export default function RouteCards({
  plan,
  selectedRouteId,
  onSelectRoute,
  onSelectDeparture,
  onSelectCheckpoint,
  loading,
}) {
  if (!plan) return null;

  const selectedRoute = plan.routes.find((r) => r.id === selectedRouteId) || plan.routes[0];
  const advisor = plan.departure_advisor || [];
  const bestWindow =
    advisor.length > 0
      ? advisor.reduce((best, cur) =>
          cur.no_travel_miles < best.no_travel_miles ||
          (cur.no_travel_miles === best.no_travel_miles &&
            cur.severe_miles < best.severe_miles) ||
          (cur.no_travel_miles === best.no_travel_miles &&
            cur.severe_miles === best.severe_miles &&
            cur.avg_risk < best.avg_risk)
            ? cur
            : best
        )
      : null;

  return (
    <section className="results-section" aria-label="Route recommendation and options">
      <DecisionCard
        plan={plan}
        selectedRoute={selectedRoute}
        onSelectDeparture={onSelectDeparture}
        loading={loading}
      />

      <RouteTimeline
        route={selectedRoute}
        onSelectCheckpoint={onSelectCheckpoint}
      />

      <div className="rec-banner">
        {plan.warnings && plan.warnings.length > 0 && (
          <ul className="warning-list">
            {plan.warnings.map((w, i) => (
              <li key={i} className="warning-item">
                {w}
              </li>
            ))}
          </ul>
        )}
        {plan.weather_alerts && plan.weather_alerts.length > 0 && (
          <div className="nws-alerts-box">
            <div className="nws-alerts-title">Active NWS Severe Weather Alerts</div>
            {plan.weather_alerts.map((al, i) => (
              <div key={i} className="nws-alert-item">
                <strong>{al.event}</strong> ({al.severity}) &mdash; {al.headline || al.area}
              </div>
            ))}
          </div>
        )}

        {advisor.length > 0 && (
          <div className="advisor-block">
            <div className="advisor-label">Wait-or-Go Departure Advisor (click to re-plan)</div>
            <div className="advisor-grid">
              {advisor.map((win) => {
                const meta = getRiskMeta(win.max_level);
                const isBest = bestWindow && win.offset_hours === bestWindow.offset_hours;
                const isCurrent = win.offset_hours === 0;
                return (
                  <button
                    key={win.offset_hours}
                    type="button"
                    className={`advisor-card ${isCurrent ? "is-current" : ""} ${isBest ? "is-best" : ""}`}
                    disabled={isCurrent || loading}
                    onClick={() => onSelectDeparture && onSelectDeparture(win.departure)}
                    title={`Depart at ${formatEta(win.departure)} • Avg Risk ${win.avg_risk.toFixed(2)}`}
                  >
                    <div className="advisor-card-top">
                      <span className="advisor-dot" style={{ backgroundColor: meta.color }} />
                      <span className="advisor-time">
                        {win.offset_hours === 0 ? "Now" : `+${win.offset_hours}h`}
                      </span>
                    </div>
                    <div className="advisor-risk">{win.avg_risk.toFixed(2)}</div>
                    {isBest && <span className="advisor-best-tag">Best</span>}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div className="route-cards-list">
        {plan.routes.map((route) => {
          const isSelected = route.id === selectedRouteId;
          const totalMi = route.distance_mi || 1;
          const m = route.summary.miles_by_level;
          const barAria = RISK_LEVELS.map(
            (lvl) => `${lvl.label}: ${m[lvl.key]} mi`
          ).join(", ");

          return (
            <button
              key={route.id}
              type="button"
              className={`route-card ${isSelected ? "is-selected" : ""}`}
              onClick={() => onSelectRoute(route.id)}
              aria-pressed={isSelected}
            >
              <div className="route-card-header">
                <div className="route-title-row">
                  <span className="route-rank">#{route.rank}</span>
                  <span className="route-label">{route.label}</span>
                  {route.recommended && (
                    <span className="badge badge-rec">Recommended</span>
                  )}
                  {route.tags.map((tag) => (
                    <span key={tag} className="badge badge-tag">
                      {tag}
                    </span>
                  ))}
                </div>
                <div className="route-stats-top">
                  <strong>{route.distance_mi.toFixed(1)} mi</strong>
                  <span>{formatDuration(route.duration_sec)}</span>
                </div>
              </div>

              <div className="route-arrival">
                Est. Arrival: {formatEta(route.arrival)}
                {route.fuel_cost_usd != null && (
                  <span>
                    {" "}
                    &bull; Est. Diesel: <strong>${route.fuel_cost_usd.toFixed(0)}</strong>
                    {route.extra_fuel_usd > 0 ? ` (+$${route.extra_fuel_usd.toFixed(0)})` : ""}
                  </span>
                )}
                <span> &bull; {route.checkpoints.length} checkpoints</span>
                {route.hos_breaks && route.hos_breaks.length > 0 && (
                  <span> &bull; {route.hos_breaks.length} HOS rest (+{route.hos_breaks.length * 10}h)</span>
                )}
              </div>

              <div className="risk-bar" role="img" aria-label={`Risk breakdown: ${barAria}`}>
                {[...RISK_LEVELS, UNKNOWN_META].map((lvl) => {
                  const pct = ((m[lvl.key] || 0) / totalMi) * 100;
                  if (pct <= 0) return null;
                  return (
                    <div
                      key={lvl.key}
                      className="risk-bar-seg"
                      style={{ width: `${pct}%`, backgroundColor: lvl.color }}
                      title={`${lvl.icon} ${lvl.label}: ${m[lvl.key]} mi`}
                    />
                  );
                })}
              </div>

              <div className="route-risk-metrics">
                <span>Avg Risk: <strong>{route.summary.avg_risk.toFixed(2)}</strong></span>
                <span>High: <strong>{m.high} mi</strong></span>
                <span>Severe: <strong>{m.severe} mi</strong></span>
                <span>No Travel: <strong>{m.no_travel} mi</strong></span>
                {(m.unknown || 0) > 0 && <span>Unknown: <strong>{m.unknown} mi</strong></span>}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
