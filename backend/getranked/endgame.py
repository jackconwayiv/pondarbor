"""Final standings, recorded results, per-user lifetime counters, and completion flags."""

from __future__ import annotations

from collections import defaultdict

from django.db.models import F

from getranked import constants
from getranked.models import (
    GetRankedGameResult,
    GetRankedPlayer,
    GetRankedSession,
    GetRankedSessionPlacement,
    GetRankedUserStats,
)

COUNTER_FIELDS = (
    "games_completed",
    "competitive_wins",
    "h2h_wins",
    "points_scored",
    "rank_distance_total",
    "topics_proposed_approved",
)

DECIDED_BY_SCORE = "score"
DECIDED_BY_RANK_DISTANCE = "rank_distance"
DECIDED_BY_BEST_ROUND = "best_round_matches"
DECIDED_BY_TASTE = "taste_head_to_head"
DECIDED_BY_SEAT_ORDER = "seat_order"


def bump_user_stats(user_id: int | None, **increments: int) -> None:
    """Add to lifetime counters for a logged-in user (no-op for guests or zero increments)."""
    if not user_id:
        return
    increments = {k: int(v) for k, v in increments.items() if int(v) != 0}
    if not increments:
        return
    GetRankedUserStats.objects.get_or_create(user_id=user_id)
    GetRankedUserStats.objects.filter(user_id=user_id).update(
        **{k: F(k) + v for k, v in increments.items()}
    )


def roster_snapshot(players: list[GetRankedPlayer]) -> list[dict]:
    return [
        {
            "player_id": p.id,
            "user_id": p.user_id,
            "display_name": p.display_name,
            "avatar_emoji": p.avatar_emoji,
        }
        for p in players
    ]


def collab_grade(earned: int, possible: int) -> float | None:
    """Cumulative collaborative grade as a percentage with one decimal place."""
    if possible <= 0:
        return None
    return round(earned * 100 / possible, 1)


def collab_possible_points(round_results: list[dict]) -> int:
    return sum(int(rr.get("possible") or constants.MAX_ROUND_POINTS) for rr in round_results)


# ---------------------------------------------------------------------------
# Competitive / head-to-head standings
# ---------------------------------------------------------------------------


def _guess_totals(players: list[GetRankedPlayer], round_results: list[dict]) -> dict[int, dict]:
    """Per seat: score, rank distance, best single-round matches, and points earned per subject."""
    totals: dict[int, dict] = {
        p.id: {"score": 0, "rank_distance": 0, "best_round_matches": 0, "taste": defaultdict(int)}
        for p in players
    }
    for rr in round_results:
        subject_id = rr.get("subject_player_id")
        for g in rr.get("guesses") or []:
            row = totals.get(int(g["player_id"]))
            if row is None:
                continue
            row["score"] += int(g["delta"])
            row["rank_distance"] += int(g["distance"])
            row["best_round_matches"] = max(row["best_round_matches"], int(g["matches"]))
            if subject_id is not None:
                row["taste"][int(subject_id)] += int(g["delta"])
    return totals


def _taste_edge(totals: dict[int, dict], pid: int, group: list[int]) -> int:
    """Direct taste head-to-head within a tied group: points `pid` earned in rival-subject rounds
    minus points each rival earned in `pid`-subject rounds (reduces to the pairwise rule for 2)."""
    return sum(
        totals[pid]["taste"][other] - totals[other]["taste"][pid] for other in group if other != pid
    )


def compute_standings(players: list[GetRankedPlayer], round_results: list[dict]) -> list[dict]:
    """Placement order: score desc, then (1) lower total rank distance, (2) higher best-round
    matches, (3) direct taste head-to-head, (4) seat order."""
    totals = _guess_totals(players, round_results)
    seat = {p.id: (p.seat_order, p.id) for p in players}

    def primary(pid: int) -> tuple:
        t = totals[pid]
        return (-t["score"], t["rank_distance"], -t["best_round_matches"])

    groups: dict[tuple, list[int]] = defaultdict(list)
    for p in players:
        groups[primary(p.id)].append(p.id)
    taste = {
        pid: _taste_edge(totals, pid, members) for members in groups.values() for pid in members
    }
    ordered = sorted(
        (p.id for p in players), key=lambda pid: (*primary(pid), -taste[pid], seat[pid])
    )

    by_id = {p.id: p for p in players}
    out: list[dict] = []
    for rank, pid in enumerate(ordered, start=1):
        p = by_id[pid]
        t = totals[pid]
        out.append(
            {
                "player_id": p.id,
                "user_id": p.user_id,
                "display_name": p.display_name,
                "avatar_emoji": p.avatar_emoji,
                "seat_order": p.seat_order,
                "rank": rank,
                "score": t["score"],
                "rank_distance": t["rank_distance"],
                "best_round_matches": t["best_round_matches"],
                "taste_edge": taste[pid],
                "is_winner": False,
            }
        )
    decided_by = _decided_by(out)
    if out and decided_by != DECIDED_BY_SEAT_ORDER:
        out[0]["is_winner"] = True
    for row in out:
        row["decided_by"] = decided_by if row["rank"] == 1 else ""
    return out


def _decided_by(standings: list[dict]) -> str:
    """Which rule separated first from second place (seat order means a true dead heat)."""
    if len(standings) < 2:
        return DECIDED_BY_SCORE
    a, b = standings[0], standings[1]
    if a["score"] != b["score"]:
        return DECIDED_BY_SCORE
    if a["rank_distance"] != b["rank_distance"]:
        return DECIDED_BY_RANK_DISTANCE
    if a["best_round_matches"] != b["best_round_matches"]:
        return DECIDED_BY_BEST_ROUND
    if a["taste_edge"] != b["taste_edge"]:
        return DECIDED_BY_TASTE
    return DECIDED_BY_SEAT_ORDER


# ---------------------------------------------------------------------------
# Recording
# ---------------------------------------------------------------------------


def record_game_result(
    session: GetRankedSession, players: list[GetRankedPlayer], state: dict
) -> GetRankedGameResult:
    """Persist the result, per-seat placements, and lifetime counters for a completed game."""
    mode = session.mode
    rounds = int(session.round_count)
    roster = roster_snapshot(players)
    round_results = state.get("round_results") or []

    if mode == constants.MODE_COLLABORATIVE:
        group = int(state.get("group_points") or 0)
        possible = collab_possible_points(round_results)
        standings: list[dict] = []
    else:
        group = possible = 0
        standings = compute_standings(players, round_results)

    result, _ = GetRankedGameResult.objects.update_or_create(
        session=session,
        defaults={
            "mode": mode,
            "group_points": group,
            "possible_points": possible,
            "game_points": 0,
            "outcome": "",
            "scores_snapshot": standings,
            "roster": roster,
            "rounds": rounds,
        },
    )

    GetRankedSessionPlacement.objects.filter(session_id=session.id).delete()
    if mode == constants.MODE_COLLABORATIVE:
        placements = [
            GetRankedSessionPlacement(
                session=session,
                player=p,
                user_id=p.user_id,
                display_name=p.display_name,
                mode=mode,
                rank=None,
                score=group,
                is_winner=False,
                rounds=rounds,
            )
            for p in players
        ]
        for p in players:
            bump_user_stats(p.user_id, games_completed=1, points_scored=group)
    else:
        by_id = {p.id: p for p in players}
        win_field = "h2h_wins" if mode == constants.MODE_HEAD_TO_HEAD else "competitive_wins"
        placements = []
        for row in standings:
            p = by_id[row["player_id"]]
            placements.append(
                GetRankedSessionPlacement(
                    session=session,
                    player=p,
                    user_id=p.user_id,
                    display_name=p.display_name,
                    mode=mode,
                    rank=row["rank"],
                    score=row["score"],
                    rank_distance=row["rank_distance"],
                    best_round_matches=row["best_round_matches"],
                    is_winner=row["is_winner"],
                    rounds=rounds,
                )
            )
            bump_user_stats(
                p.user_id,
                games_completed=1,
                points_scored=row["score"],
                rank_distance_total=row["rank_distance"],
                **{win_field: 1 if row["is_winner"] else 0},
            )
    GetRankedSessionPlacement.objects.bulk_create(placements)
    return result


def mark_getranked_completion_for_session_users(session_id: int) -> None:
    from users.models import Profile

    if not any(f.name == "getranked_completed_session" for f in Profile._meta.get_fields()):
        return
    user_ids = list(
        GetRankedPlayer.objects.filter(session_id=session_id, user_id__isnull=False).values_list(
            "user_id", flat=True
        )
    )
    if user_ids:
        Profile.objects.filter(user_id__in=user_ids).update(getranked_completed_session=True)


# ---------------------------------------------------------------------------
# Lifetime stats
# ---------------------------------------------------------------------------


def _collab_grades_for_user(user_id: int) -> list[float]:
    rows = GetRankedGameResult.objects.filter(
        mode=constants.MODE_COLLABORATIVE,
        possible_points__gt=0,
        session__placements__user_id=user_id,
    ).values_list("group_points", "possible_points")
    return [earned * 100 / possible for earned, possible in rows]


def full_lifetime_stats_for_user(user_id: int) -> dict:
    row = GetRankedUserStats.objects.filter(user_id=user_id).first()
    stats: dict = {f: int(getattr(row, f)) if row else 0 for f in COUNTER_FIELDS}
    grades = _collab_grades_for_user(user_id)
    stats["best_collaborative_grade"] = round(max(grades), 1) if grades else None
    stats["average_collaborative_grade"] = (
        round(sum(grades) / len(grades), 1) if grades else None
    )
    return stats


def lifetime_stats_for_user(user_id: int) -> dict:
    """Ended-screen flex: headline lifetime numbers."""
    full = full_lifetime_stats_for_user(user_id)
    full["total_wins"] = full["competitive_wins"] + full["h2h_wins"]
    return full
