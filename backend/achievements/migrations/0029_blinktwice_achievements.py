from django.db import migrations

ROWS = [
    {
        "slug": "blinktwice_key_witness",
        "title": "Key Witness",
        "description": "Finish 5 games of Blink Twice.",
        "category": "blinktwice",
        "order": 260,
        "show_on_public_profile": True,
    },
    {
        "slug": "blinktwice_prime_suspect",
        "title": "Prime Suspect",
        "description": "Win a Blink Twice game outright with at least 3 players.",
        "category": "blinktwice",
        "order": 261,
        "show_on_public_profile": True,
    },
]


def seed_blinktwice_achievements(apps, schema_editor):
    AchievementDefinition = apps.get_model("achievements", "AchievementDefinition")
    for row in ROWS:
        AchievementDefinition.objects.update_or_create(slug=row["slug"], defaults=row)


def unseed_blinktwice_achievements(apps, schema_editor):
    AchievementDefinition = apps.get_model("achievements", "AchievementDefinition")
    AchievementDefinition.objects.filter(slug__in=[r["slug"] for r in ROWS]).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("achievements", "0028_reads_good_description"),
    ]

    operations = [
        migrations.RunPython(seed_blinktwice_achievements, unseed_blinktwice_achievements),
    ]
