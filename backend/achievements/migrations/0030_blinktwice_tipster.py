from django.db import migrations

ROW = {
    "slug": "blinktwice_tipster",
    "title": "Tipster",
    "description": "Propose 5+ words or prompts for Blink Twice that are added to the game.",
    "category": "blinktwice",
    "order": 262,
    "show_on_public_profile": True,
}


def seed_blinktwice_tipster(apps, schema_editor):
    AchievementDefinition = apps.get_model("achievements", "AchievementDefinition")
    AchievementDefinition.objects.update_or_create(slug=ROW["slug"], defaults=ROW)


def unseed_blinktwice_tipster(apps, schema_editor):
    AchievementDefinition = apps.get_model("achievements", "AchievementDefinition")
    AchievementDefinition.objects.filter(slug=ROW["slug"]).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("achievements", "0029_blinktwice_achievements"),
    ]

    operations = [
        migrations.RunPython(seed_blinktwice_tipster, unseed_blinktwice_tipster),
    ]
