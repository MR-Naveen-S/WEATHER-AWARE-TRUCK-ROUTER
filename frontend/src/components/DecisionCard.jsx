import React from "react";
import { formatEta, getRiskMeta } from "../utils.js";

const DECISION_META = {
  GO: { title: "GO — Clear to Dispatch", color: "#2e9e5b", icon: "✓" },
  CAUTION: { title: "CAUTION — Elevated Weather", color: "#ee8a1f", icon: "▲" },
  DELAY: { title: "DO NOT DISPATCH — Delay Recommended", color: "#d62f2f", icon: "✕" },
  UNKNOWN: { title: "UNKNOWN — Incomplete Weather Data", color: "#64748b", icon: "?" },
};

export default function DecisionCard({ plan, selectedRoute, onSelectDeparture, loading }) {
  if (!plan) return null;

  const decision = plan.decision || (plan.do_not_dispatch ? "DELAY" : "GO");
  const dMeta = DECISION_META[decision] || DECISION_META.GO;

  const cps = selectedRoute?.checkpoints || [];
  const worstCp = cps.reduce((worst, cur) => {
    if (!worst) return cur;
    return cur.level > worst.level ? cur : worst;
  }, null);

  return (
    <div className="decision-card" style={{ borderLeftColor: dMeta.color }}>
      <div className="decision-header">
        <span className="decision-badge" style={{ backgroundColor: dMeta.color }}>
          {dMeta.icon} {dMeta.title}
        </span>
        <button
          type="button"
          className="print-briefing-btn"
          onClick={() => window.print()}
          title="Print 1-page dispatch briefing"
        >
          Print Briefing
        </button>
      </div>

      <p className="rec-explanation">{plan.explanation}</p>

      {worstCp && worstCp.level > 0 && (
        <div className="worst-cp-line">
          Worst point on {selectedRoute.label}:{" "}
          <strong>Mile {worstCp.mile.toFixed(1)}</strong> ({formatEta(worstCp.eta)}) &mdash;{" "}
          <span style={{ color: getRiskMeta(worstCp.level).color, fontWeight: 700 }}>
            {worstCp.level_label}
          </span>
        </div>
      )}

      {plan.do_not_dispatch && plan.earliest_safer_departure && (
        <div className="safer-dep-box">
          <span>
            Earliest safer window:{" "}
            <strong>{formatEta(plan.earliest_safer_departure)}</strong>
          </span>
          <button
            type="button"
            className="hud-mini-btn"
            disabled={loading}
            onClick={() => onSelectDeparture && onSelectDeparture(plan.earliest_safer_departure)}
          >
            Use This Time
          </button>
        </div>
      )}

      {plan.alerts_status === "unavailable" && (
        <div className="warning-item">
          NWS severe weather alerts unavailable (upstream timeout/error) — verify alerts manually.
        </div>
      )}

      {plan.alerts_status === "ok" && (!plan.weather_alerts || plan.weather_alerts.length === 0) && (
        <div className="alerts-ok-line">
          NWS Alerts: None active (checked {formatEta(plan.alerts_fetched_at)})
        </div>
      )}

      {plan.routing_notice && (
        <div className="routing-notice">{plan.routing_notice}</div>
      )}
    </div>
  );
}
