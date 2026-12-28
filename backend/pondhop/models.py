import re
import uuid

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q


class PondhopSession(models.Model):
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
        related_name="pondhop_sessions_owned",
    )
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.LOBBY)
    state = models.JSONField(default=dict)
    state_version = models.PositiveIntegerField(default=1)
    ended_reason = models.CharField(max_length=40, blank=True, default="")
    is_solo = models.BooleanField(default=False)
    computer_difficulty = models.CharField(max_length=16, blank=True, default="")
    stats_recorded_at = models.DateTimeField(null=True, blank=True)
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
        return f"PondhopSession({self.short_code}, {self.status})"


class PondhopPlayer(models.Model):
    session = models.ForeignKey(
        PondhopSession,
        on_delete=models.CASCADE,
        related_name="players",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="pondhop_players",
    )
    guest = models.ForeignKey(
        "guests.GuestIdentity",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="pondhop_players",
    )
    display_name = models.CharField(max_length=80)
    avatar_emoji = models.CharField(max_length=10)
    connection_count = models.PositiveIntegerField(default=0)
    player_secret = models.UUIDField(default=uuid.uuid4, editable=False, unique=True)
    seat_order = models.PositiveIntegerField(default=0)
    is_computer = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["seat_order", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["session", "user"],
                condition=Q(user__isnull=False),
                name="uniq_pondhop_session_user_seat",
            ),
            models.UniqueConstraint(
                fields=["session", "guest"],
                condition=Q(guest__isnull=False),
                name="uniq_pondhop_session_guest_seat",
            ),
        ]

    def __str__(self) -> str:
        return f"PondhopPlayer({self.id}, {self.display_name})"


class PondhopUserStats(models.Model):
    """Denormalized lifetime counters for logged-in players (guests are never tracked)."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="pondhop_stats",
    )
    games_completed = models.PositiveIntegerField(default=0)
    wins = models.PositiveIntegerField(default=0)
    losses = models.PositiveIntegerField(default=0)
    endurance_wins = models.PositiveIntegerField(default=0)
    victory_wins = models.PositiveIntegerField(default=0)
    exhaustion_losses = models.PositiveIntegerField(default=0)
    defeat_losses = models.PositiveIntegerField(default=0)
    flies_claimed = models.PositiveIntegerField(default=0)
    frogs_scored = models.PositiveIntegerField(default=0)
    formations_scored = models.PositiveIntegerField(default=0)
    formations_1 = models.PositiveIntegerField(default=0)
    formations_2 = models.PositiveIntegerField(default=0)
    formations_3 = models.PositiveIntegerField(default=0)
    computer_games_completed = models.PositiveIntegerField(default=0)
    computer_wins = models.PositiveIntegerField(default=0)
    computer_losses = models.PositiveIntegerField(default=0)
    computer_endurance_wins = models.PositiveIntegerField(default=0)
    computer_victory_wins = models.PositiveIntegerField(default=0)
    computer_exhaustion_losses = models.PositiveIntegerField(default=0)
    computer_defeat_losses = models.PositiveIntegerField(default=0)
    computer_flies_claimed = models.PositiveIntegerField(default=0)
    computer_frogs_scored = models.PositiveIntegerField(default=0)
    computer_formations_scored = models.PositiveIntegerField(default=0)
    computer_formations_1 = models.PositiveIntegerField(default=0)
    computer_formations_2 = models.PositiveIntegerField(default=0)
    computer_formations_3 = models.PositiveIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"PondhopUserStats(user={self.user_id})"
