from django.contrib import admin

from pondhop.models import PondhopPlayer, PondhopSession, PondhopUserStats


@admin.register(PondhopSession)
class PondhopSessionAdmin(admin.ModelAdmin):
    list_display = ("short_code", "status", "ended_reason", "created_at", "updated_at")
    search_fields = ("short_code",)


@admin.register(PondhopPlayer)
class PondhopPlayerAdmin(admin.ModelAdmin):
    list_display = ("display_name", "session", "seat_order", "user")
    search_fields = ("display_name", "session__short_code")


@admin.register(PondhopUserStats)
class PondhopUserStatsAdmin(admin.ModelAdmin):
    list_display = (
        "user",
        "games_completed",
        "wins",
        "losses",
        "flies_claimed",
        "frogs_scored",
        "formations_scored",
        "updated_at",
    )
    search_fields = ("user__email",)
