import re
import uuid

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower

from getranked import constants


class ReviewStatus(models.TextChoices):
    APPROVED = "approved", "Approved"
    PENDING = "pending", "Pending"
    REJECTED = "rejected", "Rejected"


class GameMode(models.TextChoices):
    COLLABORATIVE = constants.MODE_COLLABORATIVE, "Collaborative"
    COMPETITIVE = constants.MODE_COMPETITIVE, "Competitive"
    HEAD_TO_HEAD = constants.MODE_HEAD_TO_HEAD, "Head to head"


class GetRankedSession(models.Model):
    class Status(models.TextChoices):
        LOBBY = "lobby", "Lobby"
        RANKING = "ranking", "Ranking"
        REVEAL = "reveal", "Reveal"
        ENDED = "ended", "Ended"

    short_code = models.CharField(max_length=4, unique=True, db_index=True)
    # Returned once at creation (and via resume-host for the owner); gates start, options, and pausing seats.
    host_secret = models.UUIDField(default=uuid.uuid4, editable=False, unique=True)
    # The creator also holds a player seat (see state["host_player_id"]).
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="getranked_sessions_owned",
    )
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.LOBBY)
    # TV create opens a spectator display and does not seat the owner.
    tv_hosted = models.BooleanField(default=False)
    # Open spectator WebSockets. Not a player seat.
    tv_connection_count = models.PositiveIntegerField(default=0)
    # Host pick in the lobby; forced to head_to_head when the game starts with 2 seats.
    mode = models.CharField(max_length=20, choices=GameMode.choices, default=GameMode.COLLABORATIVE)
    rounds_per_player = models.PositiveSmallIntegerField(default=constants.DEFAULT_ROUNDS_PER_PLAYER)
    state = models.JSONField(default=dict)
    state_version = models.PositiveIntegerField(default=1)
    # Fixed at game start from the seat count (0 while in the lobby).
    round_count = models.PositiveIntegerField(default=0)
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
        return f"GetRankedSession({self.short_code}, {self.status})"


class GetRankedPlayer(models.Model):
    session = models.ForeignKey(
        GetRankedSession,
        on_delete=models.CASCADE,
        related_name="players",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="getranked_players",
    )
    guest = models.ForeignKey(
        "guests.GuestIdentity",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="getranked_players",
    )
    display_name = models.CharField(max_length=80)
    avatar_emoji = models.CharField(max_length=10)
    # Creator-set AFK pause; independent of WebSocket presence.
    host_paused = models.BooleanField(default=False)
    # Open play WebSockets for this seat; 0 while in-game means connection-paused.
    connection_count = models.PositiveIntegerField(default=0)
    player_secret = models.UUIDField(default=uuid.uuid4, editable=False, unique=True)
    seat_order = models.PositiveIntegerField(default=0)
    # Competitive / head-to-head running total (+1 per match, -1 per miss as a guesser).
    score = models.IntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["seat_order", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["session", "user"],
                condition=Q(user__isnull=False),
                name="uniq_getranked_session_user_seat",
            ),
            models.UniqueConstraint(
                fields=["session", "guest"],
                condition=Q(guest__isnull=False),
                name="uniq_getranked_session_guest_seat",
            ),
        ]

    def __str__(self) -> str:
        return f"GetRankedPlayer({self.id}, {self.display_name})"


class GetRankedTopic(models.Model):
    text = models.CharField(max_length=constants.TOPIC_TEXT_MAX)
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
        related_name="getranked_topics_proposed",
    )

    times_shown = models.PositiveIntegerField(default=0)
    times_skipped = models.PositiveIntegerField(default=0)
    downvote_count = models.PositiveIntegerField(default=0)
    # Net guess accuracy on this card: +1 per exact-position match, -1 per miss.
    points_total = models.IntegerField(default=0)
    match_count = models.PositiveIntegerField(default=0)
    miss_count = models.PositiveIntegerField(default=0)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["text", "id"]
        constraints = [
            models.UniqueConstraint(
                Lower("text"),
                condition=Q(deleted_at__isnull=True),
                name="uniq_getranked_topic_text_ci_not_deleted",
            ),
        ]

    def __str__(self) -> str:
        return f"GetRankedTopic({self.id}, {self.text!r})"

    @property
    def match_percent(self) -> float | None:
        judged = self.match_count + self.miss_count
        if not judged:
            return None
        return round(100.0 * self.match_count / judged, 1)


class GetRankedTopicSession(models.Model):
    """A topic card dealt in a session (never re-dealt within the same session)."""

    topic = models.ForeignKey(
        GetRankedTopic,
        on_delete=models.CASCADE,
        related_name="session_usages",
    )
    session = models.ForeignKey(
        GetRankedSession,
        on_delete=models.CASCADE,
        related_name="topic_usages",
    )
    used_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["topic", "session"], name="uniq_getranked_topic_session")
        ]


class GetRankedGameResult(models.Model):
    """Outcome of a completed game: the group's grade (collaborative) or final standings."""

    session = models.OneToOneField(
        GetRankedSession, on_delete=models.CASCADE, related_name="result"
    )
    mode = models.CharField(max_length=20, choices=GameMode.choices)
    group_points = models.IntegerField(default=0)
    # Collaborative only: points the group could have earned across every round.
    possible_points = models.PositiveIntegerField(default=0)
    # Legacy group-vs-game tally and win / tie / loss outcome from before grades.
    game_points = models.IntegerField(default=0)
    outcome = models.CharField(max_length=10, blank=True, default="")
    # [{player_id, user_id, display_name, avatar_emoji, rank, score, rank_distance,
    #   best_round_matches, is_winner}] in placement order.
    scores_snapshot = models.JSONField(default=list)
    # [{player_id, user_id, display_name, avatar_emoji}] in seat order.
    roster = models.JSONField(default=list)
    rounds = models.PositiveIntegerField()
    created_at = models.DateTimeField(auto_now_add=True)


class GetRankedSessionPlacement(models.Model):
    """Links each seat of a completed game to its finish (history / lifetime stats)."""

    session = models.ForeignKey(
        GetRankedSession,
        on_delete=models.CASCADE,
        related_name="placements",
    )
    player = models.ForeignKey(
        GetRankedPlayer,
        on_delete=models.CASCADE,
        related_name="placements",
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="getranked_placements",
    )
    display_name = models.CharField(max_length=80, blank=True, default="")
    mode = models.CharField(max_length=20, choices=GameMode.choices)
    # 1-based finish after tiebreakers (competitive / head-to-head); null for collaborative.
    rank = models.PositiveIntegerField(null=True, blank=True)
    # Personal score (competitive) or the shared group points (collaborative).
    score = models.IntegerField(default=0)
    rank_distance = models.PositiveIntegerField(default=0)
    best_round_matches = models.PositiveIntegerField(default=0)
    is_winner = models.BooleanField(default=False)
    collab_outcome = models.CharField(max_length=10, blank=True, default="")
    rounds = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["session_id", "rank", "player_id"]
        constraints = [
            models.UniqueConstraint(
                fields=["session", "player"],
                name="uniq_getranked_session_player_placement",
            ),
        ]


class GetRankedUserStats(models.Model):
    """Denormalized lifetime counters for logged-in players (guests are never tracked)."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="getranked_stats",
    )
    games_completed = models.PositiveIntegerField(default=0)
    collaborative_wins = models.PositiveIntegerField(default=0)
    collaborative_ties = models.PositiveIntegerField(default=0)
    competitive_wins = models.PositiveIntegerField(default=0)
    h2h_wins = models.PositiveIntegerField(default=0)
    # Final personal score (competitive / head-to-head) or group points (collaborative); may go negative.
    points_scored = models.IntegerField(default=0)
    # Sum of guess-vs-subject position distances in competitive / head-to-head games.
    rank_distance_total = models.PositiveIntegerField(default=0)
    topics_proposed_approved = models.PositiveIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"GetRankedUserStats(user={self.user_id})"
