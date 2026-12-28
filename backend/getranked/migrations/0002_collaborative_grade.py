from django.db import migrations, models

MAX_ROUND_POINTS = 10


def _score(guess, subject):
    matches = sum(1 for a, b in zip(guess, subject) if a == b)
    subject_next = {subject[i]: subject[i + 1] for i in range(len(subject) - 1)}
    lengths = []
    start = 0
    for i in range(len(guess)):
        if i < len(guess) - 1 and subject_next.get(guess[i]) == guess[i + 1]:
            continue
        if i - start + 1 >= 2:
            lengths.append(i - start + 1)
        start = i + 1
    run_points = sum(lengths)
    return matches, lengths, run_points, matches + run_points


def _grade(earned, possible):
    return round(earned * 100 / possible, 1) if possible > 0 else None


def backfill_grades(apps, schema_editor):
    Session = apps.get_model("getranked", "GetRankedSession")
    Result = apps.get_model("getranked", "GetRankedGameResult")
    Placement = apps.get_model("getranked", "GetRankedSessionPlacement")
    Player = apps.get_model("getranked", "GetRankedPlayer")

    for session in Session.objects.filter(mode="collaborative").exclude(status="lobby").iterator():
        state = dict(session.state or {})
        rounds = state.get("round_results") or []
        earned_total = 0
        possible_total = 0
        for rr in rounds:
            guess = list(rr.get("shared_ranking") or [])
            subject = list(rr.get("subject_ranking") or [])
            if not guess or len(guess) != len(subject):
                break
            matches, lengths, run_points, earned = _score(guess, subject)
            earned_total += earned
            possible_total += MAX_ROUND_POINTS
            for legacy in ("game_delta", "game_points", "consecutive_pairs"):
                rr.pop(legacy, None)
            rr.update(
                {
                    "matches": matches,
                    "misses": len(subject) - matches,
                    "run_lengths": lengths,
                    "run_points": run_points,
                    "earned": earned,
                    "nailed_it": matches == len(subject),
                    "group_delta": earned,
                    "possible": MAX_ROUND_POINTS,
                    "group_points": earned_total,
                    "possible_points": possible_total,
                    "grade": _grade(earned_total, possible_total),
                }
            )
        else:
            state["group_points"] = earned_total
            state.pop("game_points", None)
            state.pop("shared_confirmed", None)
            if session.status in ("ranking", "reveal"):
                ids = list(
                    Player.objects.filter(session_id=session.id)
                    .order_by("seat_order", "id")
                    .values_list("id", flat=True)
                )
                subject_id = state.get("subject_player_id")
                if subject_id in ids and len(ids) > 1:
                    state["ranker_player_id"] = ids[(ids.index(subject_id) + 1) % len(ids)]
                state["ranker_confirmed"] = False
            final = state.get("final")
            if isinstance(final, dict) and final.get("mode") == "collaborative":
                final.pop("game_points", None)
                final.pop("outcome", None)
                final["group_points"] = earned_total
                final["possible_points"] = possible_total
                final["grade"] = _grade(earned_total, possible_total)
            Session.objects.filter(id=session.id).update(state=state)
            if possible_total:
                Result.objects.filter(session_id=session.id, mode="collaborative").update(
                    group_points=earned_total, possible_points=possible_total
                )
                Placement.objects.filter(session_id=session.id).update(score=earned_total)


class Migration(migrations.Migration):
    dependencies = [
        ("getranked", "0001_initial"),
    ]

    operations = [
        migrations.AddField(
            model_name="getrankedgameresult",
            name="possible_points",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.RunPython(backfill_grades, migrations.RunPython.noop),
    ]
