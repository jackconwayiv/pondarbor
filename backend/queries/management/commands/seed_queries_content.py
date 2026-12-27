from django.core.management.base import BaseCommand
from django.db import transaction

from queries import constants
from queries.models import QueryPrompt
from queries.seed_data import PROMPTS
from queries.validators import validate_text_field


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
        "Load Comfy Queries prompts from queries.seed_data "
        "(skips existing text, case-insensitive)."
    )

    def handle(self, *args, **options):
        prompts, dropped = dedupe_texts(PROMPTS, max_length=constants.PROMPT_TEXT_MAX)

        with transaction.atomic():
            have = {
                t.casefold()
                for t in QueryPrompt.objects.filter(deleted_at__isnull=True).values_list(
                    "text", flat=True
                )
            }
            new_prompts = [QueryPrompt(text=t) for t in prompts if t.casefold() not in have]
            QueryPrompt.objects.bulk_create(new_prompts)

        for text in dropped:
            self.stdout.write(f"Dropped duplicate prompt: {text!r}")
        self.stdout.write(
            self.style.SUCCESS(
                f"Seeded {len(new_prompts)} prompts ({len(prompts) - len(new_prompts)} already present)."
            )
        )
