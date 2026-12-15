from django.db import migrations

ROWS = [
    {
        "slug": "onesenough_won_one",
        "title": "Won One",
        "description": "Complete a game of One's Enough with 100% success.",
        "category": "onesenough",
        "order": 270,
        "show_on_public_profile": True,
    },
    {
        "slug": "onesenough_fives_enough",
        "title": "Five's Enough",
        "description": "Complete five games of One's Enough.",
        "category": "onesenough",
        "order": 271,
        "show_on_public_profile": True,
    },
    {
        "slug": "onesenough_one_more",
        "title": "One More",
        "description": "Propose a secret word for One's Enough that gets added to the game.",
        "category": "onesenough",
        "order": 272,
        "show_on_public_profile": True,
    },
]


def seed_onesenough_achievements(apps, schema_editor):
    AchievementDefinition = apps.get_model("achievements", "AchievementDefinition")
    for row in ROWS:
        AchievementDefinition.objects.update_or_create(slug=row["slug"], defaults=row)


def unseed_onesenough_achievements(apps, schema_editor):
    AchievementDefinition = apps.get_model("achievements", "AchievementDefinition")
    AchievementDefinition.objects.filter(slug__in=[r["slug"] for r in ROWS]).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("achievements", "0030_blinktwice_tipster"),
    ]

    operations = [
        migrations.RunPython(seed_onesenough_achievements, unseed_onesenough_achievements),
    ]
