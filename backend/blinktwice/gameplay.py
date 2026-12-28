"""Blink Twice session reducer helpers. Callers hold a row lock on the session."""

from __future__ import annotations

import copy
import time
from collections import Counter
from datetime import timedelta

from django.db import OperationalError, transaction
from django.db.models import F
from django.utils import timezone

from blinktwice import constants
from blinktwice.deal import draw_prompt, player_state, refill_players
from blinktwice.endgame import (
    ROUND_MEDAL_FIELDS,
    bump_user_stats,
    enrich_final_scores_with_lifetime_lines,
    final_scores,
    mark_blinktwice_completion_for_session_users,
    stamp_placements,
    unique_leader_id,
    update_user_stats_on_end,
)
from blinktwice.models import (
    BlinkTwiceGameResult,
    BlinkTwicePlayer,
    BlinkTwicePrompt,
    BlinkTwicePromptSession,
    BlinkTwiceSession,
    BlinkTwiceWord,
)

Status = BlinkTwiceSession.Status
IN_GAME_STATUSES = frozenset((Status.COMPOSE, Status.READING, Status.RANKING, Status.RESULTS))

ENDED_COMPLETED = "completed"
ENDED_NO_MORE_PROMPTS = "no_more_prompts"
ENDED_STALE_LOBBY = "stale_lobby"


def ordered_players(session: BlinkTwiceSession) -> list[BlinkTwicePlayer]:
    return list(BlinkTwicePlayer.objects.filter(session_id=session.id).order_by("seat_order", "id"))


def effective_paused(player: BlinkTwicePlayer, status: str) -> bool:
    """In-game only: creator pause or no open play WebSocket. The lobby never pauses seats."""
    if status not in IN_GAME_STATUSES:
        return False
    return bool(player.host_paused) or int(player.connection_count or 0) == 0


def active_players(players: list[BlinkTwicePlayer], status: str) -> list[BlinkTwicePlayer]:
    return [p for p in players if not effective_paused(p, status)]


def min_active_needed(session: BlinkTwiceSession) -> int:
    return constants.MIN_CASUAL_PLAYERS if session.is_exhibition else constants.MIN_PLAYERS


def max_players_for_session(session: BlinkTwiceSession) -> int:
    return constants.MAX_PLAYERS


def table_blocked(session: BlinkTwiceSession, active: list[BlinkTwicePlayer]) -> bool:
    return len(active) < min_active_needed(session)


def skip_votes_needed(active_n: int) -> int:
    """Strict majority: votes > active_n / 2."""
    return active_n // 2 + 1


def active_skip_votes(state: dict, active_ids: set[int]) -> list[int]:
    return [int(v) for v in (state.get("skip_votes") or []) if int(v) in active_ids]


def rank_candidates(state: dict, players: list[BlinkTwicePlayer], player_id: int) -> list[int]:
    """Other seats with a submitted note this round."""
    out: list[int] = []
    for p in players:
        if p.id == player_id:
            continue
        ps = (state.get("players") or {}).get(str(p.id)) or {}
        if ps.get("submitted") and ps.get("board"):
            out.append(p.id)
    return out


def required_rank_places(active_n: int, candidate_n: int | None = None) -> int:
    places = min(len(constants.ROUND_POINTS), max(0, active_n - 1))
    if candidate_n is not None:
        places = min(places, candidate_n)
    return places


def strip_board_tile(tile: dict) -> dict:
    return {"id": int(tile["id"]), "text": tile["text"], "category": tile["category"]}


def commit_session(session: BlinkTwiceSession, state: dict) -> None:
    session.state = state
    session.state_version = F("state_version") + 1
    session.save(
        update_fields=[
            "status",
            "state",
            "state_version",
            "current_round",
            "ended_reason",
            "round_count",
            "tiles_per_round",
            "is_exhibition",
            "updated_at",
        ]
    )
    session.refresh_from_db()


def _increment_word_counter(field: str, counts: Counter) -> None:
    by_amount: dict[int, list[int]] = {}
    for word_id, n in counts.items():
        if n:
            by_amount.setdefault(int(n), []).append(int(word_id))
    for n, ids in by_amount.items():
        BlinkTwiceWord.objects.filter(id__in=ids).update(**{field: F(field) + n})


def begin_round(session: BlinkTwiceSession, state: dict, players: list[BlinkTwicePlayer]) -> bool:
    """Draw a prompt and reset per-round flags. Ends the session when the deck is empty."""
    from blinktwice.serializers import prompt_proposer_credit

    prompt = draw_prompt(session)
    if prompt is None:
        end_session(session, state, reason=ENDED_NO_MORE_PROMPTS)
        return False
    state["prompt_id"] = prompt.id
    state["prompt_text"] = prompt.text
    state["prompt_proposed_by"] = prompt_proposer_credit(prompt.proposed_by_id)
    state["skip_votes"] = []
    state["reading_player_id"] = None
    state["exhibition_reveal"] = False
    state["exhibition_continued"] = []
    for p in players:
        ps = player_state(state, p.id)
        ps["submitted"] = False
        ps["passed_reading"] = False
        ps["ranking"] = None
    session.status = Status.COMPOSE
    return True


def start_game(session: BlinkTwiceSession, players: list[BlinkTwicePlayer]) -> bool:
    prev = dict(session.state or {})
    state: dict = {
        "host_player_id": prev.get("host_player_id"),
        "round": 1,
        "players": {},
        "skip_votes": [],
        "reading_player_id": None,
        "last_round": None,
        "final_scores": [],
        "prompts_skipped": 0,
    }
    for p in players:
        player_state(state, p.id)
    refill_players(state, [p.id for p in players], session.tiles_per_round)
    session.current_round = 1
    ok = begin_round(session, state, players)
    session.state = state
    return ok


def apply_skip_resolution(
    session: BlinkTwiceSession, state: dict, players: list[BlinkTwicePlayer]
) -> None:
    """Majority skip: return boards/trash to pools, clear submissions, draw a new prompt."""
    prompt_id = state.get("prompt_id")
    if prompt_id:
        BlinkTwicePrompt.objects.filter(id=prompt_id).update(times_skipped=F("times_skipped") + 1)
        BlinkTwicePromptSession.objects.filter(prompt_id=prompt_id, session_id=session.id).update(
            skipped_at=timezone.now()
        )
    for p in players:
        ps = player_state(state, p.id)
        ps["pool"] = list(ps["pool"]) + [strip_board_tile(t) for t in ps["board"]] + list(ps["trash"])
        ps["board"] = []
        ps["trash"] = []
        ps["submitted"] = False
    state["skip_votes"] = []
    state["prompts_skipped"] = int(state.get("prompts_skipped") or 0) + 1
    begin_round(session, state, players)


def _current_reader_still_up(state: dict, active_ids: set[int]) -> bool:
    rid = state.get("reading_player_id")
    if rid is None or int(rid) not in active_ids:
        return False
    ps = (state.get("players") or {}).get(str(rid)) or {}
    return bool(ps.get("submitted") and ps.get("board") and not ps.get("passed_reading"))


def next_reader_id(state: dict, active: list[BlinkTwicePlayer]) -> int | None:
    active_ids = {p.id for p in active}
    if _current_reader_still_up(state, active_ids):
        return int(state["reading_player_id"])
    for p in active:
        ps = (state.get("players") or {}).get(str(p.id)) or {}
        if ps.get("submitted") and ps.get("board") and not ps.get("passed_reading"):
            return p.id
    return None


def start_reading(session: BlinkTwiceSession, state: dict, active: list[BlinkTwicePlayer]) -> None:
    """All active seats submitted: trash freezes (no more compose moves) and readers go in seat order."""
    session.status = Status.READING
    state["reading_player_id"] = next_reader_id(state, active)


def apply_rankings_and_advance(
    session: BlinkTwiceSession, state: dict, players: list[BlinkTwicePlayer]
) -> None:
    round_no = int(state.get("round") or session.current_round or 1)
    points: Counter = Counter()
    for p in players:
        ranking = player_state(state, p.id).get("ranking") or []
        for i, target in enumerate(ranking[: len(constants.ROUND_POINTS)]):
            points[int(target)] += constants.ROUND_POINTS[i]

    by_id = {p.id: p for p in players}
    for pid, pts in points.items():
        if pid in by_id and pts:
            BlinkTwicePlayer.objects.filter(id=pid).update(score=F("score") + pts)

    word_points: Counter = Counter()
    for pid, pts in points.items():
        ps = (state.get("players") or {}).get(str(pid)) or {}
        if not pts or not ps.get("submitted"):
            continue
        for wid in {int(t["id"]) for t in ps.get("board") or []}:
            word_points[wid] += pts
    _increment_word_counter("points_total", word_points)

    podium = sorted(
        (p for p in players if points[p.id] > 0),
        key=lambda p: (-points[p.id], p.seat_order, p.id),
    )[: len(ROUND_MEDAL_FIELDS)]
    for idx, p in enumerate(podium):
        bump_user_stats(p.user_id, **{ROUND_MEDAL_FIELDS[idx]: 1})

    state["last_round"] = {
        "round": round_no,
        "prompt_id": state.get("prompt_id"),
        "prompt_text": state.get("prompt_text"),
        "points": {str(p.id): int(points[p.id]) for p in players},
        "podium_player_ids": [p.id for p in podium],
        "boards": {
            str(p.id): list(player_state(state, p.id)["board"])
            for p in players
            if player_state(state, p.id).get("submitted")
        },
    }

    _discard_round_holdings(
        session, state, players, award_lifetime_trash=not session.is_exhibition
    )

    # Hold on the round results so every phone can play the score reveal.
    revealed = timezone.now()
    state["results_revealed_at"] = revealed.isoformat()
    state["results_advance_not_before"] = (
        revealed + timedelta(milliseconds=constants.RESULTS_PAUSE_MS)
    ).isoformat()
    session.status = Status.RESULTS


def _parse_iso(value) -> object | None:
    if not value:
        return None
    try:
        return timezone.datetime.fromisoformat(str(value))
    except ValueError:
        return None


def results_pause_due(session: BlinkTwiceSession, state: dict) -> bool:
    if session.status != Status.RESULTS:
        return False
    deadline = _parse_iso(state.get("results_advance_not_before"))
    return deadline is None or timezone.now() >= deadline


def finish_results_pause(
    session: BlinkTwiceSession, state: dict, players: list[BlinkTwicePlayer]
) -> None:
    """Leave the results pause: next round, or the final standings after the last round."""
    state.pop("results_advance_not_before", None)
    round_no = int(state.get("round") or session.current_round or 1)
    if round_no >= int(session.round_count):
        state["final_reveal_at"] = timezone.now().isoformat()
        end_session(session, state, reason=ENDED_COMPLETED)
        return

    state["round"] = round_no + 1
    session.current_round = round_no + 1
    refill_players(state, [p.id for p in players], session.tiles_per_round)
    begin_round(session, state, players)


def advance_results_if_due(session: BlinkTwiceSession) -> bool:
    """Advance a finished results pause. Ignores disconnects so the table cannot stall."""
    from blinktwice.realtime import notify_blinktwice_session

    if session.status != Status.RESULTS:
        return False
    if not results_pause_due(session, dict(session.state or {})):
        return False
    for attempt in range(5):
        try:
            with transaction.atomic():
                locked = BlinkTwiceSession.objects.select_for_update().get(pk=session.pk)
                if locked.status != Status.RESULTS:
                    session.refresh_from_db()
                    return session.status != Status.RESULTS
                state = copy.deepcopy(locked.state or {})
                if not results_pause_due(locked, state):
                    return False
                finish_results_pause(locked, state, ordered_players(locked))
                if locked.status != Status.ENDED:
                    commit_session(locked, state)
                code = locked.short_code
                version = locked.state_version
            break
        except OperationalError as exc:
            # SQLite can refuse a write upgrade while another request advances the same pause.
            if "locked" not in str(exc).lower():
                raise
            session.refresh_from_db()
            if session.status != Status.RESULTS:
                return True
            if attempt == 4:
                return False
            time.sleep(0.05 * (attempt + 1))
    session.refresh_from_db()
    transaction.on_commit(lambda: notify_blinktwice_session(code, state_version=version))
    return True


def _discard_round_holdings(
    session: BlinkTwiceSession,
    state: dict,
    players: list[BlinkTwicePlayer],
    *,
    award_lifetime_trash: bool,
) -> None:
    trashed: Counter = Counter()
    for p in players:
        ps = player_state(state, p.id)
        if ps.get("submitted"):
            for t in ps["trash"]:
                trashed[int(t["id"])] += 1
            if award_lifetime_trash:
                bump_user_stats(p.user_id, words_trashed=len(ps["trash"]))
        else:
            ps["pool"] = list(ps["pool"]) + [strip_board_tile(t) for t in ps["board"]] + list(ps["trash"])
        ps["board"] = []
        ps["trash"] = []
        ps["submitted"] = False
        ps["passed_reading"] = False
        ps["ranking"] = None
    _increment_word_counter("times_trashed", trashed)


def advance_exhibition_after_reading(
    session: BlinkTwiceSession, state: dict, players: list[BlinkTwicePlayer]
) -> None:
    """After every Casual note is read: no ranking or scores — keep the notes and continue or end."""
    round_no = int(state.get("round") or session.current_round or 1)
    state["last_round"] = {
        "round": round_no,
        "prompt_id": state.get("prompt_id"),
        "prompt_text": state.get("prompt_text"),
        "points": {str(p.id): 0 for p in players},
        "podium_player_ids": [],
        "boards": {
            str(p.id): list(player_state(state, p.id).get("board") or [])
            for p in players
            if player_state(state, p.id).get("submitted")
        },
        "exhibition": True,
        "casual": True,
    }
    _discard_round_holdings(session, state, players, award_lifetime_trash=False)

    if round_no >= int(session.round_count):
        end_session(session, state, reason=ENDED_COMPLETED)
        return

    state["round"] = round_no + 1
    session.current_round = round_no + 1
    refill_players(state, [p.id for p in players], session.tiles_per_round)
    begin_round(session, state, players)


def end_session(session: BlinkTwiceSession, state: dict, *, reason: str) -> None:
    """End the game. Casual: unlock propose only (no placements/stats/achievements)."""
    from achievements.services import evaluate_after_blinktwice_session_ended

    if session.status == Status.ENDED:
        return
    rows = final_scores(session)
    winner_id = None
    if not session.is_exhibition:
        placements = stamp_placements(session)
        update_user_stats_on_end(placements)
        winner_id = unique_leader_id(rows) if reason == ENDED_COMPLETED else None
        if winner_id is not None:
            winner = BlinkTwicePlayer.objects.get(id=winner_id)
            BlinkTwiceGameResult.objects.update_or_create(
                session=session,
                defaults={
                    "winner_player": winner,
                    "winner_user_id": winner.user_id,
                    "winner_display_name": winner.display_name,
                    "scores_snapshot": [
                        {
                            "player_id": r["player_id"],
                            "display_name": r["display_name"],
                            "score": r["score"],
                        }
                        for r in rows
                    ],
                },
            )
        state["final_scores"] = enrich_final_scores_with_lifetime_lines(session, rows)
    else:
        # Casual scores stay 0; still show seat order as a friendly wrap-up.
        state["final_scores"] = [
            {**r, "lifetime_line": "Casual — no scoring"} for r in rows
        ]

    state["winner_player_id"] = winner_id
    state["ended_reason"] = reason
    state["reading_player_id"] = None
    state["skip_votes"] = []
    session.status = Status.ENDED
    session.ended_reason = reason
    commit_session(session, state)

    # Casual still unlocks community propose (completed_session flag).
    mark_blinktwice_completion_for_session_users(session.id)
    if not session.is_exhibition:
        evaluate_after_blinktwice_session_ended(session.id)


def _advance_once(
    session: BlinkTwiceSession,
    state: dict,
    players: list[BlinkTwicePlayer],
    active: list[BlinkTwicePlayer],
) -> bool:
    active_ids = {p.id for p in active}
    if session.status == Status.COMPOSE:
        if len(active_skip_votes(state, active_ids)) >= skip_votes_needed(len(active)):
            apply_skip_resolution(session, state, players)
            return True
        if all(player_state(state, p.id).get("submitted") for p in active):
            start_reading(session, state, active)
            return True
        return False

    if session.status == Status.READING:
        nxt = next_reader_id(state, active)
        if nxt is None:
            state["reading_player_id"] = None
            if session.is_exhibition:
                state["exhibition_reveal"] = False
                state["exhibition_continued"] = []
                advance_exhibition_after_reading(session, state, players)
                return True
            session.status = Status.RANKING
            return True
        if state.get("reading_player_id") != nxt:
            state["reading_player_id"] = nxt
            return True
        return False

    if session.status == Status.RANKING:
        if session.is_exhibition:
            # Casual has no ranking; recover by advancing.
            advance_exhibition_after_reading(session, state, players)
            return True
        if all(player_state(state, p.id).get("ranking") is not None for p in active):
            apply_rankings_and_advance(session, state, players)
            return True
        return False

    return False


def maybe_advance(session: BlinkTwiceSession, state: dict) -> bool:
    """Advance phases whose quorum is met. Waits while too few seats are active."""
    changed = False
    for _ in range(16):
        if session.status not in IN_GAME_STATUSES:
            break
        players = ordered_players(session)
        active = active_players(players, session.status)
        if table_blocked(session, active):
            break
        if not _advance_once(session, state, players, active):
            break
        changed = True
    return changed


def apply_close_stale_lobby(session: BlinkTwiceSession) -> None:
    state = dict(session.state or {})
    state["ended_reason"] = ENDED_STALE_LOBBY
    session.status = Status.ENDED
    session.ended_reason = ENDED_STALE_LOBBY
    commit_session(session, state)


def close_stale_open_lobby_sessions() -> int:
    from blinktwice.realtime import notify_blinktwice_session

    cutoff = timezone.now() - timedelta(hours=constants.STALE_OPEN_LOBBY_AGE_HOURS)
    stale_ids = list(
        BlinkTwiceSession.objects.filter(status=Status.LOBBY, created_at__lt=cutoff).values_list(
            "id", flat=True
        )
    )
    closed = 0
    for session_id in stale_ids:
        with transaction.atomic():
            session = BlinkTwiceSession.objects.select_for_update().get(id=session_id)
            if session.status != Status.LOBBY or session.created_at >= cutoff:
                continue
            apply_close_stale_lobby(session)
        notify_blinktwice_session(session.short_code, state_version=session.state_version)
        closed += 1
    return closed


def _tv_reading_board(session: BlinkTwiceSession, state: dict) -> dict | None:
    """Current reader's note for the TV. Phones do not receive this until they pass."""
    if session.status != Status.READING:
        return None
    rid = state.get("reading_player_id")
    if rid is None:
        return None
    ps = (state.get("players") or {}).get(str(int(rid))) or {}
    return {"player_id": int(rid), "board": list(ps.get("board") or [])}


def public_state(
    session: BlinkTwiceSession,
    players: list[BlinkTwicePlayer],
    *,
    for_tv: bool = False,
) -> dict:
    """Shared view: never exposes pools/trash; boards only once read aloud or during ranking.

    The TV view also receives the current reader's note so the room can follow along.
    Phones still hide that note until the reader has passed.
    """
    state = dict(session.state or {})
    status = session.status
    active = active_players(players, status)
    active_ids = {p.id for p in active}
    reveal_all = status in (Status.RANKING, Status.RESULTS)
    players_out: dict[str, dict] = {}
    for p in players:
        ps = (state.get("players") or {}).get(str(p.id)) or {}
        revealed = bool(ps.get("submitted")) and (
            reveal_all or (status == Status.READING and bool(ps.get("passed_reading")))
        )
        players_out[str(p.id)] = {
            "submitted": bool(ps.get("submitted")),
            "passed_reading": bool(ps.get("passed_reading")),
            "ranked": ps.get("ranking") is not None,
            "board": list(ps.get("board") or []) if revealed else None,
        }
    skip_votes = [int(v) for v in state.get("skip_votes") or []]
    return {
        "round": int(state.get("round") or session.current_round or 0),
        "round_count": session.round_count,
        "tiles_per_round": session.tiles_per_round,
        "prompt_id": state.get("prompt_id"),
        "prompt_text": state.get("prompt_text"),
        "proposed_by": state.get("prompt_proposed_by"),
        "skip_votes": skip_votes,
        "skip_vote_count": len(active_skip_votes(state, active_ids)),
        "skip_votes_needed": skip_votes_needed(len(active)),
        "active_player_ids": [p.id for p in active],
        "waiting_for_players": status in IN_GAME_STATUSES and table_blocked(session, active),
        "reading_player_id": state.get("reading_player_id"),
        "reading_board": _tv_reading_board(session, state) if for_tv else None,
        "rank_places": 0 if session.is_exhibition else required_rank_places(len(active)),
        "is_exhibition": bool(session.is_exhibition),
        "is_casual": bool(session.is_exhibition),
        "exhibition_reveal": False,
        "exhibition_continued": [],
        "players": players_out,
        "last_round": state.get("last_round"),
        "final_scores": state.get("final_scores") or [],
        "winner_player_id": state.get("winner_player_id"),
        "ended_reason": session.ended_reason or state.get("ended_reason") or "",
        "host_player_id": state.get("host_player_id"),
        "tv_hosted": bool(session.tv_hosted),
        "tv_connected": int(session.tv_connection_count or 0) > 0,
        "prompts_skipped": int(state.get("prompts_skipped") or 0),
        "results_revealed_at": state.get("results_revealed_at") if status == Status.RESULTS else None,
        "results_advance_not_before": (
            state.get("results_advance_not_before") if status == Status.RESULTS else None
        ),
        "final_reveal_at": state.get("final_reveal_at") if status == Status.ENDED else None,
        "server_now": timezone.now().isoformat(),
    }


def hand_view(
    session: BlinkTwiceSession, players: list[BlinkTwicePlayer], player: BlinkTwicePlayer
) -> dict:
    base = public_state(session, players)
    state = dict(session.state or {})
    ps = (state.get("players") or {}).get(str(player.id)) or {}
    status = session.status
    submitted = bool(ps.get("submitted"))
    active = active_players(players, status)
    candidates = rank_candidates(state, players, player.id)
    base["you"] = {
        "player_id": player.id,
        "pool": list(ps.get("pool") or []),
        "board": list(ps.get("board") or []),
        "trash": list(ps.get("trash") or []),
        "submitted": submitted,
        "passed_reading": bool(ps.get("passed_reading")),
        "ranking": ps.get("ranking"),
        "skip_voted": player.id in {int(v) for v in state.get("skip_votes") or []},
        "paused": effective_paused(player, status),
        "can_edit_board": status == Status.COMPOSE and not submitted,
        "can_trash": status == Status.COMPOSE and submitted,
        "rank_candidates": [] if session.is_exhibition else candidates,
        "rank_places": (
            0 if session.is_exhibition else required_rank_places(len(active), len(candidates))
        ),
    }
    return base
