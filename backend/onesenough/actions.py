"""Shared One's Enough proposal review mutations for REST API and Slack interactions."""

from __future__ import annotations

from django.contrib.auth import get_user_model
from django.shortcuts import get_object_or_404

from onesenough.models import OnesEnoughSecretWord, ReviewStatus
from slack_integration.dm_queue import (
    EVENT_STAFF_ONESENOUGH_WORD,
    cancel_slack_dm_queue_items,
    ref_onesenough_word,
)

User = get_user_model()


class OnesEnoughActionError(Exception):
    def __init__(self, message: str, status_code: int = 400):
        self.message = message
        self.status_code = status_code
        super().__init__(message)


def _require_staff_user(user: User) -> None:
    if not getattr(user, "is_staff", False):
        raise OnesEnoughActionError("Staff access required.", status_code=403)


def _review_secret_word(*, staff_user: User, word_id: int, approve: bool) -> OnesEnoughSecretWord:
    _require_staff_user(staff_user)
    word = get_object_or_404(OnesEnoughSecretWord.objects.all(), pk=word_id)
    if word.deleted_at is not None:
        raise OnesEnoughActionError("That word is no longer available.")
    if word.review_status != ReviewStatus.PENDING:
        raise OnesEnoughActionError("That word is no longer pending review.")
    word.review_status = ReviewStatus.APPROVED if approve else ReviewStatus.REJECTED
    word.is_active = approve
    word.save(update_fields=["review_status", "is_active", "updated_at"])
    if approve and word.proposed_by_id is not None:
        from achievements.services import evaluate_onesenough_one_more_for_user

        evaluate_onesenough_one_more_for_user(int(word.proposed_by_id))
    cancel_slack_dm_queue_items(
        event_type=EVENT_STAFF_ONESENOUGH_WORD, ref_key=ref_onesenough_word(word_id)
    )
    return word


def approve_proposed_secret_word(*, staff_user: User, word_id: int) -> OnesEnoughSecretWord:
    return _review_secret_word(staff_user=staff_user, word_id=word_id, approve=True)


def reject_proposed_secret_word(*, staff_user: User, word_id: int) -> OnesEnoughSecretWord:
    return _review_secret_word(staff_user=staff_user, word_id=word_id, approve=False)
