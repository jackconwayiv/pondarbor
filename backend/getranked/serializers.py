from rest_framework import serializers

from getranked import constants
from getranked.gameplay import effective_paused, public_state
from getranked.models import (
    GetRankedPlayer,
    GetRankedSession,
    GetRankedTopic,
    ReviewStatus,
)
from getranked.validators import validate_display_name, validate_text_field


def players_avatar_url_by_user_id(players) -> dict[int, str]:
    from users.avatar_url import profile_avatar_url
    from users.models import Profile

    user_ids = sorted({p.user_id for p in players if getattr(p, "user_id", None)})
    if not user_ids:
        return {}
    out: dict[int, str] = {}
    for prof in Profile.objects.filter(user_id__in=user_ids):
        url = profile_avatar_url(prof)
        if url:
            out[int(prof.user_id)] = url
    return out


def players_serializer_context(session: GetRankedSession, players) -> dict:
    return {
        "getranked_player_avatar_urls": players_avatar_url_by_user_id(players),
        "session_status": session.status,
        "host_player_id": (session.state or {}).get("host_player_id"),
    }


class _DisplayNameMixin:
    def validate_display_name(self, value: str) -> str:
        try:
            return validate_display_name(value)
        except ValueError as exc:
            raise serializers.ValidationError(str(exc)) from exc


class CreateSessionSerializer(_DisplayNameMixin, serializers.Serializer):
    display_name = serializers.CharField(max_length=40, required=False, allow_blank=True)
    mode = serializers.ChoiceField(choices=list(constants.STANDARD_MODES), required=False)
    rounds_per_player = serializers.ChoiceField(
        choices=list(constants.ROUNDS_PER_PLAYER_CHOICES), required=False
    )
    tv_hosted = serializers.BooleanField(required=False, default=False)

    def validate_display_name(self, value: str) -> str:
        if not (value or "").strip():
            return ""
        return super().validate_display_name(value)


class JoinSessionSerializer(_DisplayNameMixin, serializers.Serializer):
    display_name = serializers.CharField(max_length=40)


ACTION_TYPES = [
    "start_game",
    "set_options",
    "submit_ranking",
    "update_shared_ranking",
    "confirm_shared_ranking",
    "assume_ranker",
    "skip_card",
    "downvote_card",
    "next_round",
    "set_player_paused",
    "remove_player",
    "leave_game",
]


class SessionActionSerializer(serializers.Serializer):
    type = serializers.ChoiceField(choices=ACTION_TYPES)
    # Best→worst topic ids; checked against the round's cards in the action handler.
    ranking = serializers.ListField(
        child=serializers.IntegerField(), required=False, max_length=constants.CARDS_PER_ROUND
    )
    topic_id = serializers.IntegerField(required=False)
    mode = serializers.ChoiceField(choices=list(constants.STANDARD_MODES), required=False)
    rounds_per_player = serializers.ChoiceField(
        choices=list(constants.ROUNDS_PER_PLAYER_CHOICES), required=False
    )
    target_player_id = serializers.IntegerField(required=False)
    paused = serializers.BooleanField(required=False)


class GetRankedPlayerSerializer(serializers.ModelSerializer):
    avatar_url = serializers.SerializerMethodField()
    connected = serializers.SerializerMethodField()
    paused = serializers.SerializerMethodField()
    is_host = serializers.SerializerMethodField()

    class Meta:
        model = GetRankedPlayer
        fields = [
            "id",
            "display_name",
            "avatar_emoji",
            "avatar_url",
            "seat_order",
            "host_paused",
            "connected",
            "paused",
            "is_host",
            "score",
        ]

    def get_avatar_url(self, obj: GetRankedPlayer) -> str:
        uid = getattr(obj, "user_id", None)
        if not uid:
            return ""
        urls = self.context.get("getranked_player_avatar_urls")
        if isinstance(urls, dict):
            return urls.get(int(uid), "") or ""
        return players_avatar_url_by_user_id([obj]).get(int(uid), "")

    def get_connected(self, obj: GetRankedPlayer) -> bool:
        return int(obj.connection_count or 0) > 0

    def get_paused(self, obj: GetRankedPlayer) -> bool:
        status = self.context.get("session_status") or obj.session.status
        return effective_paused(obj, status)

    def get_is_host(self, obj: GetRankedPlayer) -> bool:
        host_id = self.context.get("host_player_id")
        return host_id is not None and int(host_id) == obj.id


class GetRankedSessionPublicSerializer(serializers.Serializer):
    """Context: `players_ordered` (list). Hand views overwrite `state` after serializing."""

    def to_representation(self, instance: GetRankedSession):
        players = self.context.get("players_ordered")
        if players is None:
            from getranked.gameplay import ordered_players

            players = ordered_players(instance)
        players = list(players)
        ctx = {**self.context, **players_serializer_context(instance, players)}
        return {
            "short_code": instance.short_code,
            "status": instance.status,
            "state_version": instance.state_version,
            "mode": instance.mode,
            "rounds_per_player": instance.rounds_per_player,
            "round_count": instance.round_count,
            "current_round": instance.current_round,
            "ended_reason": instance.ended_reason,
            "min_players": constants.MIN_PLAYERS,
            "standard_min_players": constants.STANDARD_MIN_PLAYERS,
            "max_players": constants.MAX_PLAYERS,
            "mode_choices": list(constants.STANDARD_MODES),
            "rounds_per_player_choices": list(constants.ROUNDS_PER_PLAYER_CHOICES),
            "players": GetRankedPlayerSerializer(players, many=True, context=ctx).data,
            "state": public_state(instance, players),
            "created_at": instance.created_at,
            "updated_at": instance.updated_at,
            "tv_hosted": bool(instance.tv_hosted),
            "tv_connected": int(instance.tv_connection_count or 0) > 0,
            "viewer_is_owner": bool(self.context.get("viewer_is_owner")),
        }


# ---------------------------------------------------------------------------
# Content admin / proposals
# ---------------------------------------------------------------------------


def _validate_review_status(value: str) -> str:
    if value not in {c[0] for c in ReviewStatus.choices}:
        raise serializers.ValidationError("Invalid review status.")
    return value


def _validated_topic_text(value: str, *, exclude_id: int | None = None) -> str:
    try:
        text = validate_text_field("text", value, max_length=constants.TOPIC_TEXT_MAX)
    except ValueError as exc:
        raise serializers.ValidationError(str(exc)) from exc
    clash = GetRankedTopic.objects.filter(text__iexact=text, deleted_at__isnull=True)
    if exclude_id is not None:
        clash = clash.exclude(id=exclude_id)
    if clash.exists():
        raise serializers.ValidationError("That topic already exists.")
    return text


class _ProposedByMixin(serializers.Serializer):
    proposed_by = serializers.SerializerMethodField()

    def get_proposed_by(self, obj) -> dict | None:
        user = obj.proposed_by if obj.proposed_by_id else None
        if user is None:
            return None
        profile = getattr(user, "profile", None)
        return {
            "id": user.id,
            "email": user.email or "",
            "display_name": (getattr(profile, "display_name", "") or "").strip(),
        }


TOPIC_STAT_FIELDS = [
    "times_shown",
    "times_skipped",
    "downvote_count",
    "points_total",
    "match_count",
    "miss_count",
    "match_percent",
]


class GetRankedTopicAdminSerializer(_ProposedByMixin, serializers.ModelSerializer):
    match_percent = serializers.SerializerMethodField()

    class Meta:
        model = GetRankedTopic
        fields = [
            "id",
            "text",
            "is_active",
            "review_status",
            "proposed_by",
            "deleted_at",
            *TOPIC_STAT_FIELDS,
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "deleted_at", *TOPIC_STAT_FIELDS, "created_at", "updated_at"]
        # Partial unique constraint is enforced in validate_text with a clearer message.
        validators = []

    def get_match_percent(self, obj: GetRankedTopic) -> float | None:
        return obj.match_percent

    def validate_review_status(self, value: str) -> str:
        return _validate_review_status(value)

    def validate_text(self, value: str) -> str:
        return _validated_topic_text(
            value, exclude_id=self.instance.id if self.instance is not None else None
        )


class GetRankedTopicProposeSerializer(serializers.Serializer):
    text = serializers.CharField(max_length=constants.TOPIC_TEXT_MAX * 2)

    def validate_text(self, value: str) -> str:
        return _validated_topic_text(value)
