"""
ASGI config for config project.

It exposes the ASGI callable as a module-level variable named ``application``.

For more information on this file, see
https://docs.djangoproject.com/en/6.0/howto/deployment/asgi/
"""

import os

from channels.routing import ProtocolTypeRouter, URLRouter
from django.core.asgi import get_asgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

django_asgi_app = get_asgi_application()

from blinktwice.routing import websocket_urlpatterns as blinktwice_websocket_urlpatterns  # noqa: E402
from estates.routing import websocket_urlpatterns as estates_websocket_urlpatterns  # noqa: E402
from getranked.routing import websocket_urlpatterns as getranked_websocket_urlpatterns  # noqa: E402
from queries.routing import websocket_urlpatterns as queries_websocket_urlpatterns  # noqa: E402
from pondhop.routing import websocket_urlpatterns as pondhop_websocket_urlpatterns  # noqa: E402
from onesenough.routing import websocket_urlpatterns as onesenough_websocket_urlpatterns  # noqa: E402
from qff.routing import websocket_urlpatterns as qff_websocket_urlpatterns  # noqa: E402
from whatif.routing import websocket_urlpatterns as whatif_websocket_urlpatterns  # noqa: E402

websocket_urlpatterns = [
    *qff_websocket_urlpatterns,
    *estates_websocket_urlpatterns,
    *whatif_websocket_urlpatterns,
    *blinktwice_websocket_urlpatterns,
    *onesenough_websocket_urlpatterns,
    *getranked_websocket_urlpatterns,
    *queries_websocket_urlpatterns,
    *pondhop_websocket_urlpatterns,
]

application = ProtocolTypeRouter(
    {
        "http": django_asgi_app,
        "websocket": URLRouter(websocket_urlpatterns),
    },
)
