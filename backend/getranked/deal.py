"""Topic card dealing.

Never repeat a card inside a session, prefer the least-shown cards (lowest `times_shown`), and
choose uniformly at random within a tier.
"""

from __future__ import annotations

import random

from django.db.models import F, QuerySet

from getranked import constants
from getranked.models import GetRankedSession, GetRankedTopic, GetRankedTopicSession, ReviewStatus


def _dealable_topics(session: GetRankedSession) -> QuerySet[GetRankedTopic]:
    used_ids = GetRankedTopicSession.objects.filter(session_id=session.id).values("topic_id")
    return GetRankedTopic.objects.filter(
        is_active=True,
        review_status=ReviewStatus.APPROVED,
        deleted_at__isnull=True,
    ).exclude(id__in=used_ids)


def available_topic_count(session: GetRankedSession) -> int:
    return _dealable_topics(session).count()


def _mark_dealt(session: GetRankedSession, topic_ids: list[int]) -> None:
    GetRankedTopicSession.objects.bulk_create(
        [GetRankedTopicSession(topic_id=tid, session=session) for tid in topic_ids]
    )
    GetRankedTopic.objects.filter(id__in=topic_ids).update(times_shown=F("times_shown") + 1)


def draw_topics(
    session: GetRankedSession, n: int = constants.CARDS_PER_ROUND
) -> list[GetRankedTopic]:
    """`n` least-shown topics unused in this session (random within each tier); marks them dealt.

    Returns an empty list (and deals nothing) when fewer than `n` topics remain.
    """
    pool = list(_dealable_topics(session).values_list("id", "times_shown"))
    if len(pool) < n:
        return []
    random.shuffle(pool)
    pool.sort(key=lambda row: row[1])
    picked_ids = [tid for tid, _ in pool[:n]]
    _mark_dealt(session, picked_ids)
    by_id = GetRankedTopic.objects.in_bulk(picked_ids)
    return [by_id[tid] for tid in picked_ids]


def replace_topic(session: GetRankedSession, old_topic_id: int) -> GetRankedTopic | None:
    """Deal one fresh card in place of a skipped one; bumps the skipped card's `times_skipped`.

    Returns None (and changes nothing) when the pool is empty.
    """
    drawn = draw_topics(session, 1)
    if not drawn:
        return None
    GetRankedTopic.objects.filter(id=old_topic_id).update(times_skipped=F("times_skipped") + 1)
    return drawn[0]
