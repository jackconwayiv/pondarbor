"""Secret word and waiting marquee dealing.

Both decks follow the same rule: never repeat inside a session, pick from the least-used tier
(lowest lifetime counter), and choose uniformly at random within that tier.
"""

from __future__ import annotations

import random

from django.db.models import F, QuerySet

from onesenough.models import (
    OnesEnoughMarqueeSession,
    OnesEnoughSecretWord,
    OnesEnoughSession,
    OnesEnoughSuggestAxis,
    OnesEnoughWaitingMarquee,
    OnesEnoughWordSession,
    ReviewStatus,
)


def _dealable_words(session: OnesEnoughSession) -> QuerySet[OnesEnoughSecretWord]:
    used_ids = OnesEnoughWordSession.objects.filter(session_id=session.id).values("word_id")
    return OnesEnoughSecretWord.objects.filter(
        is_active=True,
        review_status=ReviewStatus.APPROVED,
        deleted_at__isnull=True,
    ).exclude(id__in=used_ids)


def _dealable_marquees(session: OnesEnoughSession) -> QuerySet[OnesEnoughWaitingMarquee]:
    used_ids = OnesEnoughMarqueeSession.objects.filter(session_id=session.id).values("marquee_id")
    return OnesEnoughWaitingMarquee.objects.filter(
        is_active=True,
        review_status=ReviewStatus.APPROVED,
        deleted_at__isnull=True,
    ).exclude(id__in=used_ids)


def _pick_least_used(pool: QuerySet, counter_field: str):
    """Random row among those sharing the minimum `counter_field`; None when the pool is empty."""
    lowest = pool.order_by(counter_field).values_list(counter_field, flat=True).first()
    if lowest is None:
        return None
    tier_ids = list(pool.filter(**{counter_field: lowest}).values_list("id", flat=True))
    return pool.model.objects.get(id=random.choice(tier_ids))


def available_secret_word_count(session: OnesEnoughSession) -> int:
    return _dealable_words(session).count()


def draw_secret_word(session: OnesEnoughSession) -> OnesEnoughSecretWord | None:
    """Least-dealt word unused in this session (random within tier); marks it dealt."""
    word = _pick_least_used(_dealable_words(session), "times_dealt")
    if word is None:
        return None
    OnesEnoughWordSession.objects.create(word=word, session=session)
    OnesEnoughSecretWord.objects.filter(id=word.id).update(times_dealt=F("times_dealt") + 1)
    return word


def draw_marquee(session: OnesEnoughSession) -> OnesEnoughWaitingMarquee | None:
    """Least-revealed marquee unused in this session (random within tier); marks it revealed."""
    marquee = _pick_least_used(_dealable_marquees(session), "times_revealed")
    if marquee is None:
        return None
    OnesEnoughMarqueeSession.objects.create(marquee=marquee, session=session)
    OnesEnoughWaitingMarquee.objects.filter(id=marquee.id).update(
        times_revealed=F("times_revealed") + 1
    )
    return marquee


def draw_suggest_pair() -> dict | None:
    """One least-shown label from each axis (random within tier); bumps both `times_shown`."""
    picks: dict[str, OnesEnoughSuggestAxis] = {}
    for axis in OnesEnoughSuggestAxis.Axis.values:
        row = _pick_least_used(OnesEnoughSuggestAxis.objects.filter(axis=axis), "times_shown")
        if row is None:
            return None
        picks[axis] = row
    OnesEnoughSuggestAxis.objects.filter(id__in=[r.id for r in picks.values()]).update(
        times_shown=F("times_shown") + 1
    )
    return {
        axis: {"id": row.id, "label": row.label} for axis, row in picks.items()
    }
