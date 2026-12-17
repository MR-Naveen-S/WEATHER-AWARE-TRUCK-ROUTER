import React, { useEffect, useState } from "react";
import {
  CircleMarker,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
} from "react-leaflet";
import L from "leaflet";
import HeatLayer from "./HeatLayer.jsx";
import HeatControls from "./HeatControls.jsx";
import { formatEta, getRiskMeta } from "../utils.js";

function createTeardropPinIcon(text, fillColor) {
  return L.divIcon({
    className: "custom-teardrop-pin",
    html: `<div style="position:relative;width:28px;height:36px;filter:drop-shadow(0 2px 5px rgba(0,0,0,0.45));">
      <svg viewBox="0 0 24 32" width="28" height="36" xmlns="http://www.w3.org/2000/svg">
        <path d="M12 0C5.37 0 0 5.37 0 12c0 8.5 12 20 12 20s12-11.5 12-20C24 5.37 18.63 0 12 0z" fill="${fillColor}" stroke="#ffffff" stroke-width="1.8"/>
        <circle cx="12" cy="11.5" r="5" fill="#ffffff"/>
      </svg>
      <span style="position:absolute;top:6px;left:0;right:0;text-align:center;font-size:10px;font-weight:800;color:${fillColor};">${text}</span>
    </div>`,
    iconSize: [28, 36],
    iconAnchor: [14, 36],
    popupAnchor: [0, -32],
  });
}

function createStopBadgeIcon(index) {
  return L.divIcon({
    className: "custom-stop-badge",
    html: `<div style="width:24px;height:24px;border-radius:6px;background:#f59e0b;border:2px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;color:#ffffff;font-size:11px;font-weight:800;transform:rotate(45deg);">
      <span style="transform:rotate(-45deg);">${index}</span>
    </div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
    popupAnchor: [0, -14],
  });
}

const DEFAULT_CENTER = [39.5, -98.35];
const DEFAULT_ZOOM = 4;

function MapEffects({ bbox, focusedCheckpoint, previewLocations }) {
  const map = useMap();

  useEffect(() => {
    if (bbox && bbox.length === 4) {
      const [south, west, north, east] = bbox;
      map.fitBounds(
        [
          [south, west],
          [north, east],
        ],
        { padding: [40, 40] }
      );
      return;
    }

    const pts = [];
    if (previewLocations?.origin) pts.push([previewLocations.origin.lat, previewLocations.origin.lng]);
    (previewLocations?.stops || []).forEach((s) => pts.push([s.lat, s.lng]));
    if (previewLocations?.destination) pts.push([previewLocations.destination.lat, previewLocations.destination.lng]);

    if (pts.length === 1) {
      map.flyTo(pts[0], 9, { duration: 0.75 });
    } else if (pts.length > 1) {
      map.fitBounds(pts, { padding: [55, 55] });
    }
  }, [bbox, previewLocations, map]);

  useEffect(() => {
    if (focusedCheckpoint) {
      map.flyTo([focusedCheckpoint.lat, focusedCheckpoint.lng], Math.max(map.getZoom(), 8), {
        duration: 0.6,
      });
    }
  }, [focusedCheckpoint, map]);

  return null;
}

export default function MapView({
  plan,
  previewLocations,
  selectedRouteId,
  onSelectRoute,
  focusedCheckpoint,
  theme = "light",
  mapStyle = "street",
  heatHour,
  onHeatHourChange,
  heatPlaying,
  onToggleHeatPlay,
  heatVisible,
  onToggleHeatVisible,
}) {
  const [showAllCheckpoints, setShowAllCheckpoints] = useState(false);

  const selectedRoute = plan?.routes?.find((r) => r.id === selectedRouteId) || null;
  const otherRoutes = plan?.routes?.filter((r) => r.id !== selectedRouteId) || [];

  const firstRoute = plan?.routes?.[0] || null;
  const startCoord = firstRoute?.checkpoints?.[0]
    ? [firstRoute.checkpoints[0].lat, firstRoute.checkpoints[0].lng]
    : previewLocations?.origin
      ? [previewLocations.origin.lat, previewLocations.origin.lng]
      : null;
  const endCp = firstRoute?.checkpoints?.[firstRoute.checkpoints.length - 1];
  const endCoord = endCp
    ? [endCp.lat, endCp.lng]
    : previewLocations?.destination
      ? [previewLocations.destination.lat, previewLocations.destination.lng]
      : null;
  const displayStops = plan?.stops || (previewLocations?.stops || []).map((s, i) => ({
    index: i + 1,
    lat: s.lat,
    lng: s.lng,
    label: s.label,
  }));

  const checkpointRoutes = showAllCheckpoints
    ? plan?.routes || []
    : selectedRoute
      ? [selectedRoute]
      : [];

  return (
    <div className={`map-wrapper ${mapStyle === "satellite" ? "is-satellite" : ""}`}>
      <MapContainer
        center={DEFAULT_CENTER}
        zoom={DEFAULT_ZOOM}
        preferCanvas={true}
        className="leaflet-map"
      >
        <TileLayer
          key={mapStyle}
          attribution={
            mapStyle === "satellite"
              ? "Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics"
              : '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          }
          url={
            mapStyle === "satellite"
              ? "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
              : "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          }
        />

        <MapEffects
          bbox={plan?.bbox}
          focusedCheckpoint={focusedCheckpoint}
          previewLocations={previewLocations}
        />

        {plan?.heatmap && (
          <HeatLayer
            heatmap={plan.heatmap}
            hour={heatHour}
            visible={heatVisible}
          />
        )}

        {/* Non-selected routes: grey & dashed, clickable to select */}
        {otherRoutes.map((route) => {
          const coords = route.segments.flatMap((s) => s.coords);
          return (
            <Polyline
              key={route.id}
              positions={coords}
              pathOptions={{
                color: "#64748b",
                weight: 4,
                opacity: 0.65,
                dashArray: "7 7",
              }}
              eventHandlers={{
                click: () => onSelectRoute(route.id),
              }}
            />
          );
        })}

        {/* Selected route: colored risk segments */}
        {selectedRoute &&
          selectedRoute.segments.map((seg, idx) => {
            const meta = getRiskMeta(seg.level);
            return (
              <Polyline
                key={`${selectedRoute.id}-seg-${idx}`}
                positions={seg.coords}
                pathOptions={{
                  color: meta.color,
                  weight: 7,
                  opacity: 0.92,
                }}
              />
            );
          })}

        {/* Checkpoints */}
        {checkpointRoutes.map((route) =>
          route.checkpoints.map((cp) => {
            const meta = getRiskMeta(cp.level);
            const isSelectedRoute = route.id === selectedRouteId;
            return (
              <CircleMarker
                key={`${route.id}-cp-${cp.index}`}
                center={[cp.lat, cp.lng]}
                radius={isSelectedRoute ? 6 : 4}
                pathOptions={{
                  color: "#0f172a",
                  weight: 1.5,
                  fillColor: meta.color,
                  fillOpacity: isSelectedRoute ? 0.95 : 0.65,
                }}
              >
                <Popup>
                  <div className="cp-popup">
                    <div className="cp-popup-title">
                      {route.label} &bull; Mile {cp.mile.toFixed(1)}
                    </div>
                    <div className="cp-popup-level" style={{ color: meta.color }}>
                      Risk: {cp.level_label}
                    </div>
                    <div className="cp-popup-grid">
                      <span>ETA:</span>
                      <span>{formatEta(cp.eta)}</span>
                      <span>Wind:</span>
                      <span>{cp.wind_mph.toFixed(1)} mph</span>
                      <span>Rain:</span>
                      <span>{cp.rain_in_hr.toFixed(2)} in/hr</span>
                      <span>Snow:</span>
                      <span>{cp.snow_in_hr.toFixed(2)} in/hr</span>
                      <span>Temp:</span>
                      <span>{cp.temp_f.toFixed(0)}°F</span>
                    </div>
                    {cp.reasons && cp.reasons.length > 0 && (
                      <ul className="cp-popup-reasons">
                        {cp.reasons.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </Popup>
              </CircleMarker>
            );
          })
        )}

        {/* Intermediate Stop Pins (Distinct Diamond Waypoint Badges) */}
        {displayStops.map((stop) => (
          <Marker
            key={`stop-pin-${stop.index}`}
            position={[stop.lat, stop.lng]}
            icon={createStopBadgeIcon(stop.index)}
          >
            <Tooltip direction="top" offset={[0, -14]}>
              Stop {stop.index}: {stop.label}
            </Tooltip>
            <Popup>
              <div className="cp-popup">
                <div className="cp-popup-title">Intermediate Stop {stop.index}</div>
                <div>{stop.label}</div>
              </div>
            </Popup>
          </Marker>
        ))}

        {/* Start and End Teardrop Pins */}
        {startCoord && (
          <Marker
            position={startCoord}
            icon={createTeardropPinIcon("A", "#063d4d")}
          >
            <Tooltip direction="top" offset={[0, -34]}>Origin</Tooltip>
          </Marker>
        )}
        {endCoord && (
          <Marker
            position={endCoord}
            icon={createTeardropPinIcon("B", "#dc2626")}
          >
            <Tooltip direction="top" offset={[0, -34]}>Destination</Tooltip>
          </Marker>
        )}
      </MapContainer>

      {plan && (
        <div className="map-overlay-top-right">
          <label className="all-cp-toggle">
            <input
              type="checkbox"
              checked={showAllCheckpoints}
              onChange={(e) => setShowAllCheckpoints(e.target.checked)}
            />
            <span>Show all routes&apos; checkpoints</span>
          </label>
        </div>
      )}

      {plan?.heatmap && (
        <HeatControls
          heatmap={plan.heatmap}
          hour={heatHour}
          onHourChange={onHeatHourChange}
          playing={heatPlaying}
          onTogglePlay={onToggleHeatPlay}
          visible={heatVisible}
          onToggleVisible={onToggleHeatVisible}
        />
      )}
    </div>
  );
}
