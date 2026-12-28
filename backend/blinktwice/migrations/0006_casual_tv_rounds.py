from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("blinktwice", "0005_results_status"),
    ]

    operations = [
        migrations.AlterField(
            model_name="blinktwicesession",
            name="round_count",
            field=models.PositiveIntegerField(default=3),
        ),
        migrations.AddField(
            model_name="blinktwicesession",
            name="tv_hosted",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="blinktwicesession",
            name="tv_connection_count",
            field=models.PositiveIntegerField(default=0),
        ),
    ]
