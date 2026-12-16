"""Domain and upstream service exceptions."""


class NoRouteFoundError(Exception):
    """Raised when no drivable route exists or origin/destination are identical."""


class UpstreamServiceError(Exception):
    """Base error for third-party API failures (mapped to HTTP 502)."""


class GeocodingError(UpstreamServiceError):
    """Raised when Nominatim geocoding fails or times out."""


class RoutingError(UpstreamServiceError):
    """Raised when OSRM routing fails or times out."""


class WeatherError(UpstreamServiceError):
    """Raised when Open-Meteo weather fetch fails or times out."""
