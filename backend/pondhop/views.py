import copy
import random
import string

from django.db import IntegrityError, transaction
from django.db.models import F, Max, Prefetch, Q
from django.shortcuts import get_object_or_404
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

from pondhop import constants
from pondhop.computer import difficulty_name
from pondhop.endgame import full_lifetime_stats_for_user, record_completed_game_and_achievements
from pondhop.engine import PondhopError, apply_action, surrender
from pondhop.gameplay import (
    IN_GAME_STATUSES,
    apply_computer_burst_if_needed,
    close_stale_sessions,
    commit_session,
    hand_view,
    ordered_players,
    session_open_until,
    start_session_game,
)
from pondhop.models import PondhopPlayer, PondhopSession
from pondhop.realtime import notify_pondhop_session
from pondhop.serializers import (
    CreateSessionSerializer,
    JoinSessionSerializer,
    PondhopPlayerSerializer,
    PondhopSessionPublicSerializer,
    SessionActionSerializer,
    SoloSessionSerializer,
    players_serializer_context,
)
from pondhop.validators import display_name_from_profile

Status = PondhopSession.Status

PLAYER_TOKEN_HEADER = "X-Pondhop-Player-Token"
HOST_TOKEN_HEADER = "X-Pondhop-Host-Token"
HOST_ACTIONS = frozenset(("start_game", "end_game"))
_MY_SESSIONS_LIMIT = 100


def _bad(detail: str, code: int = status.HTTP_400_BAD_REQUEST) -> Response:
    return Response({"detail": detail}, status=code)


def _generate_short_code() -> str:
    alphabet = string.ascii_uppercase
    for _ in range(40):
        code = "".join(random.choice(alphabet) for _ in range(4))
        if not PondhopSession.objects.filter(short_code=code).exists():
            return code
    raise RuntimeError("Unable to generate unique room code.")


def _pick_avatar_emoji(players: list[PondhopPlayer]) -> str:
    used = {p.avatar_emoji for p in players}
    available = [e for e in constants.AVATAR_EMOJIS if e not in used]
    return random.choice(available or constants.AVATAR_EMOJIS)


def _load_session(code: str) -> PondhopSession:
    return get_object_or_404(PondhopSession, short_code=code.upper())


def _load_session_locked(code: str) -> PondhopSession:
    return get_object_or_404(PondhopSession.objects.select_for_update(), short_code=code.upper())


def _find_player_by_token(players: list[PondhopPlayer], token: str) -> PondhopPlayer | None:
    token = (token or "").strip()
    if not token:
        return None
    return next((p for p in players if str(p.player_secret) == token), None)


def _player_from_request(players: list[PondhopPlayer], request) -> PondhopPlayer | None:
    player = _find_player_by_token(players, request.headers.get(PLAYER_TOKEN_HEADER, ""))
    maybe_bind_request_guest(player, request)
    return player


def _host_ok(session: PondhopSession, request) -> bool:
    hdr = request.headers.get(HOST_TOKEN_HEADER, "").strip()
    return bool(hdr) and hdr == str(session.host_secret)


def _display_name_taken(players: list[PondhopPlayer], name: str) -> bool:
    folded = name.casefold()
    return any(p.display_name.casefold() == folded for p in players)


def _next_seat_order(session: PondhopSession) -> int:
    top = PondhopPlayer.objects.filter(session_id=session.id).aggregate(m=Max("seat_order"))["m"]
    return 0 if top is None else int(top) + 1


def _version_not_modified_response(session: PondhopSession, request) -> Response | None:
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
    session: PondhopSession,
    players: list[PondhopPlayer],
    player: PondhopPlayer | None = None,
) -> dict:
    payload = PondhopSessionPublicSerializer(
        session, context={"players_ordered": players}
    ).data
    if player is not None:
        payload["state"] = hand_view(session, players, player)
    elif session.status == Status.LOBBY:
        payload["state"] = {
            "host_player_id": (session.state or {}).get("host_player_id"),
            "legal_actions": [],
        }
    return payload


def _player_payload(session: PondhopSession, player: PondhopPlayer) -> dict:
    return PondhopPlayerSerializer(
        player, context=players_serializer_context(session, [player])
    ).data


@api_view(["GET"])
@permission_classes([AllowAny])
def health(request):
    del request
    return Response({"app": "pondhop", "ok": True})


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def create_session(request):
    from users.models import Profile

    close_stale_sessions()
    serializer = CreateSessionSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    display_name = data.get("display_name") or ""
    if not display_name:
        profile = Profile.objects.filter(user_id=request.user.id).first()
        raw = (getattr(profile, "display_name", "") or "") or (request.user.first_name or "")
        display_name = display_name_from_profile(raw)

    with transaction.atomic():
        session = PondhopSession.objects.create(
            short_code=_generate_short_code(),
            status=Status.LOBBY,
            owner=request.user,
        )
        player = PondhopPlayer.objects.create(
            session=session,
            user=request.user,
            guest=resolve_guest(request),
            display_name=display_name,
            avatar_emoji=_pick_avatar_emoji([]),
            seat_order=0,
        )
        session.state = {"host_player_id": player.id}
        session.save(update_fields=["state", "updated_at"])

    players = [player]
    body = _session_payload(session, players, player)
    body["host_secret"] = str(session.host_secret)
    body["player_secret"] = str(player.player_secret)
    body["player"] = _player_payload(session, player)
    return Response(body, status=status.HTTP_201_CREATED)


def _host_display_name(request, raw_name: str) -> str:
    from users.models import Profile

    display_name = raw_name or ""
    if display_name:
        return display_name
    profile = Profile.objects.filter(user_id=request.user.id).first()
    raw = (getattr(profile, "display_name", "") or "") or (request.user.first_name or "")
    return display_name_from_profile(raw)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def create_solo_session(request):
    close_stale_sessions()
    serializer = SoloSessionSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    difficulty = data.get("difficulty") or constants.DEFAULT_COMPUTER_DIFFICULTY
    display_name = _host_display_name(request, data.get("display_name") or "")
    computer_name = difficulty_name(difficulty)
    if display_name.casefold() == computer_name.casefold():
        return _bad("Choose a name other than the computer difficulty.")

    with transaction.atomic():
        session = PondhopSession.objects.create(
            short_code=_generate_short_code(),
            status=Status.LOBBY,
            owner=request.user,
            is_solo=True,
            computer_difficulty=difficulty,
        )
        host = PondhopPlayer.objects.create(
            session=session,
            user=request.user,
            guest=resolve_guest(request),
            display_name=display_name,
            avatar_emoji=_pick_avatar_emoji([]),
            seat_order=0,
        )
        computer = PondhopPlayer.objects.create(
            session=session,
            user=None,
            display_name=computer_name,
            avatar_emoji=_pick_avatar_emoji([host]),
            seat_order=1,
            is_computer=True,
        )
        session.state = {"host_player_id": host.id}
        players = [host, computer]
        state = start_session_game(session, players)
        session.state = state
        session.save(update_fields=["status", "state", "ended_reason", "updated_at"])

    body = _session_payload(session, players, host)
    body["host_secret"] = str(session.host_secret)
    body["player_secret"] = str(host.player_secret)
    body["player"] = _player_payload(session, host)
    return Response(body, status=status.HTTP_201_CREATED)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def resume_host_session(request, code: str):
    session = _load_session(code)
    if session.owner_id is None:
        return _bad("This room has no host on file; it cannot be resumed.", 403)
    if session.owner_id != request.user.id:
        return _bad("You are not the host of this room.", 403)
    seat = PondhopPlayer.objects.filter(session_id=session.id, user_id=request.user.id).first()
    return Response(
        {
            "short_code": session.short_code,
            "host_secret": str(session.host_secret),
            "player_secret": str(seat.player_secret) if seat else None,
            "status": session.status,
        }
    )


def _serialize_my_session_row(session: PondhopSession, user, guest) -> dict:
    players = list(session.players.all())
    mine = my_seat_for_viewer(players, user, guest)
    uid = getattr(user, "id", None)
    return {
        "short_code": session.short_code,
        "status": session.status,
        "created_at": session.created_at,
        "updated_at": session.updated_at,
        "open_until": session_open_until(session),
        "is_owner": uid is not None and session.owner_id == uid,
        "player_names": [p.display_name for p in players],
        "ended_reason": session.ended_reason,
        "player_secret": str(mine.player_secret) if mine else None,
        "is_solo": bool(session.is_solo),
        "computer_difficulty": session.computer_difficulty or None,
    }


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def my_lifetime_stats(request):
    return Response(full_lifetime_stats_for_user(int(request.user.id)))


@api_view(["GET"])
@permission_classes([AllowAny])
def list_my_sessions(request):
    user, guest, allowed = mine_access(request)
    if not allowed:
        return _bad("Sign in or continue as a guest to see your games.", status.HTTP_403_FORBIDDEN)
    close_stale_sessions()
    sessions = list(
        PondhopSession.objects.filter(sessions_mine_q(user, guest))
        .distinct()
        .prefetch_related(
            Prefetch("players", queryset=PondhopPlayer.objects.order_by("seat_order", "id"))
        )
        .order_by("-updated_at")[:_MY_SESSIONS_LIMIT]
    )
    return Response(
        {
            "open_lobby": [
                _serialize_my_session_row(s, user, guest) for s in sessions if s.status == Status.LOBBY
            ],
            "in_progress": [
                _serialize_my_session_row(s, user, guest) for s in sessions if s.status in IN_GAME_STATUSES
            ],
            "completed": [
                _serialize_my_session_row(s, user, guest) for s in sessions if s.status == Status.ENDED
            ],
        }
    )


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
    close_stale_sessions()
    user = request_user(request)
    guest = resolve_guest(request)
    session = _load_session(code)
    seat = find_reclaimable_seat(PondhopPlayer, session.id, user, guest)
    if seat is None:
        return _bad("You do not have a seat in this room.", status.HTTP_404_NOT_FOUND)
    bind_guest_to_seat(seat, guest)
    return Response(_rejoin_body(session, seat, user))


@api_view(["POST"])
@permission_classes([AllowAny])
def join_session(request, code: str):
    close_stale_sessions()
    serializer = JoinSessionSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    display_name = serializer.validated_data["display_name"]
    user = request_user(request)
    guest, new_secret = ensure_guest(request)

    with transaction.atomic():
        session = _load_session_locked(code)
        if session.is_solo:
            return _bad("This is a computer game.")
        existing, blocked = join_seat_decision(PondhopPlayer, session.id, user, guest)
        if blocked:
            return _bad("This device already has a seat in this room.")
        if existing is not None:
            bind_guest_to_seat(existing, guest)
            return Response(_rejoin_body(session, existing, user, new_secret))
        if session.status != Status.LOBBY:
            if session.status == Status.ENDED:
                return _bad("This game has closed.")
            return _bad("This game has already started. New players cannot join.")
        players = ordered_players(session)
        if len(players) >= constants.MAX_PLAYERS:
            return _bad("This room is full.")
        if _display_name_taken(players, display_name):
            return _bad("That name is already in the room.")
        if user is not None and any(p.user_id == user.id for p in players):
            return _bad("You already have a seat in this room.")
        try:
            player = PondhopPlayer.objects.create(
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
        session.state_version = F("state_version") + 1
        session.save(update_fields=["state_version", "updated_at"])
        session.refresh_from_db()
    notify_pondhop_session(session.short_code, state_version=session.state_version)
    return Response(
        attach_guest_secret(
            {
                "player": _player_payload(session, player),
                "player_secret": str(player.player_secret),
                "session_code": session.short_code,
                "state_version": session.state_version,
            },
            new_secret,
        ),
        status=status.HTTP_201_CREATED,
    )


@api_view(["GET"])
@permission_classes([AllowAny])
def session_state(request, code: str):
    close_stale_sessions()
    session = _load_session(code)
    not_modified = _version_not_modified_response(session, request)
    if not_modified is not None:
        return not_modified
    resp = Response(_session_payload(session, ordered_players(session)))
    resp["ETag"] = f'"{session.state_version}"'
    return resp


def _mark_table_ready_and_run_computer(session, state, players):
    if not session.is_solo:
        return _bad("This table is not a computer game.")
    if session.status != Status.PLAYING:
        return None
    state["human_table_loaded"] = True
    next_state = apply_computer_burst_if_needed(session, state, players)
    if next_state is not state:
        state.clear()
        state.update(next_state)
    return None


@api_view(["GET"])
@permission_classes([AllowAny])
def hand_state(request, code: str):
    close_stale_sessions()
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


def _act_start_game(session, state, players, **_):
    if session.status != Status.LOBBY:
        return _bad("Game already started.")
    if len(players) != constants.MAX_PLAYERS:
        return _bad("Pondhop needs exactly two players.")
    new_state = start_session_game(session, players)
    state.clear()
    state.update(new_state)
    return None


def _act_leave_game(session, state, actor, **_):
    if session.status != Status.LOBBY:
        return _bad("You can only leave before the game starts.")
    host_id = (state or {}).get("host_player_id")
    if host_id is not None and int(host_id) == int(actor.id):
        return _bad("The room creator cannot leave their own room.")
    actor.delete()
    return None


def _act_end_game(session, state, **_):
    if session.status == Status.ENDED:
        return _bad("The game has already ended.")
    session.status = Status.ENDED
    session.ended_reason = constants.ENDED_HOST
    state["ended"] = True
    state["ended_reason"] = constants.ENDED_HOST
    return None


def _act_play(session, actor, data, state):
    if session.status != Status.PLAYING:
        return _bad("The table is not in play.")
    try:
        if data.get("type") == "surrender":
            if actor.is_computer:
                return _bad("The computer cannot surrender.")
            new_state = surrender(state, actor.id)
        else:
            new_state = apply_action(state, actor.id, data)
    except PondhopError as exc:
        return _bad(exc.message, exc.status_code)
    state.clear()
    state.update(new_state)
    if state.get("ended"):
        session.status = Status.ENDED
        session.ended_reason = state.get("ended_reason") or ""
    return None


@api_view(["POST"])
@permission_classes([AllowAny])
def session_action(request, code: str):
    close_stale_sessions()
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

        if session.status == Status.ENDED and action_type != "end_game":
            return _bad("This game has closed.")

        state = copy.deepcopy(session.state or {})
        if action_type == "start_game":
            err = _act_start_game(session, state, players)
        elif action_type == "leave_game":
            err = _act_leave_game(session, state, actor)
        elif action_type == "end_game":
            err = _act_end_game(session, state)
        elif action_type == "table_ready":
            err = _mark_table_ready_and_run_computer(session, state, players)
        else:
            err = _act_play(session, actor, data, state)
        if err is not None:
            transaction.set_rollback(True)
            return err

        if action_type not in HOST_ACTIONS and action_type not in ("leave_game", "table_ready"):
            if session.is_solo:
                state["human_table_loaded"] = True
            state = apply_computer_burst_if_needed(session, state, players)
        commit_session(session, state)
        session_id = session.id
        if session.status == Status.ENDED:
            record_completed_game_and_achievements(session)

    session = PondhopSession.objects.get(id=session_id)
    players = ordered_players(session)
    notify_pondhop_session(session.short_code, state_version=session.state_version)
    viewer = actor if actor is not None else (players[0] if players else None)
    if viewer is None:
        return Response(_session_payload(session, players))
    return Response(_session_payload(session, players, viewer))
