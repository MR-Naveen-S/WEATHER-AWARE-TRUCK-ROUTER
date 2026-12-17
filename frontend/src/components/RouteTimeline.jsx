import React from "react";
import { formatEta, getRiskMeta } from "../utils.js";

export default function RouteTimeline({ route, onSelectCheckpoint }) {
  if (!route || !route.checkpoints || route.checkpoints.length === 0) return null;

  const total = route.distance_mi || 1;
  const cps = route.checkpoints;

  return (
    <div className="route-timeline-card" aria-label="Interactive route risk timeline">
      <div className="timeline-header">
        <span>{route.label} Trip Timeline</span>
        <span>{route.distance_mi.toFixed(1)} mi</span>
      </div>

      <div className="timeline-strip">
        {cps.map((cp, idx) => {
          const left = idx === 0 ? 0 : 0.5 * (cps[idx - 1].mile + cp.mile);
          const right = idx === cps.length - 1 ? total : 0.5 * (cp.mile + cps[idx + 1].mile);
          const pct = Math.max(1.5, ((right - left) / total) * 100);
          const meta = getRiskMeta(cp.level);
          return (
            <button
              key={cp.index}
              type="button"
              className="timeline-seg-btn"
              style={{ width: `${pct}%`, backgroundColor: meta.color }}
              onClick={() => onSelectCheckpoint && onSelectCheckpoint(cp)}
              title={`Mile ${cp.mile.toFixed(1)} (${formatEta(cp.eta)}) • ${meta.icon} ${cp.level_label}`}
              aria-label={`Mile ${cp.mile.toFixed(1)}: ${cp.level_label}`}
            />
          );
        })}
      </div>

      {route.hos_breaks && route.hos_breaks.length > 0 && (
        <div className="timeline-hos-notes">
          {route.hos_breaks.map((b, i) => (
            <span key={i} className="hos-chip" title={b.note}>
              Mile {b.after_mile}: {b.rest_hours}h {b.kind === "30m_break" ? "break" : "rest"}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
