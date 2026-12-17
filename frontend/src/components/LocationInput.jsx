import React, { useEffect, useRef, useState } from "react";
import { geocodeLocations } from "../api.js";

export default function LocationInput({ id, label, placeholder, value, onChange }) {
  const [query, setQuery] = useState(value?.label || "");
  const [suggestions, setSuggestions] = useState([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [geoError, setGeoError] = useState("");
  const abortRef = useRef(null);
  const timerRef = useRef(null);
  const wrapRef = useRef(null);
  const isTypingRef = useRef(false);
  const prevValueRef = useRef(value);

  useEffect(() => {
    if (value?.label && value.label !== query) {
      isTypingRef.current = false;
      setQuery(value.label);
    } else if (prevValueRef.current && !value && !isTypingRef.current) {
      setQuery("");
      setSuggestions([]);
      setOpen(false);
    }
    prevValueRef.current = value;
  }, [value]);

  useEffect(() => {
    function handleOutside(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  function handleInputChange(e) {
    const next = e.target.value;
    isTypingRef.current = true;
    setQuery(next);
    setGeoError("");
    if (value) {
      onChange(null);
    }

    if (timerRef.current) clearTimeout(timerRef.current);
    if (abortRef.current) abortRef.current.abort();

    const trimmed = next.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      setOpen(false);
      setLoading(false);
      return;
    }

    setLoading(true);
    timerRef.current = setTimeout(async () => {
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const results = await geocodeLocations(trimmed, controller.signal);
        setSuggestions(results);
        setOpen(true);
        setLoading(false);
      } catch (err) {
        if (err.name === "AbortError") return;
        setGeoError(err.message || "Geocoding failed");
        setSuggestions([]);
        setOpen(false);
        setLoading(false);
      }
    }, 400);
  }

  function handleSelect(item) {
    isTypingRef.current = false;
    setQuery(item.label);
    setSuggestions([]);
    setOpen(false);
    setGeoError("");
    onChange(item);
  }

  return (
    <div className="field-group" ref={wrapRef}>
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <div className="autocomplete-wrap">
        <input
          id={id}
          type="text"
          className={`text-input ${value ? "is-valid" : ""}`}
          placeholder={placeholder}
          value={query}
          onChange={handleInputChange}
          onFocus={() => suggestions.length > 0 && setOpen(true)}
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={open}
        />
        {loading && <span className="input-spinner" aria-label="Searching" />}
        {open && suggestions.length > 0 && (
          <ul className="suggestions-list" role="listbox">
            {suggestions.map((item, idx) => (
              <li key={`${item.lat}-${item.lng}-${idx}`} role="option">
                <button
                  type="button"
                  className="suggestion-btn"
                  onClick={() => handleSelect(item)}
                >
                  {item.label}
                </button>
              </li>
            ))}
          </ul>
        )}
        {open && !loading && suggestions.length === 0 && query.trim().length >= 2 && !value && (
          <div className="suggestions-empty">No matching locations found</div>
        )}
      </div>
      {geoError && <p className="field-hint error-text">{geoError}</p>}
      {!value && query.trim().length >= 2 && !loading && !geoError && (
        <p className="field-hint">Select a suggested location from the list</p>
      )}
    </div>
  );
}
