"""Prompt dealing.

Never repeat a prompt inside a session, prefer the least-used prompts (lowest `times_used`),
and choose uniformly at random within a tier.
"""

from __future__ import annotations

import random

from django.db.models import F, QuerySet
from django.utils import timezone

from queries.models import (
    QueryPrompt,
    QueryPromptSession,
    QueryPromptSolo,
    QuerySession,
    QuerySoloSession,
    ReviewStatus,
)


def _dealable_prompts() -> QuerySet[QueryPrompt]:
    return QueryPrompt.objects.filter(
        is_active=True,
        review_status=ReviewStatus.APPROVED,
        deleted_at__isnull=True,
    )


def _dealable_for_session(session: QuerySession) -> QuerySet[QueryPrompt]:
    used_ids = QueryPromptSession.objects.filter(session_id=session.id).values("prompt_id")
    return _dealable_prompts().exclude(id__in=used_ids)


def _dealable_for_solo(solo: QuerySoloSession) -> QuerySet[QueryPrompt]:
    used_ids = QueryPromptSolo.objects.filter(solo_session_id=solo.id).values("prompt_id")
    return _dealable_prompts().exclude(id__in=used_ids)


def available_prompt_count(session: QuerySession) -> int:
    return _dealable_for_session(session).count()


def available_solo_prompt_count(solo: QuerySoloSession) -> int:
    return _dealable_for_solo(solo).count()


def _pick_least_used(pool: list[tuple[int, int]]) -> int | None:
    if not pool:
        return None
    random.shuffle(pool)
    pool.sort(key=lambda row: row[1])
    return pool[0][0]


def draw_prompt(session: QuerySession) -> QueryPrompt | None:
    """Deal one least-used prompt unused in this session; marks it dealt."""
    pool = list(_dealable_for_session(session).values_list("id", "times_used"))
    picked_id = _pick_least_used(pool)
    if picked_id is None:
        return None
    QueryPromptSession.objects.create(prompt_id=picked_id, session=session)
    QueryPrompt.objects.filter(id=picked_id).update(times_used=F("times_used") + 1)
    return QueryPrompt.objects.get(id=picked_id)


def mark_session_prompt_skipped(session: QuerySession, prompt_id: int) -> None:
    QueryPromptSession.objects.filter(session_id=session.id, prompt_id=prompt_id).update(
        skipped_at=timezone.now()
    )
    QueryPrompt.objects.filter(id=prompt_id).update(times_skipped=F("times_skipped") + 1)


def draw_solo_prompt(solo: QuerySoloSession) -> QueryPrompt | None:
    pool = list(_dealable_for_solo(solo).values_list("id", "times_used"))
    picked_id = _pick_least_used(pool)
    if picked_id is None:
        return None
    QueryPromptSolo.objects.create(prompt_id=picked_id, solo_session=solo)
    QueryPrompt.objects.filter(id=picked_id).update(times_used=F("times_used") + 1)
    return QueryPrompt.objects.get(id=picked_id)


def mark_solo_prompt_skipped(solo: QuerySoloSession, prompt_id: int) -> None:
    QueryPromptSolo.objects.filter(solo_session_id=solo.id, prompt_id=prompt_id).update(
        skipped_at=timezone.now()
    )
    QueryPrompt.objects.filter(id=prompt_id).update(times_skipped=F("times_skipped") + 1)
