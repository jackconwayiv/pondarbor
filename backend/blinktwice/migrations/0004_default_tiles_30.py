from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("blinktwice", "0003_exhibition_mode"),
    ]

    operations = [
        migrations.AlterField(
            model_name="blinktwicesession",
            name="tiles_per_round",
            field=models.PositiveIntegerField(default=30),
        ),
    ]
