"""Per-seat WebSocket presence (Estates `presence.py` pattern, adapted for N seats)."""

from __future__ import annotations

import copy

from django.db import transaction
from django.db.models import F

from onesenough.gameplay import IN_GAME_STATUSES, commit_session, maybe_advance
from onesenough.models import OnesEnoughPlayer, OnesEnoughSession
from onesenough.realtime import notify_onesenough_session


def adjust_player_connection(session_id: int, player_id: int, delta: int) -> int | None:
    """Add `delta` to the seat's open-socket count (floored at 0) and re-check phase quorum.

    Returns the new state_version, or None when the seat no longer exists.
    """
    with transaction.atomic():
        session = OnesEnoughSession.objects.select_for_update().filter(pk=session_id).first()
        if session is None:
            return None
        player = (
            OnesEnoughPlayer.objects.select_for_update()
            .filter(pk=player_id, session_id=session_id)
            .first()
        )
        if player is None:
            return None
        before = int(player.connection_count or 0)
        after = max(0, before + int(delta))
        player.connection_count = after
        player.save(update_fields=["connection_count", "updated_at"])

        state = copy.deepcopy(session.state or {})
        if session.status in IN_GAME_STATUSES and (before == 0) != (after == 0):
            maybe_advance(session, state)
        commit_session(session, state)
        code = session.short_code
        version = session.state_version
    notify_onesenough_session(code, state_version=version)
    return version


def adjust_tv_connection(session_id: int, delta: int) -> int | None:
    """Add `delta` to the spectator TV socket count. The TV is not a player seat."""
    with transaction.atomic():
        session = OnesEnoughSession.objects.select_for_update().filter(pk=session_id).first()
        if session is None:
            return None
        before = int(session.tv_connection_count or 0)
        after = max(0, before + int(delta))
        session.tv_connection_count = after
        session.state_version = F("state_version") + 1
        session.save(update_fields=["tv_connection_count", "state_version", "updated_at"])
        session.refresh_from_db()
        code = session.short_code
        version = session.state_version
    notify_onesenough_session(code, state_version=version)
    return version
