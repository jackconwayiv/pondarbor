"""One's Enough WebSocket: version nudges plus per-seat presence (connection-pause)."""

from __future__ import annotations

import json
import uuid
from urllib.parse import parse_qs

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncWebsocketConsumer

from onesenough.models import OnesEnoughPlayer
from onesenough.presence import adjust_player_connection
from onesenough.realtime import onesenough_session_group_name


def _seat_for_token(code: str, token: str) -> tuple[int, int] | None:
    """(session_id, player_id) for a valid player token in this room."""
    try:
        secret = uuid.UUID(str(token))
    except (TypeError, ValueError):
        return None
    row = (
        OnesEnoughPlayer.objects.filter(session__short_code=code.upper(), player_secret=secret)
        .values_list("session_id", "id")
        .first()
    )
    if row is None:
        return None
    return int(row[0]), int(row[1])


class OnesEnoughSessionConsumer(AsyncWebsocketConsumer):
    async def connect(self):
        code = str(self.scope.get("url_route", {}).get("kwargs", {}).get("code") or "").strip().upper()
        if len(code) != 4:
            await self.close(code=4000)
            return

        params = parse_qs((self.scope.get("query_string") or b"").decode())
        player_token = (params.get("player_token") or [None])[0]
        if not player_token:
            await self.close(code=4001)
            return
        seat = await database_sync_to_async(_seat_for_token)(code, player_token)
        if seat is None:
            await self.close(code=4003)
            return
        session_id, player_id = seat

        self._code = code
        self._session_id = session_id
        self._player_id = player_id
        self._group_name = onesenough_session_group_name(code)
        await self.channel_layer.group_add(self._group_name, self.channel_name)
        await self.accept()
        state_version = await database_sync_to_async(adjust_player_connection)(
            session_id, player_id, 1
        )
        await self.send(
            text_data=json.dumps({"type": "connected", "state_version": state_version}),
        )

    async def disconnect(self, close_code):
        del close_code
        if getattr(self, "_group_name", None):
            await self.channel_layer.group_discard(self._group_name, self.channel_name)
        session_id = getattr(self, "_session_id", None)
        player_id = getattr(self, "_player_id", None)
        if session_id and player_id:
            await database_sync_to_async(adjust_player_connection)(session_id, player_id, -1)

    async def receive(self, text_data):
        try:
            data = json.loads(text_data)
        except json.JSONDecodeError:
            return
        if isinstance(data, dict) and data.get("type") == "ping":
            await self.send(text_data=json.dumps({"type": "pong"}))

    async def session_update(self, event):
        await self.send(
            text_data=json.dumps(
                {
                    "type": "session_update",
                    "state_version": event.get("state_version"),
                },
            ),
        )
