from django.urls import path

from queries.consumers import QueriesSessionConsumer

websocket_urlpatterns = [
    path(
        "api/v1/queries/ws/session/<str:code>/",
        QueriesSessionConsumer.as_asgi(),
    ),
]
