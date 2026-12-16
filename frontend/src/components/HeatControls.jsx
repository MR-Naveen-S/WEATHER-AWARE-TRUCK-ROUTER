import React from "react";
import { RISK_LEVELS, formatHeatmapReadout } from "../utils.js";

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

  return (
    <div className="heat-controls-panel" aria-label="Weather heatmap controls">
      <div className="heat-header">
        <div className="heat-title-group">
          <span className="heat-title">Corridor Weather Heatmap</span>
          <span className="heat-readout">{readout}</span>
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
  );
}
