from django.contrib import admin

from getranked.models import (
    GetRankedGameResult,
    GetRankedPlayer,
    GetRankedSession,
    GetRankedSessionPlacement,
    GetRankedTopic,
    GetRankedTopicSession,
    GetRankedUserStats,
)


@admin.register(GetRankedSession)
class GetRankedSessionAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "short_code",
        "owner",
        "status",
        "mode",
        "current_round",
        "round_count",
        "state_version",
        "created_at",
    )
    search_fields = ("short_code",)
    list_filter = ("status", "mode")
    raw_id_fields = ("owner",)


@admin.register(GetRankedPlayer)
class GetRankedPlayerAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "session",
        "display_name",
        "user",
        "seat_order",
        "score",
        "host_paused",
        "connection_count",
    )
    search_fields = ("display_name", "session__short_code")
    raw_id_fields = ("session", "user")


@admin.register(GetRankedTopic)
class GetRankedTopicAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "text",
        "is_active",
        "review_status",
        "times_shown",
        "times_skipped",
        "downvote_count",
        "match_count",
        "miss_count",
        "points_total",
    )
    search_fields = ("text",)
    list_filter = ("is_active", "review_status")
    raw_id_fields = ("proposed_by",)


@admin.register(GetRankedGameResult)
class GetRankedGameResultAdmin(admin.ModelAdmin):
    list_display = ("id", "session", "mode", "group_points", "possible_points", "outcome", "rounds")
    list_filter = ("mode", "outcome")
    raw_id_fields = ("session",)


@admin.register(GetRankedSessionPlacement)
class GetRankedSessionPlacementAdmin(admin.ModelAdmin):
    list_display = ("id", "session", "display_name", "mode", "rank", "score", "is_winner", "collab_outcome")
    list_filter = ("mode", "is_winner")
    raw_id_fields = ("session", "player", "user")


admin.site.register(GetRankedTopicSession)
admin.site.register(GetRankedUserStats)
