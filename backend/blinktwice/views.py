import copy
import random
import re
import string
import time

from django.core.exceptions import ObjectDoesNotExist
from django.db import IntegrityError, OperationalError, transaction
from django.db.models import Case, F, IntegerField, Max, Prefetch, Q, When
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from guests.identity import (
    attach_guest_secret,
    bind_guest_to_seat,
    ensure_guest,
    find_reclaimable_seat,
    join_seat_decision,
    maybe_bind_request_guest,
    mine_access,
    my_seat_for_viewer,
    remember_guest_display_name,
    request_user,
    resolve_guest,
    sessions_mine_q,
)
from users.permissions import IsApprovedUser

from blinktwice import constants
from blinktwice.actions import (
    BlinkTwiceActionError,
    approve_proposed_prompt,
    approve_proposed_word,
    reject_proposed_prompt,
    reject_proposed_word,
)
from blinktwice.deal import CATEGORY_ORDER_SET, has_drawable_prompt, player_state
from blinktwice.endgame import bump_user_stats, full_lifetime_stats_for_user, lifetime_stats_for_user
from blinktwice.gameplay import (
    IN_GAME_STATUSES,
    active_players,
    advance_results_if_due,
    close_stale_open_lobby_sessions,
    commit_session,
    effective_paused,
    hand_view,
    max_players_for_session,
    maybe_advance,
    min_active_needed,
    ordered_players,
    rank_candidates,
    required_rank_places,
    start_game,
    strip_board_tile,
)
from blinktwice.models import (
    BlinkTwicePlayer,
    BlinkTwicePrompt,
    BlinkTwiceSession,
    BlinkTwiceWord,
    ReviewStatus,
)
from blinktwice.realtime import notify_blinktwice_session
from blinktwice.serializers import (
    BlinkTwicePlayerSerializer,
    BlinkTwicePromptAdminSerializer,
    BlinkTwicePromptProposeSerializer,
    BlinkTwiceSessionPublicSerializer,
    BlinkTwiceWordAdminSerializer,
    BlinkTwiceWordProposeSerializer,
    CreateSessionSerializer,
    JoinSessionSerializer,
    SessionActionSerializer,
    players_serializer_context,
)
from blinktwice.validators import display_name_from_profile, validate_text_field

Status = BlinkTwiceSession.Status

PLAYER_TOKEN_HEADER = "X-Blinktwice-Player-Token"
HOST_TOKEN_HEADER = "X-Blinktwice-Host-Token"

HOST_ACTIONS = frozenset(("update_settings", "start_game", "set_player_paused"))
# Player actions that need a live (not effectively paused) seat.
ACTIVE_SEAT_ACTIONS = frozenset(
    (
        "move_tile",
        "vote_skip_prompt",
        "unvote_skip_prompt",
        "submit_note",
        "pass_reading",
        "continue_exhibition",
        "submit_ranking",
    )
)
# move_tile only rearranges private holdings, so other seats are not nudged over WebSocket.
SILENT_ACTIONS = frozenset(("move_tile",))

_MY_SESSIONS_LIMIT = 100


def _bad(detail: str, code: int = status.HTTP_400_BAD_REQUEST) -> Response:
    return Response({"detail": detail}, status=code)


def _generate_short_code() -> str:
    alphabet = string.ascii_uppercase
    for _ in range(40):
        code = "".join(random.choice(alphabet) for _ in range(4))
        if not BlinkTwiceSession.objects.filter(short_code=code).exists():
            return code
    raise RuntimeError("Unable to generate unique room code.")


def _pick_avatar_emoji(players: list[BlinkTwicePlayer]) -> str:
    used = {p.avatar_emoji for p in players}
    available = [e for e in constants.AVATAR_EMOJIS if e not in used]
    return random.choice(available or constants.AVATAR_EMOJIS)


def _load_session(code: str) -> BlinkTwiceSession:
    return get_object_or_404(BlinkTwiceSession, short_code=code.upper())


def _load_session_locked(code: str) -> BlinkTwiceSession:
    return get_object_or_404(BlinkTwiceSession.objects.select_for_update(), short_code=code.upper())


def _find_player_by_token(players: list[BlinkTwicePlayer], token: str) -> BlinkTwicePlayer | None:
    token = (token or "").strip()
    if not token:
        return None
    return next((p for p in players if str(p.player_secret) == token), None)


def _player_from_request(players: list[BlinkTwicePlayer], request) -> BlinkTwicePlayer | None:
    player = _find_player_by_token(players, request.headers.get(PLAYER_TOKEN_HEADER, ""))
    maybe_bind_request_guest(player, request)
    return player


def _host_ok(session: BlinkTwiceSession, request) -> bool:
    hdr = request.headers.get(HOST_TOKEN_HEADER, "").strip()
    return bool(hdr) and hdr == str(session.host_secret)


def _display_name_taken(players: list[BlinkTwicePlayer], name: str) -> bool:
    folded = name.casefold()
    return any(p.display_name.casefold() == folded for p in players)


def _next_seat_order(session: BlinkTwiceSession) -> int:
    top = BlinkTwicePlayer.objects.filter(session_id=session.id).aggregate(m=Max("seat_order"))["m"]
    return 0 if top is None else int(top) + 1


def _require_staff(request) -> Response | None:
    if not getattr(request.user, "is_authenticated", False):
        return _bad("Authentication credentials were not provided.", 401)
    if not getattr(request.user, "is_staff", False):
        return _bad("Staff access required.", 403)
    return None


def _version_not_modified_response(session: BlinkTwiceSession, request) -> Response | None:
    since_value = request.GET.get("since")
    etag = request.headers.get("If-None-Match", "").strip().strip('"')
    try:
        since = int(since_value) if since_value else None
    except ValueError:
        since = None
    try:
        etag_version = int(etag) if etag else None
    except ValueError:
        etag_version = None
    if (since is not None and since >= session.state_version) or (
        etag_version is not None and etag_version >= session.state_version
    ):
        resp = Response(status=status.HTTP_304_NOT_MODIFIED)
        resp["ETag"] = f'"{session.state_version}"'
        resp["Content-Length"] = "0"
        return resp
    return None


def _session_payload(
    session: BlinkTwiceSession,
    players: list[BlinkTwicePlayer],
    player: BlinkTwicePlayer | None = None,
    *,
    for_tv: bool = False,
) -> dict:
    payload = BlinkTwiceSessionPublicSerializer(
        session, context={"players_ordered": players, "for_tv": for_tv}
    ).data
    if player is not None:
        payload["state"] = hand_view(session, players, player)
        if session.status == Status.ENDED and player.user_id and not session.is_exhibition:
            payload["state"]["your_lifetime"] = lifetime_stats_for_user(
                int(player.user_id), current_session_score=player.score
            )
    return payload


def _player_payload(session: BlinkTwiceSession, player: BlinkTwicePlayer) -> dict:
    return BlinkTwicePlayerSerializer(
        player, context=players_serializer_context(session, [player])
    ).data


@api_view(["GET"])
@permission_classes([AllowAny])
def health(request):
    return Response({"app": "blinktwice", "ok": True})


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def create_session(request):
    """Create a room. Phone host also takes the first seat. TV create does not seat the owner."""
    from users.models import Profile

    serializer = CreateSessionSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    tv_hosted = bool(data.get("tv_hosted"))
    display_name = data.get("display_name") or ""
    if not tv_hosted and not display_name:
        profile = Profile.objects.filter(user_id=request.user.id).first()
        raw = (getattr(profile, "display_name", "") or "") or (request.user.first_name or "")
        display_name = display_name_from_profile(raw)

    with transaction.atomic():
        session = BlinkTwiceSession.objects.create(
            short_code=_generate_short_code(),
            status=Status.LOBBY,
            owner=request.user,
            round_count=data.get("round_count", constants.DEFAULT_ROUND_COUNT),
            tiles_per_round=data.get("tiles_per_round", constants.DEFAULT_TILES_PER_ROUND),
            is_exhibition=bool(data.get("is_exhibition", False)),
            tv_hosted=tv_hosted,
        )
        player = None
        if not tv_hosted:
            player = BlinkTwicePlayer.objects.create(
                session=session,
                user=request.user,
                guest=resolve_guest(request),
                display_name=display_name,
                avatar_emoji=_pick_avatar_emoji([]),
                seat_order=0,
            )
        session.state = {
            "host_player_id": player.id if player is not None else None,
            "tv_hosted": tv_hosted,
        }
        session.save(update_fields=["state", "updated_at"])

    players = [player] if player is not None else []
    body = _session_payload(session, players, player)
    body["host_secret"] = str(session.host_secret)
    body["player_secret"] = str(player.player_secret) if player is not None else None
    body["player"] = _player_payload(session, player) if player is not None else None
    return Response(body, status=status.HTTP_201_CREATED)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def resume_host_session(request, code: str):
    """Re-issue host + seat secrets for the room owner (e.g. after sessionStorage was lost)."""
    session = _load_session(code)
    if session.owner_id is None:
        return _bad("This room has no host on file; it cannot be resumed.", 403)
    if session.owner_id != request.user.id:
        return _bad("You are not the host of this room.", 403)
    seat = BlinkTwicePlayer.objects.filter(session_id=session.id, user_id=request.user.id).first()
    return Response(
        {
            "short_code": session.short_code,
            "host_secret": str(session.host_secret),
            "player_secret": str(seat.player_secret) if seat else None,
            "status": session.status,
            "tv_hosted": bool(session.tv_hosted),
        }
    )


_LOBBY_STATUSES = frozenset((Status.LOBBY,))


def _serialize_my_session_row(session: BlinkTwiceSession, user, guest) -> dict:
    players = list(session.players.all())
    winner_display_name: str | None = None
    you_won = False
    uid = getattr(user, "id", None)
    try:
        res = session.result
        winner_display_name = (res.winner_display_name or "").strip() or None
        you_won = uid is not None and res.winner_user_id == uid
    except ObjectDoesNotExist:
        pass
    mine = my_seat_for_viewer(players, user, guest)
    return {
        "short_code": session.short_code,
        "status": session.status,
        "created_at": session.created_at,
        "updated_at": session.updated_at,
        "current_round": session.current_round,
        "round_count": session.round_count,
        "is_owner": uid is not None and session.owner_id == uid,
        "player_names": [p.display_name for p in players],
        "winner_display_name": winner_display_name,
        "you_won": you_won,
        "player_secret": str(mine.player_secret) if mine else None,
        "tv_hosted": bool(session.tv_hosted),
        "tv_connected": int(session.tv_connection_count or 0) > 0,
    }


@api_view(["GET"])
@permission_classes([AllowAny])
def list_my_sessions(request):
    """Rooms the user hosts or holds a seat in, grouped for Continue / resume banners."""
    user, guest, allowed = mine_access(request)
    if not allowed:
        return _bad("Sign in or continue as a guest to see your games.", status.HTTP_403_FORBIDDEN)
    close_stale_open_lobby_sessions()
    sessions = list(
        BlinkTwiceSession.objects.filter(sessions_mine_q(user, guest))
        .distinct()
        .select_related("result")
        .prefetch_related(
            Prefetch("players", queryset=BlinkTwicePlayer.objects.order_by("seat_order", "id"))
        )
        .order_by("-updated_at")[:_MY_SESSIONS_LIMIT]
    )
    return Response(
        {
            "open_lobby": [
                _serialize_my_session_row(s, user, guest) for s in sessions if s.status in _LOBBY_STATUSES
            ],
            "in_progress": [
                _serialize_my_session_row(s, user, guest) for s in sessions if s.status in IN_GAME_STATUSES
            ],
            "completed": [
                _serialize_my_session_row(s, user, guest) for s in sessions if s.status == Status.ENDED
            ],
        }
    )


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def my_lifetime_stats(request):
    return Response(full_lifetime_stats_for_user(int(request.user.id)))


def _rejoin_body(session, seat, user, new_secret=None):
    body = {
        "player": _player_payload(session, seat),
        "player_secret": str(seat.player_secret),
        "session_code": session.short_code,
        "status": session.status,
        "state_version": session.state_version,
    }
    if user is not None and session.owner_id == user.id:
        body["host_secret"] = str(session.host_secret)
    return attach_guest_secret(body, new_secret)


@api_view(["POST"])
@permission_classes([AllowAny])
def join_session(request, code: str):
    serializer = JoinSessionSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    display_name = serializer.validated_data["display_name"]
    user = request_user(request)
    guest, new_secret = ensure_guest(request)

    with transaction.atomic():
        session = _load_session_locked(code)
        players = ordered_players(session)
        existing, blocked = join_seat_decision(BlinkTwicePlayer, session.id, user, guest)
        if blocked:
            return _bad("This device already has a seat in this room.")
        if existing is not None:
            bind_guest_to_seat(existing, guest)
            return Response(_rejoin_body(session, existing, user, new_secret))
        if session.status != Status.LOBBY:
            return _bad("This game has already started. New players cannot join.")
        cap = max_players_for_session(session)
        if len(players) >= cap:
            return _bad(f"This room is full ({cap} players).")
        if _display_name_taken(players, display_name):
            return _bad("That name is already in the room.")
        if user is not None and any(p.user_id == user.id for p in players):
            return _bad("You already have a seat in this room.")
        try:
            player = BlinkTwicePlayer.objects.create(
                session=session,
                user=user,
                guest=guest,
                display_name=display_name,
                avatar_emoji=_pick_avatar_emoji(players),
                seat_order=_next_seat_order(session),
            )
        except IntegrityError:
            return _bad("You already have a seat in this room.")
        remember_guest_display_name(guest, display_name)
        state = dict(session.state or {})
        if user is not None and session.owner_id == user.id and not state.get("host_player_id"):
            state["host_player_id"] = player.id
            session.state = state
            session.state_version = F("state_version") + 1
            session.save(update_fields=["state", "state_version", "updated_at"])
        else:
            session.state_version = F("state_version") + 1
            session.save(update_fields=["state_version", "updated_at"])
        session.refresh_from_db()
    notify_blinktwice_session(session.short_code, state_version=session.state_version)
    body = {
        "player": _player_payload(session, player),
        "player_secret": str(player.player_secret),
        "session_code": session.short_code,
        "state_version": session.state_version,
    }
    if user is not None and session.owner_id == user.id:
        body["host_secret"] = str(session.host_secret)
    return Response(attach_guest_secret(body, new_secret), status=status.HTTP_201_CREATED)


@api_view(["POST"])
@permission_classes([AllowAny])
def rejoin_session(request, code: str):
    """Return an existing seat for the signed-in user or this browser's guest identity."""
    user = request_user(request)
    guest = resolve_guest(request)
    session = _load_session(code)
    seat = find_reclaimable_seat(BlinkTwicePlayer, session.id, user, guest)
    if seat is None:
        return _bad("You do not have a seat in this room.", status.HTTP_404_NOT_FOUND)
    bind_guest_to_seat(seat, guest)
    return Response(_rejoin_body(session, seat, user))


@api_view(["GET"])
@permission_classes([AllowAny])
def session_state(request, code: str):
    session = _load_session(code)
    advance_results_if_due(session)
    for_tv = str(request.GET.get("view") or "").strip().lower() == "tv"
    # TV payloads differ from phone public state at the same version (current reader note).
    if not for_tv:
        not_modified = _version_not_modified_response(session, request)
        if not_modified is not None:
            return not_modified
    resp = Response(_session_payload(session, ordered_players(session), for_tv=for_tv))
    resp["ETag"] = f'"{session.state_version}"'
    return resp


@api_view(["GET"])
@permission_classes([AllowAny])
def hand_state(request, code: str):
    session = _load_session(code)
    players = ordered_players(session)
    player = _player_from_request(players, request)
    if player is None:
        return _bad("Missing or invalid player token.", 403)
    if advance_results_if_due(session):
        players = ordered_players(session)
    not_modified = _version_not_modified_response(session, request)
    if not_modified is not None:
        return not_modified
    resp = Response(_session_payload(session, players, player))
    resp["ETag"] = f'"{session.state_version}"'
    return resp


def _find_tile(ps: dict, tile_id: int) -> tuple[str, int] | None:
    for zone in ("pool", "board", "trash"):
        for idx, tile in enumerate(ps.get(zone) or []):
            if int(tile["id"]) == tile_id:
                return zone, idx
    return None


def _clamp(value: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, float(value)))


def _act_update_settings(session, state, data, **_):
    if session.status != Status.LOBBY:
        return _bad("Settings can only change in the lobby.")
    if (
        "round_count" not in data
        and "tiles_per_round" not in data
        and "is_exhibition" not in data
    ):
        return _bad("Provide round_count, tiles_per_round, and/or is_exhibition.")
    if "round_count" in data:
        session.round_count = int(data["round_count"])
    if "tiles_per_round" in data:
        session.tiles_per_round = int(data["tiles_per_round"])
    if "is_exhibition" in data:
        session.is_exhibition = bool(data["is_exhibition"])
    return None


def _act_start_game(session, state, players, **_):
    if session.status != Status.LOBBY:
        return _bad("Game already started.")
    seated = [p for p in players if not p.host_paused]
    needed = min_active_needed(session)
    if len(seated) < needed:
        mode = "Casual" if session.is_exhibition else "Competitive"
        return _bad(f"{mode} Mode needs at least {needed} players.")
    if not has_drawable_prompt(session):
        return _bad("No prompts are available. Ask a staff member to add some.")
    start_game(session, players)
    state.clear()
    state.update(session.state)
    return None


def _act_move_tile(session, state, actor, data, **_):
    if session.status != Status.COMPOSE:
        return _bad("Tiles can only move while composing.")
    tile_id = data.get("tile_id")
    destination = data.get("destination")
    if tile_id is None or destination is None:
        return _bad("tile_id and destination are required.")
    ps = player_state(state, actor.id)
    found = _find_tile(ps, int(tile_id))
    if found is None:
        return _bad("That tile is not in your holdings.")
    source, idx = found
    if ps.get("submitted"):
        if source == "board" or destination == "board":
            return _bad("Your note is locked after submitting.")
    elif source == "trash" or destination == "trash":
        return _bad("You can only trash tiles after submitting your note.")

    tile = strip_board_tile(ps[source].pop(idx))
    if destination == "board":
        if data.get("x") is None or data.get("y") is None:
            ps[source].insert(idx, tile)
            return _bad("x and y are required to place a tile on the board.")
        tile["x"] = _clamp(data["x"], constants.BOARD_COORD_MIN, constants.BOARD_COORD_MAX)
        tile["y"] = _clamp(data["y"], constants.BOARD_COORD_MIN, constants.BOARD_COORD_MAX)
        tile["rotation"] = _clamp(
            data.get("rotation") or 0.0,
            -constants.TILE_ROTATION_MAX_DEGREES,
            constants.TILE_ROTATION_MAX_DEGREES,
        )
    ps[destination].append(tile)
    return None


def _act_vote_skip(session, state, actor, **_):
    if session.status != Status.COMPOSE:
        return _bad("You can only vote to skip while composing.")
    if player_state(state, actor.id).get("submitted"):
        return _bad("You already submitted; your skip vote is locked.")
    votes = [int(v) for v in state.get("skip_votes") or []]
    if actor.id in votes:
        return _bad("You already voted to skip this prompt.")
    state["skip_votes"] = votes + [actor.id]
    if not session.is_exhibition:
        bump_user_stats(actor.user_id, prompts_skip_voted=1)
    return None


def _act_unvote_skip(session, state, actor, **_):
    if session.status != Status.COMPOSE:
        return _bad("You can only change your skip vote while composing.")
    if player_state(state, actor.id).get("submitted"):
        return _bad("You already submitted; your skip vote is locked.")
    votes = [int(v) for v in state.get("skip_votes") or []]
    if actor.id not in votes:
        return _bad("You have not voted to skip this prompt.")
    state["skip_votes"] = [v for v in votes if v != actor.id]
    return None


def _act_submit_note(session, state, actor, **_):
    if session.status != Status.COMPOSE:
        return _bad("Notes can only be submitted while composing.")
    ps = player_state(state, actor.id)
    if ps.get("submitted"):
        return _bad("You already submitted your note.")
    board = ps.get("board") or []
    if not board:
        return _bad("Place at least one tile on your board before submitting.")
    ps["submitted"] = True
    ps["trash"] = []
    word_ids = {int(t["id"]) for t in board}
    BlinkTwiceWord.objects.filter(id__in=word_ids).update(times_submitted=F("times_submitted") + 1)
    if not session.is_exhibition:
        bump_user_stats(actor.user_id, notes_submitted=1, words_played=len(board))
    return None


def _act_pass_reading(session, state, actor, **_):
    if session.status != Status.READING:
        return _bad("Nobody is reading right now.")
    rid = state.get("reading_player_id")
    if rid is None or int(rid) != actor.id:
        return _bad("It is not your turn to read.", 403)
    player_state(state, actor.id)["passed_reading"] = True
    return None


def _act_continue_exhibition(session, state, actor, **_):
    del session, state, actor
    return _bad("There is nothing to continue right now.")


def _act_submit_ranking(session, state, players, actor, data, **_):
    if session.is_exhibition:
        return _bad("Casual Mode has no ranking.")
    if session.status != Status.RANKING:
        return _bad("Ranking is not open.")
    places = data.get("places")
    if places is None:
        return _bad("places is required.")
    places = [int(p) for p in places]
    candidates = rank_candidates(state, players, actor.id)
    active = active_players(players, session.status)
    needed = required_rank_places(len(active), len(candidates))
    if len(places) != needed:
        return _bad(f"Rank exactly {needed} other player(s).")
    if len(set(places)) != len(places):
        return _bad("Each place must be a different player.")
    if actor.id in places:
        return _bad("You cannot rank yourself.")
    if any(pid not in candidates for pid in places):
        return _bad("You can only rank players who submitted a note this round.")
    player_state(state, actor.id)["ranking"] = places
    return None


def _act_set_player_paused(session, state, players, data, **_):
    target_id = data.get("target_player_id")
    paused_flag = data.get("paused")
    if target_id is None:
        return _bad("target_player_id is required.")
    if paused_flag is None:
        return _bad("paused (boolean) is required.")
    target = next((p for p in players if p.id == int(target_id)), None)
    if target is None:
        return _bad("Player not found in this session.")
    if session.status == Status.ENDED:
        return _bad("The game has ended.")
    if paused_flag and session.status in IN_GAME_STATUSES:
        remaining = [
            p for p in players if p.id != target.id and not effective_paused(p, session.status)
        ]
        needed = min_active_needed(session)
        if len(remaining) < needed:
            return _bad(f"Pausing would leave fewer than {needed} active players.")
    target.host_paused = bool(paused_flag)
    target.save(update_fields=["host_paused", "updated_at"])
    return None


def _act_leave_game(session, state, actor, **_):
    if session.status != Status.LOBBY:
        return _bad("You can only leave before the game starts.")
    host_id = state.get("host_player_id")
    if host_id is not None and int(host_id) == actor.id:
        return _bad("The room creator cannot leave their own room.")
    (state.get("players") or {}).pop(str(actor.id), None)
    actor.delete()
    return None


ACTION_HANDLERS = {
    "update_settings": _act_update_settings,
    "start_game": _act_start_game,
    "move_tile": _act_move_tile,
    "vote_skip_prompt": _act_vote_skip,
    "unvote_skip_prompt": _act_unvote_skip,
    "submit_note": _act_submit_note,
    "pass_reading": _act_pass_reading,
    "continue_exhibition": _act_continue_exhibition,
    "submit_ranking": _act_submit_ranking,
    "set_player_paused": _act_set_player_paused,
    "leave_game": _act_leave_game,
}


SQLITE_LOCK_RETRIES = 6


@api_view(["POST"])
@permission_classes([AllowAny])
def session_action(request, code: str):
    serializer = SessionActionSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    action_type = data["type"]

    advance_results_if_due(_load_session(code))

    # SQLite refuses to upgrade a read transaction to a write while another
    # connection is writing, and it fails immediately instead of waiting.
    # Retry the whole action so simultaneous submissions are not lost.
    for attempt in range(SQLITE_LOCK_RETRIES):
        try:
            with transaction.atomic():
                session = _load_session_locked(code)
                players = ordered_players(session)
                actor = _player_from_request(players, request)

                if action_type in HOST_ACTIONS:
                    if not _host_ok(session, request):
                        return _bad("Only the room creator can do that.", 403)
                elif actor is None:
                    return _bad("Missing or invalid player token.", 403)

                if action_type in ACTIVE_SEAT_ACTIONS and effective_paused(actor, session.status):
                    return _bad(
                        "Your seat is paused. Reconnect or ask the room creator to resume you.",
                        status.HTTP_409_CONFLICT,
                    )

                state = copy.deepcopy(session.state or {})
                err = ACTION_HANDLERS[action_type](
                    session=session, state=state, players=players, actor=actor, data=data
                )
                if err is not None:
                    transaction.set_rollback(True)
                    return err

                maybe_advance(session, state)
                commit_session(session, state)
                session_id = session.id
            break
        except OperationalError as exc:
            if "locked" not in str(exc).lower() or attempt == SQLITE_LOCK_RETRIES - 1:
                raise
            time.sleep(0.05 * (attempt + 1))

    session = BlinkTwiceSession.objects.get(id=session_id)
    players = ordered_players(session)
    if action_type not in SILENT_ACTIONS:
        notify_blinktwice_session(session.short_code, state_version=session.state_version)
    viewer = _player_from_request(players, request)
    resp = Response(_session_payload(session, players, viewer))
    resp["ETag"] = f'"{session.state_version}"'
    return resp


# ---------------------------------------------------------------------------
# Staff content admin
# ---------------------------------------------------------------------------

_BULK_WORD_LINE_RE = re.compile(r"^\s*(glue|verb|noun|adjective)\s*[:,]\s*(.+?)\s*$", re.IGNORECASE)


def _filtered_content_qs(model, request, *, text_field: str = "text"):
    qs = model.objects.filter(deleted_at__isnull=True)
    list_filter = str(request.GET.get("list_filter", "all")).strip().lower()
    if list_filter == "active":
        qs = qs.filter(is_active=True).exclude(review_status=ReviewStatus.REJECTED)
    elif list_filter == "inactive":
        qs = qs.filter(is_active=False)
    elif list_filter == "rejected":
        qs = qs.filter(review_status=ReviewStatus.REJECTED)
    query = str(request.GET.get("q", "")).strip()
    if query:
        qs = qs.filter(**{f"{text_field}__icontains": query})
    return qs.select_related("proposed_by__profile").annotate(
        _pend=Case(
            When(review_status=ReviewStatus.PENDING, then=0),
            default=1,
            output_field=IntegerField(),
        )
    )


def _patch_reviewable(request, row, serializer_cls, *, approve, reject) -> Response:
    """Pending→approved/rejected goes through actions.py so Slack DMs and Tipster stay in sync."""
    data = request.data
    target = data.get("review_status")
    prev_status = row.review_status
    resolving = prev_status == ReviewStatus.PENDING and target in (
        ReviewStatus.APPROVED,
        ReviewStatus.REJECTED,
    )
    edits = (
        {k: v for k, v in data.items() if k not in ("review_status", "is_active")} if resolving else data
    )
    with transaction.atomic():
        if edits or not resolving:
            serializer = serializer_cls(row, data=edits, partial=True)
            serializer.is_valid(raise_exception=True)
            row = serializer.save()
        if resolving:
            fn = approve if target == ReviewStatus.APPROVED else reject
            try:
                row = fn(request.user, row.id)
            except BlinkTwiceActionError as exc:
                transaction.set_rollback(True)
                return _bad(exc.message, exc.status_code)
        elif (
            row.review_status == ReviewStatus.APPROVED
            and prev_status != ReviewStatus.APPROVED
            and row.proposed_by_id is not None
        ):
            from achievements.services import evaluate_blinktwice_tipster_for_user

            evaluate_blinktwice_tipster_for_user(int(row.proposed_by_id))
    return Response(serializer_cls(row).data)


def _require_blinktwice_completion(request) -> Response | None:
    from users.models import Profile

    profile = Profile.objects.filter(user_id=request.user.id).first()
    if profile is None or not profile.blinktwice_completed_session:
        return _bad(
            "You must complete at least one Blink Twice game before proposing words or prompts.",
            status.HTTP_403_FORBIDDEN,
        )
    return None


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def propose_word(request):
    gate = _require_blinktwice_completion(request)
    if gate is not None:
        return gate
    serializer = BlinkTwiceWordProposeSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    try:
        with transaction.atomic():
            word = BlinkTwiceWord.objects.create(
                **serializer.validated_data,
                review_status=ReviewStatus.PENDING,
                is_active=False,
                proposed_by=request.user,
            )
    except IntegrityError:
        return _bad("That word already exists.")
    from slack_integration.staff_notify import notify_staff_blinktwice_word_proposed
    from users.staff_slack_hooks import schedule_staff_slack_notify

    schedule_staff_slack_notify(notify_staff_blinktwice_word_proposed, word=word)
    return Response(BlinkTwiceWordAdminSerializer(word).data, status=201)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def propose_prompt(request):
    gate = _require_blinktwice_completion(request)
    if gate is not None:
        return gate
    serializer = BlinkTwicePromptProposeSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    prompt = BlinkTwicePrompt.objects.create(
        **serializer.validated_data,
        review_status=ReviewStatus.PENDING,
        is_active=False,
        proposed_by=request.user,
    )
    from slack_integration.staff_notify import notify_staff_blinktwice_prompt_proposed
    from users.staff_slack_hooks import schedule_staff_slack_notify

    schedule_staff_slack_notify(notify_staff_blinktwice_prompt_proposed, prompt=prompt)
    return Response(BlinkTwicePromptAdminSerializer(prompt).data, status=201)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def admin_pending_count(request):
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    pending = {"review_status": ReviewStatus.PENDING, "deleted_at__isnull": True}
    words = BlinkTwiceWord.objects.filter(**pending).count()
    prompts = BlinkTwicePrompt.objects.filter(**pending).count()
    return Response({"pending_words": words, "pending_prompts": prompts, "pending_count": words + prompts})


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def admin_words(request):
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    if request.method == "GET":
        qs = _filtered_content_qs(BlinkTwiceWord, request)
        category = str(request.GET.get("category", "")).strip().lower()
        if category in CATEGORY_ORDER_SET:
            qs = qs.filter(category=category)
        order = Case(
            *[When(category=c, then=i) for i, c in enumerate(constants.CATEGORY_ORDER)],
            default=len(constants.CATEGORY_ORDER),
            output_field=IntegerField(),
        )
        qs = qs.annotate(_cat_order=order).order_by("_pend", "_cat_order", "text", "id")
        return Response(BlinkTwiceWordAdminSerializer(qs, many=True).data)

    serializer = BlinkTwiceWordAdminSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    word = serializer.save(review_status=ReviewStatus.APPROVED, proposed_by=None, deleted_at=None)
    return Response(BlinkTwiceWordAdminSerializer(word).data, status=201)


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def admin_word_detail(request, word_id: int):
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    word = get_object_or_404(BlinkTwiceWord, id=word_id, deleted_at__isnull=True)
    if request.method == "DELETE":
        word.deleted_at = timezone.now()
        word.save(update_fields=["deleted_at", "updated_at"])
        return Response(status=204)
    return _patch_reviewable(
        request,
        word,
        BlinkTwiceWordAdminSerializer,
        approve=lambda user, pk: approve_proposed_word(staff_user=user, word_id=pk),
        reject=lambda user, pk: reject_proposed_word(staff_user=user, word_id=pk),
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def admin_words_bulk_import(request):
    """Body: {text, category?}. One word per line; a line may be prefixed `noun: word`."""
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    text = str(request.data.get("text", "")).strip()
    if not text:
        return _bad("Missing bulk import text.")
    default_category = str(request.data.get("category", "")).strip().lower() or None
    if default_category is not None and default_category not in CATEGORY_ORDER_SET:
        return _bad("Invalid category.")

    rows: list[tuple[str, str]] = []
    errors: list[dict] = []
    for line_no, raw in enumerate(text.splitlines(), start=1):
        if not raw.strip():
            continue
        m = _BULK_WORD_LINE_RE.match(raw)
        category, word = (m.group(1).lower(), m.group(2)) if m else (default_category, raw)
        if category is None:
            errors.append({"line": line_no, "error": "No category: pass `category` or prefix `noun: word`."})
            continue
        try:
            word = validate_text_field("text", word, max_length=constants.WORD_TEXT_MAX)
        except ValueError as exc:
            errors.append({"line": line_no, "error": str(exc)})
            continue
        rows.append((category, word))
    if errors:
        return Response({"detail": "Bulk import parse failed.", "errors": errors}, status=400)

    existing = set(
        BlinkTwiceWord.objects.filter(deleted_at__isnull=True).values_list("text", flat=True)
    )
    created: list[BlinkTwiceWord] = []
    skipped: list[str] = []
    with transaction.atomic():
        for category, word in rows:
            if word in existing:
                skipped.append(word)
                continue
            existing.add(word)
            created.append(BlinkTwiceWord.objects.create(text=word, category=category))
    return Response(
        {
            "created_count": len(created),
            "skipped": skipped,
            "words": BlinkTwiceWordAdminSerializer(created, many=True).data,
        },
        status=201,
    )


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def admin_prompts(request):
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    if request.method == "GET":
        qs = _filtered_content_qs(BlinkTwicePrompt, request).order_by("_pend", "-updated_at", "-id")
        return Response(BlinkTwicePromptAdminSerializer(qs, many=True).data)
    serializer = BlinkTwicePromptAdminSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    prompt = serializer.save(review_status=ReviewStatus.APPROVED, proposed_by=None, deleted_at=None)
    return Response(BlinkTwicePromptAdminSerializer(prompt).data, status=201)


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def admin_prompt_detail(request, prompt_id: int):
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    prompt = get_object_or_404(BlinkTwicePrompt, id=prompt_id, deleted_at__isnull=True)
    if request.method == "DELETE":
        prompt.deleted_at = timezone.now()
        prompt.save(update_fields=["deleted_at", "updated_at"])
        return Response(status=204)
    return _patch_reviewable(
        request,
        prompt,
        BlinkTwicePromptAdminSerializer,
        approve=lambda user, pk: approve_proposed_prompt(staff_user=user, prompt_id=pk),
        reject=lambda user, pk: reject_proposed_prompt(staff_user=user, prompt_id=pk),
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def admin_prompts_bulk_import(request):
    """Body: {text}. One prompt per non-empty line; exact duplicates are skipped."""
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    text = str(request.data.get("text", "")).strip()
    if not text:
        return _bad("Missing bulk import text.")
    rows: list[str] = []
    errors: list[dict] = []
    for line_no, raw in enumerate(text.splitlines(), start=1):
        if not raw.strip():
            continue
        try:
            rows.append(validate_text_field("text", raw, max_length=constants.PROMPT_TEXT_MAX))
        except ValueError as exc:
            errors.append({"line": line_no, "error": str(exc)})
    if errors:
        return Response({"detail": "Bulk import parse failed.", "errors": errors}, status=400)

    existing = set(
        BlinkTwicePrompt.objects.filter(deleted_at__isnull=True).values_list("text", flat=True)
    )
    created: list[BlinkTwicePrompt] = []
    skipped: list[str] = []
    with transaction.atomic():
        for prompt_text in rows:
            if prompt_text in existing:
                skipped.append(prompt_text)
                continue
            existing.add(prompt_text)
            created.append(BlinkTwicePrompt.objects.create(text=prompt_text))
    return Response(
        {
            "created_count": len(created),
            "skipped": skipped,
            "prompts": BlinkTwicePromptAdminSerializer(created, many=True).data,
        },
        status=201,
    )
