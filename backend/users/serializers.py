from django.contrib.auth import get_user_model
from rest_framework import serializers
from closet.serializers import closet_image_key_owned_by_user


UserModel = get_user_model()

# Meal Maestro: must match frontend `MEAL_SLOT_NAME_OPTIONS` in `frontend/src/meal/mealSlotLabels.ts`.
ALLOWED_MEAL_SLOT_NAMES = frozenset(
    {
        "Breakfast",
        "Lunch",
        "Dinner",
        "Brunch",
        "Snack",
        "Supper",
        "Second breakfast",
        "Happy hour",
    }
)
MEAL_SLOT_LABEL_COUNT_KEYS = frozenset({"1", "2", "3", "4", "5"})
MEAL_SLOT_LABEL_MAX_LEN = 64

# Must match starable app routes in `frontend/src/appNavConfig.ts`.
STARABLE_HOME_APP_PATHS = frozenset(
    {
        "/songaday",
        "/calendar",
        "/closet",
        "/quotes",
        "/people",
        "/goals",
        "/zodiac",
        "/meal",
        "/scorenado",
        "/clicker",
        "/whatif",
        "/blinktwice",
        "/onesenough",
        "/getranked",
        "/estates",
        "/pondhop",
        "/qff",
        "/harbor",
        "/squalls",
        "/recommendations",
        "/books",
    }
)


def normalize_meal_slot_label(item: object) -> str:
    if not isinstance(item, str):
        raise serializers.ValidationError("Each meal slot label must be a string.")
    s = item.strip()
    if not s:
        raise serializers.ValidationError("Meal slot label cannot be empty.")
    if len(s) > MEAL_SLOT_LABEL_MAX_LEN:
        raise serializers.ValidationError(
            f"Meal slot label must be at most {MEAL_SLOT_LABEL_MAX_LEN} characters.",
        )
    return s


def validate_meal_slot_labels_payload(value):
    """Returns normalized dict or None. Raises ValidationError."""
    if value is None:
        return None
    if not isinstance(value, dict):
        raise serializers.ValidationError("meal_slot_labels must be an object or null.")
    for key, labels in value.items():
        if key not in MEAL_SLOT_LABEL_COUNT_KEYS:
            raise serializers.ValidationError(
                f"Invalid meal_slot_labels key {key!r}; use 1–5 as strings."
            )
        n = int(key)
        if not isinstance(labels, list):
            raise serializers.ValidationError(f"meal_slot_labels[{key}] must be a list.")
        if len(labels) != n:
            raise serializers.ValidationError(
                f"meal_slot_labels[{key}] must have length {n}, got {len(labels)}."
            )
        value[key] = [normalize_meal_slot_label(item) for item in labels]
    return value


class SessionUserSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    email = serializers.EmailField(allow_blank=True)
    username = serializers.CharField(allow_blank=True)
    first_name = serializers.CharField(allow_blank=True)
    last_name = serializers.CharField(allow_blank=True)
    is_authenticated = serializers.BooleanField()
    is_approved = serializers.BooleanField()
    is_staff = serializers.BooleanField()
    auth0_sub = serializers.CharField(allow_blank=True, allow_null=True, required=False)
    account_status = serializers.CharField()
    deleted_at = serializers.DateTimeField(allow_null=True, required=False)
    date_joined = serializers.CharField(allow_blank=True, allow_null=True, required=False)


class ProfileSerializer(serializers.Serializer):
    display_name = serializers.CharField(allow_blank=True)
    avatar_url = serializers.CharField(allow_blank=True)
    avatar_image_key = serializers.CharField(allow_blank=True, required=False)
    timezone = serializers.CharField(allow_blank=True)
    birth_date = serializers.DateField(allow_null=True)
    whatif_completed_session = serializers.BooleanField()
    blinktwice_completed_session = serializers.BooleanField()
    onesenough_completed_session = serializers.BooleanField()
    getranked_completed_session = serializers.BooleanField()
    pondhop_completed_session = serializers.BooleanField()
    queries_enrolled_session = serializers.BooleanField()
    meal_week_starts_on = serializers.IntegerField()
    meal_crud_partner_id = serializers.IntegerField(allow_null=True, required=False)
    meal_crud_partner_label = serializers.CharField(allow_blank=True, required=False)
    meal_pair_mutual = serializers.BooleanField()
    meal_partner_incoming_pending = serializers.BooleanField()
    meal_slot_labels = serializers.JSONField(allow_null=True, required=False)
    meal_pantry_enabled = serializers.BooleanField()
    meal_slots_per_day = serializers.IntegerField()
    meal_maestro_setup_completed = serializers.BooleanField()
    meal_dietary_preferences = serializers.ListField(
        child=serializers.CharField(max_length=64),
        required=False,
    )
    display_astro = serializers.BooleanField()
    calendar_display_source_names = serializers.BooleanField()
    social_publish_visibility = serializers.CharField(required=False, default="all_approved")
    social_read_scope = serializers.CharField(required=False, default="approved_users")
    songaday_visibility = serializers.CharField(required=False, default="all_approved")
    achievement_inbox_read_slugs = serializers.ListField(
        child=serializers.SlugField(),
        required=False,
        default=list,
    )
    home_starred_app_paths = serializers.ListField(
        child=serializers.CharField(max_length=128),
        required=False,
        allow_null=True,
    )
    onboarding_completed = serializers.BooleanField()
    onboarding_step = serializers.IntegerField()
    goodreads_user_id = serializers.CharField(allow_blank=True, required=False)


class AchievementSummarySerializer(serializers.Serializer):
    slug = serializers.SlugField()
    title = serializers.CharField()
    description = serializers.CharField()
    category = serializers.CharField(allow_blank=True)
    unlocked_at = serializers.DateTimeField()
    display_group = serializers.CharField(allow_blank=True)
    display_group_order = serializers.IntegerField()
    visible_to_friends = serializers.BooleanField(allow_null=True, required=False)


class AchievementVisibilityPatchSerializer(serializers.Serializer):
    """True or null -> show to friends (stored as null); false -> hidden from friends."""

    visible_to_friends = serializers.BooleanField(allow_null=True, required=True)


class AchievementInboxMarkReadSerializer(serializers.Serializer):
    slugs = serializers.ListField(
        child=serializers.SlugField(),
        required=True,
        allow_empty=True,
    )


class MeSerializer(serializers.Serializer):
    user = SessionUserSerializer()
    profile = ProfileSerializer()
    achievements = AchievementSummarySerializer(many=True)


class ProfileUpdateSerializer(serializers.Serializer):
    display_name = serializers.CharField(required=False, allow_blank=True, max_length=150)
    avatar_url = serializers.URLField(
        required=False, allow_blank=True, max_length=2048
    )
    timezone = serializers.CharField(required=False, allow_blank=True, max_length=64)
    birth_date = serializers.DateField(required=False, allow_null=True)
    meal_week_starts_on = serializers.IntegerField(
        required=False, min_value=0, max_value=6
    )
    meal_crud_partner_id = serializers.IntegerField(allow_null=True, required=False)
    meal_slot_labels = serializers.JSONField(required=False, allow_null=True)
    meal_pantry_enabled = serializers.BooleanField(required=False)
    meal_slots_per_day = serializers.IntegerField(required=False, min_value=1, max_value=5)
    meal_maestro_setup_completed = serializers.BooleanField(required=False)
    meal_dietary_preferences = serializers.ListField(
        child=serializers.CharField(max_length=64),
        required=False,
        allow_empty=True,
    )
    display_astro = serializers.BooleanField(required=False)
    calendar_display_source_names = serializers.BooleanField(required=False)
    social_publish_visibility = serializers.ChoiceField(
        choices=["all_approved", "friends_only"],
        required=False,
    )
    social_read_scope = serializers.ChoiceField(
        choices=["approved_users", "friends_only"],
        required=False,
    )
    songaday_visibility = serializers.ChoiceField(
        choices=["private", "friends_only", "all_approved"],
        required=False,
    )
    avatar_image_key = serializers.CharField(
        required=False, allow_blank=True, max_length=1024, write_only=True
    )
    home_starred_app_paths = serializers.ListField(
        child=serializers.CharField(max_length=128),
        required=False,
        allow_null=True,
    )
    onboarding_completed = serializers.BooleanField(required=False)
    onboarding_step = serializers.IntegerField(required=False, min_value=1, max_value=7)

    def validate_home_starred_app_paths(self, value):
        if value is None:
            return None
        if not isinstance(value, list):
            raise serializers.ValidationError("home_starred_app_paths must be a list or null.")
        seen = set()
        normalized = []
        for path in value:
            if not isinstance(path, str):
                raise serializers.ValidationError("Each home starred path must be a string.")
            p = path.strip()
            if not p:
                raise serializers.ValidationError("Home starred path cannot be empty.")
            if p not in STARABLE_HOME_APP_PATHS:
                raise serializers.ValidationError(f"Invalid home starred path: {p!r}.")
            if p in seen:
                continue
            seen.add(p)
            normalized.append(p)
        return normalized

    def validate_meal_slot_labels(self, value):
        return validate_meal_slot_labels_payload(value)

    def validate_avatar_image_key(self, value: str) -> str:
        key = value.strip()
        if not key:
            return ""
        request = self.context.get("request")
        user = getattr(request, "user", None)
        if not user:
            raise serializers.ValidationError("Could not validate avatar image key.")
        if not closet_image_key_owned_by_user(key, user.id):
            raise serializers.ValidationError("Avatar image key must belong to your account prefix.")
        return key

    def validate(self, attrs):
        key = attrs.pop("avatar_image_key", None)
        if key is not None:
            attrs["avatar_image_key"] = key
        return attrs


class UpcomingBirthdaySerializer(serializers.Serializer):
    display_name = serializers.CharField()
    birth_month = serializers.IntegerField(min_value=1, max_value=12)
    birth_day = serializers.IntegerField(min_value=1, max_value=31)


class SignupSerializer(serializers.Serializer):
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True, min_length=8)
    display_name = serializers.CharField(required=False, allow_blank=True)
    timezone = serializers.CharField(required=False, allow_blank=True)

    def validate_email(self, value):
        email = UserModel.objects.normalize_email(value).lower()
        if UserModel.objects.filter(email__iexact=email).exists():
            raise serializers.ValidationError("A user with this email already exists.")
        return email


class LoginSerializer(serializers.Serializer):
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True)


class StaffAccountStatusPatchSerializer(serializers.Serializer):
    account_status = serializers.ChoiceField(choices=UserModel.AccountStatus.choices)
