from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("pondhop", "0003_split_lifetime_stats"),
    ]

    operations = [
        migrations.AddField(
            model_name="pondhopsession",
            name="is_solo",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="pondhopsession",
            name="computer_difficulty",
            field=models.CharField(blank=True, default="", max_length=16),
        ),
        migrations.AddField(
            model_name="pondhopplayer",
            name="is_computer",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="pondhopuserstats",
            name="computer_games_completed",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="pondhopuserstats",
            name="computer_wins",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="pondhopuserstats",
            name="computer_losses",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="pondhopuserstats",
            name="computer_endurance_wins",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="pondhopuserstats",
            name="computer_victory_wins",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="pondhopuserstats",
            name="computer_exhaustion_losses",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="pondhopuserstats",
            name="computer_defeat_losses",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="pondhopuserstats",
            name="computer_flies_claimed",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="pondhopuserstats",
            name="computer_frogs_scored",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="pondhopuserstats",
            name="computer_formations_scored",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="pondhopuserstats",
            name="computer_formations_1",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="pondhopuserstats",
            name="computer_formations_2",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="pondhopuserstats",
            name="computer_formations_3",
            field=models.PositiveIntegerField(default=0),
        ),
    ]
