"""Team result, per-user lifetime counters, and completion flags."""

from __future__ import annotations

from django.db.models import F
from django.utils import timezone

from onesenough.models import (
    OnesEnoughGameResult,
    OnesEnoughPlayer,
    OnesEnoughSession,
    OnesEnoughSessionPlacement,
    OnesEnoughUserStats,
)

COUNTER_FIELDS = (
    "games_completed",
    "perfect_games",
    "clues_eliminated",
    "clue_led_successes",
    "guesses_correct",
    "guesses_incorrect",
    "guesses_skipped",
)


def team_percent(points: int, rounds: int) -> float:
    """Team score as a percentage of total rounds (may be negative), rounded to 2 places."""
    if rounds <= 0:
        return 0.0
    return round(100.0 * int(points) / int(rounds), 2)


def bump_user_stats(user_id: int | None, **increments: int) -> None:
    """Add to lifetime counters for a logged-in user (no-op for guests or zero increments)."""
    if not user_id:
        return
    increments = {k: int(v) for k, v in increments.items() if int(v) != 0}
    if not increments:
        return
    OnesEnoughUserStats.objects.get_or_create(user_id=user_id)
    OnesEnoughUserStats.objects.filter(user_id=user_id).update(
        **{k: F(k) + v for k, v in increments.items()}
    )


def roster_snapshot(players: list[OnesEnoughPlayer]) -> list[dict]:
    return [
        {
            "player_id": p.id,
            "user_id": p.user_id,
            "display_name": p.display_name,
            "avatar_emoji": p.avatar_emoji,
        }
        for p in players
    ]


def record_game_result(
    session: OnesEnoughSession,
    players: list[OnesEnoughPlayer],
    *,
    points: int,
    bump_lifetime: bool = True,
) -> OnesEnoughGameResult:
    """Persist the shared outcome and placements. Lifetime counters are optional (skipped for exhibition)."""
    rounds = int(session.round_count)
    percent = team_percent(points, rounds)
    roster = roster_snapshot(players)
    result, _ = OnesEnoughGameResult.objects.update_or_create(
        session=session,
        defaults={"points": points, "rounds": rounds, "percent": percent, "roster": roster},
    )
    OnesEnoughSessionPlacement.objects.filter(session_id=session.id).delete()
    OnesEnoughSessionPlacement.objects.bulk_create(
        [
            OnesEnoughSessionPlacement(
                session=session,
                player=p,
                user_id=p.user_id,
                display_name=p.display_name,
                points=points,
                rounds=rounds,
                percent=percent,
            )
            for p in players
        ]
    )
    if bump_lifetime:
        for p in players:
            _update_user_stats_on_completion(p.user_id, result)
    return result


def _update_user_stats_on_completion(user_id: int | None, result: OnesEnoughGameResult) -> None:
    if not user_id:
        return
    bump_user_stats(
        user_id,
        games_completed=1,
        perfect_games=1 if result.points == result.rounds and result.rounds > 0 else 0,
    )
    now = timezone.now()
    row = OnesEnoughUserStats.objects.get(user_id=user_id)
    changed: list[str] = []
    if row.lowest_percent is None or result.percent < row.lowest_percent:
        row.lowest_percent = result.percent
        row.lowest_percent_at = now
        row.lowest_percent_roster = list(result.roster)
        changed += ["lowest_percent", "lowest_percent_at", "lowest_percent_roster"]
    if row.highest_percent is None or result.percent > row.highest_percent:
        row.highest_percent = result.percent
        row.highest_percent_at = now
        row.highest_percent_roster = list(result.roster)
        changed += ["highest_percent", "highest_percent_at", "highest_percent_roster"]
    if changed:
        row.save(update_fields=[*changed, "updated_at"])


def mark_onesenough_completion_for_session_users(session_id: int) -> None:
    from users.models import Profile

    user_ids = list(
        OnesEnoughPlayer.objects.filter(session_id=session_id, user_id__isnull=False).values_list(
            "user_id", flat=True
        )
    )
    if user_ids:
        Profile.objects.filter(user_id__in=user_ids).update(onesenough_completed_session=True)


def _stats_row(user_id: int) -> OnesEnoughUserStats | None:
    return OnesEnoughUserStats.objects.filter(user_id=user_id).first()


def full_lifetime_stats_for_user(user_id: int) -> dict:
    row = _stats_row(user_id)
    out: dict = {f: int(getattr(row, f)) if row else 0 for f in COUNTER_FIELDS}
    for prefix in ("lowest", "highest"):
        out[f"{prefix}_percent"] = getattr(row, f"{prefix}_percent") if row else None
        at = getattr(row, f"{prefix}_percent_at") if row else None
        out[f"{prefix}_percent_at"] = at.isoformat() if at else None
        out[f"{prefix}_percent_roster"] = list(getattr(row, f"{prefix}_percent_roster") or []) if row else []
    return out


def lifetime_stats_for_user(user_id: int, *, current_percent: float | None = None) -> dict:
    """Ended-screen flex: headline lifetime numbers plus whether this game set a personal record."""
    full = full_lifetime_stats_for_user(user_id)
    full["is_personal_best_this_session"] = (
        current_percent is not None
        and full["highest_percent"] is not None
        and current_percent >= full["highest_percent"]
    )
    return full
