"""One's Enough session reducer helpers. Callers hold a row lock on the session."""

from __future__ import annotations

from collections import Counter
from datetime import timedelta

from django.db import transaction
from django.db.models import F
from django.utils import timezone

from onesenough import constants
from onesenough.deal import available_secret_word_count, draw_marquee, draw_secret_word
from onesenough.endgame import (
    bump_user_stats,
    mark_onesenough_completion_for_session_users,
    record_game_result,
    team_percent,
)
from onesenough.models import (
    OnesEnoughPlayer,
    OnesEnoughSecretWord,
    OnesEnoughSession,
)

Status = OnesEnoughSession.Status
IN_GAME_STATUSES = frozenset(
    (Status.CLUE_WRITING, Status.COMPARING, Status.GUESSING, Status.ROUND_RESULT)
)

ENDED_COMPLETED = "completed"
ENDED_NO_MORE_WORDS = "no_more_words"
ENDED_STALE_LOBBY = "stale_lobby"

GUESSED_OUTCOMES = (constants.OUTCOME_SUCCESS, constants.OUTCOME_FAIL)

ROLE_GUESSER = "guesser"
ROLE_CLUE_GIVER = "clue_giver"


# ---------------------------------------------------------------------------
# Seats and presence
# ---------------------------------------------------------------------------


def ordered_players(session: OnesEnoughSession) -> list[OnesEnoughPlayer]:
    return list(OnesEnoughPlayer.objects.filter(session_id=session.id).order_by("seat_order", "id"))


def effective_paused(player: OnesEnoughPlayer, status: str) -> bool:
    """In-game only: creator pause or no open play WebSocket. The lobby never pauses seats."""
    if status not in IN_GAME_STATUSES:
        return False
    return bool(player.host_paused) or int(player.connection_count or 0) == 0


def active_players(players: list[OnesEnoughPlayer], status: str) -> list[OnesEnoughPlayer]:
    return [p for p in players if not effective_paused(p, status)]


def session_is_exhibition(session: OnesEnoughSession, state: dict | None = None) -> bool:
    if session.is_exhibition:
        return True
    blob = state if state is not None else session.state
    return bool((blob or {}).get("exhibition"))


def table_blocked(
    active: list[OnesEnoughPlayer], *, exhibition: bool = False
) -> bool:
    return len(active) < constants.min_active_for_session(exhibition=exhibition)


def active_clue_giver_ids(
    state: dict, players: list[OnesEnoughPlayer], status: str
) -> list[int]:
    """Live seats that are not this round's guesser, in seat order."""
    guesser = state.get("guesser_player_id")
    return [
        p.id
        for p in players
        if p.id != guesser and not effective_paused(p, status)
    ]


def incoming_guesser_id(
    players: list[OnesEnoughPlayer], current_id: int | None, status: str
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


def designated_next_actor_id(
    state: dict, players: list[OnesEnoughPlayer], status: str, round_count: int
) -> int | None:
    """Who may press Next Round / Finish: the incoming guesser, or the guesser who just finished."""
    current = state.get("guesser_player_id")
    if int(state.get("round") or 0) >= int(round_count):
        by_id = {p.id: p for p in players}
        finisher = by_id.get(current)
        if finisher is not None and not effective_paused(finisher, status):
            return finisher.id
        live = active_players(players, status)
        return live[0].id if live else current
    return incoming_guesser_id(players, current, status)


# ---------------------------------------------------------------------------
# State accessors
# ---------------------------------------------------------------------------


def clues_required(state: dict) -> int:
    return int(state.get("clues_per_giver") or constants.CLUES_PER_GIVER_DEFAULT)


def clue_counts(state: dict) -> Counter:
    return Counter(int(c["player_id"]) for c in state.get("clues") or [])


def confirmed_ids(state: dict) -> set[int]:
    return {int(v) for v in state.get("cancel_confirmed") or []}


def vote_tally(state: dict, voter_ids: set[int]) -> dict[str, int]:
    """Yes/No counts from live clue givers only."""
    tally = {"yes": 0, "no": 0}
    for pid, vote in (state.get("guess_votes") or {}).items():
        if int(pid) in voter_ids and vote in tally:
            tally[vote] += 1
    return tally


def surviving_clues(state: dict) -> list[dict]:
    return [c for c in state.get("clues") or [] if not c.get("cancelled")]


def find_clue(state: dict, clue_id: int) -> dict | None:
    return next((c for c in state.get("clues") or [] if int(c["clue_id"]) == clue_id), None)


def commit_session(session: OnesEnoughSession, state: dict) -> None:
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
            "is_exhibition",
            "updated_at",
        ]
    )
    session.refresh_from_db()


# ---------------------------------------------------------------------------
# Round lifecycle
# ---------------------------------------------------------------------------


def _reset_round_fields(state: dict) -> None:
    state["clues"] = []
    state["clue_seq"] = 0
    state["cancel_confirmed"] = []
    state["guess_votes"] = {}
    state["skip_requested"] = False
    state["word_skip_votes"] = []
    state["word_skip_used"] = False
    state["round_outcome"] = None
    state["round_delta"] = None


def start_game(session: OnesEnoughSession, players: list[OnesEnoughPlayer]) -> bool:
    """Fix round count from the seated table and deal round 1. Returns False if the deck ran dry."""
    prev = dict(session.state or {})
    seated = [p for p in players if not p.host_paused]
    table_size = len(seated)
    exhibition = constants.is_exhibition_table(table_size)
    session.round_count = int(constants.round_count_for_players(table_size) or 0)
    session.is_exhibition = exhibition
    state: dict = {
        "host_player_id": prev.get("host_player_id"),
        "tv_hosted": bool(prev.get("tv_hosted") or session.tv_hosted),
        "round": 0,
        "round_count": session.round_count,
        "guesses_per_player": constants.guesses_per_player(table_size),
        "clues_per_giver": constants.clues_per_giver(table_size),
        "exhibition": exhibition,
        "guesser_player_id": None,
        "secret_word_id": None,
        "secret_word_text": "",
        "marquee_text": "",
        "team_points": 0,
        "round_results": [],
        "final": None,
        "ended_reason": "",
    }
    _reset_round_fields(state)
    ok = begin_round(session, state, players)
    session.state = state
    return ok


def begin_round(session: OnesEnoughSession, state: dict, players: list[OnesEnoughPlayer]) -> bool:
    """Deal a word + marquee, rotate the guesser, and open clue writing. Ends the game if no word is left."""
    word = draw_secret_word(session)
    if word is None:
        end_session(session, state, reason=ENDED_NO_MORE_WORDS)
        return False
    marquee = draw_marquee(session)
    round_no = int(state.get("round") or 0) + 1
    session.status = Status.CLUE_WRITING
    session.current_round = round_no
    _reset_round_fields(state)
    state["round"] = round_no
    state["secret_word_id"] = word.id
    state["secret_word_text"] = word.text
    state["marquee_text"] = marquee.text if marquee else ""
    state["guesser_player_id"] = incoming_guesser_id(
        players, state.get("guesser_player_id"), session.status
    )
    return True


def word_skip_threshold(session: OnesEnoughSession, state: dict) -> int:
    """2-player exhibition: the lone clue giver skips alone. Larger tables need 2 votes."""
    return 1 if session_is_exhibition(session, state) else 2


def word_skip_voter_ids(state: dict, players: list[OnesEnoughPlayer], status: str) -> list[int]:
    live = set(active_clue_giver_ids(state, players, status))
    return [int(pid) for pid in state.get("word_skip_votes") or [] if int(pid) in live]


def replace_secret_word(
    session: OnesEnoughSession, state: dict, players: list[OnesEnoughPlayer]
) -> bool:
    """Deal a new secret word for the same guesser and round, clearing clues written so far.

    Returns False and leaves the current word in place when no unused word remains.
    """
    word = draw_secret_word(session)
    if word is None:
        return False
    state["secret_word_id"] = word.id
    state["secret_word_text"] = word.text
    state["clues"] = []
    state["cancel_confirmed"] = []
    state["guess_votes"] = {}
    state["skip_requested"] = False
    state["word_skip_votes"] = []
    if session_is_exhibition(session, state):
        state["word_skip_used"] = True
    marquee = draw_marquee(session)
    if marquee is not None:
        state["marquee_text"] = marquee.text
    session.status = Status.CLUE_WRITING
    return True


def start_comparing(session: OnesEnoughSession, state: dict) -> None:
    """All clues are in: exact duplicates (case-insensitive) are pre-cancelled but stay visible."""
    clues = state.get("clues") or []
    seen = Counter(c["text"].casefold() for c in clues)
    for c in clues:
        is_dup = seen[c["text"].casefold()] > 1
        c["auto_duplicate"] = is_dup
        c["cancelled"] = is_dup
    state["cancel_confirmed"] = []
    session.status = Status.COMPARING


def enter_guessing(session: OnesEnoughSession, state: dict) -> None:
    state["guess_votes"] = {}
    state["skip_requested"] = False
    session.status = Status.GUESSING


def skip_comparing_to_guessing(session: OnesEnoughSession, state: dict) -> None:
    """Exhibition: every submitted clue is shown; no cancel stage."""
    clues = state.get("clues") or []
    for c in clues:
        c["cancelled"] = False
        c["auto_duplicate"] = False
    if state.get("secret_word_id"):
        OnesEnoughSecretWord.objects.filter(id=state["secret_word_id"]).update(
            clues_shown_sum=F("clues_shown_sum") + len(clues),
        )
    enter_guessing(session, state)


def lock_comparing(
    session: OnesEnoughSession, state: dict, players: list[OnesEnoughPlayer]
) -> None:
    """Everyone confirmed: tally cancellations, then guess if any clue survives, else score 0."""
    clues = state.get("clues") or []
    cancelled = [c for c in clues if c.get("cancelled")]
    if state.get("secret_word_id"):
        OnesEnoughSecretWord.objects.filter(id=state["secret_word_id"]).update(
            clues_shown_sum=F("clues_shown_sum") + len(clues),
            clues_cancelled_sum=F("clues_cancelled_sum") + len(cancelled),
        )
    if not state.get("exhibition"):
        user_by_player = {p.id: p.user_id for p in players}
        for author_id, n in Counter(int(c["player_id"]) for c in cancelled).items():
            bump_user_stats(user_by_player.get(author_id), clues_eliminated=n)

    if surviving_clues(state):
        enter_guessing(session, state)
    else:
        resolve_round(session, state, players, constants.OUTCOME_ALL_CANCELLED)


def resolve_round(
    session: OnesEnoughSession,
    state: dict,
    players: list[OnesEnoughPlayer],
    outcome: str,
) -> None:
    """Score the round, update word/user counters, and publish the reveal in `round_results`."""
    delta = constants.OUTCOME_POINTS[outcome]
    state["team_points"] = int(state.get("team_points") or 0) + delta
    state["round_outcome"] = outcome
    state["round_delta"] = delta

    if state.get("secret_word_id"):
        counters: dict = {"resolved_count": F("resolved_count") + 1}
        if outcome == constants.OUTCOME_SUCCESS:
            counters["success_count"] = F("success_count") + 1
        if outcome in GUESSED_OUTCOMES:
            counters["times_guessed"] = F("times_guessed") + 1
        if outcome == constants.OUTCOME_SKIP:
            counters["times_skipped"] = F("times_skipped") + 1
        OnesEnoughSecretWord.objects.filter(id=state["secret_word_id"]).update(**counters)

    guesser_id = state.get("guesser_player_id")
    if not state.get("exhibition"):
        user_by_player = {p.id: p.user_id for p in players}
        guesser_user = user_by_player.get(guesser_id)
        if outcome == constants.OUTCOME_SUCCESS:
            bump_user_stats(guesser_user, guesses_correct=1)
            for author_id in {int(c["player_id"]) for c in surviving_clues(state)}:
                bump_user_stats(user_by_player.get(author_id), clue_led_successes=1)
        elif outcome == constants.OUTCOME_FAIL:
            bump_user_stats(guesser_user, guesses_incorrect=1)
        elif outcome == constants.OUTCOME_SKIP:
            bump_user_stats(guesser_user, guesses_skipped=1)

    voters = set(active_clue_giver_ids(state, players, Status.GUESSING))
    state.setdefault("round_results", []).append(
        {
            "round": int(state.get("round") or 0),
            "guesser_player_id": guesser_id,
            "secret_word": state.get("secret_word_text") or "",
            "outcome": outcome,
            "delta": delta,
            "team_points": state["team_points"],
            "votes": vote_tally(state, voters) if outcome in GUESSED_OUTCOMES else None,
            "clues": [
                {
                    "clue_id": int(c["clue_id"]),
                    "player_id": int(c["player_id"]),
                    "text": c["text"],
                    "cancelled": bool(c.get("cancelled")),
                    "auto_duplicate": bool(c.get("auto_duplicate")),
                }
                for c in state.get("clues") or []
            ],
        }
    )
    session.status = Status.ROUND_RESULT


def next_round_or_finish(
    session: OnesEnoughSession, state: dict, players: list[OnesEnoughPlayer]
) -> None:
    if int(state.get("round") or 0) >= int(session.round_count):
        end_session(session, state, reason=ENDED_COMPLETED)
    else:
        begin_round(session, state, players)


def end_session(session: OnesEnoughSession, state: dict, *, reason: str) -> None:
    """Record the shared team result and lifetime stats (completed games only), then achievements."""
    from achievements.services import evaluate_after_onesenough_session_ended

    if session.status == Status.ENDED:
        return
    players = ordered_players(session)
    points = int(state.get("team_points") or 0)
    completed = reason == ENDED_COMPLETED
    exhibition = session_is_exhibition(session, state)
    rounds = int(session.round_count) if completed else len(state.get("round_results") or [])
    if completed:
        record_game_result(
            session, players, points=points, bump_lifetime=not exhibition
        )
    state["final"] = {
        "points": points,
        "rounds": rounds,
        "percent": team_percent(points, rounds),
        "perfect": completed and rounds > 0 and points == rounds,
        "recorded": completed,
        "roster": [
            {
                "player_id": p.id,
                "user_id": p.user_id,
                "display_name": p.display_name,
                "avatar_emoji": p.avatar_emoji,
            }
            for p in players
        ],
    }
    state["ended_reason"] = reason
    session.status = Status.ENDED
    session.ended_reason = reason
    commit_session(session, state)

    if completed:
        # Exhibition still unlocks propose; achievements ignore exhibition sessions.
        mark_onesenough_completion_for_session_users(session.id)
        if not session_is_exhibition(session, state):
            evaluate_after_onesenough_session_ended(session.id)


# ---------------------------------------------------------------------------
# Auto-advance
# ---------------------------------------------------------------------------


def _advance_once(
    session: OnesEnoughSession,
    state: dict,
    players: list[OnesEnoughPlayer],
    active: list[OnesEnoughPlayer],
) -> bool:
    givers = active_clue_giver_ids(state, players, session.status)

    if session.status == Status.CLUE_WRITING:
        need = clues_required(state)
        counts = clue_counts(state)
        if givers and all(counts[pid] >= need for pid in givers):
            if state.get("exhibition"):
                skip_comparing_to_guessing(session, state)
            else:
                start_comparing(session, state)
            return True
        return False

    if session.status == Status.COMPARING:
        confirmed = confirmed_ids(state)
        if givers and all(pid in confirmed for pid in givers):
            lock_comparing(session, state, players)
            return True
        return False

    if session.status == Status.GUESSING:
        threshold = constants.vote_lock_threshold(exhibition=bool(state.get("exhibition")))
        tally = vote_tally(state, set(givers))
        if tally["yes"] >= threshold:
            resolve_round(session, state, players, constants.OUTCOME_SUCCESS)
            return True
        if tally["no"] >= threshold:
            resolve_round(session, state, players, constants.OUTCOME_FAIL)
            return True
        if state.get("skip_requested"):
            resolve_round(session, state, players, constants.OUTCOME_SKIP)
            return True
        return False

    return False


def maybe_advance(session: OnesEnoughSession, state: dict) -> bool:
    """Advance phases whose quorum is met. Waits while too few seats are active for this mode."""
    changed = False
    exhibition = session_is_exhibition(session, state)
    for _ in range(16):
        if session.status not in IN_GAME_STATUSES:
            break
        players = ordered_players(session)
        active = active_players(players, session.status)
        if table_blocked(active, exhibition=exhibition):
            break
        if not _advance_once(session, state, players, active):
            break
        changed = True
    return changed


def apply_close_stale_lobby(session: OnesEnoughSession) -> None:
    state = dict(session.state or {})
    state["ended_reason"] = ENDED_STALE_LOBBY
    session.status = Status.ENDED
    session.ended_reason = ENDED_STALE_LOBBY
    commit_session(session, state)


def close_stale_open_lobby_sessions() -> int:
    from onesenough.realtime import notify_onesenough_session

    cutoff = timezone.now() - timedelta(hours=constants.STALE_OPEN_LOBBY_AGE_HOURS)
    stale_ids = list(
        OnesEnoughSession.objects.filter(status=Status.LOBBY, created_at__lt=cutoff).values_list(
            "id", flat=True
        )
    )
    closed = 0
    for session_id in stale_ids:
        with transaction.atomic():
            session = OnesEnoughSession.objects.select_for_update().get(id=session_id)
            if session.status != Status.LOBBY or session.created_at >= cutoff:
                continue
            apply_close_stale_lobby(session)
        notify_onesenough_session(session.short_code, state_version=session.state_version)
        closed += 1
    return closed


# ---------------------------------------------------------------------------
# Views of state
# ---------------------------------------------------------------------------


def _last_round(state: dict) -> dict | None:
    results = state.get("round_results") or []
    return results[-1] if results else None


def public_state(session: OnesEnoughSession, players: list[OnesEnoughPlayer]) -> dict:
    """Shared view. Never exposes the secret word for the round in progress.
    Surviving clue words are public only while the guesser is guessing.
    Past rounds are revealed through `last_round` / `history` once scored."""
    state = dict(session.state or {})
    status = session.status
    active = active_players(players, status)
    in_game = status in IN_GAME_STATUSES
    round_count = int(session.round_count or 0)
    guesser_id = state.get("guesser_player_id") if status != Status.LOBBY else None

    giver_ids = set(active_clue_giver_ids(state, players, status)) if in_game else set()
    counts = clue_counts(state)
    confirmed = confirmed_ids(state)
    votes = state.get("guess_votes") or {}
    tally = vote_tally(state, giver_ids) if status == Status.GUESSING else {"yes": 0, "no": 0}
    required = clues_required(state)

    players_out: dict[str, dict] = {}
    for p in players:
        is_guesser = in_game and p.id == guesser_id
        players_out[str(p.id)] = {
            "role": (ROLE_GUESSER if is_guesser else ROLE_CLUE_GIVER) if in_game else None,
            "clues_submitted": int(counts[p.id]),
            "clues_required": 0 if is_guesser or not in_game else required,
            "confirmed": p.id in confirmed,
            "voted": str(p.id) in votes,
        }

    seated_for_plan = len([p for p in players if not p.host_paused])
    is_final = in_game and int(state.get("round") or 0) >= round_count > 0
    next_actor = (
        designated_next_actor_id(state, players, status, round_count)
        if status == Status.ROUND_RESULT
        else None
    )
    history = [
        {
            "round": r["round"],
            "guesser_player_id": r["guesser_player_id"],
            "secret_word": r["secret_word"],
            "outcome": r["outcome"],
            "delta": r["delta"],
        }
        for r in state.get("round_results") or []
    ]
    return {
        "round": int(state.get("round") or session.current_round or 0),
        "round_count": round_count,
        "projected_round_count": constants.round_count_for_players(seated_for_plan)
        if status == Status.LOBBY
        else None,
        "guesses_per_player": state.get("guesses_per_player")
        if round_count
        else constants.guesses_per_player(seated_for_plan),
        "clues_per_giver": required if round_count else constants.clues_per_giver(seated_for_plan),
        "team_points": int(state.get("team_points") or 0),
        "guesser_player_id": guesser_id,
        "incoming_guesser_player_id": (
            incoming_guesser_id(players, guesser_id, status)
            if status == Status.ROUND_RESULT and not is_final
            else None
        ),
        "next_actor_player_id": next_actor,
        "is_final_round": bool(is_final),
        "marquee_text": (
            (state.get("marquee_text") or "")
            if status in (Status.CLUE_WRITING, Status.COMPARING)
            else ""
        ),
        "clue_giver_ids": sorted(giver_ids),
        "confirmed_player_ids": sorted(confirmed) if status == Status.COMPARING else [],
        "clue_count": len(state.get("clues") or []) if status != Status.LOBBY else 0,
        "guess_yes": tally["yes"],
        "guess_no": tally["no"],
        # Surviving clue words are public only while the guesser is guessing. No authors.
        "remaining_clues": (
            [{"clue_id": int(c["clue_id"]), "text": c["text"]} for c in surviving_clues(state)]
            if status == Status.GUESSING
            else []
        ),
        "tv_hosted": bool(session.tv_hosted or state.get("tv_hosted")),
        "tv_connected": int(session.tv_connection_count or 0) > 0,
        "vote_lock_threshold": constants.vote_lock_threshold(
            exhibition=bool(state.get("exhibition") or session.is_exhibition)
        ),
        "word_skip_votes": (
            len(word_skip_voter_ids(state, players, status))
            if status == Status.CLUE_WRITING
            else 0
        ),
        "word_skip_threshold": word_skip_threshold(session, state),
        "word_skip_voter_ids": (
            word_skip_voter_ids(state, players, status) if status == Status.CLUE_WRITING else []
        ),
        "exhibition": bool(state.get("exhibition") or session.is_exhibition),
        "round_outcome": state.get("round_outcome") if status == Status.ROUND_RESULT else None,
        "active_player_ids": [p.id for p in active],
        "waiting_for_players": in_game
        and table_blocked(
            active, exhibition=bool(state.get("exhibition") or session.is_exhibition)
        ),
        "players": players_out,
        "last_round": _last_round(state) if status in (Status.ROUND_RESULT, Status.ENDED) else None,
        "history": history,
        "final": state.get("final"),
        "ended_reason": session.ended_reason or state.get("ended_reason") or "",
        "host_player_id": state.get("host_player_id"),
    }


def hand_view(
    session: OnesEnoughSession, players: list[OnesEnoughPlayer], player: OnesEnoughPlayer
) -> dict:
    """Public state plus this seat's private view (secret word for clue givers, clue list, votes)."""
    base = public_state(session, players)
    state = dict(session.state or {})
    status = session.status
    in_game = status in IN_GAME_STATUSES
    is_guesser = in_game and player.id == state.get("guesser_player_id")
    is_giver = in_game and not is_guesser
    round_open = status in (Status.CLUE_WRITING, Status.COMPARING, Status.GUESSING)
    confirmed = player.id in confirmed_ids(state)
    required = clues_required(state)
    my_clues = [
        {"clue_id": int(c["clue_id"]), "text": c["text"]}
        for c in state.get("clues") or []
        if int(c["player_id"]) == player.id
    ]

    you: dict = {
        "player_id": player.id,
        "role": (ROLE_GUESSER if is_guesser else ROLE_CLUE_GIVER) if in_game else None,
        "paused": effective_paused(player, status),
        "secret_word": state.get("secret_word_text") if is_giver and round_open else None,
        "marquee_text": (
            (state.get("marquee_text") or "")
            if is_guesser and status in (Status.CLUE_WRITING, Status.COMPARING)
            else ""
        ),
        "my_clues": my_clues if is_giver and round_open else [],
        "clues_required": required if is_giver else 0,
        "can_submit_clue": bool(
            is_giver and status == Status.CLUE_WRITING and len(my_clues) < required
        ),
        "comparing_clues": [],
        "confirmed": confirmed,
        "can_toggle_cancel": bool(is_giver and status == Status.COMPARING and not confirmed),
        "can_confirm": bool(is_giver and status == Status.COMPARING and not confirmed),
        "can_unconfirm": bool(is_giver and status == Status.COMPARING and confirmed),
        "remaining_clues": [],
        "my_vote": None,
        "can_vote": bool(is_giver and status == Status.GUESSING),
        "can_skip": bool(is_guesser and status == Status.GUESSING),
        "guessing_clues": [],
        "my_word_skip_vote": bool(
            is_giver
            and status == Status.CLUE_WRITING
            and player.id in {int(pid) for pid in state.get("word_skip_votes") or []}
        ),
        "can_vote_skip_word": bool(
            is_giver
            and status == Status.CLUE_WRITING
            and not (
                session_is_exhibition(session, state) and state.get("word_skip_used")
            )
            and available_secret_word_count(session) > 0
        ),
        "word_skip_used": bool(state.get("word_skip_used")),
        "can_advance": bool(
            status == Status.ROUND_RESULT and base["next_actor_player_id"] == player.id
        ),
        "advance_label": "Finish" if base["is_final_round"] else "Next Round",
    }
    if is_giver and status == Status.COMPARING:
        you["comparing_clues"] = [
            {
                "clue_id": int(c["clue_id"]),
                "player_id": int(c["player_id"]),
                "text": c["text"],
                "cancelled": bool(c.get("cancelled")),
                "auto_duplicate": bool(c.get("auto_duplicate")),
            }
            for c in state.get("clues") or []
        ]
    if in_game and status == Status.GUESSING:
        # The guesser sees only surviving clues, with no authorship.
        you["remaining_clues"] = [
            {"clue_id": int(c["clue_id"]), "text": c["text"]} for c in surviving_clues(state)
        ]
        if is_giver:
            you["my_vote"] = (state.get("guess_votes") or {}).get(str(player.id))
            # Clue givers see every submitted clue, including cancelled ones, with authorship.
            you["guessing_clues"] = [
                {
                    "clue_id": int(c["clue_id"]),
                    "player_id": int(c["player_id"]),
                    "text": c["text"],
                    "cancelled": bool(c.get("cancelled")),
                    "auto_duplicate": bool(c.get("auto_duplicate")),
                }
                for c in state.get("clues") or []
            ]
    base["you"] = you
    return base
