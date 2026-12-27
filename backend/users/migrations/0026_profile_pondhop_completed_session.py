from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("users", "0025_profile_queries_enrolled_session"),
    ]

    operations = [
        migrations.AddField(
            model_name="profile",
            name="pondhop_completed_session",
            field=models.BooleanField(default=False),
        ),
    ]
