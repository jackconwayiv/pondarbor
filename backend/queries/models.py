import re
import uuid

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower

from queries import constants


class ReviewStatus(models.TextChoices):
    APPROVED = "approved", "Approved"
    PENDING = "pending", "Pending"
    REJECTED = "rejected", "Rejected"


class QuerySession(models.Model):
    class Status(models.TextChoices):
        LOBBY = "lobby", "Lobby"
        PLAYING = "playing", "Playing"
        ENDED = "ended", "Ended"

    short_code = models.CharField(max_length=4, unique=True, db_index=True)
    host_secret = models.UUIDField(default=uuid.uuid4, editable=False, unique=True)
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="queries_sessions_owned",
    )
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.LOBBY)
    state = models.JSONField(default=dict)
    state_version = models.PositiveIntegerField(default=1)
    current_round = models.PositiveIntegerField(default=0)
    ended_reason = models.CharField(max_length=40, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

    def save(self, *args, **kwargs):
        code = (self.short_code or "").strip().upper()
        if not re.fullmatch(r"[A-Z]{4}", code):
            raise ValidationError(
                {"short_code": "Room code must be exactly 4 uppercase letters A-Z."}
            )
        self.short_code = code
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"QuerySession({self.short_code}, {self.status})"


class QueryPlayer(models.Model):
    session = models.ForeignKey(
        QuerySession,
        on_delete=models.CASCADE,
        related_name="players",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="queries_players",
    )
    guest = models.ForeignKey(
        "guests.GuestIdentity",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="queries_players",
    )
    display_name = models.CharField(max_length=80)
    avatar_emoji = models.CharField(max_length=10)
    connection_count = models.PositiveIntegerField(default=0)
    player_secret = models.UUIDField(default=uuid.uuid4, editable=False, unique=True)
    seat_order = models.PositiveIntegerField(default=0)
    times_as_reader = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["seat_order", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["session", "user"],
                condition=Q(user__isnull=False),
                name="uniq_queries_session_user_seat",
            ),
            models.UniqueConstraint(
                fields=["session", "guest"],
                condition=Q(guest__isnull=False),
                name="uniq_queries_session_guest_seat",
            ),
        ]

    def __str__(self) -> str:
        return f"QueryPlayer({self.id}, {self.display_name})"


class QueryPrompt(models.Model):
    text = models.CharField(max_length=constants.PROMPT_TEXT_MAX)
    is_active = models.BooleanField(default=True)
    review_status = models.CharField(
        max_length=20,
        choices=ReviewStatus.choices,
        default=ReviewStatus.APPROVED,
        db_index=True,
    )
    deleted_at = models.DateTimeField(null=True, blank=True)
    proposed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="queries_prompts_proposed",
    )
    times_used = models.PositiveIntegerField(default=0)
    times_skipped = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["text", "id"]
        constraints = [
            models.UniqueConstraint(
                Lower("text"),
                condition=Q(deleted_at__isnull=True),
                name="uniq_queries_prompt_text_ci_not_deleted",
            ),
        ]

    def __str__(self) -> str:
        return f"QueryPrompt({self.id}, {self.text!r})"


class QueryPromptSession(models.Model):
    """A prompt revealed in a group session (never re-dealt within the same session)."""

    prompt = models.ForeignKey(
        QueryPrompt,
        on_delete=models.CASCADE,
        related_name="session_usages",
    )
    session = models.ForeignKey(
        QuerySession,
        on_delete=models.CASCADE,
        related_name="prompt_usages",
    )
    used_at = models.DateTimeField(auto_now_add=True)
    skipped_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["prompt", "session"], name="uniq_queries_prompt_session"
            )
        ]


class QueryHeart(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="queries_hearts",
    )
    prompt = models.ForeignKey(
        QueryPrompt,
        on_delete=models.CASCADE,
        related_name="hearts",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "prompt"], name="uniq_queries_heart_user_prompt")
        ]
        ordering = ["-created_at", "-id"]


class QuerySoloSession(models.Model):
    """One in-progress solo sitting per user; used prompts stay used until the pool is exhausted."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="queries_solo_session",
    )
    current_prompt = models.ForeignKey(
        QueryPrompt,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="solo_sessions_current",
    )
    exhausted = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"QuerySoloSession(user={self.user_id})"


class QueryPromptSolo(models.Model):
    prompt = models.ForeignKey(
        QueryPrompt,
        on_delete=models.CASCADE,
        related_name="solo_usages",
    )
    solo_session = models.ForeignKey(
        QuerySoloSession,
        on_delete=models.CASCADE,
        related_name="prompt_usages",
    )
    used_at = models.DateTimeField(auto_now_add=True)
    skipped_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["prompt", "solo_session"], name="uniq_queries_prompt_solo"
            )
        ]


class QueryJournalEntry(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="queries_journal_entries",
    )
    prompt = models.ForeignKey(
        QueryPrompt,
        on_delete=models.CASCADE,
        related_name="journal_entries",
    )
    body = models.TextField(blank=True, default="")
    shared = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["user", "prompt"], name="uniq_queries_journal_user_prompt"
            )
        ]
        ordering = ["-updated_at", "-id"]
