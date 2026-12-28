"""Pondhop session helpers. Callers hold a row lock on the session."""

from __future__ import annotations

from datetime import timedelta

from django.db.models import F
from django.utils import timezone

from pondhop import constants
from pondhop.computer import computer_player_id, computer_to_act, play_computer_burst
from pondhop.engine import public_hand_view, start_game
from pondhop.models import PondhopPlayer, PondhopSession

Status = PondhopSession.Status
IN_GAME_STATUSES = frozenset((Status.PLAYING,))


def ordered_players(session: PondhopSession) -> list[PondhopPlayer]:
    return list(PondhopPlayer.objects.filter(session_id=session.id).order_by("seat_order", "id"))


def commit_session(session: PondhopSession, state: dict) -> None:
    session.state = state
    session.state_version = F("state_version") + 1
    session.save(update_fields=["status", "state", "state_version", "ended_reason", "updated_at"])
    session.refresh_from_db()


def session_open_until(session: PondhopSession):
    if session.status not in (Status.LOBBY, Status.PLAYING) or session.updated_at is None:
        return None
    return session.updated_at + timedelta(hours=constants.STALE_SESSION_AGE_HOURS)


def close_stale_sessions() -> None:
    cutoff = timezone.now() - timedelta(hours=constants.STALE_SESSION_AGE_HOURS)
    stale = PondhopSession.objects.filter(
        status__in=(Status.LOBBY, Status.PLAYING),
        updated_at__lt=cutoff,
    )
    for session in stale:
        session.status = Status.ENDED
        session.ended_reason = constants.ENDED_STALE
        state = dict(session.state or {})
        state["ended"] = True
        state["ended_reason"] = constants.ENDED_STALE
        session.state = state
        session.save(update_fields=["status", "ended_reason", "state", "updated_at"])


def start_session_game(session: PondhopSession, players: list[PondhopPlayer]) -> dict:
    rows = [(p.id, p.display_name, int(p.seat_order)) for p in players]
    state = start_game(players=rows)
    state["host_player_id"] = (session.state or {}).get("host_player_id") or players[0].id
    if session.is_solo:
        state["human_table_loaded"] = False
    session.status = Status.PLAYING
    if state.get("ended"):
        session.status = Status.ENDED
        session.ended_reason = state.get("ended_reason") or ""
    return state


def apply_computer_burst_if_needed(session: PondhopSession, state: dict, players: list[PondhopPlayer]) -> dict:
    if not session.is_solo or session.status != Status.PLAYING:
        return state
    if not state.get("human_table_loaded"):
        return state
    computer_id = computer_player_id(state, players)
    if computer_id is None or not computer_to_act(state, computer_id):
        return state
    difficulty = session.computer_difficulty or constants.DEFAULT_COMPUTER_DIFFICULTY
    next_state = play_computer_burst(state, computer_id, difficulty)
    next_state["human_table_loaded"] = True
    if next_state.get("ended"):
        session.status = Status.ENDED
        session.ended_reason = next_state.get("ended_reason") or ""
    return next_state


def hand_view(session: PondhopSession, players: list[PondhopPlayer], player: PondhopPlayer) -> dict:
    state = dict(session.state or {})
    if session.status == Status.LOBBY or not state.get("players"):
        return {
            "you": {"player_id": player.id, "seat": int(player.seat_order)},
            "legal_actions": [],
            "your_turn": False,
            "host_player_id": state.get("host_player_id"),
        }
    view = public_hand_view(state, player.id)
    view["host_player_id"] = state.get("host_player_id")
    return view


def public_lobby_state(session: PondhopSession) -> dict:
    state = dict(session.state or {})
    return {
        "host_player_id": state.get("host_player_id"),
        "ended": session.status == Status.ENDED,
        "ended_reason": session.ended_reason,
    }
