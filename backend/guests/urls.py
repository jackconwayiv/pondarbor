from django.urls import path

from guests.views import ensure_guest_identity

urlpatterns = [
    path("ensure/", ensure_guest_identity),
]
