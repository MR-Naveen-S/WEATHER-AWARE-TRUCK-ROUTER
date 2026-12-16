import React from "react";
import { formatEta, getRiskMeta } from "../utils.js";

export default function CheckpointTable({ route, onSelectCheckpoint }) {
  if (!route) return null;

  return (
    <section className="checkpoint-section" aria-label="Route checkpoints">
      <h2 className="section-heading">
        {route.label} Checkpoints ({route.checkpoints.length})
      </h2>
      <div className="table-scroll">
        <table className="cp-table">
          <thead>
            <tr>
              <th>Mile</th>
              <th>ETA</th>
              <th>Wind</th>
              <th>Rain</th>
              <th>Snow</th>
              <th>Temp</th>
              <th>Risk</th>
            </tr>
          </thead>
          <tbody>
            {route.checkpoints.map((cp) => {
              const meta = getRiskMeta(cp.level);
              return (
                <tr
                  key={cp.index}
                  className="cp-row"
                  onClick={() => onSelectCheckpoint(cp)}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelectCheckpoint(cp);
                    }
                  }}
                >
                  <td>{cp.mile.toFixed(1)}</td>
                  <td>{formatEta(cp.eta)}</td>
                  <td>{cp.wind_mph.toFixed(1)} mph</td>
                  <td>{cp.rain_in_hr.toFixed(2)} in/h</td>
                  <td>{cp.snow_in_hr.toFixed(2)} in/h</td>
                  <td>{cp.temp_f.toFixed(0)}°F</td>
                  <td>
                    <span
                      className="risk-pill"
                      style={{ backgroundColor: meta.color }}
                    >
                      {cp.level_label}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
