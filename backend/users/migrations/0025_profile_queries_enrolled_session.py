from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("users", "0024_profile_getranked_completed_session"),
    ]

    operations = [
        migrations.AddField(
            model_name="profile",
            name="queries_enrolled_session",
            field=models.BooleanField(default=False),
        ),
    ]
