"""Get Ranked! session reducer helpers. Callers hold a row lock on the session."""

from __future__ import annotations

from collections import Counter
from datetime import timedelta

from django.db import transaction
from django.db.models import F
from django.utils import timezone

from getranked import constants
from getranked.deal import draw_topics, replace_topic
from getranked.endgame import (
    collab_grade,
    collab_possible_points,
    compute_awards,
    compute_standings,
    mark_getranked_completion_for_session_users,
    record_game_result,
    roster_snapshot,
)
from getranked.models import GetRankedPlayer, GetRankedSession, GetRankedTopic

Status = GetRankedSession.Status
IN_GAME_STATUSES = frozenset((Status.RANKING, Status.REVEAL))

ENDED_COMPLETED = "completed"
ENDED_NO_MORE_TOPICS = "no_more_topics"
ENDED_STALE_LOBBY = "stale_lobby"

ROLE_SUBJECT = "subject"
ROLE_GUESSER = "guesser"


# ---------------------------------------------------------------------------
# Seats and presence
# ---------------------------------------------------------------------------


def ordered_players(session: GetRankedSession) -> list[GetRankedPlayer]:
    return list(GetRankedPlayer.objects.filter(session_id=session.id).order_by("seat_order", "id"))


def effective_paused(player: GetRankedPlayer, status: str) -> bool:
    """In-game only: creator pause or no open play WebSocket. The lobby never pauses seats."""
    if status not in IN_GAME_STATUSES:
        return False
    return bool(player.host_paused) or int(player.connection_count or 0) == 0


def active_players(players: list[GetRankedPlayer], status: str) -> list[GetRankedPlayer]:
    return [p for p in players if not effective_paused(p, status)]


def session_mode(session: GetRankedSession, state: dict | None = None) -> str:
    blob = state if state is not None else session.state
    return str((blob or {}).get("mode") or session.mode or constants.DEFAULT_MODE)


def is_collaborative(session: GetRankedSession, state: dict | None = None) -> bool:
    return session_mode(session, state) == constants.MODE_COLLABORATIVE


def table_blocked(active: list[GetRankedPlayer], mode: str) -> bool:
    return len(active) < constants.min_active_for_mode(mode)


def active_guesser_ids(state: dict, players: list[GetRankedPlayer], status: str) -> list[int]:
    """Live seats that are not this round's Subject, in seat order."""
    subject = state.get("subject_player_id")
    return [p.id for p in players if p.id != subject and not effective_paused(p, status)]


def incoming_subject_id(
    players: list[GetRankedPlayer], current_id: int | None, status: str
) -> int | None:
    """Next live seat after `current_id` in seat order (wrapping). Falls back to ignoring presence."""
    if not players:
        return None
    ids = [p.id for p in players]
    start = ids.index(current_id) if current_id in ids else -1
    rotation = [players[(start + step) % len(players)] for step in range(1, len(players) + 1)]
    for p in rotation:
        if not effective_paused(p, status):
            return p.id
    for p in rotation:
        if not p.host_paused:
            return p.id
    return None


def choose_ranker_id(
    players: list[GetRankedPlayer], subject_id: int | None, status: str
) -> int | None:
    """Next available seat after the Subject, wrapping around. Falls back to the next seat."""
    if len(players) < 2 or subject_id is None:
        return None
    ranker_id = incoming_subject_id(players, subject_id, status)
    if ranker_id is not None and ranker_id != subject_id:
        return ranker_id
    ids = [p.id for p in players]
    start = ids.index(subject_id) if subject_id in ids else -1
    return ids[(start + 1) % len(ids)]


def ranker_id_for(state: dict, players: list[GetRankedPlayer]) -> int | None:
    """This round's Ranker. Rounds dealt before the role existed use the next seat."""
    stored = state.get("ranker_player_id")
    if stored is not None:
        return int(stored)
    subject_id = state.get("subject_player_id")
    ids = [p.id for p in players]
    if len(ids) < 2 or subject_id not in ids:
        return None
    return ids[(ids.index(subject_id) + 1) % len(ids)]


def ranker_is_away(state: dict, players: list[GetRankedPlayer], status: str) -> bool:
    ranker_id = ranker_id_for(state, players)
    ranker = next((p for p in players if p.id == ranker_id), None)
    return ranker is None or effective_paused(ranker, status)


def designated_next_actor_id(
    state: dict, players: list[GetRankedPlayer], status: str, round_count: int
) -> int | None:
    """Who may press Next Round / Finish: the incoming Subject, or the Subject who just finished."""
    current = state.get("subject_player_id")
    if int(state.get("round") or 0) >= int(round_count):
        by_id = {p.id: p for p in players}
        finisher = by_id.get(current)
        if finisher is not None and not effective_paused(finisher, status):
            return finisher.id
        live = active_players(players, status)
        return live[0].id if live else current
    return incoming_subject_id(players, current, status)


# ---------------------------------------------------------------------------
# Scoring
# ---------------------------------------------------------------------------


def count_matches(guess: list[int], subject: list[int]) -> int:
    """Exact-position matches between two best→worst lists."""
    return sum(1 for a, b in zip(guess, subject) if a == b)


def rank_distance(guess: list[int], subject: list[int]) -> int:
    """Sum over cards of how many positions the guess was off."""
    pos = {tid: i for i, tid in enumerate(subject)}
    return sum(abs(i - pos[tid]) for i, tid in enumerate(guess) if tid in pos)


def sequential_runs(guess: list[int], subject: list[int]) -> list[tuple[int, int]]:
    """Maximal runs of 2+ cards that are next to each other in the guess and next to each
    other, in the same order, in the Subject's ranking. Returns inclusive (start, end) indexes."""
    subject_next = {subject[i]: subject[i + 1] for i in range(len(subject) - 1)}
    runs: list[tuple[int, int]] = []
    start = 0
    for i in range(len(guess)):
        linked = i < len(guess) - 1 and subject_next.get(guess[i]) == guess[i + 1]
        if linked:
            continue
        if i - start + 1 >= 2:
            runs.append((start, i))
        start = i + 1
    return runs


def run_lengths(guess: list[int], subject: list[int]) -> list[int]:
    return [end - start + 1 for start, end in sequential_runs(guess, subject)]


def score_guess(guess: list[int], subject: list[int]) -> dict:
    matches = count_matches(guess, subject)
    misses = len(subject) - matches
    lengths = run_lengths(guess, subject)
    run_points = sum(lengths)
    earned = matches * constants.MATCH_POINTS + run_points
    return {
        "matches": matches,
        "misses": misses,
        "run_lengths": lengths,
        "run_points": run_points,
        "earned": earned,
        "distance": rank_distance(guess, subject),
        "delta": earned,
        "nailed_it": bool(subject) and matches == len(subject) and len(guess) == len(subject),
    }


def subject_ranks_first(session: GetRankedSession, state: dict | None = None) -> bool:
    """Collaborative and competitive tables: guessers wait until the Subject locks in."""
    return session_mode(session, state) != constants.MODE_HEAD_TO_HEAD


def subject_has_submitted(state: dict) -> bool:
    subject_id = state.get("subject_player_id")
    return subject_id is not None and int(subject_id) in submitted_ids(state)


def guessers_waiting_for_subject(session: GetRankedSession, state: dict) -> bool:
    return (
        session.status == Status.RANKING
        and subject_ranks_first(session, state)
        and not subject_has_submitted(state)
    )


# ---------------------------------------------------------------------------
# State accessors
# ---------------------------------------------------------------------------


def card_ids(state: dict) -> list[int]:
    return [int(c["topic_id"]) for c in state.get("cards") or []]


def rankings(state: dict) -> dict[str, list[int]]:
    return state.get("rankings") or {}


def submitted_ids(state: dict) -> set[int]:
    return {int(pid) for pid in rankings(state)}


def ranker_confirmed(state: dict) -> bool:
    return bool(state.get("ranker_confirmed"))


def validate_ranking(state: dict, raw) -> list[int]:
    """A ranking must order exactly this round's cards, best first."""
    if not isinstance(raw, (list, tuple)):
        raise ValueError("ranking must be a list of topic ids.")
    try:
        ranking = [int(v) for v in raw]
    except (TypeError, ValueError) as exc:
        raise ValueError("ranking must be a list of topic ids.") from exc
    if len(ranking) != len(set(ranking)) or sorted(ranking) != sorted(card_ids(state)):
        raise ValueError("Rank every card on the table exactly once.")
    return ranking


def commit_session(session: GetRankedSession, state: dict) -> None:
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
            "mode",
            "rounds_per_player",
            "updated_at",
        ]
    )
    session.refresh_from_db()


# ---------------------------------------------------------------------------
# Round lifecycle
# ---------------------------------------------------------------------------


def _now_iso() -> str:
    return timezone.now().isoformat()


def _reset_round_fields(state: dict) -> None:
    state["cards"] = []
    state["skip_used"] = False
    state["skipped_topic"] = None
    state["rankings"] = {}
    state["shared_ranking"] = []
    state["ranker_player_id"] = None
    state["ranker_confirmed"] = False
    state.pop("shared_confirmed", None)
    state["downvotes"] = {}
    state["round_started_at"] = None
    state["guessing_opened_at"] = None
    state["lock_in_at"] = {}
    state["ranker_confirmed_at"] = None


def stamp_ranking_lock(session: GetRankedSession, state: dict, actor_id: int) -> None:
    """Record this seat's latest lock-in, and open guessing when the Subject locks first."""
    now = _now_iso()
    state.setdefault("lock_in_at", {})[str(actor_id)] = now
    if (
        subject_ranks_first(session, state)
        and actor_id == state.get("subject_player_id")
        and not state.get("guessing_opened_at")
    ):
        state["guessing_opened_at"] = now


def stamp_ranker_confirm(state: dict) -> None:
    state["ranker_confirmed_at"] = _now_iso()


def start_game(
    session: GetRankedSession,
    players: list[GetRankedPlayer],
    *,
    mode: str | None = None,
    rounds_per_player: int | None = None,
) -> bool:
    """Fix mode and round count from the seated table and deal round 1. False if the deck ran dry."""
    prev = dict(session.state or {})
    table_size = len([p for p in players if not p.host_paused])
    session.mode = constants.mode_for_table(table_size, mode or session.mode)
    session.rounds_per_player = constants.rounds_per_player_for_table(
        table_size, rounds_per_player or session.rounds_per_player
    )
    session.round_count = int(
        constants.round_count_for_table(table_size, session.rounds_per_player) or 0
    )
    GetRankedPlayer.objects.filter(session_id=session.id).update(score=0)
    state: dict = {
        "host_player_id": prev.get("host_player_id"),
        "tv_hosted": bool(prev.get("tv_hosted") or session.tv_hosted),
        "mode": session.mode,
        "round": 0,
        "round_count": session.round_count,
        "rounds_per_player": session.rounds_per_player,
        "subject_player_id": None,
        "group_points": 0,
        "round_results": [],
        "final": None,
        "ended_reason": "",
    }
    _reset_round_fields(state)
    ok = begin_round(session, state, players)
    session.state = state
    return ok


def begin_round(session: GetRankedSession, state: dict, players: list[GetRankedPlayer]) -> bool:
    """Deal 5 cards, rotate the Subject, and open ranking. Ends the game if the deck ran dry."""
    topics = draw_topics(session, constants.CARDS_PER_ROUND)
    if not topics:
        end_session(session, state, reason=ENDED_NO_MORE_TOPICS)
        return False
    round_no = int(state.get("round") or 0) + 1
    session.status = Status.RANKING
    session.current_round = round_no
    _reset_round_fields(state)
    state["round"] = round_no
    state["cards"] = [{"topic_id": t.id, "text": t.text} for t in topics]
    state["shared_ranking"] = card_ids(state)
    state["subject_player_id"] = incoming_subject_id(
        players, state.get("subject_player_id"), session.status
    )
    if is_collaborative(session, state):
        state["ranker_player_id"] = choose_ranker_id(
            players, state["subject_player_id"], session.status
        )
    started = _now_iso()
    state["round_started_at"] = started
    state["lock_in_at"] = {}
    state["ranker_confirmed_at"] = None
    state["guessing_opened_at"] = None if subject_ranks_first(session, state) else started
    return True


def apply_skip_card(session: GetRankedSession, state: dict, topic_id: int) -> bool:
    """Swap one card for a fresh one; resets every ranking and confirm. False if the pool is empty."""
    old = next((c for c in state.get("cards") or [] if int(c["topic_id"]) == topic_id), None)
    if old is None:
        return False
    new = replace_topic(session, topic_id)
    if new is None:
        return False
    state["cards"] = [
        {"topic_id": new.id, "text": new.text} if int(c["topic_id"]) == topic_id else c
        for c in state.get("cards") or []
    ]
    state["skip_used"] = True
    state["skipped_topic"] = {"topic_id": int(old["topic_id"]), "text": old["text"]}
    state["rankings"] = {}
    state["shared_ranking"] = card_ids(state)
    state["ranker_confirmed"] = False
    state["lock_in_at"] = {}
    state["ranker_confirmed_at"] = None
    if subject_ranks_first(session, state):
        state["guessing_opened_at"] = None
    return True


def _bump_topic_accuracy(per_card: dict[int, tuple[int, int]]) -> None:
    for tid, (matches, misses) in per_card.items():
        if not matches and not misses:
            continue
        GetRankedTopic.objects.filter(id=tid).update(
            match_count=F("match_count") + matches,
            miss_count=F("miss_count") + misses,
            points_total=F("points_total") + matches * constants.MATCH_POINTS,
        )


def _per_card_tally(guesses: list[list[int]], subject: list[int]) -> dict[int, tuple[int, int]]:
    pos = {tid: i for i, tid in enumerate(subject)}
    hits: Counter = Counter()
    misses: Counter = Counter()
    for guess in guesses:
        for i, tid in enumerate(guess):
            if pos.get(tid) == i:
                hits[tid] += 1
            else:
                misses[tid] += 1
    return {tid: (hits[tid], misses[tid]) for tid in subject}


def resolve_round(session: GetRankedSession, state: dict, players: list[GetRankedPlayer]) -> None:
    """Score the round against the Subject's ranking and publish the reveal in `round_results`."""
    mode = session_mode(session, state)
    subject_id = state.get("subject_player_id")
    subject_ranking = list(rankings(state).get(str(subject_id)) or [])
    entry: dict = {
        "round": int(state.get("round") or 0),
        "mode": mode,
        "subject_player_id": subject_id,
        "cards": list(state.get("cards") or []),
        "skipped_topic": state.get("skipped_topic"),
        "subject_ranking": subject_ranking,
    }

    if mode == constants.MODE_COLLABORATIVE:
        shared = list(state.get("shared_ranking") or [])
        scored = score_guess(shared, subject_ranking)
        state["group_points"] = int(state.get("group_points") or 0) + scored["earned"]
        possible = collab_possible_points(state.get("round_results") or []) + (
            constants.MAX_ROUND_POINTS
        )
        entry.update(
            {
                "shared_ranking": shared,
                "matches": scored["matches"],
                "misses": scored["misses"],
                "run_lengths": scored["run_lengths"],
                "run_points": scored["run_points"],
                "earned": scored["earned"],
                "nailed_it": scored["nailed_it"],
                "distance": scored["distance"],
                "group_delta": scored["earned"],
                "possible": constants.MAX_ROUND_POINTS,
                "group_points": state["group_points"],
                "possible_points": possible,
                "grade": collab_grade(state["group_points"], possible),
                "ranker_player_id": ranker_id_for(state, players),
            }
        )

        _bump_topic_accuracy(_per_card_tally([shared], subject_ranking))
    else:
        guesses: list[dict] = []
        for p in players:
            guess = rankings(state).get(str(p.id))
            if p.id == subject_id or guess is None:
                continue
            scored = score_guess(list(guess), subject_ranking)
            GetRankedPlayer.objects.filter(id=p.id).update(score=F("score") + scored["delta"])
            guesses.append({"player_id": p.id, "ranking": list(guess), **scored})
        entry["guesses"] = guesses
        _bump_topic_accuracy(_per_card_tally([g["ranking"] for g in guesses], subject_ranking))

    entry["timing"] = {
        "round_started_at": state.get("round_started_at"),
        "guessing_opened_at": state.get("guessing_opened_at"),
        "lock_in_at": dict(state.get("lock_in_at") or {}),
        "ranker_confirmed_at": state.get("ranker_confirmed_at"),
    }
    state.setdefault("round_results", []).append(entry)
    session.status = Status.REVEAL


def next_round_or_finish(
    session: GetRankedSession, state: dict, players: list[GetRankedPlayer]
) -> None:
    if int(state.get("round") or 0) >= int(session.round_count):
        end_session(session, state, reason=ENDED_COMPLETED)
    else:
        begin_round(session, state, players)


def end_session(session: GetRankedSession, state: dict, *, reason: str) -> None:
    """Record the result and lifetime stats (completed games only), then achievements."""
    from achievements.services import evaluate_after_getranked_session_ended

    if session.status == Status.ENDED:
        return
    players = ordered_players(session)
    mode = session_mode(session, state)
    completed = reason == ENDED_COMPLETED
    round_results = state.get("round_results") or []
    if completed:
        record_game_result(session, players, state)
    collab = mode == constants.MODE_COLLABORATIVE
    group = int(state.get("group_points") or 0)
    possible = collab_possible_points(round_results)
    state["final"] = {
        "mode": mode,
        "rounds": int(session.round_count) if completed else len(round_results),
        "recorded": completed,
        "group_points": group if collab else None,
        "possible_points": possible if collab else None,
        "grade": collab_grade(group, possible) if collab else None,
        "standings": [] if collab else compute_standings(players, round_results),
        "roster": roster_snapshot(players),
        "awards": compute_awards(players, round_results, mode) if completed else None,
    }
    state["ended_reason"] = reason
    session.status = Status.ENDED
    session.ended_reason = reason
    commit_session(session, state)

    if completed:
        mark_getranked_completion_for_session_users(session.id)
        evaluate_after_getranked_session_ended(session.id)


# ---------------------------------------------------------------------------
# Auto-advance
# ---------------------------------------------------------------------------


def _advance_once(session: GetRankedSession, state: dict, players: list[GetRankedPlayer]) -> bool:
    if session.status != Status.RANKING:
        return False
    submitted = submitted_ids(state)
    if state.get("subject_player_id") not in submitted:
        return False
    guessers = active_guesser_ids(state, players, session.status)
    if not guessers:
        return False
    if is_collaborative(session, state):
        if not ranker_confirmed(state):
            return False
    elif not all(pid in submitted for pid in guessers):
        return False
    resolve_round(session, state, players)
    return True


def maybe_advance(session: GetRankedSession, state: dict) -> bool:
    """Advance phases whose quorum is met. Waits while too few seats are active for this mode."""
    changed = False
    mode = session_mode(session, state)
    for _ in range(4):
        if session.status not in IN_GAME_STATUSES:
            break
        players = ordered_players(session)
        if table_blocked(active_players(players, session.status), mode):
            break
        if not _advance_once(session, state, players):
            break
        changed = True
    return changed


def apply_close_stale_lobby(session: GetRankedSession) -> None:
    state = dict(session.state or {})
    state["ended_reason"] = ENDED_STALE_LOBBY
    session.status = Status.ENDED
    session.ended_reason = ENDED_STALE_LOBBY
    commit_session(session, state)


def close_stale_open_lobby_sessions() -> int:
    from getranked.realtime import notify_getranked_session

    cutoff = timezone.now() - timedelta(hours=constants.STALE_OPEN_LOBBY_AGE_HOURS)
    stale_ids = list(
        GetRankedSession.objects.filter(status=Status.LOBBY, created_at__lt=cutoff).values_list(
            "id", flat=True
        )
    )
    closed = 0
    for session_id in stale_ids:
        with transaction.atomic():
            session = GetRankedSession.objects.select_for_update().get(id=session_id)
            if session.status != Status.LOBBY or session.created_at >= cutoff:
                continue
            apply_close_stale_lobby(session)
        notify_getranked_session(session.short_code, state_version=session.state_version)
        closed += 1
    return closed


# ---------------------------------------------------------------------------
# Views of state
# ---------------------------------------------------------------------------


def _last_round(state: dict) -> dict | None:
    results = state.get("round_results") or []
    return results[-1] if results else None


def _history_row(rr: dict) -> dict:
    row = {
        "round": rr["round"],
        "subject_player_id": rr.get("subject_player_id"),
        "mode": rr.get("mode"),
    }
    if rr.get("mode") == constants.MODE_COLLABORATIVE:
        row["matches"] = rr.get("matches", 0)
        row["group_delta"] = rr.get("group_delta", 0)
        row["grade"] = rr.get("grade")
    else:
        row["deltas"] = {str(g["player_id"]): g["delta"] for g in rr.get("guesses") or []}
    return row


def public_state(session: GetRankedSession, players: list[GetRankedPlayer]) -> dict:
    """Shared view. Never exposes private rankings or the collaborative shared ranking for the
    round in progress; past rounds are revealed through `last_round` once scored."""
    state = dict(session.state or {})
    status = session.status
    in_game = status in IN_GAME_STATUSES
    active = active_players(players, status)
    round_count = int(session.round_count or 0)
    subject_id = state.get("subject_player_id") if status != Status.LOBBY else None

    if status == Status.LOBBY:
        seated = len([p for p in players if not p.host_paused])
        mode = constants.mode_for_table(seated, session.mode)
        rounds_per_player = constants.rounds_per_player_for_table(seated, session.rounds_per_player)
        projected_round_count = constants.round_count_for_table(seated, rounds_per_player)
    else:
        mode = session_mode(session, state)
        rounds_per_player = int(state.get("rounds_per_player") or session.rounds_per_player)
        projected_round_count = None
    collab = mode == constants.MODE_COLLABORATIVE

    guesser_ids = set(active_guesser_ids(state, players, status)) if in_game else set()
    submitted = submitted_ids(state) if status == Status.RANKING else set()
    ranker_id = ranker_id_for(state, players) if collab and in_game else None
    possible = collab_possible_points(state.get("round_results") or [])
    group = int(state.get("group_points") or 0)

    players_out: dict[str, dict] = {}
    for p in players:
        is_subject = in_game and p.id == subject_id
        players_out[str(p.id)] = {
            "role": (ROLE_SUBJECT if is_subject else ROLE_GUESSER) if in_game else None,
            "submitted": p.id in submitted,
            "score": int(p.score or 0),
        }

    is_final = in_game and int(state.get("round") or 0) >= round_count > 0
    next_actor = (
        designated_next_actor_id(state, players, status, round_count)
        if status == Status.REVEAL
        else None
    )
    return {
        "mode": mode,
        "rounds_per_player": rounds_per_player,
        "round": int(state.get("round") or session.current_round or 0),
        "round_count": round_count,
        "projected_round_count": projected_round_count,
        "cards_per_round": constants.CARDS_PER_ROUND,
        "subject_player_id": subject_id,
        "ranker_player_id": ranker_id,
        "ranker_away": bool(
            ranker_id is not None
            and status == Status.RANKING
            and ranker_is_away(state, players, status)
        ),
        "incoming_subject_player_id": (
            incoming_subject_id(players, subject_id, status)
            if status == Status.REVEAL and not is_final
            else None
        ),
        "next_actor_player_id": next_actor,
        "is_final_round": bool(is_final),
        "cards": (
            list(state.get("cards") or [])
            if in_game and not guessers_waiting_for_subject(session, state)
            else []
        ),
        "skip_used": bool(state.get("skip_used")) if in_game else False,
        "skipped_topic": state.get("skipped_topic") if in_game else None,
        "waiting_for_subject": guessers_waiting_for_subject(session, state),
        "guesser_ids": sorted(guesser_ids),
        "submitted_player_ids": sorted(submitted),
        "group_points": group if collab else None,
        "possible_points": possible if collab else None,
        "grade": collab_grade(group, possible) if collab else None,
        "active_player_ids": [p.id for p in active],
        "waiting_for_players": in_game and table_blocked(active, mode),
        "min_active_players": constants.min_active_for_mode(mode),
        "players": players_out,
        "last_round": _last_round(state) if status in (Status.REVEAL, Status.ENDED) else None,
        "history": [_history_row(rr) for rr in state.get("round_results") or []],
        "final": state.get("final"),
        "ended_reason": session.ended_reason or state.get("ended_reason") or "",
        "host_player_id": state.get("host_player_id"),
        "tv_hosted": bool(session.tv_hosted or state.get("tv_hosted")),
        "tv_connected": int(session.tv_connection_count or 0) > 0,
        "round_started_at": state.get("round_started_at") if status == Status.RANKING else None,
        "ranker_confirmed": bool(collab and status == Status.RANKING and ranker_confirmed(state)),
    }


def hand_view(
    session: GetRankedSession, players: list[GetRankedPlayer], player: GetRankedPlayer
) -> dict:
    """Public state plus this seat's private view (own ranking; shared ranking for collab guessers)."""
    base = public_state(session, players)
    state = dict(session.state or {})
    status = session.status
    in_game = status in IN_GAME_STATUSES
    ranking_open = status == Status.RANKING
    collab = base["mode"] == constants.MODE_COLLABORATIVE
    is_subject = in_game and player.id == state.get("subject_player_id")
    is_guesser = in_game and not is_subject
    has_submitted = ranking_open and player.id in submitted_ids(state)
    is_ranker = collab and is_guesser and player.id == base["ranker_player_id"]
    waiting_for_subject = guessers_waiting_for_subject(session, state)
    guesser_blocked = waiting_for_subject and is_guesser
    subject_locked = (
        ranking_open
        and is_subject
        and subject_ranks_first(session, state)
        and has_submitted
    )
    if is_subject and waiting_for_subject:
        base["cards"] = list(state.get("cards") or [])
    if guesser_blocked:
        base["cards"] = []

    guesser_can_rank = is_guesser and not collab and not guesser_blocked
    ranker_can_act = (
        ranking_open and is_ranker and not guesser_blocked and not ranker_confirmed(state)
    )

    you: dict = {
        "player_id": player.id,
        "role": (ROLE_SUBJECT if is_subject else ROLE_GUESSER) if in_game else None,
        "paused": effective_paused(player, status),
        "my_ranking": rankings(state).get(str(player.id)) if ranking_open else None,
        "has_submitted": has_submitted,
        "shared_ranking": (
            list(state.get("shared_ranking") or [])
            if collab and is_guesser and ranking_open and not guesser_blocked
            else None
        ),
        "is_ranker": is_ranker,
        "waiting_for_subject": guesser_blocked,
        "can_submit_ranking": bool(
            ranking_open and ((is_subject and not subject_locked) or guesser_can_rank)
        ),
        "can_edit_shared_ranking": bool(ranker_can_act),
        "can_confirm": bool(ranker_can_act),
        "can_assume_ranker": bool(
            ranking_open
            and collab
            and is_guesser
            and not is_ranker
            and base["ranker_away"]
            and not ranker_confirmed(state)
            and not effective_paused(player, status)
        ),
        "can_skip_card": bool(ranking_open and is_subject and not state.get("skip_used")),
        "my_downvoted_topic_ids": (
            list((state.get("downvotes") or {}).get(str(player.id)) or []) if in_game else []
        ),
        "can_downvote": bool(ranking_open and not guesser_blocked),
        "can_advance": bool(status == Status.REVEAL and base["next_actor_player_id"] == player.id),
        "advance_label": "Finish" if base["is_final_round"] else "Next Round",
    }
    base["you"] = you
    return base
