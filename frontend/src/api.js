const API_BASE = (
  import.meta.env.VITE_API_BASE_URL ??
  (import.meta.env.DEV ? "http://127.0.0.1:8000" : "")
).replace(/\/+$/, "");

async function parseJsonOrThrow(resp) {
  let data = null;
  try {
    data = await resp.json();
  } catch {
    data = null;
  }
  if (!resp.ok) {
    const detail = data && typeof data.detail === "string"
      ? data.detail
      : `Request failed with status ${resp.status}`;
    throw new Error(detail);
  }
  return data;
}

export async function geocodeLocations(query, signal) {
  const url = `${API_BASE}/api/geocode?q=${encodeURIComponent(query)}`;
  const resp = await fetch(url, { signal });
  const data = await parseJsonOrThrow(resp);
  return data.results || [];
}

export async function createPlan(payload) {
  const url = `${API_BASE}/api/plan`;
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(resp);
}
