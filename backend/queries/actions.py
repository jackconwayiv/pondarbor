"""Shared Comfy Queries proposal review mutations for REST API and Slack interactions."""

from __future__ import annotations

from django.contrib.auth import get_user_model
from django.shortcuts import get_object_or_404

from queries.models import QueryPrompt, ReviewStatus
from slack_integration.dm_queue import (
    EVENT_STAFF_QUERIES_PROMPT,
    cancel_slack_dm_queue_items,
    ref_queries_prompt,
)

User = get_user_model()


class QueriesActionError(Exception):
    def __init__(self, message: str, status_code: int = 400):
        self.message = message
        self.status_code = status_code
        super().__init__(message)


def _require_staff_user(user: User) -> None:
    if not getattr(user, "is_staff", False):
        raise QueriesActionError("Staff access required.", status_code=403)


def _review_prompt(*, staff_user: User, prompt_id: int, approve: bool) -> QueryPrompt:
    _require_staff_user(staff_user)
    prompt = get_object_or_404(QueryPrompt.objects.all(), pk=prompt_id)
    if prompt.deleted_at is not None:
        raise QueriesActionError("That prompt is no longer available.")
    if prompt.review_status != ReviewStatus.PENDING:
        raise QueriesActionError("That prompt is no longer pending review.")
    prompt.review_status = ReviewStatus.APPROVED if approve else ReviewStatus.REJECTED
    prompt.is_active = approve
    prompt.save(update_fields=["review_status", "is_active", "updated_at"])
    cancel_slack_dm_queue_items(
        event_type=EVENT_STAFF_QUERIES_PROMPT, ref_key=ref_queries_prompt(prompt_id)
    )
    return prompt


def approve_proposed_prompt(*, staff_user: User, prompt_id: int) -> QueryPrompt:
    return _review_prompt(staff_user=staff_user, prompt_id=prompt_id, approve=True)


def reject_proposed_prompt(*, staff_user: User, prompt_id: int) -> QueryPrompt:
    return _review_prompt(staff_user=staff_user, prompt_id=prompt_id, approve=False)
