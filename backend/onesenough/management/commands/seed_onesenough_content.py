from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from onesenough import constants
from onesenough.models import (
    OnesEnoughSecretWord,
    OnesEnoughSuggestAxis,
    OnesEnoughWaitingMarquee,
)
from onesenough.seed_data import MARQUEES, SECRET_WORDS, SUGGEST_AXES
from onesenough.validators import validate_text_field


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


def _existing_keys(model) -> set[str]:
    return {t.casefold() for t in model.objects.filter(deleted_at__isnull=True).values_list("text", flat=True)}


class Command(BaseCommand):
    help = (
        "Load One's Enough secret words, waiting marquees, and suggest axes from "
        "onesenough.seed_data (skips existing text, case-insensitive)."
    )

    def handle(self, *args, **options):
        words, dropped_words = dedupe_texts(SECRET_WORDS, max_length=constants.SECRET_WORD_TEXT_MAX)
        marquees, dropped_marquees = dedupe_texts(MARQUEES, max_length=constants.MARQUEE_TEXT_MAX)
        for axis, _ in SUGGEST_AXES:
            if axis not in OnesEnoughSuggestAxis.Axis.values:
                raise CommandError(f"Unknown suggest axis: {axis!r}")

        with transaction.atomic():
            have_words = _existing_keys(OnesEnoughSecretWord)
            new_words = [
                OnesEnoughSecretWord(text=t) for t in words if t.casefold() not in have_words
            ]
            OnesEnoughSecretWord.objects.bulk_create(new_words)

            have_marquees = _existing_keys(OnesEnoughWaitingMarquee)
            new_marquees = [
                OnesEnoughWaitingMarquee(text=t) for t in marquees if t.casefold() not in have_marquees
            ]
            OnesEnoughWaitingMarquee.objects.bulk_create(new_marquees)

            have_axes = {
                (a, label.casefold())
                for a, label in OnesEnoughSuggestAxis.objects.values_list("axis", "label")
            }
            new_axes = [
                OnesEnoughSuggestAxis(axis=a, label=label)
                for a, label in SUGGEST_AXES
                if (a, label.casefold()) not in have_axes
            ]
            OnesEnoughSuggestAxis.objects.bulk_create(new_axes)

        for text in dropped_words:
            self.stdout.write(f"Dropped duplicate secret word: {text!r}")
        for text in dropped_marquees:
            self.stdout.write(f"Dropped duplicate marquee: {text!r}")
        self.stdout.write(
            self.style.SUCCESS(
                f"Seeded {len(new_words)} secret words ({len(words) - len(new_words)} already present), "
                f"{len(new_marquees)} marquees ({len(marquees) - len(new_marquees)} already present), "
                f"and {len(new_axes)} suggest axes ({len(SUGGEST_AXES) - len(new_axes)} already present)."
            )
        )
