import copy
import random
import re
import string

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

from queries import constants
from queries.actions import (
    QueriesActionError,
    approve_proposed_prompt,
    reject_proposed_prompt,
)
from queries.deal import (
    available_prompt_count,
    available_solo_prompt_count,
    draw_solo_prompt,
    mark_solo_prompt_skipped,
)
from queries.gameplay import (
    IN_GAME_STATUSES,
    apply_next,
    apply_skip,
    close_stale_sessions,
    commit_session,
    end_session,
    hand_view,
    mark_enrolled,
    ordered_players,
    player_connected,
    skip_motion_ids,
    start_game,
    state_host_id,
)
from queries.models import (
    QueryHeart,
    QueryJournalEntry,
    QueryPlayer,
    QueryPrompt,
    QuerySession,
    QuerySoloSession,
    ReviewStatus,
)
from queries.realtime import notify_queries_session
from queries.serializers import (
    CreateSessionSerializer,
    JoinSessionSerializer,
    QueryJournalSaveSerializer,
    QueryPlayerSerializer,
    QueryPromptAdminSerializer,
    QueryPromptProposeSerializer,
    QuerySessionPublicSerializer,
    SessionActionSerializer,
    players_serializer_context,
)
from queries.validators import display_name_from_profile, validate_text_field

Status = QuerySession.Status

PLAYER_TOKEN_HEADER = "X-Queries-Player-Token"
HOST_TOKEN_HEADER = "X-Queries-Host-Token"

HOST_ACTIONS = frozenset(("start_game", "end_game"))

_MY_SESSIONS_LIMIT = 100
_BULK_SPLIT_RE = re.compile(r"[\n\r]+")
_BULLET_PREFIX_RE = re.compile(r"^\s*[-•*]+\s*")


def _bad(detail: str, code: int = status.HTTP_400_BAD_REQUEST) -> Response:
    return Response({"detail": detail}, status=code)


def _generate_short_code() -> str:
    alphabet = string.ascii_uppercase
    for _ in range(40):
        code = "".join(random.choice(alphabet) for _ in range(4))
        if not QuerySession.objects.filter(short_code=code).exists():
            return code
    raise RuntimeError("Unable to generate unique room code.")


def _pick_avatar_emoji(players: list[QueryPlayer]) -> str:
    used = {p.avatar_emoji for p in players}
    available = [e for e in constants.AVATAR_EMOJIS if e not in used]
    return random.choice(available or constants.AVATAR_EMOJIS)


def _load_session(code: str) -> QuerySession:
    return get_object_or_404(QuerySession, short_code=code.upper())


def _load_session_locked(code: str) -> QuerySession:
    return get_object_or_404(QuerySession.objects.select_for_update(), short_code=code.upper())


def _find_player_by_token(players: list[QueryPlayer], token: str) -> QueryPlayer | None:
    token = (token or "").strip()
    if not token:
        return None
    return next((p for p in players if str(p.player_secret) == token), None)


def _player_from_request(players: list[QueryPlayer], request) -> QueryPlayer | None:
    player = _find_player_by_token(players, request.headers.get(PLAYER_TOKEN_HEADER, ""))
    maybe_bind_request_guest(player, request)
    return player


def _host_ok(session: QuerySession, request) -> bool:
    hdr = request.headers.get(HOST_TOKEN_HEADER, "").strip()
    return bool(hdr) and hdr == str(session.host_secret)


def _display_name_taken(players: list[QueryPlayer], name: str) -> bool:
    folded = name.casefold()
    return any(p.display_name.casefold() == folded for p in players)


def _next_seat_order(session: QuerySession) -> int:
    top = QueryPlayer.objects.filter(session_id=session.id).aggregate(m=Max("seat_order"))["m"]
    return 0 if top is None else int(top) + 1


def _require_staff(request) -> Response | None:
    if not getattr(request.user, "is_authenticated", False):
        return _bad("Authentication credentials were not provided.", 401)
    if not getattr(request.user, "is_staff", False):
        return _bad("Staff access required.", 403)
    return None


def _request_user_id(request) -> int | None:
    user = getattr(request, "user", None)
    if user is not None and getattr(user, "is_authenticated", False):
        return int(user.id)
    return None


def _version_not_modified_response(session: QuerySession, request) -> Response | None:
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
    session: QuerySession,
    players: list[QueryPlayer],
    player: QueryPlayer | None = None,
    *,
    user_id: int | None = None,
) -> dict:
    payload = QuerySessionPublicSerializer(
        session, context={"players_ordered": players}
    ).data
    if player is not None:
        payload["state"] = hand_view(session, players, player, user_id=user_id or player.user_id)
    return payload


def _player_payload(session: QuerySession, player: QueryPlayer) -> dict:
    return QueryPlayerSerializer(
        player, context=players_serializer_context(session, [player])
    ).data


@api_view(["GET"])
@permission_classes([AllowAny])
def health(request):
    return Response({"app": "queries", "ok": True})


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def create_session(request):
    """Create a room; the creator also takes the first seat. host_secret/player_secret returned once."""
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
        session = QuerySession.objects.create(
            short_code=_generate_short_code(),
            status=Status.LOBBY,
            owner=request.user,
        )
        player = QueryPlayer.objects.create(
            session=session,
            user=request.user,
            guest=resolve_guest(request),
            display_name=display_name,
            avatar_emoji=_pick_avatar_emoji([]),
            seat_order=0,
        )
        session.state = {"host_player_id": player.id}
        session.save(update_fields=["state", "updated_at"])
        mark_enrolled(request.user.id)

    players = [player]
    body = _session_payload(session, players, player, user_id=request.user.id)
    body["host_secret"] = str(session.host_secret)
    body["player_secret"] = str(player.player_secret)
    body["player"] = _player_payload(session, player)
    return Response(body, status=status.HTTP_201_CREATED)


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def resume_host_session(request, code: str):
    session = _load_session(code)
    if session.owner_id is None:
        return _bad("This room has no host on file; it cannot be resumed.", 403)
    if session.owner_id != request.user.id:
        return _bad("You are not the host of this room.", 403)
    seat = QueryPlayer.objects.filter(session_id=session.id, user_id=request.user.id).first()
    return Response(
        {
            "short_code": session.short_code,
            "host_secret": str(session.host_secret),
            "player_secret": str(seat.player_secret) if seat else None,
            "status": session.status,
        }
    )


def _serialize_my_session_row(session: QuerySession, user, guest) -> dict:
    players = list(session.players.all())
    mine = my_seat_for_viewer(players, user, guest)
    uid = getattr(user, "id", None)
    return {
        "short_code": session.short_code,
        "status": session.status,
        "created_at": session.created_at,
        "updated_at": session.updated_at,
        "current_round": session.current_round,
        "is_owner": uid is not None and session.owner_id == uid,
        "player_names": [p.display_name for p in players],
        "ended_reason": session.ended_reason,
        "player_secret": str(mine.player_secret) if mine else None,
    }


@api_view(["GET"])
@permission_classes([AllowAny])
def list_my_sessions(request):
    user, guest, allowed = mine_access(request)
    if not allowed:
        return _bad("Sign in or continue as a guest to see your games.", status.HTTP_403_FORBIDDEN)
    close_stale_sessions()
    sessions = list(
        QuerySession.objects.filter(sessions_mine_q(user, guest))
        .distinct()
        .prefetch_related(
            Prefetch("players", queryset=QueryPlayer.objects.order_by("seat_order", "id"))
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
    seat = find_reclaimable_seat(QueryPlayer, session.id, user, guest)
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
        existing, blocked = join_seat_decision(QueryPlayer, session.id, user, guest)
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
        if _display_name_taken(players, display_name):
            return _bad("That name is already in the room.")
        if user is not None and any(p.user_id == user.id for p in players):
            return _bad("You already have a seat in this room.")
        try:
            player = QueryPlayer.objects.create(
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
        if user is not None:
            mark_enrolled(user.id)
    notify_queries_session(session.short_code, state_version=session.state_version)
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
    resp = Response(
        _session_payload(session, players, player, user_id=_request_user_id(request) or player.user_id)
    )
    resp["ETag"] = f'"{session.state_version}"'
    return resp


def _is_reader(state: dict, actor: QueryPlayer) -> bool:
    rid = state.get("reader_player_id")
    return rid is not None and int(rid) == actor.id


def _reader_player(players: list[QueryPlayer], state: dict) -> QueryPlayer | None:
    rid = state.get("reader_player_id")
    if rid is None:
        return None
    return next((p for p in players if p.id == int(rid)), None)


def _can_control_prompt(session, state, players, actor, request) -> bool:
    if _is_reader(state, actor):
        return True
    reader = _reader_player(players, state)
    if reader is not None and not player_connected(reader) and _host_ok(session, request):
        return True
    return False


def _act_start_game(session, state, players, **_):
    if session.status != Status.LOBBY:
        return _bad("Game already started.")
    if len(players) < constants.MIN_PLAYERS:
        return _bad(f"At least {constants.MIN_PLAYERS} players are required.")
    if available_prompt_count(session) < 1:
        return _bad("Not enough prompts to start. Ask a staff member to add some.")
    start_game(session, players)
    state.clear()
    state.update(session.state)
    return None


def _act_skip(session, state, players, actor, request, **_):
    if session.status != Status.PLAYING:
        return _bad("Skip is only allowed while a prompt is on the table.")
    if not _can_control_prompt(session, state, players, actor, request):
        return _bad("Only the reader can skip this prompt.", 403)
    apply_skip(session, state)
    return None


def _act_next(session, state, players, actor, request, **_):
    if session.status != Status.PLAYING:
        return _bad("The table is not in play.")
    if not _can_control_prompt(session, state, players, actor, request):
        return _bad("Only the reader can continue to the next round.", 403)
    if not apply_next(session, state, players):
        if session.status == Status.ENDED:
            return None
        return _bad("Waiting for a reader to reconnect.", status.HTTP_409_CONFLICT)
    return None


def _act_motion_skip(session, state, actor, **_):
    if session.status != Status.PLAYING:
        return _bad("Skip motions are only available while a prompt is on the table.")
    if _is_reader(state, actor):
        return _bad("The reader can skip without a motion.")
    motions = skip_motion_ids(state)
    if actor.id in motions:
        return _bad("You already motioned to skip this prompt.")
    motions.append(actor.id)
    state["skip_motion_player_ids"] = motions
    return None


def _act_resolve_skip(session, state, actor, data, **_):
    if session.status != Status.PLAYING:
        return _bad("There is no skip motion to resolve.")
    if not _is_reader(state, actor):
        return _bad("Only the reader can resolve a skip motion.", 403)
    if not skip_motion_ids(state):
        return _bad("No skip motion to resolve.")
    approve = data.get("approve")
    if approve is None:
        return _bad("approve (boolean) is required.")
    if approve:
        apply_skip(session, state)
    else:
        state["skip_motion_player_ids"] = []
    return None


def _act_toggle_heart(session, state, actor, request, **_):
    if session.status != Status.PLAYING:
        return _bad("Hearts are only available while a prompt is on the table.")
    user_id = _request_user_id(request) or actor.user_id
    if not user_id:
        return _bad("Sign in to heart prompts.", 403)
    prompt_id = state.get("prompt_id")
    if not prompt_id:
        return _bad("There is no prompt to heart.")
    existing = QueryHeart.objects.filter(user_id=user_id, prompt_id=int(prompt_id)).first()
    if existing:
        existing.delete()
    else:
        QueryHeart.objects.create(user_id=user_id, prompt_id=int(prompt_id))
    return None


def _act_end_game(session, state, **_):
    if session.status == Status.ENDED:
        return _bad("The game has already ended.")
    end_session(session, state, reason=constants.ENDED_HOST)
    return None


def _act_leave_game(session, state, actor, **_):
    if session.status != Status.LOBBY:
        return _bad("You can only leave before the game starts.")
    host_id = state_host_id(session)
    if host_id is not None and host_id == actor.id:
        return _bad("The room creator cannot leave their own room.")
    actor.delete()
    return None


ACTION_HANDLERS = {
    "start_game": _act_start_game,
    "skip": _act_skip,
    "next": _act_next,
    "motion_skip": _act_motion_skip,
    "resolve_skip": _act_resolve_skip,
    "toggle_heart": _act_toggle_heart,
    "end_game": _act_end_game,
    "leave_game": _act_leave_game,
}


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
        err = ACTION_HANDLERS[action_type](
            session=session,
            state=state,
            players=players,
            actor=actor,
            data=data,
            request=request,
        )
        if err is not None:
            transaction.set_rollback(True)
            return err

        commit_session(session, state)
        session_id = session.id

    session = QuerySession.objects.get(id=session_id)
    players = ordered_players(session)
    notify_queries_session(session.short_code, state_version=session.state_version)
    viewer = _player_from_request(players, request)
    resp = Response(
        _session_payload(
            session, players, viewer, user_id=_request_user_id(request) or (viewer.user_id if viewer else None)
        )
    )
    resp["ETag"] = f'"{session.state_version}"'
    return resp


def _filtered_prompts_qs(request):
    qs = QueryPrompt.objects.filter(deleted_at__isnull=True)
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


def _patch_prompt(request, prompt: QueryPrompt) -> Response:
    data = request.data
    target = data.get("review_status")
    prev_status = prompt.review_status
    resolving = prev_status == ReviewStatus.PENDING and target in (
        ReviewStatus.APPROVED,
        ReviewStatus.REJECTED,
    )
    edits = (
        {k: v for k, v in data.items() if k not in ("review_status", "is_active")} if resolving else data
    )
    with transaction.atomic():
        if edits or not resolving:
            serializer = QueryPromptAdminSerializer(prompt, data=edits, partial=True)
            serializer.is_valid(raise_exception=True)
            prompt = serializer.save()
        if resolving:
            fn = approve_proposed_prompt if target == ReviewStatus.APPROVED else reject_proposed_prompt
            try:
                prompt = fn(staff_user=request.user, prompt_id=prompt.id)
            except QueriesActionError as exc:
                transaction.set_rollback(True)
                return _bad(exc.message, exc.status_code)
    return Response(QueryPromptAdminSerializer(prompt).data)


def _require_queries_enrollment(request) -> Response | None:
    from users.models import Profile

    profile = Profile.objects.filter(user_id=request.user.id).first()
    if profile is None or not getattr(profile, "queries_enrolled_session", False):
        return _bad(
            "Join or start a Comfy Queries game before proposing prompts.",
            status.HTTP_403_FORBIDDEN,
        )
    return None


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def propose_prompt(request):
    gate = _require_queries_enrollment(request)
    if gate is not None:
        return gate
    serializer = QueryPromptProposeSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    try:
        with transaction.atomic():
            prompt = QueryPrompt.objects.create(
                **serializer.validated_data,
                review_status=ReviewStatus.PENDING,
                is_active=False,
                proposed_by=request.user,
            )
    except IntegrityError:
        return _bad("That prompt already exists.")
    from slack_integration.staff_notify import notify_staff_queries_prompt_proposed
    from users.staff_slack_hooks import schedule_staff_slack_notify

    schedule_staff_slack_notify(notify_staff_queries_prompt_proposed, prompt=prompt)
    return Response(QueryPromptAdminSerializer(prompt).data, status=201)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def admin_pending_count(request):
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    prompts = QueryPrompt.objects.filter(
        review_status=ReviewStatus.PENDING, deleted_at__isnull=True
    ).count()
    return Response({"pending_prompts": prompts, "pending_count": prompts})


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def admin_prompts(request):
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    if request.method == "GET":
        qs = _filtered_prompts_qs(request).order_by("_pend", "text", "id")
        return Response(QueryPromptAdminSerializer(qs, many=True).data)

    serializer = QueryPromptAdminSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    prompt = serializer.save(review_status=ReviewStatus.APPROVED, proposed_by=None, deleted_at=None)
    return Response(QueryPromptAdminSerializer(prompt).data, status=201)


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def admin_prompt_detail(request, prompt_id: int):
    staff_err = _require_staff(request)
    if staff_err is not None:
        return staff_err
    prompt = get_object_or_404(QueryPrompt, id=prompt_id, deleted_at__isnull=True)
    if request.method == "DELETE":
        prompt.deleted_at = timezone.now()
        prompt.save(update_fields=["deleted_at", "updated_at"])
        return Response(status=204)
    return _patch_prompt(request, prompt)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def admin_prompts_bulk_import(request):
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
            rows.append(validate_text_field("text", raw, max_length=constants.PROMPT_TEXT_MAX))
        except ValueError as exc:
            errors.append({"item": index, "text": raw.strip(), "error": str(exc)})
    if errors:
        return Response({"detail": "Bulk import parse failed.", "errors": errors}, status=400)

    existing = {
        t.casefold()
        for t in QueryPrompt.objects.filter(deleted_at__isnull=True).values_list("text", flat=True)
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
            created.append(QueryPrompt.objects.create(text=row_text))
    return Response(
        {
            "created_count": len(created),
            "skipped_count": len(skipped),
            "skipped": skipped,
            "prompts": QueryPromptAdminSerializer(created, many=True).data,
        },
        status=201,
    )


@api_view(["GET"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def list_hearts(request):
    hearts = (
        QueryHeart.objects.filter(user_id=request.user.id, prompt__deleted_at__isnull=True)
        .select_related("prompt")
        .order_by("-created_at", "-id")
    )
    return Response(
        [
            {
                "id": heart.prompt_id,
                "text": heart.prompt.text,
                "hearted_at": heart.created_at,
            }
            for heart in hearts
        ]
    )


def _solo_payload(solo: QuerySoloSession) -> dict:
    prompt = solo.current_prompt
    entry = None
    has_hearted = False
    if prompt is not None:
        entry = QueryJournalEntry.objects.filter(user_id=solo.user_id, prompt_id=prompt.id).first()
        has_hearted = QueryHeart.objects.filter(user_id=solo.user_id, prompt_id=prompt.id).exists()
    return {
        "exhausted": solo.exhausted or prompt is None,
        "prompt": {"id": prompt.id, "text": prompt.text} if prompt is not None else None,
        "journal": {
            "body": entry.body if entry else "",
            "shared": bool(entry.shared) if entry else False,
        },
        "has_hearted": has_hearted,
        "available_prompt_count": available_solo_prompt_count(solo),
    }


def _ensure_solo_prompt(solo: QuerySoloSession) -> QuerySoloSession:
    if solo.current_prompt_id and not solo.exhausted:
        return solo
    prompt = draw_solo_prompt(solo)
    if prompt is None:
        solo.current_prompt = None
        solo.exhausted = True
        solo.save(update_fields=["current_prompt", "exhausted", "updated_at"])
        return solo
    solo.current_prompt = prompt
    solo.exhausted = False
    solo.save(update_fields=["current_prompt", "exhausted", "updated_at"])
    return solo


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def solo_start(request):
    mark_enrolled(request.user.id)
    with transaction.atomic():
        solo, _created = QuerySoloSession.objects.select_for_update().get_or_create(user=request.user)
        if solo.exhausted:
            solo.exhausted = False
            solo.current_prompt = None
            solo.save(update_fields=["exhausted", "current_prompt", "updated_at"])
            solo.prompt_usages.all().delete()
        solo = _ensure_solo_prompt(solo)
    return Response(_solo_payload(solo))


@api_view(["GET"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def solo_state(request):
    solo = QuerySoloSession.objects.filter(user=request.user).select_related("current_prompt").first()
    if solo is None:
        return Response(
            {
                "exhausted": False,
                "prompt": None,
                "journal": {"body": "", "shared": False},
                "has_hearted": False,
                "available_prompt_count": QueryPrompt.objects.filter(
                    is_active=True,
                    review_status=ReviewStatus.APPROVED,
                    deleted_at__isnull=True,
                ).count(),
            }
        )
    return Response(_solo_payload(solo))


def _save_solo_journal(user, prompt: QueryPrompt, data: dict) -> QueryJournalEntry:
    serializer = QueryJournalSaveSerializer(data=data)
    serializer.is_valid(raise_exception=True)
    body = serializer.validated_data.get("body") or ""
    shared = bool(serializer.validated_data.get("shared"))
    entry, _created = QueryJournalEntry.objects.update_or_create(
        user=user,
        prompt=prompt,
        defaults={"body": body, "shared": shared},
    )
    return entry


@api_view(["POST"])
@permission_classes([IsAuthenticated, IsApprovedUser])
def solo_action(request):
    action_type = str(request.data.get("type") or "").strip()
    if action_type not in {"save", "next", "skip", "heart"}:
        return _bad("Unknown solo action.")
    with transaction.atomic():
        solo = (
            QuerySoloSession.objects.select_for_update()
            .select_related("current_prompt")
            .filter(user=request.user)
            .first()
        )
        if solo is None:
            return _bad("Start solo mode first.")
        prompt = solo.current_prompt
        if action_type == "heart":
            if prompt is None:
                return _bad("There is no prompt to heart.")
            existing = QueryHeart.objects.filter(user=request.user, prompt=prompt).first()
            if existing:
                existing.delete()
            else:
                QueryHeart.objects.create(user=request.user, prompt=prompt)
            return Response(_solo_payload(solo))
        if prompt is None:
            return _bad("There are no more prompts.")
        if action_type == "save":
            _save_solo_journal(request.user, prompt, request.data)
            return Response(_solo_payload(solo))
        if "body" in request.data or "shared" in request.data:
            _save_solo_journal(request.user, prompt, request.data)
        if action_type == "skip":
            mark_solo_prompt_skipped(solo, prompt.id)
        solo.current_prompt = None
        solo.save(update_fields=["current_prompt", "updated_at"])
        solo = _ensure_solo_prompt(solo)
    return Response(_solo_payload(solo))
