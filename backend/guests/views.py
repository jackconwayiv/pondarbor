from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from guests.identity import ensure_guest


@api_view(["POST"])
@permission_classes([AllowAny])
def ensure_guest_identity(request):
    """Mint or refresh a guest identity. This is not a login."""
    guest, new_secret = ensure_guest(request)
    body = {
        "display_name": guest.display_name or "",
        "guest_id": guest.id,
    }
    if new_secret:
        body["guest_secret"] = new_secret
    return Response(body)
