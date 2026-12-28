from rest_framework import serializers

from onesenough import constants
from onesenough.gameplay import effective_paused, public_state
from onesenough.models import (
    OnesEnoughPlayer,
    OnesEnoughSecretWord,
    OnesEnoughSession,
    OnesEnoughSuggestAxis,
    OnesEnoughWaitingMarquee,
    ReviewStatus,
)
from onesenough.validators import (
    validate_display_name,
    validate_single_word,
    validate_text_field,
)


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


def players_serializer_context(session: OnesEnoughSession, players) -> dict:
    return {
        "onesenough_player_avatar_urls": players_avatar_url_by_user_id(players),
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
    tv_hosted = serializers.BooleanField(required=False, default=False)

    def validate_display_name(self, value: str) -> str:
        if not (value or "").strip():
            return ""
        return super().validate_display_name(value)


class JoinSessionSerializer(_DisplayNameMixin, serializers.Serializer):
    display_name = serializers.CharField(max_length=40)


ACTION_TYPES = [
    "start_game",
    "submit_clue",
    "toggle_cancel",
    "confirm_comparing",
    "unconfirm_comparing",
    "vote_guess",
    "skip_guess",
    "vote_skip_word",
    "next_round",
    "set_player_paused",
    "leave_game",
]

GUESS_VOTES = ["yes", "no"]


class SessionActionSerializer(serializers.Serializer):
    type = serializers.ChoiceField(choices=ACTION_TYPES)
    # Clue text is validated against the round's secret word in the action handler.
    text = serializers.CharField(required=False, allow_blank=True, max_length=200)
    clue_id = serializers.IntegerField(required=False)
    vote = serializers.ChoiceField(choices=GUESS_VOTES, required=False)
    target_player_id = serializers.IntegerField(required=False)
    paused = serializers.BooleanField(required=False)


class OnesEnoughPlayerSerializer(serializers.ModelSerializer):
    avatar_url = serializers.SerializerMethodField()
    connected = serializers.SerializerMethodField()
    paused = serializers.SerializerMethodField()
    is_host = serializers.SerializerMethodField()

    class Meta:
        model = OnesEnoughPlayer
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
        ]

    def get_avatar_url(self, obj: OnesEnoughPlayer) -> str:
        uid = getattr(obj, "user_id", None)
        if not uid:
            return ""
        urls = self.context.get("onesenough_player_avatar_urls")
        if isinstance(urls, dict):
            return urls.get(int(uid), "") or ""
        return players_avatar_url_by_user_id([obj]).get(int(uid), "")

    def get_connected(self, obj: OnesEnoughPlayer) -> bool:
        return int(obj.connection_count or 0) > 0

    def get_paused(self, obj: OnesEnoughPlayer) -> bool:
        status = self.context.get("session_status") or obj.session.status
        return effective_paused(obj, status)

    def get_is_host(self, obj: OnesEnoughPlayer) -> bool:
        host_id = self.context.get("host_player_id")
        return host_id is not None and int(host_id) == obj.id


class OnesEnoughSessionPublicSerializer(serializers.Serializer):
    """Context: `players_ordered` (list). Hand views overwrite `state` after serializing."""

    def to_representation(self, instance: OnesEnoughSession):
        players = self.context.get("players_ordered")
        if players is None:
            from onesenough.gameplay import ordered_players

            players = ordered_players(instance)
        players = list(players)
        ctx = {**self.context, **players_serializer_context(instance, players)}
        return {
            "short_code": instance.short_code,
            "status": instance.status,
            "state_version": instance.state_version,
            "round_count": instance.round_count,
            "current_round": instance.current_round,
            "ended_reason": instance.ended_reason,
            "min_players": constants.MIN_PLAYERS,
            "standard_min_players": constants.STANDARD_MIN_PLAYERS,
            "max_players": constants.MAX_PLAYERS,
            "is_exhibition": bool(instance.is_exhibition),
            "tv_hosted": bool(instance.tv_hosted),
            "tv_connected": int(instance.tv_connection_count or 0) > 0,
            "players": OnesEnoughPlayerSerializer(players, many=True, context=ctx).data,
            "state": public_state(instance, players),
            "created_at": instance.created_at,
            "updated_at": instance.updated_at,
        }


# ---------------------------------------------------------------------------
# Content admin / proposals
# ---------------------------------------------------------------------------


def _validate_review_status(value: str) -> str:
    if value not in {c[0] for c in ReviewStatus.choices}:
        raise serializers.ValidationError("Invalid review status.")
    return value


def _validated_secret_word_text(
    value: str, *, exclude_id: int | None = None, single_word: bool = False
) -> str:
    check = validate_single_word if single_word else validate_text_field
    try:
        text = check("text", value, max_length=constants.SECRET_WORD_TEXT_MAX)
    except ValueError as exc:
        raise serializers.ValidationError(str(exc)) from exc
    clash = OnesEnoughSecretWord.objects.filter(text__iexact=text, deleted_at__isnull=True)
    if exclude_id is not None:
        clash = clash.exclude(id=exclude_id)
    if clash.exists():
        raise serializers.ValidationError("That word already exists.")
    return text


def _validated_marquee_text(value: str, *, exclude_id: int | None = None) -> str:
    try:
        text = validate_text_field("text", value, max_length=constants.MARQUEE_TEXT_MAX)
    except ValueError as exc:
        raise serializers.ValidationError(str(exc)) from exc
    clash = OnesEnoughWaitingMarquee.objects.filter(text__iexact=text, deleted_at__isnull=True)
    if exclude_id is not None:
        clash = clash.exclude(id=exclude_id)
    if clash.exists():
        raise serializers.ValidationError("That marquee already exists.")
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


class OnesEnoughSecretWordAdminSerializer(_ProposedByMixin, serializers.ModelSerializer):
    cancel_percent = serializers.SerializerMethodField()
    success_percent = serializers.SerializerMethodField()

    class Meta:
        model = OnesEnoughSecretWord
        fields = [
            "id",
            "text",
            "is_active",
            "review_status",
            "proposed_by",
            "deleted_at",
            "times_dealt",
            "times_guessed",
            "times_skipped",
            "clues_cancelled_sum",
            "clues_shown_sum",
            "success_count",
            "resolved_count",
            "cancel_percent",
            "success_percent",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "deleted_at",
            "times_dealt",
            "times_guessed",
            "times_skipped",
            "clues_cancelled_sum",
            "clues_shown_sum",
            "success_count",
            "resolved_count",
            "cancel_percent",
            "success_percent",
            "created_at",
            "updated_at",
        ]
        # Partial unique constraint is enforced in validate_text with a clearer message.
        validators = []

    def get_cancel_percent(self, obj: OnesEnoughSecretWord) -> float | None:
        return obj.cancel_percent

    def get_success_percent(self, obj: OnesEnoughSecretWord) -> float | None:
        return obj.success_percent

    def validate_review_status(self, value: str) -> str:
        return _validate_review_status(value)

    def validate_text(self, value: str) -> str:
        return _validated_secret_word_text(
            value, exclude_id=self.instance.id if self.instance is not None else None
        )


class OnesEnoughSecretWordProposeSerializer(serializers.Serializer):
    text = serializers.CharField(max_length=constants.SECRET_WORD_TEXT_MAX * 2)

    def validate_text(self, value: str) -> str:
        return _validated_secret_word_text(value, single_word=True)


class OnesEnoughMarqueeAdminSerializer(serializers.ModelSerializer):
    class Meta:
        model = OnesEnoughWaitingMarquee
        fields = [
            "id",
            "text",
            "is_active",
            "review_status",
            "deleted_at",
            "times_revealed",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "deleted_at", "times_revealed", "created_at", "updated_at"]
        validators = []

    def validate_review_status(self, value: str) -> str:
        return _validate_review_status(value)

    def validate_text(self, value: str) -> str:
        return _validated_marquee_text(
            value, exclude_id=self.instance.id if self.instance is not None else None
        )


class OnesEnoughSuggestAxisSerializer(serializers.ModelSerializer):
    class Meta:
        model = OnesEnoughSuggestAxis
        fields = ["id", "axis", "label", "times_shown", "created_at", "updated_at"]
        read_only_fields = ["id", "times_shown", "created_at", "updated_at"]
        validators = []

    def validate_label(self, value: str) -> str:
        try:
            return validate_text_field("label", value, max_length=constants.SUGGEST_AXIS_LABEL_MAX)
        except ValueError as exc:
            raise serializers.ValidationError(str(exc)) from exc

    def validate(self, attrs):
        axis = attrs.get("axis", getattr(self.instance, "axis", None))
        label = attrs.get("label", getattr(self.instance, "label", None))
        if axis and label:
            clash = OnesEnoughSuggestAxis.objects.filter(axis=axis, label__iexact=label)
            if self.instance is not None:
                clash = clash.exclude(id=self.instance.id)
            if clash.exists():
                raise serializers.ValidationError({"label": "That label already exists."})
        return attrs
