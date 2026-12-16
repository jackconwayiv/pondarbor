"""Get Ranked! broadcast helpers for Django Channels."""

from __future__ import annotations

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer

from getranked.models import GetRankedSession


def getranked_session_group_name(code: str) -> str:
    return f"getranked_session_{code.upper()}"


async def async_notify_getranked_session(code: str, *, state_version: int) -> None:
    layer = get_channel_layer()
    if not layer:
        return
    await layer.group_send(
        getranked_session_group_name(code),
        {"type": "session_update", "state_version": state_version},
    )


def notify_getranked_session(code: str, *, state_version: int | None = None) -> None:
    """Notify all Get Ranked! WebSocket clients in the room (sync, from views)."""
    layer = get_channel_layer()
    if not layer:
        return
    version = state_version
    if version is None:
        version = (
            GetRankedSession.objects.filter(short_code=code.upper())
            .values_list("state_version", flat=True)
            .first()
        )
        if version is None:
            return
    async_to_sync(async_notify_getranked_session)(code, state_version=int(version))
