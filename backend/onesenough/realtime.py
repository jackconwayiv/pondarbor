"""One's Enough broadcast helpers for Django Channels."""

from __future__ import annotations

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer

from onesenough.models import OnesEnoughSession


def onesenough_session_group_name(code: str) -> str:
    return f"onesenough_session_{code.upper()}"


async def async_notify_onesenough_session(code: str, *, state_version: int) -> None:
    layer = get_channel_layer()
    if not layer:
        return
    await layer.group_send(
        onesenough_session_group_name(code),
        {"type": "session_update", "state_version": state_version},
    )


def notify_onesenough_session(code: str, *, state_version: int | None = None) -> None:
    """Notify all One's Enough WebSocket clients in the room (sync, from views)."""
    layer = get_channel_layer()
    if not layer:
        return
    version = state_version
    if version is None:
        version = (
            OnesEnoughSession.objects.filter(short_code=code.upper())
            .values_list("state_version", flat=True)
            .first()
        )
        if version is None:
            return
    async_to_sync(async_notify_onesenough_session)(code, state_version=int(version))
