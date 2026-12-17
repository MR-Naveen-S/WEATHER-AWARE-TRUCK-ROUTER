import { useEffect, useRef } from "react";
import { useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet.heat";
import { HEAT_INTENSITIES } from "../utils.js";

const HEAT_GRADIENT = {
  0.15: "#2e9e5b",
  0.35: "#e2b714",
  0.60: "#ee8a1f",
  0.82: "#d62f2f",
  1.0: "#5b1a6e",
};

export default function HeatLayer({ heatmap, hour, visible }) {
  const map = useMap();
  const layerRef = useRef(null);
  const rafRef = useRef(null);

  // Create ONE leaflet.heat layer instance once on mount
  useEffect(() => {
    const layer = L.heatLayer([], {
      radius: 28,
      blur: 18,
      maxZoom: 11,
      max: 1.0,
      minOpacity: 0.32,
      gradient: HEAT_GRADIENT,
    }).addTo(map);
    layerRef.current = layer;

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      map.removeLayer(layer);
      layerRef.current = null;
    };
  }, [map]);

  // Update points via requestAnimationFrame with zero network calls
  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;

    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      if (!visible || !heatmap || !heatmap.points) {
        layer.setLatLngs([]);
        return;
      }
      const latlngs = heatmap.points.map((pt) => {
        const score = pt.scores[hour] ?? 0;
        const wind = pt.winds?.[hour] ?? 0;
        const base = HEAT_INTENSITIES[score] ?? 0.12;
        const intensity = score === 0 ? Math.min(0.24, base + wind / 180) : base;
        return [pt.lat, pt.lng, intensity];
      });
      layer.setLatLngs(latlngs);
    });
  }, [heatmap, hour, visible]);

  return null;
}
