from django.core.management.base import BaseCommand
from django.db import transaction

from getranked import constants
from getranked.models import GetRankedTopic
from getranked.seed_data import TOPICS
from getranked.validators import validate_text_field


def dedupe_texts(raw_texts: list[str], *, max_length: int) -> tuple[list[str], list[str]]:
    """Return (kept, dropped) after trimming; case-insensitive duplicates keep the first spelling."""
    seen: set[str] = set()
    kept: list[str] = []
    dropped: list[str] = []
    for raw in raw_texts:
        text = validate_text_field("text", raw, max_length=max_length)
        key = text.casefold()
        if key in seen:
            dropped.append(text)
            continue
        seen.add(key)
        kept.append(text)
    return kept, dropped


class Command(BaseCommand):
    help = (
        "Load Get Ranked! topic cards from getranked.seed_data "
        "(skips existing text, case-insensitive)."
    )

    def handle(self, *args, **options):
        topics, dropped = dedupe_texts(TOPICS, max_length=constants.TOPIC_TEXT_MAX)

        with transaction.atomic():
            have = {
                t.casefold()
                for t in GetRankedTopic.objects.filter(deleted_at__isnull=True).values_list(
                    "text", flat=True
                )
            }
            new_topics = [GetRankedTopic(text=t) for t in topics if t.casefold() not in have]
            GetRankedTopic.objects.bulk_create(new_topics)

        for text in dropped:
            self.stdout.write(f"Dropped duplicate topic: {text!r}")
        self.stdout.write(
            self.style.SUCCESS(
                f"Seeded {len(new_topics)} topics ({len(topics) - len(new_topics)} already present)."
            )
        )
