import React, { useState } from "react";
import LocationInput from "./LocationInput.jsx";
import { defaultDepartureLocal, localInputToUtcIso } from "../utils.js";

const INTERVALS = [10, 25, 50];

export default function PlanForm({ onSubmit, loading }) {
  const [origin, setOrigin] = useState(null);
  const [stops, setStops] = useState([]);
  const [destination, setDestination] = useState(null);
  const [departureLocal, setDepartureLocal] = useState(defaultDepartureLocal);
  const [loadWeight, setLoadWeight] = useState("35000");
  const [intervalMiles, setIntervalMiles] = useState(25);

  const weightNum = Number(loadWeight);
  const weightValid =
    loadWeight !== "" && Number.isInteger(weightNum) && weightNum >= 0 && weightNum <= 200000;
  const stopsValid = stops.every((s) => Boolean(s));
  const canSubmit = Boolean(
    origin && destination && stopsValid && departureLocal && weightValid && !loading
  );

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
    });
  }

  return (
    <form className="plan-form" onSubmit={handleSubmit}>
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

        {stops.length < 8 && (
          <div className="add-stop-row">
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
          </div>
        )}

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

      <button type="submit" className="primary-btn" disabled={!canSubmit}>
        {loading ? "Analyzing Routes & Weather..." : "Plan Safest Route"}
      </button>
    </form>
  );
}
