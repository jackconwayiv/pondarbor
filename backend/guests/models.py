from django.conf import settings
from django.db import models


class GuestIdentity(models.Model):
    """Browser-scoped guest identifier. The raw secret is never stored."""

    secret_hash = models.CharField(max_length=64, unique=True, db_index=True)
    display_name = models.CharField(max_length=80, blank=True, default="")
    claimed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="claimed_guest_identities",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    last_seen_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-last_seen_at", "-id"]

    def __str__(self) -> str:
        return f"GuestIdentity({self.id})"
