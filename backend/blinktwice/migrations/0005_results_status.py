from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("blinktwice", "0004_default_tiles_30"),
    ]

    operations = [
        migrations.AlterField(
            model_name="blinktwicesession",
            name="status",
            field=models.CharField(
                choices=[
                    ("lobby", "Lobby"),
                    ("compose", "Compose"),
                    ("reading", "Reading"),
                    ("ranking", "Ranking"),
                    ("results", "Results"),
                    ("ended", "Ended"),
                ],
                default="lobby",
                max_length=20,
            ),
        ),
    ]
