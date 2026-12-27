from django.db import migrations

ROWS = [
    {
        "slug": "pondhop_bog_boss",
        "title": "Bog Boss",
        "description": "Win a game of Pondhop.",
        "category": "pondhop",
        "order": 290,
        "show_on_public_profile": True,
    },
    {
        "slug": "pondhop_pondhopper",
        "title": "Pondhopper",
        "description": "Complete five games of Pondhop.",
        "category": "pondhop",
        "order": 291,
        "show_on_public_profile": True,
    },
]


def seed_pondhop_achievements(apps, schema_editor):
    AchievementDefinition = apps.get_model("achievements", "AchievementDefinition")
    for row in ROWS:
        AchievementDefinition.objects.update_or_create(slug=row["slug"], defaults=row)


def unseed_pondhop_achievements(apps, schema_editor):
    AchievementDefinition = apps.get_model("achievements", "AchievementDefinition")
    AchievementDefinition.objects.filter(slug__in=[r["slug"] for r in ROWS]).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("achievements", "0032_getranked_achievements"),
    ]

    operations = [
        migrations.RunPython(seed_pondhop_achievements, unseed_pondhop_achievements),
    ]
