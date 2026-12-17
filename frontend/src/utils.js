export const RISK_LEVELS = [
  { level: 0, key: "low", label: "Low", icon: "✓", color: "#2e9e5b", intensity: 0.12 },
  { level: 1, key: "moderate", label: "Moderate", icon: "!", color: "#e2b714", intensity: 0.32 },
  { level: 2, key: "high", label: "High", icon: "▲", color: "#ee8a1f", intensity: 0.55 },
  { level: 3, key: "severe", label: "Severe", icon: "◆", color: "#d62f2f", intensity: 0.8 },
  { level: 4, key: "no_travel", label: "No Travel", icon: "✕", color: "#5b1a6e", intensity: 1.0 },
];

export const UNKNOWN_META = {
  level: -1,
  key: "unknown",
  label: "Unknown",
  icon: "?",
  color: "#64748b",
  intensity: 0.25,
};

export const HEAT_INTENSITIES = RISK_LEVELS.map((r) => r.intensity);

export function getRiskMeta(level) {
  if (level === -1) return UNKNOWN_META;
  return RISK_LEVELS[level] || UNKNOWN_META;
}

export function defaultDepartureLocal() {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function localInputToUtcIso(localVal) {
  return new Date(localVal).toISOString();
}

export function formatDuration(seconds) {
  const totalMin = Math.round((seconds || 0) / 60);
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hrs > 0 && mins > 0) return `${hrs} hr ${mins} min`;
  if (hrs > 0) return `${hrs} hr`;
  return `${mins} min`;
}

export function formatEta(isoStr) {
  if (!isoStr) return "";
  const d = new Date(isoStr);
  return d.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

export function formatHeatmapReadout(hourIndex, isoStr) {
  if (!isoStr) return `+${hourIndex} h`;
  const d = new Date(isoStr);
  const formatted = d.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    timeZoneName: "short",
  });
  return `+${hourIndex} h - ${formatted}`;
}

export function sanitizeCsvCell(val) {
  const str = String(val ?? "");
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}
