"""API views and custom DRF exception handler."""

from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_exception_handler

from .serializers import PlanRequestSerializer
from .services import geocoding, planner
from .services.exceptions import NoRouteFoundError, UpstreamServiceError


def _flatten_error_detail(data) -> str:
    if isinstance(data, str):
        return data
    if isinstance(data, list):
        return "; ".join(_flatten_error_detail(item) for item in data if item)
    if isinstance(data, dict):
        if "detail" in data and len(data) == 1:
            return _flatten_error_detail(data["detail"])
        parts = []
        for field, val in data.items():
            msg = _flatten_error_detail(val)
            if field == "non_field_errors":
                parts.append(msg)
            else:
                parts.append(f"{field}: {msg}")
        return "; ".join(parts)
    return str(data)


def custom_exception_handler(exc, context):
    """Ensure all API errors return {"detail": "<readable message>"}."""
    if isinstance(exc, NoRouteFoundError):
        return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
    if isinstance(exc, UpstreamServiceError):
        return Response({"detail": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)

    response = drf_exception_handler(exc, context)
    if response is not None:
        detail = _flatten_error_detail(response.data)
        response.data = {"detail": detail}
        return response

    return Response(
        {"detail": "An unexpected server error occurred."},
        status=status.HTTP_500_INTERNAL_SERVER_ERROR,
    )


@api_view(["GET"])
def health_view(request):
    return Response({"status": "ok"})


@api_view(["GET"])
def geocode_view(request):
    q = (request.query_params.get("q") or "").strip()
    if len(q) < 2:
        raise ValidationError({"q": "Query parameter 'q' must be at least 2 characters."})
    mode = (request.query_params.get("mode") or "autocomplete").strip().lower()
    if mode not in {"autocomplete", "explicit"}:
        mode = "autocomplete"
    results = geocoding.search_locations(q, mode=mode)
    return Response({"results": results})


@api_view(["POST"])
def plan_view(request):
    serializer = PlanRequestSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data

    result = planner.create_plan(
        origin=data["origin"],
        destination=data["destination"],
        departure=data["departure"],
        load_weight_lb=data["load_weight_lb"],
        interval_miles=data["interval_miles"],
        waypoints=data.get("waypoints") or [],
        truck_profile=data.get("truck_profile", "loaded_van"),
        hos_enabled=data.get("hos_enabled", False),
        cycle_hours_used=data.get("cycle_hours_used", 0.0),
        cycle_type=data.get("cycle_type", "70h_8d"),
    )
    return Response(result, status=status.HTTP_200_OK)
