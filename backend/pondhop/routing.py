from django.urls import path

from pondhop.consumers import PondhopSessionConsumer

websocket_urlpatterns = [
    path(
        "api/v1/pondhop/ws/session/<str:code>/",
        PondhopSessionConsumer.as_asgi(),
    ),
]
