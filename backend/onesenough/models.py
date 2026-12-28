import re
import uuid

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower

from onesenough import constants


class ReviewStatus(models.TextChoices):
    APPROVED = "approved", "Approved"
    PENDING = "pending", "Pending"
    REJECTED = "rejected", "Rejected"


class OnesEnoughSession(models.Model):
    class Status(models.TextChoices):
        LOBBY = "lobby", "Lobby"
        CLUE_WRITING = "clue_writing", "Clue writing"
        COMPARING = "comparing", "Comparing"
        GUESSING = "guessing", "Guessing"
        ROUND_RESULT = "round_result", "Round result"
        ENDED = "ended", "Ended"

    short_code = models.CharField(max_length=4, unique=True, db_index=True)
    # Returned once at creation (and via resume-host for the owner); gates start and pausing seats.
    host_secret = models.UUIDField(default=uuid.uuid4, editable=False, unique=True)
    # The creator also holds a player seat (see state["host_player_id"]), unless the room is TV-hosted.
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="onesenough_sessions_owned",
    )
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.LOBBY)
    state = models.JSONField(default=dict)
    state_version = models.PositiveIntegerField(default=1)
    # Fixed at game start from the seat count (0 while in the lobby).
    round_count = models.PositiveIntegerField(default=0)
    current_round = models.PositiveIntegerField(default=0)
    # True when started with exactly 2 seats (no comparing phase; excluded from achievements).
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
        return f"OnesEnoughSession({self.short_code}, {self.status})"


class OnesEnoughPlayer(models.Model):
    session = models.ForeignKey(
        OnesEnoughSession,
        on_delete=models.CASCADE,
        related_name="players",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="onesenough_players",
    )
    guest = models.ForeignKey(
        "guests.GuestIdentity",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="onesenough_players",
    )
    display_name = models.CharField(max_length=80)
    avatar_emoji = models.CharField(max_length=10)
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
                name="uniq_onesenough_session_user_seat",
            ),
            models.UniqueConstraint(
                fields=["session", "guest"],
                condition=Q(guest__isnull=False),
                name="uniq_onesenough_session_guest_seat",
            ),
        ]

    def __str__(self) -> str:
        return f"OnesEnoughPlayer({self.id}, {self.display_name})"


class OnesEnoughSecretWord(models.Model):
    text = models.CharField(max_length=constants.SECRET_WORD_TEXT_MAX)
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
        related_name="onesenough_words_proposed",
    )

    times_dealt = models.PositiveIntegerField(default=0)
    # Rounds where the guesser actually guessed (success or fail).
    times_guessed = models.PositiveIntegerField(default=0)
    times_skipped = models.PositiveIntegerField(default=0)
    # Cancel %: clues_cancelled_sum / clues_shown_sum (every clue submitted for this word).
    clues_cancelled_sum = models.PositiveIntegerField(default=0)
    clues_shown_sum = models.PositiveIntegerField(default=0)
    # Success %: success_count / resolved_count (resolved = rounds that reached a result, any outcome).
    success_count = models.PositiveIntegerField(default=0)
    resolved_count = models.PositiveIntegerField(default=0)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["text", "id"]
        constraints = [
            models.UniqueConstraint(
                Lower("text"),
                condition=Q(deleted_at__isnull=True),
                name="uniq_onesenough_secret_word_text_ci_not_deleted",
            ),
        ]

    def __str__(self) -> str:
        return f"OnesEnoughSecretWord({self.id}, {self.text!r})"

    @property
    def cancel_percent(self) -> float | None:
        if not self.clues_shown_sum:
            return None
        return round(100.0 * self.clues_cancelled_sum / self.clues_shown_sum, 1)

    @property
    def success_percent(self) -> float | None:
        if not self.resolved_count:
            return None
        return round(100.0 * self.success_count / self.resolved_count, 1)


class OnesEnoughWaitingMarquee(models.Model):
    text = models.CharField(max_length=constants.MARQUEE_TEXT_MAX)
    is_active = models.BooleanField(default=True)
    review_status = models.CharField(
        max_length=20,
        choices=ReviewStatus.choices,
        default=ReviewStatus.APPROVED,
        db_index=True,
    )
    deleted_at = models.DateTimeField(null=True, blank=True)
    times_revealed = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["text", "id"]
        constraints = [
            models.UniqueConstraint(
                Lower("text"),
                condition=Q(deleted_at__isnull=True),
                name="uniq_onesenough_marquee_text_ci_not_deleted",
            ),
        ]

    def __str__(self) -> str:
        return f"OnesEnoughWaitingMarquee({self.id}, {self.text[:30]!r})"


class OnesEnoughSuggestAxis(models.Model):
    """Category labels for the 'suggest a secret word' prompt: one from axis A and one from axis B."""

    class Axis(models.TextChoices):
        A = "a", "A"
        B = "b", "B"

    axis = models.CharField(max_length=1, choices=Axis.choices, db_index=True)
    label = models.CharField(max_length=constants.SUGGEST_AXIS_LABEL_MAX)
    times_shown = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["axis", "label", "id"]
        constraints = [
            models.UniqueConstraint(Lower("label"), "axis", name="uniq_onesenough_axis_label_ci"),
        ]

    def __str__(self) -> str:
        return f"OnesEnoughSuggestAxis({self.axis}, {self.label!r})"


class OnesEnoughWordSession(models.Model):
    """A secret word dealt in a session (never re-dealt within the same session)."""

    word = models.ForeignKey(
        OnesEnoughSecretWord,
        on_delete=models.CASCADE,
        related_name="session_usages",
    )
    session = models.ForeignKey(
        OnesEnoughSession,
        on_delete=models.CASCADE,
        related_name="word_usages",
    )
    used_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["word", "session"], name="uniq_onesenough_word_session")
        ]


class OnesEnoughMarqueeSession(models.Model):
    """A waiting marquee revealed in a session (never re-shown within the same session)."""

    marquee = models.ForeignKey(
        OnesEnoughWaitingMarquee,
        on_delete=models.CASCADE,
        related_name="session_usages",
    )
    session = models.ForeignKey(
        OnesEnoughSession,
        on_delete=models.CASCADE,
        related_name="marquee_usages",
    )
    used_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["marquee", "session"], name="uniq_onesenough_marquee_session"
            )
        ]


class OnesEnoughGameResult(models.Model):
    """Shared team outcome of a completed game (cooperative: one result for everyone)."""

    session = models.OneToOneField(
        OnesEnoughSession, on_delete=models.CASCADE, related_name="result"
    )
    points = models.IntegerField()
    rounds = models.PositiveIntegerField()
    percent = models.FloatField()
    # [{player_id, user_id, display_name, avatar_emoji}] in seat order.
    roster = models.JSONField(default=list)
    created_at = models.DateTimeField(auto_now_add=True)


class OnesEnoughSessionPlacement(models.Model):
    """Links each seat of a completed game to the shared team outcome (history / lifetime stats)."""

    session = models.ForeignKey(
        OnesEnoughSession,
        on_delete=models.CASCADE,
        related_name="placements",
    )
    player = models.ForeignKey(
        OnesEnoughPlayer,
        on_delete=models.CASCADE,
        related_name="placements",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="onesenough_placements",
    )
    display_name = models.CharField(max_length=80, blank=True, default="")
    points = models.IntegerField(default=0)
    rounds = models.PositiveIntegerField(default=0)
    percent = models.FloatField(default=0.0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["session_id", "player_id"]
        constraints = [
            models.UniqueConstraint(
                fields=["session", "player"],
                name="uniq_onesenough_session_player_placement",
            ),
        ]


class OnesEnoughUserStats(models.Model):
    """Denormalized lifetime counters for logged-in players (guests are never tracked)."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="onesenough_stats",
    )
    games_completed = models.PositiveIntegerField(default=0)
    perfect_games = models.PositiveIntegerField(default=0)
    lowest_percent = models.FloatField(null=True, blank=True)
    lowest_percent_at = models.DateTimeField(null=True, blank=True)
    lowest_percent_roster = models.JSONField(default=list, blank=True)
    highest_percent = models.FloatField(null=True, blank=True)
    highest_percent_at = models.DateTimeField(null=True, blank=True)
    highest_percent_roster = models.JSONField(default=list, blank=True)
    # Your clues that were cancelled when comparing locked.
    clues_eliminated = models.PositiveIntegerField(default=0)
    # Rounds the guesser got right while you had at least one surviving clue.
    clue_led_successes = models.PositiveIntegerField(default=0)
    guesses_correct = models.PositiveIntegerField(default=0)
    guesses_incorrect = models.PositiveIntegerField(default=0)
    guesses_skipped = models.PositiveIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"OnesEnoughUserStats(user={self.user_id})"
