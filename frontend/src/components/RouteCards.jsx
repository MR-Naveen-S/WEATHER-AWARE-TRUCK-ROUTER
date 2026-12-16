import React from "react";
import { RISK_LEVELS, formatDuration, formatEta } from "../utils.js";

export default function RouteCards({
  plan,
  selectedRouteId,
  onSelectRoute,
}) {
  if (!plan) return null;

  return (
    <section className="results-section" aria-label="Route recommendation and options">
      <div className="rec-banner">
        <div className="rec-banner-title">Dispatch Recommendation</div>
        <p className="rec-explanation">{plan.explanation}</p>
        {plan.warnings && plan.warnings.length > 0 && (
          <ul className="warning-list">
            {plan.warnings.map((w, i) => (
              <li key={i} className="warning-item">
                {w}
              </li>
            ))}
          </ul>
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
              </div>

              <div className="risk-bar" role="img" aria-label={`Risk breakdown: ${barAria}`}>
                {RISK_LEVELS.map((lvl) => {
                  const pct = (m[lvl.key] / totalMi) * 100;
                  if (pct <= 0) return null;
                  return (
                    <div
                      key={lvl.key}
                      className="risk-bar-seg"
                      style={{ width: `${pct}%`, backgroundColor: lvl.color }}
                      title={`${lvl.label}: ${m[lvl.key]} mi`}
                    />
                  );
                })}
              </div>

              <div className="route-risk-metrics">
                <span>Avg Risk: <strong>{route.summary.avg_risk.toFixed(2)}</strong></span>
                <span>High: <strong>{m.high} mi</strong></span>
                <span>Severe: <strong>{m.severe} mi</strong></span>
                <span>No Travel: <strong>{m.no_travel} mi</strong></span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
