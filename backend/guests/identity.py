"""Guest identity helpers. A guest token is not authentication."""

from __future__ import annotations

import hashlib
import hmac
import secrets
from typing import Any

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone

from guests.models import GuestIdentity

GUEST_TOKEN_HEADER = "X-Pondarbor-Guest-Token"
GUEST_TOKEN_META = "HTTP_X_PONDARBOR_GUEST_TOKEN"


def hash_guest_secret(secret: str) -> str:
    return hmac.new(
        settings.SECRET_KEY.encode("utf-8"),
        secret.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def guest_token_from_request(request) -> str:
    header = ""
    if hasattr(request, "headers"):
        header = request.headers.get(GUEST_TOKEN_HEADER, "") or ""
    if not header:
        header = request.META.get(GUEST_TOKEN_META, "") or ""
    return header.strip()


def request_user(request):
    user = getattr(request, "user", None)
    if user is not None and getattr(user, "is_authenticated", False):
        return user
    return None


def resolve_guest(request) -> GuestIdentity | None:
    token = guest_token_from_request(request)
    if not token:
        return None
    guest = GuestIdentity.objects.filter(secret_hash=hash_guest_secret(token)).first()
    if guest is None:
        return None
    GuestIdentity.objects.filter(pk=guest.pk).update(last_seen_at=timezone.now())
    return guest


def create_guest_identity() -> tuple[GuestIdentity, str]:
    for _ in range(8):
        secret = secrets.token_urlsafe(32)
        try:
            guest = GuestIdentity.objects.create(secret_hash=hash_guest_secret(secret))
            return guest, secret
        except IntegrityError:
            continue
    raise RuntimeError("Unable to allocate a guest identity.")


def ensure_guest(request) -> tuple[GuestIdentity, str | None]:
    """Return the request guest, creating one when the header is missing or unknown.

    The raw secret is returned only when a new identity is minted.
    """
    existing = resolve_guest(request)
    if existing is not None:
        return existing, None
    return create_guest_identity()


def remember_guest_display_name(guest: GuestIdentity | None, display_name: str) -> None:
    if guest is None:
        return
    name = (display_name or "").strip()[:80]
    if not name or guest.display_name == name:
        return
    guest.display_name = name
    guest.save(update_fields=["display_name", "last_seen_at"])


def seat_reclaimable(seat, user, guest: GuestIdentity | None) -> bool:
    if seat is None:
        return False
    user_id = getattr(user, "id", None)
    if user_id is not None and seat.user_id == user_id:
        return True
    if guest is None or seat.guest_id != guest.id:
        return False
    # Same browser may reclaim after logout. A different signed-in account may not
    # take a seat that was already claimed onto someone else's user.
    if user_id is None:
        return True
    return seat.user_id is None or seat.user_id == user_id


def find_reclaimable_seat(player_model, session_id: int, user, guest: GuestIdentity | None):
    if user is not None:
        seat = player_model.objects.filter(session_id=session_id, user_id=user.id).first()
        if seat is not None:
            return seat
    if guest is None:
        return None
    seat = player_model.objects.filter(session_id=session_id, guest_id=guest.id).first()
    if seat_reclaimable(seat, user, guest):
        return seat
    return None


def guest_seat_blocked(player_model, session_id: int, user, guest: GuestIdentity | None) -> bool:
    if guest is None:
        return False
    seat = player_model.objects.filter(session_id=session_id, guest_id=guest.id).first()
    return seat is not None and not seat_reclaimable(seat, user, guest)


def join_seat_decision(player_model, session_id: int, user, guest: GuestIdentity | None):
    """Return (reclaimable_seat, blocked) with one seat lookup per identity."""
    user_id = getattr(user, "id", None)
    if user_id is not None:
        seat = player_model.objects.filter(session_id=session_id, user_id=user_id).first()
        if seat is not None:
            return seat, False
    if guest is None:
        return None, False
    seat = player_model.objects.filter(session_id=session_id, guest_id=guest.id).first()
    if seat is None:
        return None, False
    if seat_reclaimable(seat, user, guest):
        return seat, False
    return None, True


def bind_guest_to_seat(seat, guest: GuestIdentity | None) -> None:
    if seat is None or guest is None or seat.guest_id == guest.id:
        return
    if seat.guest_id is not None:
        return
    taken = (
        type(seat)
        .objects.filter(session_id=seat.session_id, guest_id=guest.id)
        .exclude(pk=seat.pk)
        .exists()
    )
    if taken:
        return
    seat.guest = guest
    try:
        seat.save(update_fields=["guest", "updated_at"])
    except IntegrityError:
        seat.refresh_from_db(fields=["guest"])


def maybe_bind_request_guest(seat, request) -> None:
    guest = resolve_guest(request)
    if guest is None:
        return
    bind_guest_to_seat(seat, guest)


def my_seat_for_viewer(players, user, guest: GuestIdentity | None):
    user_id = getattr(user, "id", None)
    if user_id is not None:
        mine = next((p for p in players if p.user_id == user_id), None)
        if mine is not None:
            return mine
    if guest is None:
        return None
    mine = next((p for p in players if p.guest_id == guest.id), None)
    if seat_reclaimable(mine, user, guest):
        return mine
    return None


def sessions_mine_q(user, guest: GuestIdentity | None):
    from django.db.models import Q

    query = Q()
    user_id = getattr(user, "id", None)
    if user_id is not None:
        query |= Q(owner_id=user_id) | Q(players__user_id=user_id)
    if guest is not None:
        query |= Q(players__guest_id=guest.id)
    return query


def mine_access(request) -> tuple[Any, GuestIdentity | None, bool]:
    """Return (user, guest, allowed). Guests may list seats; accounts still need approval."""
    user = request_user(request)
    guest = resolve_guest(request)
    from users.models import User

    approved = bool(
        user is not None and getattr(user, "account_status", None) == User.AccountStatus.APPROVED
    )
    return user, guest, approved or guest is not None


def attach_guest_secret(body: dict, new_secret: str | None) -> dict:
    if new_secret:
        body["guest_secret"] = new_secret
    return body


def claim_guest_seats_for_user(guest: GuestIdentity | None, user) -> None:
    if guest is None or user is None:
        return
    from blinktwice.models import BlinkTwicePlayer
    from getranked.models import GetRankedPlayer
    from onesenough.models import OnesEnoughPlayer
    from pondhop.models import PondhopPlayer
    from queries.models import QueryPlayer
    from whatif.models import WhatIfPlayer

    if guest.claimed_by_id is None:
        guest.claimed_by = user
        guest.save(update_fields=["claimed_by", "last_seen_at"])

    player_models = (
        WhatIfPlayer,
        BlinkTwicePlayer,
        OnesEnoughPlayer,
        GetRankedPlayer,
        QueryPlayer,
        PondhopPlayer,
    )
    for model in player_models:
        seats = list(model.objects.filter(guest_id=guest.id, user__isnull=True))
        for seat in seats:
            if model.objects.filter(session_id=seat.session_id, user_id=user.id).exists():
                continue
            seat.user = user
            try:
                with transaction.atomic():
                    seat.save(update_fields=["user", "updated_at"])
            except IntegrityError:
                continue
