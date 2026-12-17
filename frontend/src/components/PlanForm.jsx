import React, { useEffect, useRef, useState } from "react";
import LocationInput from "./LocationInput.jsx";
import { defaultDepartureLocal, localInputToUtcIso } from "../utils.js";

const INTERVALS = [10, 25, 50];

const SAMPLE_TRIPS = [
  {
    label: "Denver → Cheyenne",
    origin: { label: "Denver, Colorado, United States", lat: 39.7392364, lng: -104.984862 },
    destination: { label: "Cheyenne, Wyoming, United States", lat: 41.139981, lng: -104.820246 },
  },
  {
    label: "Chicago → Minneapolis",
    origin: { label: "Chicago, Illinois, United States", lat: 41.8755616, lng: -87.6244212 },
    destination: { label: "Minneapolis, Minnesota, United States", lat: 44.9772995, lng: -93.2654692 },
  },
  {
    label: "Dallas → Denver",
    origin: { label: "Dallas, Dallas County, Texas, United States", lat: 32.7762719, lng: -96.7968559 },
    destination: { label: "Denver, Colorado, United States", lat: 39.7392364, lng: -104.984862 },
  },
];

export default function PlanForm({
  onSubmit,
  onPreviewLocations,
  recentTrips = [],
  initialPreset = null,
  loading,
}) {
  const [origin, setOrigin] = useState(initialPreset?.origin || null);
  const [stops, setStops] = useState(initialPreset?.stops || []);
  const [destination, setDestination] = useState(initialPreset?.destination || null);
  const [departureLocal, setDepartureLocal] = useState(defaultDepartureLocal);
  const [loadWeight, setLoadWeight] = useState(initialPreset?.loadWeight || "35000");
  const [hosEnabled, setHosEnabled] = useState(Boolean(initialPreset?.hosEnabled));
  const [cycleHoursUsed, setCycleHoursUsed] = useState("0");
  const [cycleType, setCycleType] = useState("70h_8d");
  const [intervalMiles, setIntervalMiles] = useState(initialPreset?.intervalMiles || 25);
  const lastAutoKeyRef = useRef("");

  const weightNum = Number(loadWeight);
  const weightValid =
    loadWeight !== "" && Number.isInteger(weightNum) && weightNum >= 0 && weightNum <= 200000;
  const stopsValid = stops.every((s) => Boolean(s));
  const canSubmit = Boolean(
    origin && destination && stopsValid && departureLocal && weightValid && !loading
  );

  // Immediately sync selected locations to the map (flies to Origin as soon as picked)
  useEffect(() => {
    if (onPreviewLocations) {
      onPreviewLocations({ origin, stops: stops.filter(Boolean), destination });
    }
  }, [origin, stops, destination, onPreviewLocations]);

  // Auto-plan ~500ms after Origin + Destination + Stops or route parameters change
  useEffect(() => {
    if (!origin || !destination || !stopsValid || !departureLocal || !weightValid) return;
    const key = JSON.stringify({
      o: [origin.lat, origin.lng],
      d: [destination.lat, destination.lng],
      s: stops.map((st) => [st.lat, st.lng]),
      w: weightNum,
      i: intervalMiles,
      h: hosEnabled,
      ch: cycleHoursUsed,
      ct: cycleType,
      t: departureLocal,
    });
    if (key === lastAutoKeyRef.current) return;

    const timer = setTimeout(() => {
      lastAutoKeyRef.current = key;
      onSubmit({
        origin,
        destination,
        waypoints: stops,
        departure: localInputToUtcIso(departureLocal),
        load_weight_lb: weightNum,
        interval_miles: intervalMiles,
        hos_enabled: hosEnabled,
        cycle_hours_used: Number(cycleHoursUsed || 0),
        cycle_type: cycleType,
      });
    }, 500);
    return () => clearTimeout(timer);
  }, [origin, destination, stops, stopsValid, departureLocal, weightValid, weightNum, intervalMiles, hosEnabled, cycleHoursUsed, cycleType, onSubmit]);

  function addStop() {
    if (stops.length >= 8) return;
    setStops((prev) => [...prev, null]);
  }

  function updateStop(index, val) {
    setStops((prev) => prev.map((item, i) => (i === index ? val : item)));
  }

  function removeStop(index) {
    setStops((prev) => prev.filter((_, i) => i !== index));
  }

  function swapEndpoints() {
    if (!origin && !destination) return;
    const nextOrigin = destination;
    const nextDest = origin;
    const nextStops = [...stops].reverse();
    setOrigin(nextOrigin);
    setDestination(nextDest);
    setStops(nextStops);
    lastAutoKeyRef.current = "";
    if (nextOrigin && nextDest && nextStops.every(Boolean) && departureLocal && weightValid && !loading) {
      lastAutoKeyRef.current = JSON.stringify({
        o: [nextOrigin.lat, nextOrigin.lng],
        d: [nextDest.lat, nextDest.lng],
        s: nextStops.map((st) => [st.lat, st.lng]),
      });
      onSubmit({
        origin: nextOrigin,
        destination: nextDest,
        waypoints: nextStops,
        departure: localInputToUtcIso(departureLocal),
        load_weight_lb: weightNum,
        interval_miles: intervalMiles,
        hos_enabled: hosEnabled,
      });
    }
  }

  function applyPreset(preset) {
    setOrigin(preset.origin);
    setDestination(preset.destination);
    setStops(preset.stops || []);
  }

  function handleSubmit(e) {
    e.preventDefault();
    if (!canSubmit) return;
    onSubmit({
      origin,
      destination,
      waypoints: stops,
      departure: localInputToUtcIso(departureLocal),
      load_weight_lb: weightNum,
      interval_miles: intervalMiles,
      hos_enabled: hosEnabled,
    });
  }

  return (
    <form className="plan-form" onSubmit={handleSubmit}>
      <div className="preset-row" aria-label="Quick sample corridors">
        <span className="preset-label">Quick trips:</span>
        {SAMPLE_TRIPS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            className="preset-chip"
            onClick={() => applyPreset(preset)}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="route-stops-timeline">
        <div className="timeline-row">
          <span className="timeline-dot dot-origin" aria-hidden="true" />
          <div className="timeline-field">
            <LocationInput
              id="origin-input"
              label="Origin"
              placeholder="e.g. Chennai, India"
              value={origin}
              onChange={setOrigin}
            />
          </div>
        </div>

        {stops.map((stop, idx) => (
          <div className="timeline-row" key={`stop-${idx}`}>
            <span className="timeline-dot dot-stop" aria-hidden="true">
              {idx + 1}
            </span>
            <div className="timeline-field stop-field-wrap">
              <LocationInput
                id={`stop-input-${idx}`}
                label={`Stop ${idx + 1}`}
                placeholder="Add intermediate city or hub"
                value={stop}
                onChange={(val) => updateStop(idx, val)}
              />
              <button
                type="button"
                className="remove-stop-btn"
                onClick={() => removeStop(idx)}
                aria-label={`Remove stop ${idx + 1}`}
                title="Remove stop"
              >
                &times;
              </button>
            </div>
          </div>
        ))}

        <div className="add-stop-row">
          {stops.length < 8 && (
            <button type="button" className="add-stop-btn" onClick={addStop}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M8 3v10M3 8h10"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
              <span>Add Stop</span>
            </button>
          )}
          <button
            type="button"
            className="swap-btn"
            onClick={swapEndpoints}
            disabled={!origin && !destination}
            title="Swap Origin and Destination"
          >
            &#8645; Swap
          </button>
        </div>

        <div className="timeline-row">
          <span className="timeline-dot dot-dest" aria-hidden="true" />
          <div className="timeline-field">
            <LocationInput
              id="destination-input"
              label="Destination"
              placeholder="e.g. Coimbatore, India"
              value={destination}
              onChange={setDestination}
            />
          </div>
        </div>
      </div>

      <div className="form-row-2">
        <div className="field-group">
          <label htmlFor="departure-input" className="field-label">
            Departure (local)
          </label>
          <input
            id="departure-input"
            type="datetime-local"
            className="text-input"
            value={departureLocal}
            onChange={(e) => setDepartureLocal(e.target.value)}
            required
          />
        </div>

        <div className="field-group">
          <label htmlFor="weight-input" className="field-label">
            Load Weight (lb)
          </label>
          <input
            id="weight-input"
            type="number"
            min="0"
            max="200000"
            step="500"
            className="text-input"
            value={loadWeight}
            onChange={(e) => setLoadWeight(e.target.value)}
            required
          />
          {!weightValid && (
            <p className="field-hint error-text">Enter 0 to 200,000 lb</p>
          )}
        </div>
      </div>

      <div className="field-group">
        <span className="field-label">Weather Sampling Interval</span>
        <div className="segmented-control" role="group" aria-label="Sampling interval in miles">
          {INTERVALS.map((val) => (
            <button
              key={val}
              type="button"
              className={`seg-btn ${intervalMiles === val ? "is-active" : ""}`}
              onClick={() => setIntervalMiles(val)}
              aria-pressed={intervalMiles === val}
            >
              {val} mi
            </button>
          ))}
        </div>
      </div>

      <label className="hos-toggle-row">
        <input
          type="checkbox"
          checked={hosEnabled}
          onChange={(e) => setHosEnabled(e.target.checked)}
        />
        <span>Include FMCSA HOS estimate (11h/14h/8h/60-70h)</span>
      </label>

      {hosEnabled && (
        <div className="form-row-2">
          <div className="field-group">
            <label htmlFor="cycle-type" className="field-label">Cycle Rule</label>
            <select
              id="cycle-type"
              className="text-input"
              value={cycleType}
              onChange={(e) => setCycleType(e.target.value)}
            >
              <option value="70h_8d">70 hr / 8 day</option>
              <option value="60h_7d">60 hr / 7 day</option>
            </select>
          </div>
          <div className="field-group">
            <label htmlFor="cycle-used" className="field-label">Hours Used</label>
            <input
              id="cycle-used"
              type="number"
              min="0"
              max="70"
              step="0.5"
              className="text-input"
              value={cycleHoursUsed}
              onChange={(e) => setCycleHoursUsed(e.target.value)}
            />
          </div>
        </div>
      )}

      <button type="submit" className="primary-btn" disabled={!canSubmit}>
        {loading ? "Analyzing Routes & Weather..." : "Plan Safest Route"}
      </button>

      {recentTrips.length > 0 && (
        <div className="recent-trips-block">
          <span className="field-label">Recent Trips</span>
          <div className="preset-row">
            {recentTrips.map((trip, i) => (
              <button
                key={i}
                type="button"
                className="preset-chip"
                onClick={() => applyPreset(trip)}
              >
                {trip.title}
              </button>
            ))}
          </div>
        </div>
      )}
    </form>
  );
}
