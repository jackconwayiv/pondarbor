from rest_framework import serializers

from blinktwice import constants
from blinktwice.gameplay import effective_paused, public_state
from blinktwice.models import (
    BlinkTwicePlayer,
    BlinkTwicePrompt,
    BlinkTwiceSession,
    BlinkTwiceWord,
    ReviewStatus,
)
from blinktwice.validators import validate_display_name, validate_text_field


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


def prompt_proposer_credit(user_id: int | None) -> dict | None:
    """Public in-game credit for a community prompt; None for staff-seeded prompts."""
    if not user_id:
        return None
    from users.avatar_url import profile_avatar_url
    from users.models import Profile

    prof = Profile.objects.filter(user_id=user_id).first()
    if prof is None:
        return {"display_name": "", "avatar_url": ""}
    return {
        "display_name": (prof.display_name or "").strip(),
        "avatar_url": profile_avatar_url(prof),
    }


def players_serializer_context(session: BlinkTwiceSession, players) -> dict:
    return {
        "blinktwice_player_avatar_urls": players_avatar_url_by_user_id(players),
        "session_status": session.status,
        "host_player_id": (session.state or {}).get("host_player_id"),
    }


class _DisplayNameMixin:
    def validate_display_name(self, value: str) -> str:
        try:
            return validate_display_name(value)
        except ValueError as exc:
            raise serializers.ValidationError(str(exc)) from exc


class SessionSettingsSerializer(serializers.Serializer):
    round_count = serializers.IntegerField(
        required=False, min_value=constants.ROUNDS_MIN, max_value=constants.ROUNDS_MAX
    )
    tiles_per_round = serializers.IntegerField(
        required=False, min_value=constants.TILES_MIN, max_value=constants.TILES_MAX
    )
    is_exhibition = serializers.BooleanField(required=False)


class CreateSessionSerializer(_DisplayNameMixin, SessionSettingsSerializer):
    display_name = serializers.CharField(max_length=40, required=False, allow_blank=True)
    tv_hosted = serializers.BooleanField(required=False)

    def validate_display_name(self, value: str) -> str:
        if not (value or "").strip():
            return ""
        return super().validate_display_name(value)


class JoinSessionSerializer(_DisplayNameMixin, serializers.Serializer):
    display_name = serializers.CharField(max_length=40)


ACTION_TYPES = [
    "update_settings",
    "start_game",
    "move_tile",
    "vote_skip_prompt",
    "unvote_skip_prompt",
    "submit_note",
    "pass_reading",
    "continue_exhibition",
    "submit_ranking",
    "set_player_paused",
    "leave_game",
]

TILE_DESTINATIONS = ["pool", "board", "trash"]


class SessionActionSerializer(serializers.Serializer):
    type = serializers.ChoiceField(choices=ACTION_TYPES)
    round_count = serializers.IntegerField(
        required=False, min_value=constants.ROUNDS_MIN, max_value=constants.ROUNDS_MAX
    )
    tiles_per_round = serializers.IntegerField(
        required=False, min_value=constants.TILES_MIN, max_value=constants.TILES_MAX
    )
    is_exhibition = serializers.BooleanField(required=False)
    tile_id = serializers.IntegerField(required=False)
    destination = serializers.ChoiceField(choices=TILE_DESTINATIONS, required=False)
    x = serializers.FloatField(required=False)
    y = serializers.FloatField(required=False)
    rotation = serializers.FloatField(required=False)
    places = serializers.ListField(
        child=serializers.IntegerField(),
        required=False,
        allow_empty=True,
        max_length=len(constants.ROUND_POINTS),
    )
    target_player_id = serializers.IntegerField(required=False)
    paused = serializers.BooleanField(required=False)


class BlinkTwicePlayerSerializer(serializers.ModelSerializer):
    avatar_url = serializers.SerializerMethodField()
    connected = serializers.SerializerMethodField()
    paused = serializers.SerializerMethodField()
    is_host = serializers.SerializerMethodField()

    class Meta:
        model = BlinkTwicePlayer
        fields = [
            "id",
            "display_name",
            "avatar_emoji",
            "avatar_url",
            "score",
            "seat_order",
            "host_paused",
            "connected",
            "paused",
            "is_host",
        ]

    def get_avatar_url(self, obj: BlinkTwicePlayer) -> str:
        uid = getattr(obj, "user_id", None)
        if not uid:
            return ""
        urls = self.context.get("blinktwice_player_avatar_urls")
        if isinstance(urls, dict):
            return urls.get(int(uid), "") or ""
        return players_avatar_url_by_user_id([obj]).get(int(uid), "")

    def get_connected(self, obj: BlinkTwicePlayer) -> bool:
        return int(obj.connection_count or 0) > 0

    def get_paused(self, obj: BlinkTwicePlayer) -> bool:
        status = self.context.get("session_status") or obj.session.status
        return effective_paused(obj, status)

    def get_is_host(self, obj: BlinkTwicePlayer) -> bool:
        host_id = self.context.get("host_player_id")
        return host_id is not None and int(host_id) == obj.id


class BlinkTwiceSessionPublicSerializer(serializers.Serializer):
    """Context: `players_ordered` (list). Hand views overwrite `state` after serializing."""

    def to_representation(self, instance: BlinkTwiceSession):
        players = self.context.get("players_ordered")
        if players is None:
            from blinktwice.gameplay import ordered_players

            players = ordered_players(instance)
        players = list(players)
        ctx = {**self.context, **players_serializer_context(instance, players)}
        from blinktwice.gameplay import max_players_for_session, min_active_needed

        return {
            "short_code": instance.short_code,
            "status": instance.status,
            "state_version": instance.state_version,
            "round_count": instance.round_count,
            "tiles_per_round": instance.tiles_per_round,
            "current_round": instance.current_round,
            "is_exhibition": bool(instance.is_exhibition),
            "is_casual": bool(instance.is_exhibition),
            "ended_reason": instance.ended_reason,
            "min_players": min_active_needed(instance),
            "max_players": max_players_for_session(instance),
            "tv_hosted": bool(instance.tv_hosted),
            "tv_connected": int(instance.tv_connection_count or 0) > 0,
            "players": BlinkTwicePlayerSerializer(players, many=True, context=ctx).data,
            "state": public_state(instance, players, for_tv=bool(self.context.get("for_tv"))),
            "created_at": instance.created_at,
            "updated_at": instance.updated_at,
        }


def _validate_review_status(value: str) -> str:
    if value not in {c[0] for c in ReviewStatus.choices}:
        raise serializers.ValidationError("Invalid review status.")
    return value


def _validated_word_text(value: str, *, exclude_id: int | None = None) -> str:
    try:
        text = validate_text_field("text", value, max_length=constants.WORD_TEXT_MAX)
    except ValueError as exc:
        raise serializers.ValidationError(str(exc)) from exc
    clash = BlinkTwiceWord.objects.filter(text=text, deleted_at__isnull=True)
    if exclude_id is not None:
        clash = clash.exclude(id=exclude_id)
    if clash.exists():
        raise serializers.ValidationError("That word already exists.")
    return text


def _validated_prompt_text(value: str, *, reject_duplicates: bool) -> str:
    try:
        text = validate_text_field("text", value, max_length=constants.PROMPT_TEXT_MAX)
    except ValueError as exc:
        raise serializers.ValidationError(str(exc)) from exc
    if reject_duplicates and BlinkTwicePrompt.objects.filter(text=text, deleted_at__isnull=True).exists():
        raise serializers.ValidationError("That prompt already exists.")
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


class BlinkTwiceWordAdminSerializer(_ProposedByMixin, serializers.ModelSerializer):
    avg_points = serializers.SerializerMethodField()

    class Meta:
        model = BlinkTwiceWord
        fields = [
            "id",
            "text",
            "category",
            "is_active",
            "review_status",
            "proposed_by",
            "deleted_at",
            "times_dealt",
            "times_submitted",
            "times_trashed",
            "points_total",
            "avg_points",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "deleted_at",
            "times_dealt",
            "times_submitted",
            "times_trashed",
            "points_total",
            "avg_points",
            "created_at",
            "updated_at",
        ]
        # Partial unique constraint is enforced in validate_text with a clearer message.
        validators = []

    def get_avg_points(self, obj: BlinkTwiceWord) -> float:
        return obj.avg_points

    def validate_review_status(self, value: str) -> str:
        return _validate_review_status(value)

    def validate_text(self, value: str) -> str:
        return _validated_word_text(
            value, exclude_id=self.instance.id if self.instance is not None else None
        )


class BlinkTwicePromptAdminSerializer(_ProposedByMixin, serializers.ModelSerializer):
    class Meta:
        model = BlinkTwicePrompt
        fields = [
            "id",
            "text",
            "is_active",
            "review_status",
            "proposed_by",
            "deleted_at",
            "times_used",
            "times_skipped",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "deleted_at",
            "times_used",
            "times_skipped",
            "created_at",
            "updated_at",
        ]

    def validate_review_status(self, value: str) -> str:
        return _validate_review_status(value)

    def validate_text(self, value: str) -> str:
        return _validated_prompt_text(value, reject_duplicates=False)


class BlinkTwiceWordProposeSerializer(serializers.Serializer):
    text = serializers.CharField(max_length=constants.WORD_TEXT_MAX * 2)
    category = serializers.ChoiceField(choices=BlinkTwiceWord.Category.choices)

    def validate_text(self, value: str) -> str:
        return _validated_word_text(value)


class BlinkTwicePromptProposeSerializer(serializers.Serializer):
    text = serializers.CharField(max_length=constants.PROMPT_TEXT_MAX * 2)

    def validate_text(self, value: str) -> str:
        return _validated_prompt_text(value, reject_duplicates=True)
