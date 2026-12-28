from django.contrib import admin

from guests.models import GuestIdentity


@admin.register(GuestIdentity)
class GuestIdentityAdmin(admin.ModelAdmin):
    list_display = ("id", "display_name", "claimed_by", "created_at", "last_seen_at")
    search_fields = ("display_name", "claimed_by__email")
    readonly_fields = ("secret_hash", "created_at", "last_seen_at")
