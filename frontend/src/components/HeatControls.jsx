import React from "react";
import { RISK_LEVELS, formatHeatmapReadout } from "../utils.js";

const QUICK_HOURS = [0, 12, 24, 36, 48];

export default function HeatControls({
  heatmap,
  hour,
  onHourChange,
  playing,
  onTogglePlay,
  visible,
  onToggleVisible,
}) {
  if (!heatmap || !heatmap.times || heatmap.times.length === 0) return null;

  const maxHour = heatmap.times.length - 1;
  const readout = formatHeatmapReadout(hour, heatmap.times[hour]);

  const pts = heatmap.points || [];
  let maxScore = 0;
  let peakWind = 0;
  let windSum = 0;
  for (const pt of pts) {
    const s = pt.scores?.[hour] ?? 0;
    const w = pt.winds?.[hour] ?? 0;
    if (s > maxScore) maxScore = s;
    if (w > peakWind) peakWind = w;
    windSum += w;
  }
  const avgWind = pts.length ? Math.round(windSum / pts.length) : 0;
  const peakMeta = RISK_LEVELS[maxScore] || RISK_LEVELS[0];

  return (
    <div className="heat-controls-panel" aria-label="Weather heatmap controls">
      <div className="heat-header">
        <div className="heat-title-group">
          <span className="heat-title">Corridor Weather Heatmap</span>
          <span className="heat-readout">{readout}</span>
          {pts.length > 0 && (
            <span className="heat-live-stats" style={{ color: peakMeta.color }}>
              {peakMeta.label} &bull; Wind {avgWind}–{peakWind} mph
            </span>
          )}
        </div>
        <label className="heat-toggle">
          <input
            type="checkbox"
            checked={visible}
            onChange={(e) => onToggleVisible(e.target.checked)}
          />
          <span>Show Heatmap</span>
        </label>
      </div>

      <div className="heat-slider-row">
        <button
          type="button"
          className="play-btn"
          onClick={onTogglePlay}
          aria-label={playing ? "Pause forecast playback" : "Play forecast playback"}
        >
          {playing ? "Pause" : "Play"}
        </button>
        <button
          type="button"
          className="step-btn"
          onClick={() => onHourChange(Math.max(0, hour - 1))}
          disabled={hour <= 0}
          aria-label="Previous hour"
        >
          -1h
        </button>
        <input
          type="range"
          min={0}
          max={maxHour}
          step={1}
          value={hour}
          onChange={(e) => onHourChange(Number(e.target.value))}
          className="heat-slider"
          aria-label="Forecast hour offset (0 to 48 hours)"
        />
        <button
          type="button"
          className="step-btn"
          onClick={() => onHourChange(Math.min(maxHour, hour + 1))}
          disabled={hour >= maxHour}
          aria-label="Next hour"
        >
          +1h
        </button>
      </div>

      <div className="heat-footer-row">
        <div className="heat-quick-jumps">
          {QUICK_HOURS.filter((h) => h <= maxHour).map((h) => (
            <button
              key={h}
              type="button"
              className={`quick-hr-btn ${hour === h ? "is-active" : ""}`}
              onClick={() => onHourChange(h)}
            >
              +{h}h
            </button>
          ))}
        </div>

        <div className="heat-legend" aria-label="Risk color legend">
          {RISK_LEVELS.map((lvl) => (
            <span key={lvl.key} className="legend-item">
              <span
                className="legend-swatch"
                style={{ backgroundColor: lvl.color }}
                aria-hidden="true"
              />
              <span>{lvl.label}</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
