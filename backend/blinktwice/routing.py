from django.urls import path

from blinktwice.consumers import BlinkTwiceSessionConsumer

websocket_urlpatterns = [
    path(
        "api/v1/blinktwice/ws/session/<str:code>/",
        BlinkTwiceSessionConsumer.as_asgi(),
    ),
]
