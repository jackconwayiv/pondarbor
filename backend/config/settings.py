import os
import re
import sys
from pathlib import Path

import dj_database_url
from corsheaders.defaults import default_headers
from dotenv import load_dotenv

from config.allowed_hosts import build_allowed_hosts

# Build paths inside the project like this: BASE_DIR / 'subdir'.
BASE_DIR = Path(__file__).resolve().parent.parent

# Load environment variables from backend/.env
load_dotenv(BASE_DIR / ".env")

# When False, User.pre_delete blocks hard deletes (use deleted_at / account_status instead).
# Enabled automatically during `manage.py test`, or set ALLOW_USER_HARD_DELETE=true to override.
ALLOW_USER_HARD_DELETE = os.getenv("ALLOW_USER_HARD_DELETE", "").lower() in ("true", "1", "yes") or (
    len(sys.argv) >= 2 and sys.argv[1] == "test"
)

# Security
SECRET_KEY = os.getenv("SECRET_KEY", "dev-only-insecure-secret-key")
DEBUG = os.getenv("DEBUG", "True").lower() == "true"

DATABASE_URL = os.getenv("DATABASE_URL") or os.getenv("DATABASE_PRIVATE_URL")

if DATABASE_URL:
    _conn_max_age_raw = os.getenv("DATABASE_CONN_MAX_AGE", "600").strip()
    _conn_max_age = int(_conn_max_age_raw) if _conn_max_age_raw.isdigit() else 600
    DATABASES = {"default": dj_database_url.parse(DATABASE_URL, conn_max_age=_conn_max_age)}
else:
    _sqlite_opts: dict = {"timeout": 20}
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "db.sqlite3",
            "OPTIONS": _sqlite_opts,
        }
    }

ALLOWED_HOSTS = build_allowed_hosts(os.getenv("ALLOWED_HOSTS"))

CSRF_TRUSTED_ORIGINS = [
    origin.strip()
    for origin in os.getenv(
        "CSRF_TRUSTED_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173",
    ).split(",")
    if origin.strip()
]

# If CORS_ALLOWED_ORIGINS is set but empty in .env, the list becomes [] and preflight fails
# with "No 'Access-Control-Allow-Origin' header".
_DEFAULT_CORS_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]
_cors_env_raw = os.getenv("CORS_ALLOWED_ORIGINS")
if _cors_env_raw is None:
    CORS_ALLOWED_ORIGINS = list(_DEFAULT_CORS_ORIGINS)
else:
    _cors_parsed = [o.strip() for o in _cors_env_raw.split(",") if o.strip()]
    CORS_ALLOWED_ORIGINS = _cors_parsed if _cors_parsed else list(_DEFAULT_CORS_ORIGINS)

# django-cors-headers: cannot use ALLOW_ALL_ORIGINS and ALLOW_CREDENTIALS together.
# DEBUG: allow any origin (dev when SPA calls :8000 directly). Prefer Vite proxy + same-origin fetch.
if DEBUG:
    CORS_ALLOW_ALL_ORIGINS = True
    CORS_ALLOW_CREDENTIALS = False
else:
    CORS_ALLOW_CREDENTIALS = True

# WhatIf / Blink Twice / One's Enough / Get Ranked hand and host actions send custom headers; browsers preflight and require them here.
CORS_ALLOW_HEADERS = list(default_headers) + [
    "x-whatif-player-token",
    "x-whatif-host-token",
    "x-blinktwice-player-token",
    "x-blinktwice-host-token",
    "x-onesenough-player-token",
    "x-onesenough-host-token",
    "x-getranked-player-token",
    "x-getranked-host-token",
    "x-queries-player-token",
    "x-queries-host-token",
    "x-pondhop-player-token",
    "x-pondhop-host-token",
    "x-pondarbor-guest-token",
]

SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
# Canonical public origin for outbound links (e.g. calendar subscription feeds).
PUBLIC_SITE_ORIGIN = os.getenv("PUBLIC_SITE_ORIGIN", "").strip().rstrip("/")
# Lets embedded players (e.g. YouTube) receive a non-empty referrer; overly strict policies break embeds.
SECURE_REFERRER_POLICY = "strict-origin-when-cross-origin"

# Application definition
INSTALLED_APPS = [
    "daphne",
    "channels",
    # Django apps
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    # DRF
    "rest_framework",
    "corsheaders",
    # Site apps
    "users.apps.UsersConfig",
    "guests.apps.GuestsConfig",
    "quotes.apps.QuotesConfig",
    "friends.apps.FriendsConfig",
    "whatif.apps.WhatifConfig",
    "blinktwice.apps.BlinktwiceConfig",
    "onesenough.apps.OnesenoughConfig",
    "getranked.apps.GetrankedConfig",
    "queries.apps.QueriesConfig",
    "pondhop.apps.PondhopConfig",
    "clicker.apps.ClickerConfig",
    "achievements.apps.AchievementsConfig",
    "qff.apps.QffConfig",
    "closet.apps.ClosetConfig",
    "songaday.apps.SongadayConfig",
    "slack_integration.apps.SlackIntegrationConfig",
    "friend_comments.apps.FriendCommentsConfig",
    "meal.apps.MealConfig",
    "contact.apps.ContactConfig",
    "calendars.apps.CalendarsConfig",
    "harbor.apps.HarborConfig",
    "pondstead.apps.PondsteadConfig",
    "zodiac.apps.ZodiacConfig",
    "people.apps.PeopleConfig",
    "estates.apps.EstatesConfig",
    "goals.apps.GoalsConfig",
    "scorenado.apps.ScorenadoConfig",
    "recommendations.apps.RecommendationsConfig",
    "books.apps.BooksConfig",
    # allauth
    "allauth",
    "allauth.account",
    "allauth.socialaccount",
    "allauth.socialaccount.providers.google",
]

MIDDLEWARE = [
    "config.middleware.RequestTimingMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "allauth.account.middleware.AccountMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

_redis_url = (os.getenv("REDIS_URL") or "").strip()
if _redis_url:
    CHANNEL_LAYERS = {
        "default": {
            "BACKEND": "channels_redis.core.RedisChannelLayer",
            "CONFIG": {"hosts": [_redis_url]},
        },
    }
else:
    CHANNEL_LAYERS = {
        "default": {
            "BACKEND": "channels.layers.InMemoryChannelLayer",
        },
    }

# Password validation
AUTH_PASSWORD_VALIDATORS = [
    {
        "NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator",
    },
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
    },
    {
        "NAME": "django.contrib.auth.password_validation.CommonPasswordValidator",
    },
    {
        "NAME": "django.contrib.auth.password_validation.NumericPasswordValidator",
    },
]

# Internationalization
LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

# Static files
STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

# This is where the React build output ends up for the single-app deploy.
FRONTEND_DIST_DIR = BASE_DIR.parent / "frontend" / "dist"

STATICFILES_DIRS = []
if FRONTEND_DIST_DIR.exists():
    STATICFILES_DIRS.append(FRONTEND_DIST_DIR)

STATICFILES_STORAGE = "whitenoise.storage.CompressedManifestStaticFilesStorage"

# Optional media settings
MEDIA_URL = "/media/"
MEDIA_ROOT = BASE_DIR / "media"

# Closet images (Cloudflare R2). Prefix must match uploads_presign keys: {prefix}/{user_id}/...
_closet_r2_prefix = os.getenv("CLOSET_R2_KEY_PREFIX", "closet").strip().strip("/")
CLOSET_R2_KEY_PREFIX = _closet_r2_prefix if _closet_r2_prefix else "closet"
# Legacy public CDN base (migration only). Reads use presigned GET URLs; do not set in production.
CLOSET_R2_PUBLIC_BASE_URL = os.getenv("CLOSET_R2_PUBLIC_BASE_URL", "").strip().rstrip("/")
try:
    CLOSET_IMAGE_READ_EXPIRES_SECONDS = min(int(os.getenv("CLOSET_IMAGE_READ_EXPIRES_SECONDS", "3600")), 604800)
except ValueError:
    CLOSET_IMAGE_READ_EXPIRES_SECONDS = 3600
# S3 API endpoint for boto3 presign. If unset, uses https://{CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com
# Use the jurisdiction URL from R2 (e.g. EU) when Cloudflare shows a different host than the default.
CLOSET_R2_S3_ENDPOINT_URL = os.getenv("CLOSET_R2_S3_ENDPOINT_URL", "").strip().rstrip("/")

# Meal recipe photos (same R2 bucket as Closet; keys use this prefix, e.g. meal/{user_id}/...)
_meal_r2_prefix = os.getenv("MEAL_R2_KEY_PREFIX", "meal").strip().strip("/")
MEAL_R2_KEY_PREFIX = _meal_r2_prefix if _meal_r2_prefix else "meal"

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

AUTH_USER_MODEL = "users.User"

CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "pondarbor",
    }
}

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "users.auth0_backend.Auth0TokenAuthentication",
        "rest_framework.authentication.SessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": [
        "rest_framework.permissions.IsAuthenticated",
    ],
}

AUTHENTICATION_BACKENDS = [
    "django.contrib.auth.backends.ModelBackend",
    "allauth.account.auth_backends.AuthenticationBackend",
]

LOGIN_REDIRECT_URL = "/api/v1/users/me/"
LOGOUT_REDIRECT_URL = "/accounts/login/"

SITE_ID = 1

ACCOUNT_LOGIN_METHODS = {"email"}
ACCOUNT_SIGNUP_FIELDS = ["email*", "password1*", "password2*"]
ACCOUNT_EMAIL_VERIFICATION = "none"

AUTH0_DOMAIN = os.getenv("AUTH0_DOMAIN")
AUTH0_API_AUDIENCE = os.getenv("AUTH0_API_AUDIENCE")
# Optional: token `iss` when it differs from https://{AUTH0_DOMAIN}/ (custom domain setups).
AUTH0_ISSUER = os.getenv("AUTH0_ISSUER")
AUTH0_ALGORITHMS = ["RS256"]

# Email (contact form). Dev default prints to the console; set SMTP env vars in production.
EMAIL_BACKEND = os.getenv(
    "EMAIL_BACKEND",
    "django.core.mail.backends.console.EmailBackend",
)
EMAIL_HOST = os.getenv("EMAIL_HOST", "")
EMAIL_PORT = int(os.getenv("EMAIL_PORT", "587"))
EMAIL_HOST_USER = os.getenv("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = os.getenv("EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = os.getenv("EMAIL_USE_TLS", "true").lower() in ("true", "1", "yes")
DEFAULT_FROM_EMAIL = os.getenv("DEFAULT_FROM_EMAIL", "noreply@localhost")
CONTACT_INBOX_EMAIL = os.getenv("CONTACT_INBOX_EMAIL", "pondarbor@gmail.com").strip()

# Slack (Song-a-day): ArborBot credentials only — signing secret + bot token for `/song`, Events, posts.
# Auth0 “Sign in with Slack” uses a separate Slack app (e.g. pondarbor.com login); those OAuth
# credentials belong in Auth0, not here. Frontend: set VITE_AUTH0_SLACK_CONNECTION for the login button.
def _env_slack_channel_id(key: str) -> str:
    raw = os.getenv(key, "").strip().strip('"').strip("'")
    raw = raw.replace("\u200b", "").replace("\ufeff", "")
    m = re.search(r"[CGD][A-Z0-9]{8,}", raw.upper())
    return m.group(0) if m else raw


SLACK_SIGNING_SECRET = os.getenv("SLACK_SIGNING_SECRET", "").strip()
SLACK_BOT_TOKEN = os.getenv("SLACK_BOT_TOKEN", "").strip()
SLACK_PROMPTS_CHANNEL_ID = _env_slack_channel_id("SLACK_PROMPTS_CHANNEL_ID")
# If set, Events API message parsing will only run in this channel. Defaults to SLACK_PROMPTS_CHANNEL_ID.
SLACK_SONGADAY_CHANNEL_ID = _env_slack_channel_id("SLACK_SONGADAY_CHANNEL_ID")
# Public #closet channel for /request I Do prompts. Must differ from Song-a-Day. Invite ArborBot.
SLACK_CLOSET_CHANNEL_ID = _env_slack_channel_id("SLACK_CLOSET_CHANNEL_ID")
# Optional: private channel for ingest failure notifications (ops visibility).
SLACK_DEBUG_CHANNEL_ID = _env_slack_channel_id("SLACK_DEBUG_CHANNEL_ID")
# Used for Slack “Create account” button. Should point at a page that offers “Sign up with Slack”.
SLACK_CREATE_ACCOUNT_URL = os.getenv("SLACK_CREATE_ACCOUNT_URL", "https://pondarbor.com/").strip()
SONGADAY_SLACK_PROMPT_TIMEZONE = os.getenv("SONGADAY_SLACK_PROMPT_TIMEZONE", "UTC").strip()
PONDARBOR_ORIGIN = os.getenv("PONDARBOR_ORIGIN", "https://pondarbor.com").strip().rstrip("/")
SLACK_CLOSET_NOTIFICATIONS_ENABLED = os.getenv("SLACK_CLOSET_NOTIFICATIONS_ENABLED", "true").lower() in (
    "true",
    "1",
    "yes",
)
SLACK_STAFF_NOTIFICATIONS_ENABLED = os.getenv("SLACK_STAFF_NOTIFICATIONS_ENABLED", "true").lower() in (
    "true",
    "1",
    "yes",
)
SLACK_FRIEND_NOTIFICATIONS_ENABLED = os.getenv("SLACK_FRIEND_NOTIFICATIONS_ENABLED", "true").lower() in (
    "true",
    "1",
    "yes",
)
SLACK_DM_THROTTLE_ENABLED = os.getenv("SLACK_DM_THROTTLE_ENABLED", "true").lower() in (
    "true",
    "1",
    "yes",
)
SLACK_DM_THROTTLE_HOURS = int(os.getenv("SLACK_DM_THROTTLE_HOURS", "24"))

# QFF: structured INFO logs per command (exec_ms, sim_ms, session_ms, total_ms) for staging/prod profiling.
QFF_COMMAND_TIMING_LOG = os.getenv("QFF_COMMAND_TIMING_LOG", "").lower() in ("true", "1", "yes")
# QFF: per-flusher timing/counted rows in run_lazy_simulation (can be noisy; enable temporarily in prod).
QFF_LAZY_SIM_TIMING_LOG = os.getenv("QFF_LAZY_SIM_TIMING_LOG", "").lower() in (
    "true",
    "1",
    "yes",
)
# Auth: per-request auth timing (userinfo/save costs). Use for diagnosing app_ms overhead.
AUTH0_AUTH_TIMING_LOG = os.getenv("AUTH0_AUTH_TIMING_LOG", "").lower() in (
    "true",
    "1",
    "yes",
)
# Auth: bounded cache for validated Auth0 token->(user,payload) lookups.
AUTH0_AUTH_RESULT_CACHE_ENABLED = os.getenv("AUTH0_AUTH_RESULT_CACHE_ENABLED", "true").lower() in (
    "true",
    "1",
    "yes",
)
AUTH0_AUTH_RESULT_CACHE_SECONDS = int(
    os.getenv("AUTH0_AUTH_RESULT_CACHE_SECONDS", "60")
)

# QFF: omit expensive minimap from session payload (empty grids + minimal flag). Default off; enable after data justifies it.
QFF_SESSION_MINIMAL_AREA_MAP = os.getenv("QFF_SESSION_MINIMAL_AREA_MAP", "").lower() in (
    "true",
    "1",
    "yes",
)

# QFF: POST /command partial session omits shops/active_quests when the verb does not need them (client merges prior GET /session/).
QFF_COMMAND_SESSION_SLIM_SHOPS_QUESTS = os.getenv(
    "QFF_COMMAND_SESSION_SLIM_SHOPS_QUESTS", "true"
).lower() in ("true", "1", "yes")
# QFF: POST /command may omit character_profile for move/attack (client merges from prior full session).
QFF_COMMAND_SESSION_SLIM_CHARACTER_PROFILE = os.getenv(
    "QFF_COMMAND_SESSION_SLIM_CHARACTER_PROFILE", "true"
).lower() in ("true", "1", "yes")
# QFF: WebSocket ping — minimum seconds between run_lazy_simulation calls per user (0 = every ping, as before).
QFF_WS_LAZY_SIM_MIN_INTERVAL_SECONDS = int(
    os.getenv("QFF_WS_LAZY_SIM_MIN_INTERVAL_SECONDS", "0")
)

# QFF: optional cap on combat rooms processed per lazy-sim tick (unset = all). Delays combat in skipped rooms until a later tick — ops-only tradeoff.
_QFF_FLUSH_CAP = os.getenv("QFF_FLUSH_COMBAT_MAX_ROOMS_PER_TICK", "").strip()
QFF_FLUSH_COMBAT_MAX_ROOMS_PER_TICK = (
    int(_QFF_FLUSH_CAP) if _QFF_FLUSH_CAP.isdigit() else None
)

# RoomBroadcast retention (seconds). Broadcasts are ephemeral and pruned once
# active room listeners have advanced past them, with this grace window.
QFF_ROOM_BROADCAST_RETENTION_SECONDS = int(
    os.getenv("QFF_ROOM_BROADCAST_RETENTION_SECONDS", "5")
)

# Logs go to stderr so Daphne / Appliku "App Logs" shows tracebacks for 500s.
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "verbose": {
            "format": "{levelname} {asctime} {name} {message}",
            "style": "{",
        },
    },
    "handlers": {
        "console": {
            "class": "logging.StreamHandler",
            "formatter": "verbose",
        },
    },
    "root": {
        "handlers": ["console"],
        "level": os.getenv("DJANGO_LOG_LEVEL", "INFO"),
    },
    "loggers": {
        "django.request": {
            "handlers": ["console"],
            "level": "ERROR",
            "propagate": False,
        },
    },
}

_sentry_dsn = os.getenv("SENTRY_DSN", "").strip()
if _sentry_dsn and not DEBUG:
    import sentry_sdk
    from sentry_sdk.integrations.django import DjangoIntegration

    _traces_raw = os.getenv("SENTRY_TRACES_SAMPLE_RATE", "0").strip()
    try:
        _sentry_traces_sample_rate = float(_traces_raw) if _traces_raw else 0.0
    except ValueError:
        _sentry_traces_sample_rate = 0.0

    # sentry-sdk 3.x removed send_default_pii in favor of data_collection.
    # This block roughly matches the old send_default_pii=False posture.
    sentry_sdk.init(
        dsn=_sentry_dsn,
        integrations=[DjangoIntegration()],
        data_collection={
            "user_info": False,
            "http_bodies": [],
            "graphql": {"document": False, "variables": False},
            "gen_ai": {"inputs": False, "outputs": False},
            "mcp": {"inputs": False, "outputs": False},
            "database_query_data": False,
            "queues": False,
            "http_headers": {
                "request": {
                    "mode": "denylist",
                    "terms": ["forwarded", "-ip", "remote-", "via", "-user"],
                },
            },
            "cookies": {
                "mode": "denylist",
                "terms": ["forwarded", "-ip", "remote-", "via", "-user"],
            },
            "url_query_params": {
                "mode": "denylist",
                "terms": ["forwarded", "-ip", "remote-", "via", "-user"],
            },
        },
        environment=os.getenv(
            "SENTRY_ENVIRONMENT",
            "development" if DEBUG else "production",
        ),
        traces_sample_rate=_sentry_traces_sample_rate,
    )
