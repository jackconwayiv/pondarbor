"""Shared Blink Twice proposal review mutations for REST API and Slack interactions."""

from __future__ import annotations

from django.contrib.auth import get_user_model
from django.db import models
from django.shortcuts import get_object_or_404

from blinktwice.models import BlinkTwicePrompt, BlinkTwiceWord, ReviewStatus
from slack_integration.dm_queue import (
    EVENT_STAFF_BLINKTWICE_PROMPT,
    EVENT_STAFF_BLINKTWICE_WORD,
    cancel_slack_dm_queue_items,
    ref_blinktwice_prompt,
    ref_blinktwice_word,
)

User = get_user_model()


class BlinkTwiceActionError(Exception):
    def __init__(self, message: str, status_code: int = 400):
        self.message = message
        self.status_code = status_code
        super().__init__(message)


def _require_staff_user(user: User) -> None:
    if not getattr(user, "is_staff", False):
        raise BlinkTwiceActionError("Staff access required.", status_code=403)


def _review(
    *,
    staff_user: User,
    model: type[models.Model],
    pk: int,
    label: str,
    approve: bool,
    event_type: str,
    ref_key: str,
):
    _require_staff_user(staff_user)
    row = get_object_or_404(model.objects.all(), pk=pk)
    if row.deleted_at is not None:
        raise BlinkTwiceActionError(f"That {label} is no longer available.")
    if row.review_status != ReviewStatus.PENDING:
        raise BlinkTwiceActionError(f"That {label} is no longer pending review.")
    row.review_status = ReviewStatus.APPROVED if approve else ReviewStatus.REJECTED
    row.is_active = approve
    row.save(update_fields=["review_status", "is_active", "updated_at"])
    if approve and row.proposed_by_id is not None:
        from achievements.services import evaluate_blinktwice_tipster_for_user

        evaluate_blinktwice_tipster_for_user(int(row.proposed_by_id))
    cancel_slack_dm_queue_items(event_type=event_type, ref_key=ref_key)
    return row


def approve_proposed_word(*, staff_user: User, word_id: int) -> BlinkTwiceWord:
    return _review(
        staff_user=staff_user,
        model=BlinkTwiceWord,
        pk=word_id,
        label="word",
        approve=True,
        event_type=EVENT_STAFF_BLINKTWICE_WORD,
        ref_key=ref_blinktwice_word(word_id),
    )


def reject_proposed_word(*, staff_user: User, word_id: int) -> BlinkTwiceWord:
    return _review(
        staff_user=staff_user,
        model=BlinkTwiceWord,
        pk=word_id,
        label="word",
        approve=False,
        event_type=EVENT_STAFF_BLINKTWICE_WORD,
        ref_key=ref_blinktwice_word(word_id),
    )


def approve_proposed_prompt(*, staff_user: User, prompt_id: int) -> BlinkTwicePrompt:
    return _review(
        staff_user=staff_user,
        model=BlinkTwicePrompt,
        pk=prompt_id,
        label="prompt",
        approve=True,
        event_type=EVENT_STAFF_BLINKTWICE_PROMPT,
        ref_key=ref_blinktwice_prompt(prompt_id),
    )


def reject_proposed_prompt(*, staff_user: User, prompt_id: int) -> BlinkTwicePrompt:
    return _review(
        staff_user=staff_user,
        model=BlinkTwicePrompt,
        pk=prompt_id,
        label="prompt",
        approve=False,
        event_type=EVENT_STAFF_BLINKTWICE_PROMPT,
        ref_key=ref_blinktwice_prompt(prompt_id),
    )
