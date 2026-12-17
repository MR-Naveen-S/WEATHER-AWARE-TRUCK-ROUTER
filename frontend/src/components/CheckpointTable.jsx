import React, { useState } from "react";
import { formatEta, getRiskMeta, sanitizeCsvCell } from "../utils.js";

function downloadCsv(route) {
  const headers = [
    "Index",
    "Mile",
    "Lat",
    "Lng",
    "ETA_UTC",
    "Wind_mph",
    "Crosswind_mph",
    "Visibility_mi",
    "Rain_in_hr",
    "Snow_in_hr",
    "Temp_F",
    "Risk_Level",
    "Data_Status",
    "Reasons",
  ];
  const rows = route.checkpoints.map((cp) => [
    cp.index,
    cp.mile,
    cp.lat,
    cp.lng,
    sanitizeCsvCell(cp.eta),
    cp.wind_mph,
    cp.crosswind_mph ?? "",
    cp.visibility_mi ?? "",
    cp.rain_in_hr,
    cp.snow_in_hr,
    cp.temp_f,
    sanitizeCsvCell(cp.level_label),
    sanitizeCsvCell(cp.data_status || "ok"),
    sanitizeCsvCell((cp.reasons || []).join("; ")),
  ]);
  const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${route.id || "route"}-checkpoints.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function CheckpointTable({ route, onSelectCheckpoint }) {
  const [minLevel, setMinLevel] = useState(0);
  const [selectedCp, setSelectedCp] = useState(null);

  if (!route) return null;

  const filtered = route.checkpoints.filter((cp) => cp.level >= minLevel || cp.level === -1);

  return (
    <section className="checkpoint-section" aria-label="Route checkpoints">
      <div className="cp-toolbar">
        <h2 className="section-heading">
          {route.label} Checkpoints ({filtered.length}/{route.checkpoints.length})
        </h2>
        <div className="cp-actions">
          <div className="cp-filter-group" role="group" aria-label="Filter checkpoints by risk">
            {[
              { lvl: 0, label: "All" },
              { lvl: 1, label: "Mod+" },
              { lvl: 2, label: "High+" },
            ].map((f) => (
              <button
                key={f.lvl}
                type="button"
                className={`cp-filter-btn ${minLevel === f.lvl ? "is-active" : ""}`}
                onClick={() => setMinLevel(f.lvl)}
              >
                {f.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="export-csv-btn"
            onClick={() => downloadCsv(route)}
            title="Download checkpoint weather log as CSV"
          >
            Export CSV
          </button>
        </div>
      </div>

      <div className="table-scroll">
        <table className="cp-table">
          <thead>
            <tr>
              <th>Mile</th>
              <th>ETA</th>
              <th>Wind / XW</th>
              <th>Vis</th>
              <th>Rain</th>
              <th>Snow</th>
              <th>Temp</th>
              <th>Risk</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((cp) => {
              const meta = getRiskMeta(cp.level);
              return (
                <tr
                  key={cp.index}
                  className="cp-row"
                  onClick={() => {
                    setSelectedCp(cp);
                    onSelectCheckpoint(cp);
                  }}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedCp(cp);
                      onSelectCheckpoint(cp);
                    }
                  }}
                >
                  <td>{cp.mile.toFixed(1)}</td>
                  <td>{formatEta(cp.eta)}</td>
                  <td>
                    {cp.wind_mph.toFixed(0)}
                    {cp.crosswind_mph != null ? ` / ${cp.crosswind_mph.toFixed(0)}` : ""} mph
                  </td>
                  <td>{cp.visibility_mi != null ? `${cp.visibility_mi.toFixed(1)} mi` : "—"}</td>
                  <td>{cp.rain_in_hr.toFixed(2)} in/h</td>
                  <td>{cp.snow_in_hr.toFixed(2)} in/h</td>
                  <td>{cp.temp_f.toFixed(0)}°F</td>
                  <td>
                    <span
                      className="risk-pill"
                      style={{ backgroundColor: meta.color }}
                    >
                      {meta.icon} {cp.level_label}
                    </span>
                    {cp.data_status && cp.data_status !== "ok" && (
                      <span className="wx-badge wx-stale">{cp.data_status}</span>
                    )}
                    <span className="cp-wx-badges">
                      {cp.wind_mph >= 25 && <span className="wx-badge wx-wind">Wind</span>}
                      {cp.snow_in_hr >= 0.5 && <span className="wx-badge wx-snow">Snow</span>}
                      {cp.rain_in_hr >= 0.25 && <span className="wx-badge wx-storm">Storm</span>}
                      {cp.temp_f >= 90 && <span className="wx-badge wx-heat">Heat</span>}
                    </span>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={8} style={{ textAlign: "center", padding: "14px" }}>
                  No checkpoints at this risk threshold.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {selectedCp && (
        <div className="explain-risk-card">
          <div className="explain-risk-header">
            <strong>
              Mile {selectedCp.mile.toFixed(1)} Risk Breakdown ({selectedCp.level_label})
            </strong>
            <span>Source: {selectedCp.provider || "open-meteo"} ({selectedCp.data_status || "ok"})</span>
          </div>
          {selectedCp.reasons && selectedCp.reasons.length > 0 ? (
            <ul className="explain-risk-list">
              {selectedCp.reasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          ) : (
            <p className="explain-risk-ok">
              All metrics within Low-risk thresholds (Wind {selectedCp.wind_mph} mph, Crosswind{" "}
              {selectedCp.crosswind_mph ?? 0} mph, Vis {selectedCp.visibility_mi ?? 10} mi).
            </p>
          )}
        </div>
      )}
    </section>
  );
}
