from django.urls import path

from onesenough.consumers import OnesEnoughSessionConsumer

websocket_urlpatterns = [
    path(
        "api/v1/onesenough/ws/session/<str:code>/",
        OnesEnoughSessionConsumer.as_asgi(),
    ),
]
