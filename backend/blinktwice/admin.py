from django.contrib import admin

from blinktwice.models import (
    BlinkTwiceGameResult,
    BlinkTwicePlayer,
    BlinkTwicePrompt,
    BlinkTwicePromptSession,
    BlinkTwiceSession,
    BlinkTwiceSessionPlacement,
    BlinkTwiceUserStats,
    BlinkTwiceWord,
)


@admin.register(BlinkTwiceSession)
class BlinkTwiceSessionAdmin(admin.ModelAdmin):
    list_display = ("id", "short_code", "owner", "status", "current_round", "round_count", "state_version", "created_at")
    search_fields = ("short_code",)
    list_filter = ("status",)
    raw_id_fields = ("owner",)


@admin.register(BlinkTwicePlayer)
class BlinkTwicePlayerAdmin(admin.ModelAdmin):
    list_display = ("id", "session", "display_name", "user", "score", "seat_order", "host_paused", "connection_count")
    search_fields = ("display_name", "session__short_code")
    raw_id_fields = ("session", "user")


@admin.register(BlinkTwiceWord)
class BlinkTwiceWordAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "text",
        "category",
        "is_active",
        "review_status",
        "times_dealt",
        "times_submitted",
        "times_trashed",
        "points_total",
    )
    search_fields = ("text",)
    list_filter = ("category", "is_active", "review_status")


@admin.register(BlinkTwicePrompt)
class BlinkTwicePromptAdmin(admin.ModelAdmin):
    list_display = ("id", "text", "is_active", "review_status", "times_used", "times_skipped")
    search_fields = ("text",)
    list_filter = ("is_active", "review_status")


admin.site.register(BlinkTwicePromptSession)
admin.site.register(BlinkTwiceGameResult)
admin.site.register(BlinkTwiceSessionPlacement)
admin.site.register(BlinkTwiceUserStats)
