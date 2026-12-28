from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("getranked", "0002_collaborative_grade"),
    ]

    operations = [
        migrations.AddField(
            model_name="getrankedsession",
            name="tv_hosted",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="getrankedsession",
            name="tv_connection_count",
            field=models.PositiveIntegerField(default=0),
        ),
    ]
