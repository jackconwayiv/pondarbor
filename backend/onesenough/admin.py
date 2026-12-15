from django.contrib import admin

from onesenough.models import (
    OnesEnoughGameResult,
    OnesEnoughMarqueeSession,
    OnesEnoughPlayer,
    OnesEnoughSecretWord,
    OnesEnoughSession,
    OnesEnoughSessionPlacement,
    OnesEnoughSuggestAxis,
    OnesEnoughUserStats,
    OnesEnoughWaitingMarquee,
    OnesEnoughWordSession,
)


@admin.register(OnesEnoughSession)
class OnesEnoughSessionAdmin(admin.ModelAdmin):
    list_display = ("id", "short_code", "owner", "status", "current_round", "round_count", "state_version", "created_at")
    search_fields = ("short_code",)
    list_filter = ("status",)
    raw_id_fields = ("owner",)


@admin.register(OnesEnoughPlayer)
class OnesEnoughPlayerAdmin(admin.ModelAdmin):
    list_display = ("id", "session", "display_name", "user", "seat_order", "host_paused", "connection_count")
    search_fields = ("display_name", "session__short_code")
    raw_id_fields = ("session", "user")


@admin.register(OnesEnoughSecretWord)
class OnesEnoughSecretWordAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "text",
        "is_active",
        "review_status",
        "times_dealt",
        "times_guessed",
        "times_skipped",
        "success_count",
        "resolved_count",
    )
    search_fields = ("text",)
    list_filter = ("is_active", "review_status")
    raw_id_fields = ("proposed_by",)


@admin.register(OnesEnoughWaitingMarquee)
class OnesEnoughWaitingMarqueeAdmin(admin.ModelAdmin):
    list_display = ("id", "text", "is_active", "review_status", "times_revealed")
    search_fields = ("text",)
    list_filter = ("is_active", "review_status")


@admin.register(OnesEnoughSuggestAxis)
class OnesEnoughSuggestAxisAdmin(admin.ModelAdmin):
    list_display = ("id", "axis", "label", "times_shown")
    list_filter = ("axis",)


admin.site.register(OnesEnoughWordSession)
admin.site.register(OnesEnoughMarqueeSession)
admin.site.register(OnesEnoughGameResult)
admin.site.register(OnesEnoughSessionPlacement)
admin.site.register(OnesEnoughUserStats)
