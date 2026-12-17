from django.conf import settings
from django.http import HttpResponse
from django.urls import include, path, re_path


def spa_index_view(request):
    index_path = settings.FRONTEND_DIST_DIR / "index.html"
    if index_path.exists():
        return HttpResponse(index_path.read_text(encoding="utf-8"), content_type="text/html")
    return HttpResponse(
        "Frontend build not found. Run 'npm run build' in frontend/.",
        status=404,
        content_type="text/plain",
    )


urlpatterns = [
    path("api/", include("trucking.urls")),
    re_path(r"^(?!api/).*$", spa_index_view, name="spa-index"),
]
