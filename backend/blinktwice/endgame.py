"""Final placements, per-user lifetime counters, and scoreboard lifetime lines."""

from __future__ import annotations

from django.db.models import F

from blinktwice.models import (
    BlinkTwicePlayer,
    BlinkTwiceSession,
    BlinkTwiceSessionPlacement,
    BlinkTwiceUserStats,
)

MEDAL_FIELD_BY_RANK = {1: "gold_medals", 2: "silver_medals", 3: "bronze_medals"}
MEDAL_NAME_BY_RANK = {1: "gold", 2: "silver", 3: "bronze"}
ROUND_MEDAL_FIELDS = ("round_golds", "round_silvers", "round_bronzes")


def bump_user_stats(user_id: int | None, **increments: int) -> None:
    """Add to lifetime counters for a logged-in user (no-op for guests or zero increments)."""
    if not user_id:
        return
    increments = {k: int(v) for k, v in increments.items() if int(v) != 0}
    if not increments:
        return
    BlinkTwiceUserStats.objects.get_or_create(user_id=user_id)
    BlinkTwiceUserStats.objects.filter(user_id=user_id).update(
        **{k: F(k) + v for k, v in increments.items()}
    )


def ordered_final_players(session: BlinkTwiceSession) -> list[BlinkTwicePlayer]:
    return list(
        BlinkTwicePlayer.objects.filter(session_id=session.id).order_by(
            "-score", "seat_order", "id"
        )
    )


def final_scores(session: BlinkTwiceSession) -> list[dict]:
    """Display rows; tied scores share a rank (placements below break ties by seat)."""
    from users.avatar_url import profile_avatar_url
    from users.models import Profile

    players = ordered_final_players(session)
    user_ids = sorted({p.user_id for p in players if p.user_id})
    avatar_by_uid: dict[int, str] = {}
    for prof in Profile.objects.filter(user_id__in=user_ids):
        url = profile_avatar_url(prof)
        if url:
            avatar_by_uid[int(prof.user_id)] = url
    rows: list[dict] = []
    for i, p in enumerate(players):
        if i == 0:
            rank = 1
        elif p.score == players[i - 1].score:
            rank = rows[-1]["rank"]
        else:
            rank = i + 1
        rows.append(
            {
                "player_id": p.id,
                "display_name": p.display_name,
                "avatar_emoji": p.avatar_emoji,
                "avatar_url": avatar_by_uid.get(int(p.user_id), "") if p.user_id else "",
                "score": p.score,
                "rank": rank,
                "placement": i + 1,
            }
        )
    return rows


def unique_leader_id(rows: list[dict]) -> int | None:
    leaders = [r["player_id"] for r in rows if r["rank"] == 1]
    return int(leaders[0]) if len(leaders) == 1 else None


def stamp_placements(session: BlinkTwiceSession) -> list[BlinkTwiceSessionPlacement]:
    """Write sequential placements (ties broken by lower seat_order). Idempotent per session."""
    BlinkTwiceSessionPlacement.objects.filter(session_id=session.id).delete()
    placements = [
        BlinkTwiceSessionPlacement(
            session=session,
            player=p,
            user_id=p.user_id,
            display_name=p.display_name,
            rank=i + 1,
            score=p.score,
        )
        for i, p in enumerate(ordered_final_players(session))
    ]
    return BlinkTwiceSessionPlacement.objects.bulk_create(placements)


def update_user_stats_on_end(placements: list[BlinkTwiceSessionPlacement]) -> None:
    for pl in placements:
        if not pl.user_id:
            continue
        increments: dict[str, int] = {
            "games_completed": 1,
            "total_points": max(0, int(pl.score)),
        }
        medal_field = MEDAL_FIELD_BY_RANK.get(int(pl.rank))
        if medal_field:
            increments[medal_field] = 1
        bump_user_stats(pl.user_id, **increments)
        BlinkTwiceUserStats.objects.filter(
            user_id=pl.user_id, personal_best_score__lt=max(0, int(pl.score))
        ).update(personal_best_score=max(0, int(pl.score)))


def _stats_row(user_id: int) -> BlinkTwiceUserStats | None:
    return BlinkTwiceUserStats.objects.filter(user_id=user_id).first()


def lifetime_stats_for_user(user_id: int, *, current_session_score: int | None = None) -> dict:
    row = _stats_row(user_id)
    personal_best = int(row.personal_best_score) if row else 0
    return {
        "gold_medals": int(row.gold_medals) if row else 0,
        "silver_medals": int(row.silver_medals) if row else 0,
        "bronze_medals": int(row.bronze_medals) if row else 0,
        "total_points": int(row.total_points) if row else 0,
        "personal_best_score": personal_best,
        "is_personal_best_this_session": (
            current_session_score is not None
            and current_session_score > 0
            and current_session_score >= personal_best
        ),
    }


def full_lifetime_stats_for_user(user_id: int) -> dict:
    row = _stats_row(user_id)
    fields = (
        "games_completed",
        "gold_medals",
        "silver_medals",
        "bronze_medals",
        "total_points",
        "personal_best_score",
        "round_golds",
        "round_silvers",
        "round_bronzes",
        "notes_submitted",
        "prompts_skip_voted",
        "words_played",
        "words_trashed",
    )
    out = {f: int(getattr(row, f)) if row else 0 for f in fields}
    out["wins"] = out["gold_medals"]
    games = out["games_completed"]
    out["avg_points_per_game"] = (out["total_points"] / games) if games else 0.0
    return out


def _format_medal_line(count: int, metal: str) -> str:
    noun = f"{metal} medal" if count == 1 else f"{metal} medals"
    return f"{count} {noun}"


def lifetime_line(*, user_id: int, placement: int, score: int) -> str:
    """One short flex for an ended scoreboard row; call after stats were bumped for this game."""
    row = _stats_row(user_id)
    if row is None:
        return f"{max(0, score):,} lifetime pts"
    medal_field = MEDAL_FIELD_BY_RANK.get(int(placement))
    if medal_field:
        return _format_medal_line(int(getattr(row, medal_field)), MEDAL_NAME_BY_RANK[placement])
    if score > 0 and score >= int(row.personal_best_score):
        return f"New personal best: {score} pts"
    return f"{int(row.total_points):,} lifetime pts"


def enrich_final_scores_with_lifetime_lines(
    session: BlinkTwiceSession, rows: list[dict]
) -> list[dict]:
    user_by_player = dict(
        BlinkTwicePlayer.objects.filter(session_id=session.id).values_list("id", "user_id")
    )
    out: list[dict] = []
    for row in rows:
        enriched = dict(row)
        uid = user_by_player.get(int(row["player_id"]))
        enriched["lifetime_line"] = (
            lifetime_line(
                user_id=int(uid),
                placement=int(row.get("placement") or row["rank"]),
                score=int(row["score"]),
            )
            if uid
            else None
        )
        out.append(enriched)
    return out


def mark_blinktwice_completion_for_session_users(session_id: int) -> None:
    from users.models import Profile

    user_ids = list(
        BlinkTwicePlayer.objects.filter(session_id=session_id, user_id__isnull=False).values_list(
            "user_id", flat=True
        )
    )
    if user_ids:
        Profile.objects.filter(user_id__in=user_ids).update(blinktwice_completed_session=True)
