"""Per-seat WebSocket presence. Disconnects do not pause the table."""

from __future__ import annotations

from django.db import transaction
from django.db.models import F

from pondhop.models import PondhopPlayer, PondhopSession
from pondhop.realtime import notify_pondhop_session


def adjust_player_connection(session_id: int, player_id: int, delta: int) -> int | None:
    with transaction.atomic():
        session = PondhopSession.objects.select_for_update().filter(pk=session_id).first()
        if session is None:
            return None
        player = (
            PondhopPlayer.objects.select_for_update()
            .filter(pk=player_id, session_id=session_id)
            .first()
        )
        if player is None:
            return None
        before = int(player.connection_count or 0)
        after = max(0, before + int(delta))
        player.connection_count = after
        player.save(update_fields=["connection_count", "updated_at"])
        session.state_version = F("state_version") + 1
        session.save(update_fields=["state_version", "updated_at"])
        session.refresh_from_db()
        code = session.short_code
        version = session.state_version
    notify_pondhop_session(code, state_version=version)
    return version
