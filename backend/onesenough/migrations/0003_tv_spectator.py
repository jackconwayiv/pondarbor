from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("onesenough", "0002_exhibition_mode"),
    ]

    operations = [
        migrations.AddField(
            model_name="onesenoughsession",
            name="tv_hosted",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="onesenoughsession",
            name="tv_connection_count",
            field=models.PositiveIntegerField(default=0),
        ),
    ]
