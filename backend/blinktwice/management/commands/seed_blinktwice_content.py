from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from blinktwice import constants
from blinktwice.models import BlinkTwicePrompt, BlinkTwiceWord
from blinktwice.seed_data import PROMPTS, WORD_BANK
from blinktwice.validators import validate_text_field


def dedupe_word_bank(bank: dict[str, list[str]]) -> tuple[list[tuple[str, str]], list[tuple[str, str]]]:
    """Return ([(category, text)], [(category, dropped_text)]) keeping the first category per text."""
    seen: set[str] = set()
    kept: list[tuple[str, str]] = []
    dropped: list[tuple[str, str]] = []
    unknown = set(bank) - set(constants.CATEGORY_ORDER)
    if unknown:
        raise CommandError(f"Unknown word categories: {sorted(unknown)}")
    for category in constants.CATEGORY_ORDER:
        for raw in bank.get(category, []):
            text = validate_text_field("text", raw, max_length=constants.WORD_TEXT_MAX)
            if text in seen:
                dropped.append((category, text))
                continue
            seen.add(text)
            kept.append((category, text))
    return kept, dropped


class Command(BaseCommand):
    help = "Load Blink Twice word magnets and prompts from blinktwice.seed_data (skips existing text)."

    def handle(self, *args, **options):
        words, dropped = dedupe_word_bank(WORD_BANK)
        assert len({t for _, t in words}) == len(words)

        existing_words = set(
            BlinkTwiceWord.objects.filter(deleted_at__isnull=True).values_list("text", flat=True)
        )
        existing_prompts = set(
            BlinkTwicePrompt.objects.filter(deleted_at__isnull=True).values_list("text", flat=True)
        )
        prompts: list[str] = []
        for raw in PROMPTS:
            text = validate_text_field("text", raw, max_length=constants.PROMPT_TEXT_MAX)
            if text not in prompts:
                prompts.append(text)

        with transaction.atomic():
            new_words = [
                BlinkTwiceWord(text=text, category=category)
                for category, text in words
                if text not in existing_words
            ]
            BlinkTwiceWord.objects.bulk_create(new_words)
            new_prompts = [BlinkTwicePrompt(text=t) for t in prompts if t not in existing_prompts]
            BlinkTwicePrompt.objects.bulk_create(new_prompts)

        for category, text in dropped:
            self.stdout.write(f"Dropped duplicate {category} word: {text!r}")
        self.stdout.write(
            self.style.SUCCESS(
                f"Seeded {len(new_words)} words ({len(words) - len(new_words)} already present) "
                f"and {len(new_prompts)} prompts ({len(prompts) - len(new_prompts)} already present)."
            )
        )
