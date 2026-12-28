import copy
import random
import re
import string

from django.core.exceptions import ObjectDoesNotExist
from django.db import IntegrityError, transaction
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

from onesenough import constants
from onesenough.actions import (
    OnesEnoughActionError,
    approve_proposed_secret_word,
    reject_proposed_secret_word,
)
from onesenough.deal import available_secret_word_count, draw_suggest_pair
from onesenough.endgame import full_lifetime_stats_for_user, lifetime_stats_for_user
from onesenough.gameplay import (
    IN_GAME_STATUSES,
    active_players,
    clues_required,
    close_stale_open_lobby_sessions,
    commit_session,
    confirmed_ids,
    designated_next_actor_id,
    effective_paused,
    find_clue,
    hand_view,
    maybe_advance,
    next_round_or_finish,
    ordered_players,
    replace_secret_word,
    session_is_exhibition,
    start_game,
    table_blocked,
    word_skip_threshold,
    word_skip_voter_ids,
)
from onesenough.models import (
    OnesEnoughPlayer,
    OnesEnoughSecretWord,
    OnesEnoughSession,
    OnesEnoughSuggestAxis,
    OnesEnoughWaitingMarquee,
    ReviewStatus,
)
from onesenough.realtime import notify_onesenough_session
from onesenough.serializers import (
    CreateSessionSerializer,
    JoinSessionSerializer,
    OnesEnoughMarqueeAdminSerializer,
    OnesEnoughPlayerSerializer,
    OnesEnoughSecretWordAdminSerializer,
    OnesEnoughSecretWordProposeSerializer,
    OnesEnoughSessionPublicSerializer,
    OnesEnoughSuggestAxisSerializer,
    SessionActionSerializer,
    players_serializer_context,
)
from onesenough.validators import (
    display_name_from_profile,
    validate_clue,
    validate_text_field,
)

Status = OnesEnoughSession.Status

PLAYER_TOKEN_HEADER = "X-Onesenough-Player-Token"
HOST_TOKEN_HEADER = "X-Onesenough-Host-Token"

HOST_ACTIONS = frozenset(("start_game", "set_player_paused"))
# Player actions that need a live (not effectively paused) seat.
ACTIVE_SEAT_ACTIONS = frozenset(
    (
        "submit_clue",
        "toggle_cancel",
        "confirm_comparing",
        "unconfirm_comparing",
        "vote_guess",
        "skip_guess",
        "vote_skip_word",
        "next_round",
    )
)

_MY_SESSIONS_LIMIT = 100
_BULK_SPLIT_RE = re.compile(r"[,\n\r]+")
_BULLET_PREFIX_RE = re.compile(r"^\s*[-•*]+\s*")


def _bad(detail: str, code: int = status.HTTP_400_BAD_REQUEST) -> Response:
    return Response({"detail": detail}, status=code)


def _generate_short_code() -> str:
    alphabet = string.ascii_uppercase
    for _ in range(40):
        code = "".join(random.choice(alphabet) for _ in range(4))
        if not OnesEnoughSession.objects.filter(short_code=code).exists():
            return code
    raise RuntimeError("Unable to generate unique room code.")


def _pick_avatar_emoji(players: list[OnesEnoughPlayer]) -> str:
    used = {p.avatar_emoji for p in players}
    available = [e for e in constants.AVATAR_EMOJIS if e not in used]
    return random.choice(available or constants.AVATAR_EMOJIS)


def _load_session(code: str) -> OnesEnoughSession:
    return get_object_or_404(OnesEnoughSession, short_code=code.upper())


def _load_session_locked(code: str) -> OnesEnoughSession:
    return get_object_or_404(OnesEnoughSession.objects.select_for_update(), short_code=code.upper())


def _find_player_by_token(players: list[OnesEnoughPlayer], token: str) -> OnesEnoughPlayer | None:
    token = (token or "").strip()
    if not token:
        return None
    return next((p for p in players if str(p.player_secret) == token), None)


def _player_from_request(players: list[OnesEnoughPlayer], request) -> OnesEnoughPlayer | None:
    player = _find_player_by_token(players, request.headers.get(PLAYER_TOKEN_HEADER, ""))
    maybe_bind_request_guest(player, request)
    return player


def _owner_ok(session: OnesEnoughSession, request) -> bool:
    user = getattr(request, "user", None)
    return bool(
        session.owner_id
        and getattr(user, "is_authenticated", False)
        and int(user.id) == int(session.owner_id)
    )


def _host_ok(session: OnesEnoughSession, request) -> bool:
    if _owner_ok(session, request):
        return True
    hdr = request.headers.get(HOST_TOKEN_HEADER, "").strip()
    return bool(hdr) and hdr == str(session.host_secret)


def _display_name_taken(players: list[OnesEnoughPlayer], name: str) -> bool:
    folded = name.casefold()
    return any(p.display_name.casefold() == folded for p in players)


def _next_seat_order(session: OnesEnoughSession) -> int:
    top = OnesEnoughPlayer.objects.filter(session_id=session.id).aggregate(m=Max("seat_order"))["m"]
    return 0 if top is None else int(top) + 1


def _require_staff(request) -> Response | None:
    if not getattr(request.user, "is_authenticated", False):
        return _bad("Authentication credentials were not provided.", 401)
    if not getattr(request.user, "is_staff", False):
        return _bad("Staff access required.", 403)
    return None


def _version_not_modified_response(session: OnesEnoughSession, request) -> Response | None:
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
    session: OnesEnoughSession,
    players: list[OnesEnoughPlayer],
    player: OnesEnoughPlayer | None = None,
) -> dict:
    payload = OnesEnoughSessionPublicSerializer(
        session, context={"players_ordered": players}
    ).data
    if player is not None:
        payload["state"] = hand_view(session, players, player)
        if session.status == Status.ENDED and player.user_id and not session.is_exhibition:
            final = (session.state or {}).get("final") or {}
            payload["state"]["your_lifetime"] = lifetime_stats_for_user(
                int(player.user_id), current_percent=final.get("percent")
            )
    return payload


def _player_payload(session: OnesEnoughSession, player: OnesEnoughPlayer) -> dict:
    return OnesEnoughPlayerSerializer(
        player, context=players_serializer_context(session, [player])
    ).data


@api_view(["GET"])
@permission_classes([AllowAny])
def health(request):
    return Response({"app": "onesenough", "ok": True})


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def create_session(request):
    """Create a room. The creator takes the first seat unless the room is TV-hosted."""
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
        session = OnesEnoughSession.objects.create(
            short_code=_generate_short_code(),
            status=Status.LOBBY,
            owner=request.user,
            tv_hosted=tv_hosted,
        )
        player = None
        if not tv_hosted:
            player = OnesEnoughPlayer.objects.create(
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
    body["tv_hosted"] = tv_hosted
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
    seat = OnesEnoughPlayer.objects.filter(session_id=session.id, user_id=request.user.id).first()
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


def _serialize_my_session_row(session: OnesEnoughSession, user, guest) -> dict:
    players = list(session.players.all())
    result_payload: dict | None = None
    try:
        res = session.result
        result_payload = {"points": res.points, "rounds": res.rounds, "percent": res.percent}
    except ObjectDoesNotExist:
        pass
    mine = my_seat_for_viewer(players, user, guest)
    uid = getattr(user, "id", None)
    return {
        "short_code": session.short_code,
        "status": session.status,
        "created_at": session.created_at,
        "updated_at": session.updated_at,
        "current_round": session.current_round,
        "round_count": session.round_count,
        "is_owner": uid is not None and session.owner_id == uid,
        "player_names": [p.display_name for p in players],
        "result": result_payload,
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
        OnesEnoughSession.objects.filter(sessions_mine_q(user, guest))
        .distinct()
        .select_related("result")
        .prefetch_related(
            Prefetch("players", queryset=OnesEnoughPlayer.objects.order_by("seat_order", "id"))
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
def rejoin_session(request, code: str):
    """Return an existing seat for the signed-in user or this browser's guest identity."""
    user = request_user(request)
    guest = resolve_guest(request)
    session = _load_session(code)
    seat = find_reclaimable_seat(OnesEnoughPlayer, session.id, user, guest)
    if seat is None:
        return _bad("You do not have a seat in this room.", status.HTTP_404_NOT_FOUND)
    bind_guest_to_seat(seat, guest)
    return Response(_rejoin_body(session, seat, user))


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
        existing, blocked = join_seat_decision(OnesEnoughPlayer, session.id, user, guest)
        if blocked:
            return _bad("This device already has a seat in this room.")
        if existing is not None:
            bind_guest_to_seat(existing, guest)
            return Response(_rejoin_body(session, existing, user, new_secret))
        if session.status != Status.LOBBY:
            return _bad("This game has already started. New players cannot join.")
        if len(players) >= constants.MAX_PLAYERS:
            return _bad(f"This room is full ({constants.MAX_PLAYERS} players).")
        if _display_name_taken(players, display_name):
            return _bad("That name is already in the room.")
        if user is not None and any(p.user_id == user.id for p in players):
            return _bad("You already have a seat in this room.")
        try:
            player = OnesEnoughPlayer.objects.create(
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
    notify_onesenough_session(session.short_code, state_version=session.state_version)
    body = {
        "player": _player_payload(session, player),
        "player_secret": str(player.player_secret),
        "session_code": session.short_code,
        "state_version": session.state_version,
    }
    if user is not None and session.owner_id == user.id:
        body["host_secret"] = str(session.host_secret)
    return Response(attach_guest_secret(body, new_secret), status=status.HTTP_201_CREATED)


@api_view(["GET"])
@permission_classes([AllowAny])
def session_state(request, code: str):
    session = _load_session(code)
    not_modified = _version_not_modified_response(session, request)
    if not_modified is not None:
        return not_modified
    resp = Response(_session_payload(session, ordered_players(session)))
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
    not_modified = _version_not_modified_response(session, request)
    if not_modified is not None:
        return not_modified
    resp = Response(_session_payload(session, players, player))
    resp["ETag"] = f'"{session.state_version}"'
    return resp


# ---------------------------------------------------------------------------
# Session actions
# ---------------------------------------------------------------------------


def _is_guesser(state: dict, actor: OnesEnoughPlayer) -> bool:
    gid = state.get("guesser_player_id")
    return gid is not None and int(gid) == actor.id


def _act_start_game(session, state, players, **_):
    if session.status != Status.LOBBY:
        return _bad("Game already started.")
    seated = [p for p in players if not p.host_paused]
    if len(seated) < constants.MIN_PLAYERS:
        return _bad(f"At least {constants.MIN_PLAYERS} players are required.")
    needed = constants.round_count_for_players(len(seated)) or 0
    if available_secret_word_count(session) < needed:
        return _bad(
            f"Not enough secret words to play {needed} rounds. Ask a staff member to add some."
        )
    start_game(session, players)
    state.clear()
    state.update(session.state)
    return None


def _act_submit_clue(session, state, actor, data, **_):
    if session.status != Status.CLUE_WRITING:
        return _bad("Clues can only be submitted while clue writing is open.")
    if _is_guesser(state, actor):
        return _bad("The guesser does not write clues this round.")
    mine = [c for c in state.get("clues") or [] if int(c["player_id"]) == actor.id]
    if len(mine) >= clues_required(state):
        return _bad("You already submitted your clue." if clues_required(state) == 1 else "You already submitted your clues.")
    try:
        text = validate_clue(
            data.get("text", ""),
            secret_word=state.get("secret_word_text", ""),
            max_length=constants.CLUE_TEXT_MAX,
        )
    except ValueError as exc:
        return _bad(str(exc))
    if any(c["text"].casefold() == text.casefold() for c in mine):
        return _bad("You already gave that clue. Pick a different one.")
    state["clue_seq"] = int(state.get("clue_seq") or 0) + 1
    state.setdefault("clues", []).append(
        {
            "clue_id": state["clue_seq"],
            "player_id": actor.id,
            "text": text,
            "cancelled": False,
            "auto_duplicate": False,
        }
    )
    return None


def _act_toggle_cancel(session, state, actor, data, **_):
    if session.status != Status.COMPARING:
        return _bad("Clues can only be cancelled while comparing.")
    if _is_guesser(state, actor):
        return _bad("The guesser does not compare clues.")
    if actor.id in confirmed_ids(state):
        return _bad("Unconfirm to change your cancellations.")
    if data.get("clue_id") is None:
        return _bad("clue_id is required.")
    clue = find_clue(state, int(data["clue_id"]))
    if clue is None:
        return _bad("That clue does not exist.")
    clue["cancelled"] = not clue.get("cancelled")
    return None


def _act_confirm_comparing(session, state, actor, **_):
    if session.status != Status.COMPARING:
        return _bad("Nothing to confirm right now.")
    if _is_guesser(state, actor):
        return _bad("The guesser does not compare clues.")
    confirmed = confirmed_ids(state)
    if actor.id in confirmed:
        return _bad("You already confirmed.")
    state["cancel_confirmed"] = sorted(confirmed | {actor.id})
    return None


def _act_unconfirm_comparing(session, state, actor, **_):
    if session.status != Status.COMPARING:
        return _bad("Comparing is already closed.")
    if _is_guesser(state, actor):
        return _bad("The guesser does not compare clues.")
    confirmed = confirmed_ids(state)
    if actor.id not in confirmed:
        return _bad("You have not confirmed.")
    state["cancel_confirmed"] = sorted(confirmed - {actor.id})
    return None


def _act_vote_guess(session, state, actor, data, **_):
    if session.status != Status.GUESSING:
        return _bad("Voting is not open.")
    if _is_guesser(state, actor):
        return _bad("The guesser does not vote on their own guess.")
    vote = data.get("vote")
    if vote not in ("yes", "no"):
        return _bad("vote must be 'yes' or 'no'.")
    state.setdefault("guess_votes", {})[str(actor.id)] = vote
    return None


def _act_skip_guess(session, state, actor, **_):
    if session.status != Status.GUESSING:
        return _bad("You can only skip while guessing.")
    if not _is_guesser(state, actor):
        return _bad("Only the guesser can skip.", 403)
    state["skip_requested"] = True
    return None


def _act_vote_skip_word(session, state, players, actor, **_):
    if session.status != Status.CLUE_WRITING:
        return _bad("You can only vote to skip the secret word while clues are being written.")
    if _is_guesser(state, actor):
        return _bad("The guesser cannot vote to skip the secret word.", 403)
    exhibition = session_is_exhibition(session, state)
    if exhibition and state.get("word_skip_used"):
        return _bad("You already skipped a secret word this round.")

    votes = [int(pid) for pid in state.get("word_skip_votes") or []]
    if actor.id in votes:
        state["word_skip_votes"] = [pid for pid in votes if pid != actor.id]
        return None
    votes.append(actor.id)
    state["word_skip_votes"] = votes

    live_votes = word_skip_voter_ids(state, players, session.status)
    if len(live_votes) >= word_skip_threshold(session, state):
        if not replace_secret_word(session, state, players):
            return _bad("No unused secret word is left to replace this one.")
    return None


def _act_next_round(session, state, players, actor, **_):
    if session.status != Status.ROUND_RESULT:
        return _bad("The round is not finished yet.")
    designated = designated_next_actor_id(state, players, session.status, session.round_count)
    if designated is None or designated != actor.id:
        return _bad("It is not your turn to continue.", 403)
    is_final = int(state.get("round") or 0) >= int(session.round_count)
    exhibition = bool(session.is_exhibition or state.get("exhibition"))
    min_active = constants.min_active_for_session(exhibition=exhibition)
    if not is_final and table_blocked(
        active_players(players, session.status), exhibition=exhibition
    ):
        return _bad(
            f"Waiting for at least {min_active} connected players.",
            status.HTTP_409_CONFLICT,
        )
    next_round_or_finish(session, state, players)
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
        exhibition = bool(session.is_exhibition or state.get("exhibition"))
        min_active = constants.min_active_for_session(exhibition=exhibition)
        if len(remaining) < min_active:
            return _bad(f"Pausing would leave fewer than {min_active} active players.")
    target.host_paused = bool(paused_flag)
    target.save(update_fields=["host_paused", "updated_at"])
    return None


def _act_leave_game(session, state, actor, **_):
    if session.status != Status.LOBBY:
        return _bad("You can only leave before the game starts.")
    host_id = state.get("host_player_id")
    if host_id is not None and int(host_id) == actor.id:
        return _bad("The room creator cannot leave their own room.")
    actor.delete()
    return None


ACTION_HANDLERS = {
    "start_game": _act_start_game,
    "submit_clue": _act_submit_clue,
    "toggle_cancel": _act_toggle_cancel,
    "confirm_comparing": _act_confirm_comparing,
    "unconfirm_comparing": _act_unconfirm_comparing,
    "vote_guess": _act_vote_guess,
    "skip_guess": _act_skip_guess,
    "vote_skip_word": _act_vote_skip_word,
    "next_round": _act_next_round,
    "set_player_paused": _act_set_player_paused,
    "leave_game": _act_leave_game,
}


@api_view(["POST"])
@permission_classes([AllowAny])
def session_action(request, code: str):
    serializer = SessionActionSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    action_type = data["type"]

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

    session = OnesEnoughSession.objects.get(id=session_id)
    players = ordered_players(session)
    notify_onesenough_session(session.short_code, state_version=session.state_version)
    viewer = _player_from_request(players, request)
    resp = Response(_session_payload(session, players, viewer))
    resp["ETag"] = f'"{session.state_version}"'
    return resp


# ---------------------------------------------------------------------------
# Content admin + proposals
# ---------------------------------------------------------------------------


def _filtered_content_qs(model, request, *, with_proposer: bool):
    qs = model.objects.filter(deleted_at__isnull=True)
    list_filter = str(request.GET.get("list_filter", "all")).strip().lower()
    if list_filter == "active":
        qs = qs.filter(is_active=True).exclude(review_status=ReviewStatus.REJECTED)
    elif list_filter == "inactive":
        qs = qs.filter(is_active=False)
    elif list_filter == "rejected":
        qs = qs.filter(review_status=ReviewStatus.REJECTED)
    elif list_filter == "pending":
        qs = qs.filter(review_status=ReviewStatus.PENDING)
    query = str(request.GET.get("q", "")).strip()
    if query:
        qs = qs.filter(text__icontains=query)
    if with_proposer:
        qs = qs.select_related("proposed_by__profile")
    return qs.annotate(
        _pend=Case(
            When(review_status=ReviewStatus.PENDING, then=0),
            default=1,
            output_field=IntegerField(),
        )
    )


def _patch_secret_word(request, word: OnesEnoughSecretWord) -> Response:
    """Pending→approved/rejected goes through actions.py so Slack DMs and One More stay in sync."""
    data = request.data
    target = data.get("review_status")
    prev_status = word.review_status
    resolving = prev_status == ReviewStatus.PENDING and target in (
        ReviewStatus.APPROVED,
        ReviewStatus.REJECTED,
    )
    edits = (
        {k: v for k, v in data.items() if k not in ("review_status", "is_active")} if resolving else data
    )
    with transaction.atomic():
        if edits or not resolving:
            serializer = OnesEnoughSecretWordAdminSerializer(word, data=edits, partial=True)
            serializer.is_valid(raise_exception=True)
            word = serializer.save()
        if resolving:
            fn = approve_proposed_secret_word if target == ReviewStatus.APPROVED else reject_proposed_secret_word
            try:
                word = fn(staff_user=request.user, word_id=word.id)
            except OnesEnoughActionError as exc:
                transaction.set_rollback(True)
                return _bad(exc.message, exc.status_code)
        elif (
            word.review_status == ReviewStatus.APPROVED
            and prev_status != ReviewStatus.APPROVED
            and word.proposed_by_id is not None
        ):
            from achievements.services import evaluate_onesenough_one_more_for_user

            evaluate_onesenough_one_more_for_user(int(word.proposed_by_id))
    return Response(OnesEnoughSecretWordAdminSerializer(word).data)


def _require_onesenough_completion(request) -> Response | None:
    from users.models import Profile

    profile = Profile.objects.filter(user_id=request.user.id).first()
    if profile is None or not profile.onesenough_completed_session:
        return _bad(
            "You must complete at least one full One's Enough game before proposing words.",
            status.HTTP_403_FORBIDDEN,
        )
    return None


def _create_pending_proposal(request) -> Response:
    serializer = OnesEnoughSecretWordProposeSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    try:
        with transaction.atomic():
            word = OnesEnoughSecretWord.objects.create(
                **serializer.validated_data,
                review_status=ReviewStatus.PENDING,
                is_active=False,
                proposed_by=request.user,
            )
    except IntegrityError:
        return _bad("That word already exists.")
    from slack_integration.staff_notify import notify_staff_onesenough_word_proposed
    from users.staff_slack_hooks import schedule_staff_slack_notify

    schedule_staff_slack_notify(notify_staff_onesenough_word_proposed, word=word)
    return Response(OnesEnoughSecretWordAdminSerializer(word).data, status=201)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def propose_secret_word(request):
    gate = _require_onesenough_completion(request)
    if gate is not None:
        return gate
    return _create_pending_proposal(request)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def propose_secret_word_in_game(request):
    """Waiting-screen suggestions from any signed-in, approved player, with no completed-game requirement."""
    return _create_pending_proposal(request)


@api_view(["GET"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def suggest_axis_pair(request):
    """One least-shown A label and one least-shown B label for the 'suggest a word' prompt."""
    pair = draw_suggest_pair()
    if pair is None:
        return _bad("No suggestion categories are configured.", status.HTTP_404_NOT_FOUND)
    return Response(pair)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def admin_pending_count(request):
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    pending = {"review_status": ReviewStatus.PENDING, "deleted_at__isnull": True}
    words = OnesEnoughSecretWord.objects.filter(**pending).count()
    marquees = OnesEnoughWaitingMarquee.objects.filter(**pending).count()
    return Response(
        {"pending_words": words, "pending_marquees": marquees, "pending_count": words + marquees}
    )


def _soft_delete(row) -> Response:
    row.deleted_at = timezone.now()
    row.save(update_fields=["deleted_at", "updated_at"])
    return Response(status=204)


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def admin_secret_words(request):
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    if request.method == "GET":
        qs = _filtered_content_qs(OnesEnoughSecretWord, request, with_proposer=True)
        qs = qs.order_by("_pend", "text", "id")
        return Response(OnesEnoughSecretWordAdminSerializer(qs, many=True).data)

    serializer = OnesEnoughSecretWordAdminSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    word = serializer.save(review_status=ReviewStatus.APPROVED, proposed_by=None, deleted_at=None)
    return Response(OnesEnoughSecretWordAdminSerializer(word).data, status=201)


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def admin_secret_word_detail(request, word_id: int):
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    word = get_object_or_404(OnesEnoughSecretWord, id=word_id, deleted_at__isnull=True)
    if request.method == "DELETE":
        return _soft_delete(word)
    return _patch_secret_word(request, word)


def _bulk_import(
    request,
    *,
    model,
    split,
    max_length: int,
    serializer_cls,
    result_key: str,
):
    """Shared staff bulk importer: parse -> validate all -> skip case-insensitive duplicates."""
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    text = str(request.data.get("text", "")).strip()
    if not text:
        return _bad("Missing bulk import text.")

    rows: list[str] = []
    errors: list[dict] = []
    for index, raw in enumerate(split(text), start=1):
        if not raw.strip():
            continue
        try:
            rows.append(validate_text_field("text", raw, max_length=max_length))
        except ValueError as exc:
            errors.append({"item": index, "text": raw.strip(), "error": str(exc)})
    if errors:
        return Response({"detail": "Bulk import parse failed.", "errors": errors}, status=400)

    existing = {
        t.casefold()
        for t in model.objects.filter(deleted_at__isnull=True).values_list("text", flat=True)
    }
    created = []
    skipped: list[str] = []
    with transaction.atomic():
        for row_text in rows:
            key = row_text.casefold()
            if key in existing:
                skipped.append(row_text)
                continue
            existing.add(key)
            created.append(model.objects.create(text=row_text))
    return Response(
        {
            "created_count": len(created),
            "skipped_count": len(skipped),
            "skipped": skipped,
            result_key: serializer_cls(created, many=True).data,
        },
        status=201,
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def admin_secret_words_bulk_import(request):
    """Body: {text}. Comma- or newline-separated words; case-insensitive duplicates are skipped."""
    return _bulk_import(
        request,
        model=OnesEnoughSecretWord,
        split=lambda text: _BULK_SPLIT_RE.split(text),
        max_length=constants.SECRET_WORD_TEXT_MAX,
        serializer_cls=OnesEnoughSecretWordAdminSerializer,
        result_key="words",
    )


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def admin_marquees(request):
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    if request.method == "GET":
        qs = _filtered_content_qs(OnesEnoughWaitingMarquee, request, with_proposer=False)
        qs = qs.order_by("_pend", "text", "id")
        return Response(OnesEnoughMarqueeAdminSerializer(qs, many=True).data)

    serializer = OnesEnoughMarqueeAdminSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    marquee = serializer.save(review_status=ReviewStatus.APPROVED, deleted_at=None)
    return Response(OnesEnoughMarqueeAdminSerializer(marquee).data, status=201)


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def admin_marquee_detail(request, marquee_id: int):
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    marquee = get_object_or_404(OnesEnoughWaitingMarquee, id=marquee_id, deleted_at__isnull=True)
    if request.method == "DELETE":
        return _soft_delete(marquee)
    serializer = OnesEnoughMarqueeAdminSerializer(marquee, data=request.data, partial=True)
    serializer.is_valid(raise_exception=True)
    marquee = serializer.save()
    return Response(OnesEnoughMarqueeAdminSerializer(marquee).data)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def admin_marquees_bulk_import(request):
    """Body: {text}. One marquee per line (leading bullets stripped); case-insensitive duplicates skipped."""
    return _bulk_import(
        request,
        model=OnesEnoughWaitingMarquee,
        split=lambda text: [_BULLET_PREFIX_RE.sub("", line) for line in text.splitlines()],
        max_length=constants.MARQUEE_TEXT_MAX,
        serializer_cls=OnesEnoughMarqueeAdminSerializer,
        result_key="marquees",
    )


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def admin_suggest_axes(request):
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    if request.method == "GET":
        return Response(
            OnesEnoughSuggestAxisSerializer(OnesEnoughSuggestAxis.objects.all(), many=True).data
        )
    serializer = OnesEnoughSuggestAxisSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    return Response(OnesEnoughSuggestAxisSerializer(serializer.save()).data, status=201)


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def admin_suggest_axis_detail(request, axis_id: int):
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    row = get_object_or_404(OnesEnoughSuggestAxis, id=axis_id)
    if request.method == "DELETE":
        row.delete()
        return Response(status=204)
    serializer = OnesEnoughSuggestAxisSerializer(row, data=request.data, partial=True)
    serializer.is_valid(raise_exception=True)
    return Response(OnesEnoughSuggestAxisSerializer(serializer.save()).data)
