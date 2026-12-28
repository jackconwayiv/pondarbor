from rest_framework import serializers

from pondhop.gameplay import public_lobby_state, session_open_until
from pondhop.models import PondhopPlayer, PondhopSession
from pondhop.validators import validate_display_name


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


def players_serializer_context(session: PondhopSession, players) -> dict:
    return {
        "pondhop_player_avatar_urls": players_avatar_url_by_user_id(players),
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

    def validate_display_name(self, value: str) -> str:
        if not (value or "").strip():
            return ""
        return super().validate_display_name(value)


class JoinSessionSerializer(_DisplayNameMixin, serializers.Serializer):
    display_name = serializers.CharField(max_length=40)


class SoloSessionSerializer(_DisplayNameMixin, serializers.Serializer):
    display_name = serializers.CharField(max_length=40, required=False, allow_blank=True)
    difficulty = serializers.ChoiceField(
        choices=("easy", "medium", "hard"),
        required=False,
        default="medium",
    )

    def validate_display_name(self, value: str) -> str:
        if not (value or "").strip():
            return ""
        return super().validate_display_name(value)


ACTION_TYPES = [
    "start_game",
    "leave_game",
    "end_game",
    "table_ready",
    "surrender",
    "play_shore",
    "advance",
    "score_frog",
    "score_formation",
    "draw_card",
    "place_fly",
]


class SessionActionSerializer(serializers.Serializer):
    type = serializers.ChoiceField(choices=ACTION_TYPES)
    card_id = serializers.CharField(required=False, allow_blank=False)
    source = serializers.ChoiceField(choices=("face_up", "deck"), required=False)
    index = serializers.IntegerField(required=False, min_value=0, max_value=2)
    pad = serializers.IntegerField(required=False, min_value=1, max_value=9)


class PondhopPlayerSerializer(serializers.ModelSerializer):
    avatar_url = serializers.SerializerMethodField()
    connected = serializers.SerializerMethodField()
    is_host = serializers.SerializerMethodField()

    class Meta:
        model = PondhopPlayer
        fields = [
            "id",
            "display_name",
            "avatar_emoji",
            "avatar_url",
            "seat_order",
            "connected",
            "is_host",
            "is_computer",
        ]

    def get_avatar_url(self, obj: PondhopPlayer) -> str:
        urls = self.context.get("pondhop_player_avatar_urls") or {}
        return urls.get(obj.user_id or -1, "") or ""

    def get_connected(self, obj: PondhopPlayer) -> bool:
        return int(obj.connection_count or 0) > 0

    def get_is_host(self, obj: PondhopPlayer) -> bool:
        host_id = self.context.get("host_player_id")
        return host_id is not None and int(host_id) == int(obj.id)


class PondhopSessionPublicSerializer(serializers.ModelSerializer):
    players = serializers.SerializerMethodField()
    min_players = serializers.SerializerMethodField()
    max_players = serializers.SerializerMethodField()
    open_until = serializers.SerializerMethodField()

    class Meta:
        model = PondhopSession
        fields = [
            "short_code",
            "status",
            "state_version",
            "ended_reason",
            "created_at",
            "updated_at",
            "open_until",
            "players",
            "min_players",
            "max_players",
            "is_solo",
            "computer_difficulty",
        ]

    def get_players(self, obj: PondhopSession):
        players = self.context.get("players_ordered")
        if players is None:
            players = list(obj.players.all())
        return PondhopPlayerSerializer(
            players, many=True, context=players_serializer_context(obj, players)
        ).data

    def get_min_players(self, obj: PondhopSession) -> int:
        del obj
        from pondhop.constants import MIN_PLAYERS

        return MIN_PLAYERS

    def get_max_players(self, obj: PondhopSession) -> int:
        del obj
        from pondhop.constants import MAX_PLAYERS

        return MAX_PLAYERS

    def get_open_until(self, obj: PondhopSession):
        open_until = session_open_until(obj)
        return serializers.DateTimeField().to_representation(open_until) if open_until else None

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["lobby"] = public_lobby_state(instance)
        return data
