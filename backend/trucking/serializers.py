"""DRF serializers for request validation."""

from datetime import datetime, timedelta, timezone
from rest_framework import serializers


class LocationSerializer(serializers.Serializer):
    lat = serializers.FloatField(min_value=-90.0, max_value=90.0)
    lng = serializers.FloatField(min_value=-180.0, max_value=180.0)
    label = serializers.CharField(required=False, allow_blank=True, max_length=300)


class PlanRequestSerializer(serializers.Serializer):
    origin = LocationSerializer()
    destination = LocationSerializer()
    waypoints = LocationSerializer(many=True, required=False, default=list, max_length=8)
    departure = serializers.DateTimeField()
    load_weight_lb = serializers.IntegerField(min_value=0, max_value=200000)
    interval_miles = serializers.ChoiceField(choices=[10, 25, 50], default=25)

    def validate_departure(self, value: datetime) -> datetime:
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        else:
            value = value.astimezone(timezone.utc)

        now = datetime.now(timezone.utc)
        if value < now - timedelta(hours=24):
            raise serializers.ValidationError(
                "Departure time cannot be more than 24 hours in the past."
            )
        if value > now + timedelta(days=14):
            raise serializers.ValidationError(
                "Departure time cannot be more than 14 days in the future (forecast horizon)."
            )
        return value
