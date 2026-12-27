from django.contrib import admin

from queries.models import (
    QueryHeart,
    QueryJournalEntry,
    QueryPlayer,
    QueryPrompt,
    QueryPromptSession,
    QueryPromptSolo,
    QuerySession,
    QuerySoloSession,
)


@admin.register(QuerySession)
class QuerySessionAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "short_code",
        "owner",
        "status",
        "current_round",
        "state_version",
        "created_at",
    )
    search_fields = ("short_code",)
    list_filter = ("status",)
    raw_id_fields = ("owner",)


@admin.register(QueryPlayer)
class QueryPlayerAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "session",
        "display_name",
        "user",
        "seat_order",
        "times_as_reader",
        "connection_count",
    )
    search_fields = ("display_name", "session__short_code")
    raw_id_fields = ("session", "user")


@admin.register(QueryPrompt)
class QueryPromptAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "text",
        "is_active",
        "review_status",
        "times_used",
        "times_skipped",
    )
    search_fields = ("text",)
    list_filter = ("is_active", "review_status")
    raw_id_fields = ("proposed_by",)


admin.site.register(QueryPromptSession)
admin.site.register(QueryHeart)
admin.site.register(QuerySoloSession)
admin.site.register(QueryPromptSolo)
admin.site.register(QueryJournalEntry)
