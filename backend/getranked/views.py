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

from getranked import constants
from getranked.actions import (
    GetRankedActionError,
    approve_proposed_topic,
    reject_proposed_topic,
)
from getranked.deal import available_topic_count
from getranked.endgame import collab_grade, full_lifetime_stats_for_user, lifetime_stats_for_user
from getranked.gameplay import (
    IN_GAME_STATUSES,
    active_players,
    apply_skip_card,
    card_ids,
    close_stale_open_lobby_sessions,
    commit_session,
    designated_next_actor_id,
    effective_paused,
    hand_view,
    is_collaborative,
    maybe_advance,
    next_round_or_finish,
    ordered_players,
    session_mode,
    ranker_confirmed,
    ranker_id_for,
    ranker_is_away,
    stamp_ranker_confirm,
    stamp_ranking_lock,
    start_game,
    subject_ranks_first,
    guessers_waiting_for_subject,
    table_blocked,
    validate_ranking,
)
from getranked.models import (
    GetRankedPlayer,
    GetRankedSession,
    GetRankedTopic,
    ReviewStatus,
)
from getranked.realtime import notify_getranked_session
from getranked.serializers import (
    CreateSessionSerializer,
    GetRankedPlayerSerializer,
    GetRankedSessionPublicSerializer,
    GetRankedTopicAdminSerializer,
    GetRankedTopicProposeSerializer,
    JoinSessionSerializer,
    SessionActionSerializer,
    players_serializer_context,
)
from getranked.validators import display_name_from_profile, validate_text_field

Status = GetRankedSession.Status

PLAYER_TOKEN_HEADER = "X-Getranked-Player-Token"
HOST_TOKEN_HEADER = "X-Getranked-Host-Token"

HOST_ACTIONS = frozenset(("start_game", "set_options", "set_player_paused", "remove_player"))
# Player actions that need a live (not effectively paused) seat.
ACTIVE_SEAT_ACTIONS = frozenset(
    (
        "submit_ranking",
        "update_shared_ranking",
        "confirm_shared_ranking",
        "assume_ranker",
        "skip_card",
        "downvote_card",
        "next_round",
    )
)

_MY_SESSIONS_LIMIT = 100
_BULK_SPLIT_RE = re.compile(r"[\n\r]+")
_BULLET_PREFIX_RE = re.compile(r"^\s*[-•*]+\s*")


def _bad(detail: str, code: int = status.HTTP_400_BAD_REQUEST) -> Response:
    return Response({"detail": detail}, status=code)


def _generate_short_code() -> str:
    alphabet = string.ascii_uppercase
    for _ in range(40):
        code = "".join(random.choice(alphabet) for _ in range(4))
        if not GetRankedSession.objects.filter(short_code=code).exists():
            return code
    raise RuntimeError("Unable to generate unique room code.")


def _pick_avatar_emoji(players: list[GetRankedPlayer]) -> str:
    used = {p.avatar_emoji for p in players}
    available = [e for e in constants.AVATAR_EMOJIS if e not in used]
    return random.choice(available or constants.AVATAR_EMOJIS)


def _load_session(code: str) -> GetRankedSession:
    return get_object_or_404(GetRankedSession, short_code=code.upper())


def _load_session_locked(code: str) -> GetRankedSession:
    return get_object_or_404(GetRankedSession.objects.select_for_update(), short_code=code.upper())


def _find_player_by_token(players: list[GetRankedPlayer], token: str) -> GetRankedPlayer | None:
    token = (token or "").strip()
    if not token:
        return None
    return next((p for p in players if str(p.player_secret) == token), None)


def _player_from_request(players: list[GetRankedPlayer], request) -> GetRankedPlayer | None:
    player = _find_player_by_token(players, request.headers.get(PLAYER_TOKEN_HEADER, ""))
    maybe_bind_request_guest(player, request)
    return player


def _owner_ok(session: GetRankedSession, request) -> bool:
    user = getattr(request, "user", None)
    return bool(
        session.owner_id
        and getattr(user, "is_authenticated", False)
        and int(user.id) == int(session.owner_id)
    )


def _host_ok(session: GetRankedSession, request) -> bool:
    if _owner_ok(session, request):
        return True
    hdr = request.headers.get(HOST_TOKEN_HEADER, "").strip()
    return bool(hdr) and hdr == str(session.host_secret)


def _display_name_taken(players: list[GetRankedPlayer], name: str) -> bool:
    folded = name.casefold()
    return any(p.display_name.casefold() == folded for p in players)


def _next_seat_order(session: GetRankedSession) -> int:
    top = GetRankedPlayer.objects.filter(session_id=session.id).aggregate(m=Max("seat_order"))["m"]
    return 0 if top is None else int(top) + 1


def _require_staff(request) -> Response | None:
    if not getattr(request.user, "is_authenticated", False):
        return _bad("Authentication credentials were not provided.", 401)
    if not getattr(request.user, "is_staff", False):
        return _bad("Staff access required.", 403)
    return None


def _version_not_modified_response(session: GetRankedSession, request) -> Response | None:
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
    session: GetRankedSession,
    players: list[GetRankedPlayer],
    player: GetRankedPlayer | None = None,
    *,
    viewer_is_owner: bool = False,
) -> dict:
    payload = GetRankedSessionPublicSerializer(
        session, context={"players_ordered": players, "viewer_is_owner": viewer_is_owner}
    ).data
    if player is not None:
        payload["state"] = hand_view(session, players, player)
        if session.status == Status.ENDED and player.user_id:
            payload["state"]["your_lifetime"] = lifetime_stats_for_user(int(player.user_id))
    return payload


def _player_payload(session: GetRankedSession, player: GetRankedPlayer) -> dict:
    return GetRankedPlayerSerializer(
        player, context=players_serializer_context(session, [player])
    ).data


@api_view(["GET"])
@permission_classes([AllowAny])
def health(request):
    return Response({"app": "getranked", "ok": True})


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def create_session(request):
    """Create a room; the creator also takes the first seat. host_secret/player_secret returned once."""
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
        session = GetRankedSession.objects.create(
            short_code=_generate_short_code(),
            status=Status.LOBBY,
            owner=request.user,
            tv_hosted=tv_hosted,
            mode=data.get("mode") or constants.DEFAULT_MODE,
            rounds_per_player=int(
                data.get("rounds_per_player") or constants.DEFAULT_ROUNDS_PER_PLAYER
            ),
        )
        player = None
        if not tv_hosted:
            player = GetRankedPlayer.objects.create(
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
    body = _session_payload(session, players, player, viewer_is_owner=True)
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
    seat = GetRankedPlayer.objects.filter(session_id=session.id, user_id=request.user.id).first()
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


def _serialize_my_session_row(session: GetRankedSession, user, guest) -> dict:
    players = list(session.players.all())
    result_payload: dict | None = None
    try:
        res = session.result
        result_payload = {
            "mode": res.mode,
            "group_points": res.group_points,
            "possible_points": res.possible_points,
            "grade": collab_grade(res.group_points, res.possible_points),
            "rounds": res.rounds,
            "winner_names": [
                row.get("display_name", "") for row in res.scores_snapshot or [] if row.get("is_winner")
            ],
        }
    except ObjectDoesNotExist:
        pass
    mine = my_seat_for_viewer(players, user, guest)
    uid = getattr(user, "id", None)
    return {
        "short_code": session.short_code,
        "status": session.status,
        "mode": session.mode,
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
        GetRankedSession.objects.filter(sessions_mine_q(user, guest))
        .distinct()
        .select_related("result")
        .prefetch_related(
            Prefetch("players", queryset=GetRankedPlayer.objects.order_by("seat_order", "id"))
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
    seat = find_reclaimable_seat(GetRankedPlayer, session.id, user, guest)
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
        existing, blocked = join_seat_decision(GetRankedPlayer, session.id, user, guest)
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
            player = GetRankedPlayer.objects.create(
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
    notify_getranked_session(session.short_code, state_version=session.state_version)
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
    resp = Response(
        _session_payload(
            session,
            ordered_players(session),
            viewer_is_owner=_owner_ok(session, request),
        )
    )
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
    resp = Response(
        _session_payload(session, players, player, viewer_is_owner=_owner_ok(session, request))
    )
    resp["ETag"] = f'"{session.state_version}"'
    return resp


# ---------------------------------------------------------------------------
# Session actions
# ---------------------------------------------------------------------------


def _is_subject(state: dict, actor: GetRankedPlayer) -> bool:
    sid = state.get("subject_player_id")
    return sid is not None and int(sid) == actor.id


def _act_start_game(session, state, players, data, **_):
    if session.status != Status.LOBBY:
        return _bad("Game already started.")
    seated = [p for p in players if not p.host_paused]
    if len(seated) < constants.MIN_PLAYERS:
        return _bad(f"At least {constants.MIN_PLAYERS} players are required.")
    rounds_per_player = constants.rounds_per_player_for_table(
        len(seated), data.get("rounds_per_player") or session.rounds_per_player
    )
    needed = (constants.round_count_for_table(len(seated), rounds_per_player) or 0) * (
        constants.CARDS_PER_ROUND
    )
    if available_topic_count(session) < needed:
        return _bad(
            f"Not enough topics to deal {needed} cards. Ask a staff member to add some, "
            "or pick fewer rounds per player."
        )
    start_game(
        session, players, mode=data.get("mode"), rounds_per_player=data.get("rounds_per_player")
    )
    state.clear()
    state.update(session.state)
    return None


def _act_set_options(session, data, **_):
    if session.status != Status.LOBBY:
        return _bad("Options can only be changed in the lobby.")
    if data.get("mode") is None and data.get("rounds_per_player") is None:
        return _bad("Provide mode and/or rounds_per_player.")
    if data.get("mode") is not None:
        session.mode = data["mode"]
    if data.get("rounds_per_player") is not None:
        session.rounds_per_player = int(data["rounds_per_player"])
    return None


def _act_submit_ranking(session, state, actor, data, **_):
    if session.status != Status.RANKING:
        return _bad("Rankings can only be submitted while ranking is open.")
    if is_collaborative(session, state) and not _is_subject(state, actor):
        return _bad("In collaborative mode, guessers build the shared ranking together.")
    if not _is_subject(state, actor) and guessers_waiting_for_subject(session, state):
        return _bad("Wait for the Subject to lock in their ranking.")
    if (
        _is_subject(state, actor)
        and subject_ranks_first(session, state)
        and str(actor.id) in (state.get("rankings") or {})
    ):
        return _bad("Your ranking is locked in and cannot be changed.")
    try:
        ranking = validate_ranking(state, data.get("ranking"))
    except ValueError as exc:
        return _bad(str(exc))
    state.setdefault("rankings", {})[str(actor.id)] = ranking
    stamp_ranking_lock(session, state, actor.id)
    return None


def _require_collab_guesser(session, state, actor) -> Response | None:
    if session.status != Status.RANKING:
        return _bad("Ranking is not open.")
    if not is_collaborative(session, state):
        return _bad("The shared ranking is only used in collaborative mode.")
    if _is_subject(state, actor):
        return _bad("The Subject ranks privately this round.", 403)
    return None


def _require_ranker(session, state, players, actor) -> Response | None:
    err = _require_collab_guesser(session, state, actor)
    if err is not None:
        return err
    if guessers_waiting_for_subject(session, state):
        return _bad("Wait for the Subject to lock in their ranking.")
    if ranker_id_for(state, players) != actor.id:
        return _bad("Only the Ranker can change or confirm the group's ranking.", 403)
    if ranker_confirmed(state):
        return _bad("The group's ranking is already confirmed.")
    return None


def _act_update_shared_ranking(session, state, players, actor, data, **_):
    err = _require_ranker(session, state, players, actor)
    if err is not None:
        return err
    try:
        ranking = validate_ranking(state, data.get("ranking"))
    except ValueError as exc:
        return _bad(str(exc))
    state["shared_ranking"] = ranking
    return None


def _act_confirm_shared_ranking(session, state, players, actor, **_):
    err = _require_ranker(session, state, players, actor)
    if err is not None:
        return err
    state["ranker_confirmed"] = True
    stamp_ranker_confirm(state)
    return None


def _act_assume_ranker(session, state, players, actor, **_):
    err = _require_collab_guesser(session, state, actor)
    if err is not None:
        return err
    if ranker_id_for(state, players) == actor.id:
        return _bad("You are already the Ranker.")
    if ranker_confirmed(state):
        return _bad("The group's ranking is already confirmed.")
    if not ranker_is_away(state, players, session.status):
        return _bad("The Ranker is here.", status.HTTP_409_CONFLICT)
    state["ranker_player_id"] = actor.id
    return None


def _act_skip_card(session, state, actor, data, **_):
    if session.status != Status.RANKING:
        return _bad("Cards can only be skipped while ranking is open.")
    if not _is_subject(state, actor):
        return _bad("Only the Subject can skip a card.", 403)
    if state.get("skip_used"):
        return _bad("You already skipped a card this round.")
    if subject_ranks_first(session, state) and str(actor.id) in (state.get("rankings") or {}):
        return _bad("Your ranking is locked in, so the cards cannot be changed.")
    if data.get("topic_id") is None:
        return _bad("topic_id is required.")
    topic_id = int(data["topic_id"])
    if topic_id not in card_ids(state):
        return _bad("That card is not on the table.")
    if not apply_skip_card(session, state, topic_id):
        return _bad("No replacement cards are left.", status.HTTP_409_CONFLICT)
    return None


def _act_downvote_card(session, state, actor, data, **_):
    if session.status not in IN_GAME_STATUSES:
        return _bad("There are no cards to downvote right now.")
    if data.get("topic_id") is None:
        return _bad("topic_id is required.")
    if not _is_subject(state, actor) and guessers_waiting_for_subject(session, state):
        return _bad("Wait for the Subject to lock in their ranking.")
    topic_id = int(data["topic_id"])
    if topic_id not in card_ids(state):
        return _bad("That card is not on the table.")
    mine = (state.setdefault("downvotes", {})).setdefault(str(actor.id), [])
    if topic_id in mine:
        return _bad("You already downvoted that card this round.")
    mine.append(topic_id)
    GetRankedTopic.objects.filter(id=topic_id).update(downvote_count=F("downvote_count") + 1)
    return None


def _act_next_round(session, state, players, actor, **_):
    if session.status != Status.REVEAL:
        return _bad("The round is not finished yet.")
    designated = designated_next_actor_id(state, players, session.status, session.round_count)
    if designated is None or designated != actor.id:
        return _bad("It is not your turn to continue.", 403)
    is_final = int(state.get("round") or 0) >= int(session.round_count)
    mode = session_mode(session, state)
    if not is_final and table_blocked(active_players(players, session.status), mode):
        return _bad(
            f"Waiting for at least {constants.min_active_for_mode(mode)} connected players.",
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
        min_active = constants.min_active_for_mode(session_mode(session, state))
        if len(remaining) < min_active:
            return _bad(f"Pausing would leave fewer than {min_active} active players.")
    target.host_paused = bool(paused_flag)
    target.save(update_fields=["host_paused", "updated_at"])
    return None


def _act_remove_player(session, state, players, data, **_):
    target_id = data.get("target_player_id")
    if target_id is None:
        return _bad("target_player_id is required.")
    if session.status != Status.LOBBY:
        return _bad("Players can only be removed before the game starts.")
    target = next((p for p in players if p.id == int(target_id)), None)
    if target is None:
        return _bad("Player not found in this session.")
    host_id = state.get("host_player_id")
    if host_id is not None and int(host_id) == target.id:
        return _bad("The room creator cannot be removed.")
    target.delete()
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
    "set_options": _act_set_options,
    "submit_ranking": _act_submit_ranking,
    "update_shared_ranking": _act_update_shared_ranking,
    "confirm_shared_ranking": _act_confirm_shared_ranking,
    "assume_ranker": _act_assume_ranker,
    "skip_card": _act_skip_card,
    "downvote_card": _act_downvote_card,
    "next_round": _act_next_round,
    "set_player_paused": _act_set_player_paused,
    "remove_player": _act_remove_player,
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

    session = GetRankedSession.objects.get(id=session_id)
    players = ordered_players(session)
    notify_getranked_session(session.short_code, state_version=session.state_version)
    viewer = _player_from_request(players, request)
    resp = Response(
        _session_payload(session, players, viewer, viewer_is_owner=_owner_ok(session, request))
    )
    resp["ETag"] = f'"{session.state_version}"'
    return resp


# ---------------------------------------------------------------------------
# Content admin + proposals
# ---------------------------------------------------------------------------


def _filtered_topics_qs(request):
    qs = GetRankedTopic.objects.filter(deleted_at__isnull=True)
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
    return qs.select_related("proposed_by__profile").annotate(
        _pend=Case(
            When(review_status=ReviewStatus.PENDING, then=0),
            default=1,
            output_field=IntegerField(),
        )
    )


def _patch_topic(request, topic: GetRankedTopic) -> Response:
    """Pending→approved/rejected goes through actions.py so Slack DMs and Rank and File stay in sync."""
    data = request.data
    target = data.get("review_status")
    prev_status = topic.review_status
    resolving = prev_status == ReviewStatus.PENDING and target in (
        ReviewStatus.APPROVED,
        ReviewStatus.REJECTED,
    )
    edits = (
        {k: v for k, v in data.items() if k not in ("review_status", "is_active")} if resolving else data
    )
    with transaction.atomic():
        if edits or not resolving:
            serializer = GetRankedTopicAdminSerializer(topic, data=edits, partial=True)
            serializer.is_valid(raise_exception=True)
            topic = serializer.save()
        if resolving:
            fn = approve_proposed_topic if target == ReviewStatus.APPROVED else reject_proposed_topic
            try:
                topic = fn(staff_user=request.user, topic_id=topic.id)
            except GetRankedActionError as exc:
                transaction.set_rollback(True)
                return _bad(exc.message, exc.status_code)
        elif (
            topic.review_status == ReviewStatus.APPROVED
            and prev_status != ReviewStatus.APPROVED
            and topic.proposed_by_id is not None
        ):
            from achievements.services import evaluate_getranked_rank_and_file_for_user

            evaluate_getranked_rank_and_file_for_user(int(topic.proposed_by_id))
    return Response(GetRankedTopicAdminSerializer(topic).data)


def _require_getranked_completion(request) -> Response | None:
    from users.models import Profile

    profile = Profile.objects.filter(user_id=request.user.id).first()
    if profile is None or not getattr(profile, "getranked_completed_session", False):
        return _bad(
            "You must complete at least one full Get Ranked! game before proposing topics.",
            status.HTTP_403_FORBIDDEN,
        )
    return None


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def propose_topic(request):
    gate = _require_getranked_completion(request)
    if gate is not None:
        return gate
    serializer = GetRankedTopicProposeSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    try:
        with transaction.atomic():
            topic = GetRankedTopic.objects.create(
                **serializer.validated_data,
                review_status=ReviewStatus.PENDING,
                is_active=False,
                proposed_by=request.user,
            )
    except IntegrityError:
        return _bad("That topic already exists.")
    from slack_integration.staff_notify import notify_staff_getranked_topic_proposed
    from users.staff_slack_hooks import schedule_staff_slack_notify

    schedule_staff_slack_notify(notify_staff_getranked_topic_proposed, topic=topic)
    return Response(GetRankedTopicAdminSerializer(topic).data, status=201)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def admin_pending_count(request):
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    topics = GetRankedTopic.objects.filter(
        review_status=ReviewStatus.PENDING, deleted_at__isnull=True
    ).count()
    return Response({"pending_topics": topics, "pending_count": topics})


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def admin_topics(request):
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    if request.method == "GET":
        qs = _filtered_topics_qs(request).order_by("_pend", "text", "id")
        return Response(GetRankedTopicAdminSerializer(qs, many=True).data)

    serializer = GetRankedTopicAdminSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    topic = serializer.save(review_status=ReviewStatus.APPROVED, proposed_by=None, deleted_at=None)
    return Response(GetRankedTopicAdminSerializer(topic).data, status=201)


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def admin_topic_detail(request, topic_id: int):
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    topic = get_object_or_404(GetRankedTopic, id=topic_id, deleted_at__isnull=True)
    if request.method == "DELETE":
        topic.deleted_at = timezone.now()
        topic.save(update_fields=["deleted_at", "updated_at"])
        return Response(status=204)
    return _patch_topic(request, topic)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def admin_topics_bulk_import(request):
    """Body: {text}. One topic per line (leading bullets stripped); case-insensitive duplicates skipped."""
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    text = str(request.data.get("text", "")).strip()
    if not text:
        return _bad("Missing bulk import text.")

    rows: list[str] = []
    errors: list[dict] = []
    for index, raw in enumerate(_BULK_SPLIT_RE.split(text), start=1):
        raw = _BULLET_PREFIX_RE.sub("", raw)
        if not raw.strip():
            continue
        try:
            rows.append(validate_text_field("text", raw, max_length=constants.TOPIC_TEXT_MAX))
        except ValueError as exc:
            errors.append({"item": index, "text": raw.strip(), "error": str(exc)})
    if errors:
        return Response({"detail": "Bulk import parse failed.", "errors": errors}, status=400)

    existing = {
        t.casefold()
        for t in GetRankedTopic.objects.filter(deleted_at__isnull=True).values_list("text", flat=True)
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
            created.append(GetRankedTopic.objects.create(text=row_text))
    return Response(
        {
            "created_count": len(created),
            "skipped_count": len(skipped),
            "skipped": skipped,
            "topics": GetRankedTopicAdminSerializer(created, many=True).data,
        },
        status=201,
    )
