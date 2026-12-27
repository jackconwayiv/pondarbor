"""Comfy Queries session helpers. Callers hold a row lock on the session."""

from __future__ import annotations

from datetime import timedelta

from django.db import transaction
from django.db.models import F
from django.utils import timezone

from queries import constants
from queries.deal import available_prompt_count, draw_prompt, mark_session_prompt_skipped
from queries.models import QueryHeart, QueryPlayer, QuerySession

Status = QuerySession.Status
IN_GAME_STATUSES = frozenset((Status.PLAYING,))


def ordered_players(session: QuerySession) -> list[QueryPlayer]:
    return list(QueryPlayer.objects.filter(session_id=session.id).order_by("seat_order", "id"))


def player_connected(player: QueryPlayer) -> bool:
    return int(player.connection_count or 0) > 0


def incoming_reader_id(
    players: list[QueryPlayer], current_id: int | None
) -> int | None:
    """Next connected seat after `current_id` in seat order (wrapping).

    If no other seat is connected, keep the current reader when they are still connected.
    """
    if not players:
        return None
    ids = [p.id for p in players]
    by_id = {p.id: p for p in players}
    start = ids.index(current_id) if current_id in ids else -1
    n = len(ids)
    for step in range(1, n + 1):
        candidate = by_id[ids[(start + step) % n]]
        if candidate.id == current_id:
            continue
        if player_connected(candidate):
            return candidate.id
    current = by_id.get(current_id) if current_id is not None else None
    if current is not None and player_connected(current):
        return current.id
    return None


def skip_motion_ids(state: dict) -> list[int]:
    raw = state.get("skip_motion_player_ids") or []
    out: list[int] = []
    for value in raw:
        try:
            pid = int(value)
        except (TypeError, ValueError):
            continue
        if pid not in out:
            out.append(pid)
    return out


def clear_skip_motions(state: dict) -> None:
    state["skip_motion_player_ids"] = []


def mark_enrolled(user_id: int | None) -> None:
    if not user_id:
        return
    from users.models import Profile

    Profile.objects.filter(user_id=int(user_id), queries_enrolled_session=False).update(
        queries_enrolled_session=True
    )


def commit_session(session: QuerySession, state: dict) -> None:
    session.state = state
    session.state_version = F("state_version") + 1
    session.save(
        update_fields=[
            "status",
            "state",
            "state_version",
            "current_round",
            "ended_reason",
            "updated_at",
        ]
    )
    session.refresh_from_db()


def end_session(session: QuerySession, state: dict, *, reason: str) -> None:
    session.status = Status.ENDED
    session.ended_reason = reason
    state["ended_reason"] = reason
    state["prompt_id"] = None
    state["prompt_text"] = ""
    clear_skip_motions(state)


def _set_reader(session: QuerySession, state: dict, players: list[QueryPlayer], reader_id: int) -> None:
    state["reader_player_id"] = reader_id
    QueryPlayer.objects.filter(id=reader_id, session_id=session.id).update(
        times_as_reader=F("times_as_reader") + 1
    )
    for player in players:
        if player.id == reader_id:
            player.times_as_reader = int(player.times_as_reader or 0) + 1


def deal_into_state(session: QuerySession, state: dict) -> bool:
    prompt = draw_prompt(session)
    if prompt is None:
        end_session(session, state, reason=constants.ENDED_NO_MORE_PROMPTS)
        return False
    state["prompt_id"] = prompt.id
    state["prompt_text"] = prompt.text
    clear_skip_motions(state)
    return True


def start_game(session: QuerySession, players: list[QueryPlayer]) -> bool:
    prev = dict(session.state or {})
    host_id = prev.get("host_player_id")
    reader = next((p for p in players if host_id is not None and p.id == int(host_id)), None)
    if reader is None and players:
        reader = players[0]
    state: dict = {
        "host_player_id": reader.id if reader else host_id,
        "reader_player_id": None,
        "prompt_id": None,
        "prompt_text": "",
        "skip_motion_player_ids": [],
        "ended_reason": "",
    }
    session.status = Status.PLAYING
    session.current_round = 1
    if reader is not None:
        _set_reader(session, state, players, reader.id)
    ok = deal_into_state(session, state)
    session.state = state
    return ok


def apply_skip(session: QuerySession, state: dict) -> bool:
    prompt_id = state.get("prompt_id")
    if prompt_id:
        mark_session_prompt_skipped(session, int(prompt_id))
    return deal_into_state(session, state)


def apply_next(session: QuerySession, state: dict, players: list[QueryPlayer]) -> bool:
    current_id = state.get("reader_player_id")
    next_id = incoming_reader_id(players, int(current_id) if current_id is not None else None)
    if next_id is None:
        return False
    session.current_round = int(session.current_round or 0) + 1
    if int(next_id) != int(current_id or 0):
        _set_reader(session, state, players, int(next_id))
    else:
        state["reader_player_id"] = int(next_id)
    return deal_into_state(session, state)


def public_state(session: QuerySession, players: list[QueryPlayer]) -> dict:
    state = dict(session.state or {})
    motions = skip_motion_ids(state)
    reader_id = state.get("reader_player_id")
    reader = next((p for p in players if reader_id is not None and p.id == int(reader_id)), None)
    return {
        "host_player_id": state.get("host_player_id"),
        "reader_player_id": reader_id,
        "reader_connected": player_connected(reader) if reader is not None else False,
        "prompt_id": state.get("prompt_id"),
        "prompt_text": state.get("prompt_text") or "",
        "skip_motion_count": len(motions),
        "ended_reason": session.ended_reason or state.get("ended_reason") or "",
        "available_prompt_count": available_prompt_count(session)
        if session.status != Status.ENDED
        else 0,
    }


def hand_view(
    session: QuerySession,
    players: list[QueryPlayer],
    player: QueryPlayer,
    *,
    user_id: int | None = None,
) -> dict:
    view = public_state(session, players)
    reader_id = view.get("reader_player_id")
    is_reader = reader_id is not None and int(reader_id) == player.id
    motions = skip_motion_ids(session.state or {})
    prompt_id = view.get("prompt_id")
    has_hearted = False
    if user_id and prompt_id:
        has_hearted = QueryHeart.objects.filter(user_id=user_id, prompt_id=int(prompt_id)).exists()
    view["you"] = {
        "player_id": player.id,
        "is_reader": is_reader,
        "is_host": state_host_id(session) == player.id,
        "has_hearted": has_hearted,
        "can_heart": bool(user_id),
        "has_skip_motion": player.id in motions,
        "skip_motion_count": len(motions) if is_reader else None,
    }
    return view


def state_host_id(session: QuerySession) -> int | None:
    host_id = (session.state or {}).get("host_player_id")
    return int(host_id) if host_id is not None else None


def apply_close_stale_session(session: QuerySession) -> None:
    state = dict(session.state or {})
    end_session(session, state, reason=constants.ENDED_STALE)
    commit_session(session, state)


def close_stale_sessions() -> int:
    from queries.realtime import notify_queries_session

    cutoff = timezone.now() - timedelta(hours=constants.STALE_SESSION_AGE_HOURS)
    stale_ids = list(
        QuerySession.objects.exclude(status=Status.ENDED)
        .filter(created_at__lt=cutoff)
        .values_list("id", flat=True)
    )
    closed = 0
    for session_id in stale_ids:
        with transaction.atomic():
            session = QuerySession.objects.select_for_update().get(id=session_id)
            if session.status == Status.ENDED or session.created_at >= cutoff:
                continue
            apply_close_stale_session(session)
        notify_queries_session(session.short_code, state_version=session.state_version)
        closed += 1
    return closed
