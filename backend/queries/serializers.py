from rest_framework import serializers

from queries import constants
from queries.gameplay import player_connected, public_state
from queries.models import QueryPlayer, QueryPrompt, QuerySession, ReviewStatus
from queries.validators import validate_display_name, validate_journal_body, validate_text_field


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


def players_serializer_context(session: QuerySession, players) -> dict:
    return {
        "queries_player_avatar_urls": players_avatar_url_by_user_id(players),
        "host_player_id": (session.state or {}).get("host_player_id"),
        "reader_player_id": (session.state or {}).get("reader_player_id"),
    }


class _DisplayNameMixin:
    def validate_display_name(self, value: str) -> str:
        try:
            return validate_display_name(value)
        except ValueError as exc:
            raise serializers.ValidationError(str(exc)) from exc


class CreateSessionSerializer(_DisplayNameMixin, serializers.Serializer):
    display_name = serializers.CharField(max_length=40, required=False, allow_blank=True)

    def validate_display_name(self, value: str) -> str:
        if not (value or "").strip():
            return ""
        return super().validate_display_name(value)


class JoinSessionSerializer(_DisplayNameMixin, serializers.Serializer):
    display_name = serializers.CharField(max_length=40)


ACTION_TYPES = [
    "start_game",
    "skip",
    "next",
    "motion_skip",
    "resolve_skip",
    "toggle_heart",
    "end_game",
    "leave_game",
]


class SessionActionSerializer(serializers.Serializer):
    type = serializers.ChoiceField(choices=ACTION_TYPES)
    approve = serializers.BooleanField(required=False)


class QueryPlayerSerializer(serializers.ModelSerializer):
    avatar_url = serializers.SerializerMethodField()
    connected = serializers.SerializerMethodField()
    is_host = serializers.SerializerMethodField()
    is_reader = serializers.SerializerMethodField()

    class Meta:
        model = QueryPlayer
        fields = [
            "id",
            "display_name",
            "avatar_emoji",
            "avatar_url",
            "seat_order",
            "connected",
            "is_host",
            "is_reader",
            "times_as_reader",
        ]

    def get_avatar_url(self, obj: QueryPlayer) -> str:
        uid = getattr(obj, "user_id", None)
        if not uid:
            return ""
        urls = self.context.get("queries_player_avatar_urls")
        if isinstance(urls, dict):
            return urls.get(int(uid), "") or ""
        return players_avatar_url_by_user_id([obj]).get(int(uid), "")

    def get_connected(self, obj: QueryPlayer) -> bool:
        return player_connected(obj)

    def get_is_host(self, obj: QueryPlayer) -> bool:
        host_id = self.context.get("host_player_id")
        return host_id is not None and int(host_id) == obj.id

    def get_is_reader(self, obj: QueryPlayer) -> bool:
        reader_id = self.context.get("reader_player_id")
        return reader_id is not None and int(reader_id) == obj.id


class QuerySessionPublicSerializer(serializers.Serializer):
    """Context: `players_ordered` (list). Hand views overwrite `state` after serializing."""

    def to_representation(self, instance: QuerySession):
        players = self.context.get("players_ordered")
        if players is None:
            from queries.gameplay import ordered_players

            players = ordered_players(instance)
        players = list(players)
        ctx = {**self.context, **players_serializer_context(instance, players)}
        return {
            "short_code": instance.short_code,
            "status": instance.status,
            "state_version": instance.state_version,
            "current_round": instance.current_round,
            "ended_reason": instance.ended_reason,
            "min_players": constants.MIN_PLAYERS,
            "players": QueryPlayerSerializer(players, many=True, context=ctx).data,
            "state": public_state(instance, players),
            "created_at": instance.created_at,
            "updated_at": instance.updated_at,
        }


def _validate_review_status(value: str) -> str:
    if value not in {c[0] for c in ReviewStatus.choices}:
        raise serializers.ValidationError("Invalid review status.")
    return value


def _validated_prompt_text(value: str, *, exclude_id: int | None = None) -> str:
    try:
        text = validate_text_field("text", value, max_length=constants.PROMPT_TEXT_MAX)
    except ValueError as exc:
        raise serializers.ValidationError(str(exc)) from exc
    clash = QueryPrompt.objects.filter(text__iexact=text, deleted_at__isnull=True)
    if exclude_id is not None:
        clash = clash.exclude(id=exclude_id)
    if clash.exists():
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


class QueryPromptAdminSerializer(_ProposedByMixin, serializers.ModelSerializer):
    class Meta:
        model = QueryPrompt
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
        validators = []

    def validate_review_status(self, value: str) -> str:
        return _validate_review_status(value)

    def validate_text(self, value: str) -> str:
        return _validated_prompt_text(
            value, exclude_id=self.instance.id if self.instance is not None else None
        )


class QueryPromptProposeSerializer(serializers.Serializer):
    text = serializers.CharField(max_length=constants.PROMPT_TEXT_MAX * 2)

    def validate_text(self, value: str) -> str:
        return _validated_prompt_text(value)


class QueryJournalSaveSerializer(serializers.Serializer):
    body = serializers.CharField(required=False, allow_blank=True, default="")
    shared = serializers.BooleanField(required=False, default=False)

    def validate_body(self, value: str) -> str:
        try:
            return validate_journal_body(value, max_length=constants.JOURNAL_BODY_MAX)
        except ValueError as exc:
            raise serializers.ValidationError(str(exc)) from exc
