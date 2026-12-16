from django.urls import path

from getranked.consumers import GetRankedSessionConsumer

websocket_urlpatterns = [
    path(
        "api/v1/getranked/ws/session/<str:code>/",
        GetRankedSessionConsumer.as_asgi(),
    ),
]
