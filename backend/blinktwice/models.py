import re
import uuid

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q

from blinktwice import constants


class ReviewStatus(models.TextChoices):
    APPROVED = "approved", "Approved"
    PENDING = "pending", "Pending"
    REJECTED = "rejected", "Rejected"


class BlinkTwiceSession(models.Model):
    class Status(models.TextChoices):
        LOBBY = "lobby", "Lobby"
        COMPOSE = "compose", "Compose"
        READING = "reading", "Reading"
        RANKING = "ranking", "Ranking"
        RESULTS = "results", "Results"
        ENDED = "ended", "Ended"

    short_code = models.CharField(max_length=4, unique=True, db_index=True)
    # Returned once at creation (and via resume-host for the owner); gates lobby settings, start, and pausing.
    host_secret = models.UUIDField(default=uuid.uuid4, editable=False, unique=True)
    # The creator also holds a player seat, unless the room was opened for a TV.
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="blinktwice_sessions_owned",
    )
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.LOBBY)
    state = models.JSONField(default=dict)
    state_version = models.PositiveIntegerField(default=1)
    round_count = models.PositiveIntegerField(default=constants.DEFAULT_ROUND_COUNT)
    tiles_per_round = models.PositiveIntegerField(default=constants.DEFAULT_TILES_PER_ROUND)
    current_round = models.PositiveIntegerField(default=0)
    # Casual mode: skip ranking/scoring; does not count for stats/achievements.
    # Stored as is_exhibition so existing unscored sessions stay Casual.
    is_exhibition = models.BooleanField(default=False)
    # TV create opens a spectator display and does not seat the owner.
    tv_hosted = models.BooleanField(default=False)
    # Open spectator WebSockets. Not a player seat.
    tv_connection_count = models.PositiveIntegerField(default=0)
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
        return f"BlinkTwiceSession({self.short_code}, {self.status})"


class BlinkTwicePlayer(models.Model):
    session = models.ForeignKey(
        BlinkTwiceSession,
        on_delete=models.CASCADE,
        related_name="players",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="blinktwice_players",
    )
    guest = models.ForeignKey(
        "guests.GuestIdentity",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="blinktwice_players",
    )
    display_name = models.CharField(max_length=80)
    avatar_emoji = models.CharField(max_length=10)
    score = models.IntegerField(default=0)
    # Creator-set AFK pause; independent of WebSocket presence.
    host_paused = models.BooleanField(default=False)
    # Open play WebSockets for this seat; 0 while in-game means connection-paused.
    connection_count = models.PositiveIntegerField(default=0)
    player_secret = models.UUIDField(default=uuid.uuid4, editable=False, unique=True)
    seat_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["seat_order", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["session", "user"],
                condition=Q(user__isnull=False),
                name="uniq_blinktwice_session_user_seat",
            ),
            models.UniqueConstraint(
                fields=["session", "guest"],
                condition=Q(guest__isnull=False),
                name="uniq_blinktwice_session_guest_seat",
            ),
        ]

    def __str__(self) -> str:
        return f"BlinkTwicePlayer({self.id}, {self.display_name})"


class BlinkTwiceWord(models.Model):
    class Category(models.TextChoices):
        GLUE = "glue", "Glue"
        VERB = "verb", "Verb"
        NOUN = "noun", "Noun"
        ADJECTIVE = "adjective", "Adjective"

    text = models.CharField(max_length=constants.WORD_TEXT_MAX)
    category = models.CharField(max_length=20, choices=Category.choices, db_index=True)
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
        related_name="blinktwice_words_proposed",
    )

    times_dealt = models.PositiveIntegerField(default=0)
    times_submitted = models.PositiveIntegerField(default=0)
    times_trashed = models.PositiveIntegerField(default=0)
    points_total = models.PositiveIntegerField(default=0)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["category", "text", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["text"],
                condition=Q(deleted_at__isnull=True),
                name="uniq_blinktwice_word_text_not_deleted",
            ),
        ]

    def __str__(self) -> str:
        return f"BlinkTwiceWord({self.id}, {self.text!r}, {self.category})"

    @property
    def avg_points(self) -> float:
        if not self.times_submitted:
            return 0.0
        return self.points_total / self.times_submitted


class BlinkTwicePrompt(models.Model):
    text = models.TextField()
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
        related_name="blinktwice_prompts_proposed",
    )

    times_used = models.PositiveIntegerField(default=0)
    times_skipped = models.PositiveIntegerField(default=0)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["id"]

    def __str__(self) -> str:
        return f"BlinkTwicePrompt({self.id})"


class BlinkTwicePromptSession(models.Model):
    prompt = models.ForeignKey(
        BlinkTwicePrompt,
        on_delete=models.CASCADE,
        related_name="session_usages",
    )
    session = models.ForeignKey(
        BlinkTwiceSession,
        on_delete=models.CASCADE,
        related_name="prompt_usages",
    )
    used_at = models.DateTimeField(auto_now_add=True)
    skipped_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["prompt", "session"], name="uniq_blinktwice_prompt_session"
            )
        ]


class BlinkTwiceGameResult(models.Model):
    session = models.OneToOneField(
        BlinkTwiceSession, on_delete=models.CASCADE, related_name="result"
    )
    winner_player = models.ForeignKey(
        BlinkTwicePlayer,
        on_delete=models.CASCADE,
        related_name="wins",
    )
    winner_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="blinktwice_wins",
    )
    winner_display_name = models.CharField(max_length=80, blank=True, default="")
    scores_snapshot = models.JSONField(default=list)
    created_at = models.DateTimeField(auto_now_add=True)


class BlinkTwiceSessionPlacement(models.Model):
    """Per-player final placement for an ended session (ties broken by lower seat_order)."""

    session = models.ForeignKey(
        BlinkTwiceSession,
        on_delete=models.CASCADE,
        related_name="placements",
    )
    player = models.ForeignKey(
        BlinkTwicePlayer,
        on_delete=models.CASCADE,
        related_name="placements",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="blinktwice_placements",
    )
    display_name = models.CharField(max_length=80, blank=True, default="")
    rank = models.PositiveIntegerField()
    score = models.IntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["rank", "player_id"]
        constraints = [
            models.UniqueConstraint(
                fields=["session", "rank"],
                name="uniq_blinktwice_session_rank_placement",
            ),
            models.UniqueConstraint(
                fields=["session", "player"],
                name="uniq_blinktwice_session_player_placement",
            ),
        ]


class BlinkTwiceUserStats(models.Model):
    """Denormalized lifetime counters for logged-in players (guests are never tracked)."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="blinktwice_stats",
    )
    games_completed = models.PositiveIntegerField(default=0)
    gold_medals = models.PositiveIntegerField(default=0)
    silver_medals = models.PositiveIntegerField(default=0)
    bronze_medals = models.PositiveIntegerField(default=0)
    total_points = models.PositiveIntegerField(default=0)
    personal_best_score = models.PositiveIntegerField(default=0)
    round_golds = models.PositiveIntegerField(default=0)
    round_silvers = models.PositiveIntegerField(default=0)
    round_bronzes = models.PositiveIntegerField(default=0)
    notes_submitted = models.PositiveIntegerField(default=0)
    prompts_skip_voted = models.PositiveIntegerField(default=0)
    words_played = models.PositiveIntegerField(default=0)
    words_trashed = models.PositiveIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"BlinkTwiceUserStats(user={self.user_id})"
