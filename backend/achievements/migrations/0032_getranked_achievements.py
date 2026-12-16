from django.db import migrations

ROWS = [
    {
        "slug": "getranked_got_ranked",
        "title": "Got Ranked",
        "description": "Win a game of Get Ranked!",
        "category": "getranked",
        "order": 280,
        "show_on_public_profile": True,
    },
    {
        "slug": "getranked_always_ranking",
        "title": "Always Ranking",
        "description": "Complete five games of Get Ranked!",
        "category": "getranked",
        "order": 281,
        "show_on_public_profile": True,
    },
    {
        "slug": "getranked_rank_and_file",
        "title": "Rank and File",
        "description": "Propose a topic for Get Ranked! that gets added to the game.",
        "category": "getranked",
        "order": 282,
        "show_on_public_profile": True,
    },
]


def seed_getranked_achievements(apps, schema_editor):
    AchievementDefinition = apps.get_model("achievements", "AchievementDefinition")
    for row in ROWS:
        AchievementDefinition.objects.update_or_create(slug=row["slug"], defaults=row)


def unseed_getranked_achievements(apps, schema_editor):
    AchievementDefinition = apps.get_model("achievements", "AchievementDefinition")
    AchievementDefinition.objects.filter(slug__in=[r["slug"] for r in ROWS]).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("achievements", "0031_onesenough_achievements"),
    ]

    operations = [
        migrations.RunPython(seed_getranked_achievements, unseed_getranked_achievements),
    ]
