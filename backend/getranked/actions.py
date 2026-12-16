"""Shared Get Ranked! proposal review mutations for REST API and Slack interactions."""

from __future__ import annotations

from django.contrib.auth import get_user_model
from django.shortcuts import get_object_or_404

from getranked.endgame import bump_user_stats
from getranked.models import GetRankedTopic, ReviewStatus
from slack_integration.dm_queue import (
    EVENT_STAFF_GETRANKED_TOPIC,
    cancel_slack_dm_queue_items,
    ref_getranked_topic,
)

User = get_user_model()


class GetRankedActionError(Exception):
    def __init__(self, message: str, status_code: int = 400):
        self.message = message
        self.status_code = status_code
        super().__init__(message)


def _require_staff_user(user: User) -> None:
    if not getattr(user, "is_staff", False):
        raise GetRankedActionError("Staff access required.", status_code=403)


def on_proposed_topic_approved(topic: GetRankedTopic) -> None:
    """Lifetime counter + Rank and File for the proposer (call once per pending→approved)."""
    if topic.proposed_by_id is None:
        return
    from achievements.services import evaluate_getranked_rank_and_file_for_user

    bump_user_stats(int(topic.proposed_by_id), topics_proposed_approved=1)
    evaluate_getranked_rank_and_file_for_user(int(topic.proposed_by_id))


def _review_topic(*, staff_user: User, topic_id: int, approve: bool) -> GetRankedTopic:
    _require_staff_user(staff_user)
    topic = get_object_or_404(GetRankedTopic.objects.all(), pk=topic_id)
    if topic.deleted_at is not None:
        raise GetRankedActionError("That topic is no longer available.")
    if topic.review_status != ReviewStatus.PENDING:
        raise GetRankedActionError("That topic is no longer pending review.")
    topic.review_status = ReviewStatus.APPROVED if approve else ReviewStatus.REJECTED
    topic.is_active = approve
    topic.save(update_fields=["review_status", "is_active", "updated_at"])
    if approve:
        on_proposed_topic_approved(topic)
    cancel_slack_dm_queue_items(
        event_type=EVENT_STAFF_GETRANKED_TOPIC, ref_key=ref_getranked_topic(topic_id)
    )
    return topic


def approve_proposed_topic(*, staff_user: User, topic_id: int) -> GetRankedTopic:
    return _review_topic(staff_user=staff_user, topic_id=topic_id, approve=True)


def reject_proposed_topic(*, staff_user: User, topic_id: int) -> GetRankedTopic:
    return _review_topic(staff_user=staff_user, topic_id=topic_id, approve=False)
