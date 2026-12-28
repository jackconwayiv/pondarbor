"""Record completed Pondhop games into lifetime stats and completion flags."""

from __future__ import annotations

from django.db.models import F
from django.utils import timezone

from pondhop import constants
from pondhop.models import PondhopPlayer, PondhopSession, PondhopUserStats

COUNTER_FIELDS = (
    "games_completed",
    "wins",
    "losses",
    "endurance_wins",
    "victory_wins",
    "exhaustion_losses",
    "defeat_losses",
    "flies_claimed",
    "frogs_scored",
    "formations_scored",
    "formations_1",
    "formations_2",
    "formations_3",
)

COMPUTER_COUNTER_FIELDS = tuple(f"computer_{name}" for name in COUNTER_FIELDS)

COMPLETED_REASONS = frozenset((constants.ENDED_VICTORY, constants.ENDED_EXHAUSTION))


def bump_user_stats(user_id: int | None, **increments: int) -> None:
    """Add to lifetime counters for a logged-in user (no-op for guests or zero increments)."""
    if not user_id:
        return
    increments = {k: int(v) for k, v in increments.items() if int(v) != 0}
    if not increments:
        return
    PondhopUserStats.objects.get_or_create(user_id=user_id)
    PondhopUserStats.objects.filter(user_id=user_id).update(
        **{k: F(k) + v for k, v in increments.items()}
    )


def is_rules_complete(session: PondhopSession, state: dict | None = None) -> bool:
    payload = state if state is not None else (session.state or {})
    result = payload.get("result") or {}
    return (
        session.status == PondhopSession.Status.ENDED
        and session.ended_reason in COMPLETED_REASONS
        and result.get("winner_id") is not None
    )


def scoring_counts_for_player(state: dict, player_id: int) -> dict[str, int]:
    flies = frogs = formations = 0
    formations_by_points = {1: 0, 2: 0, 3: 0}
    for event in state.get("events") or []:
        payload = event.get("payload") or {}
        if int(payload.get("player_id") or 0) != int(player_id):
            continue
        event_type = event.get("type")
        if event_type == "score" and payload.get("source") == "fly":
            flies += 1
        elif event_type == "score_frog":
            frogs += 1
        elif event_type == "score_formation":
            formations += 1
            points = int(payload.get("points") or 0)
            if points in formations_by_points:
                formations_by_points[points] += 1
    return {
        "flies_claimed": flies,
        "frogs_scored": frogs,
        "formations_scored": formations,
        "formations_1": formations_by_points[1],
        "formations_2": formations_by_points[2],
        "formations_3": formations_by_points[3],
    }


def result_split_for_player(ended_reason: str, won: bool) -> dict[str, int]:
    """Map a rules-complete ending to Endurance/Victory wins or Exhaustion/Defeat losses."""
    if ended_reason == constants.ENDED_EXHAUSTION:
        return {"endurance_wins": 1} if won else {"exhaustion_losses": 1}
    if ended_reason == constants.ENDED_VICTORY:
        return {"victory_wins": 1} if won else {"defeat_losses": 1}
    return {}


def mark_pondhop_completion_for_session_users(session_id: int) -> None:
    from users.models import Profile

    if not any(f.name == "pondhop_completed_session" for f in Profile._meta.get_fields()):
        return
    user_ids = list(
        PondhopPlayer.objects.filter(session_id=session_id, user_id__isnull=False).values_list(
            "user_id", flat=True
        )
    )
    if user_ids:
        Profile.objects.filter(user_id__in=user_ids).update(pondhop_completed_session=True)


def record_completed_game(session: PondhopSession, players: list[PondhopPlayer] | None = None) -> bool:
    """Count a rules-complete game once. Returns True when this call recorded it."""
    if session.stats_recorded_at:
        return False
    state = dict(session.state or {})
    if not is_rules_complete(session, state):
        return False
    winner_id = int((state.get("result") or {})["winner_id"])
    seats = players if players is not None else list(
        PondhopPlayer.objects.filter(session_id=session.id).order_by("seat_order", "id")
    )
    for player in seats:
        if player.is_computer:
            continue
        won = int(player.id) == winner_id
        counts = scoring_counts_for_player(state, player.id)
        split = result_split_for_player(session.ended_reason, won)
        if session.is_solo:
            bump_user_stats(
                player.user_id,
                computer_games_completed=1,
                computer_wins=1 if won else 0,
                computer_losses=0 if won else 1,
                **{f"computer_{key}": value for key, value in split.items()},
                **{f"computer_{key}": value for key, value in counts.items()},
            )
        else:
            bump_user_stats(
                player.user_id,
                games_completed=1,
                wins=1 if won else 0,
                losses=0 if won else 1,
                **split,
                **counts,
            )
    session.stats_recorded_at = timezone.now()
    session.save(update_fields=["stats_recorded_at", "updated_at"])
    if not session.is_solo:
        mark_pondhop_completion_for_session_users(session.id)
    return True


def record_completed_game_and_achievements(session: PondhopSession) -> None:
    from achievements.services import evaluate_after_pondhop_session_ended

    recorded = record_completed_game(session)
    if recorded:
        evaluate_after_pondhop_session_ended(session.id)


def full_lifetime_stats_for_user(user_id: int) -> dict:
    row = PondhopUserStats.objects.filter(user_id=user_id).first()
    fields = COUNTER_FIELDS + COMPUTER_COUNTER_FIELDS
    return {f: int(getattr(row, f)) if row else 0 for f in fields}


def backfill_pondhop_stats_from_history() -> None:
    sessions = PondhopSession.objects.filter(
        status=PondhopSession.Status.ENDED,
        ended_reason__in=COMPLETED_REASONS,
        stats_recorded_at__isnull=True,
    ).order_by("id")
    for session in sessions.iterator():
        record_completed_game(session)
