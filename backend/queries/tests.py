from datetime import timedelta

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from queries.deal import draw_prompt
from queries.gameplay import incoming_reader_id
from queries.models import (
    QueryHeart,
    QueryJournalEntry,
    QueryPlayer,
    QueryPrompt,
    QuerySession,
    ReviewStatus,
)
from users.models import Profile

User = get_user_model()
Status = QuerySession.Status

PLAYER_HEADER = "HTTP_X_QUERIES_PLAYER_TOKEN"
HOST_HEADER = "HTTP_X_QUERIES_HOST_TOKEN"


def _approved_user(email: str, **extra) -> "User":
    user = User.objects.create_user(email=email, password="secret12345", **extra)
    user.account_status = User.AccountStatus.APPROVED
    user.save(update_fields=["account_status"])
    return user


def _seed_prompts(n: int = 12) -> list[QueryPrompt]:
    return QueryPrompt.objects.bulk_create(
        [QueryPrompt(text=f"Prompt {i}?") for i in range(n)]
    )


class DealTests(TestCase):
    def test_prefers_least_used_and_never_repeats_in_session(self):
        session = QuerySession.objects.create(short_code="DEAL")
        rare = QueryPrompt.objects.create(text="Rare prompt?", times_used=0)
        QueryPrompt.objects.create(text="Common prompt?", times_used=4)
        first = draw_prompt(session)
        self.assertEqual(first.id, rare.id)
        second = draw_prompt(session)
        self.assertIsNotNone(second)
        self.assertNotEqual(second.id, first.id)
        rare.refresh_from_db()
        self.assertEqual(rare.times_used, 1)


class ReaderRotationTests(TestCase):
    def test_skips_disconnected_reader(self):
        session = QuerySession.objects.create(short_code="TURN")
        a = QueryPlayer.objects.create(
            session=session, display_name="A", avatar_emoji="🦊", seat_order=0, connection_count=1
        )
        b = QueryPlayer.objects.create(
            session=session, display_name="B", avatar_emoji="🐻", seat_order=1, connection_count=0
        )
        c = QueryPlayer.objects.create(
            session=session, display_name="C", avatar_emoji="🐼", seat_order=2, connection_count=1
        )
        self.assertEqual(incoming_reader_id([a, b, c], a.id), c.id)


class QueriesApiTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.host = _approved_user("host@example.com")
        self.guest_user = _approved_user("guest@example.com")
        self.staff = _approved_user("staff@example.com", is_staff=True)
        _seed_prompts(8)

    def _create_room(self):
        self.client.force_login(self.host)
        res = self.client.post("/api/v1/queries/sessions/", {"display_name": "Host"}, format="json")
        self.assertEqual(res.status_code, 201, res.content)
        return res.json()

    def _join(self, code: str, name: str = "Guest"):
        self.client.force_login(self.guest_user)
        res = self.client.post(
            f"/api/v1/queries/sessions/{code}/join/",
            {"display_name": name},
            format="json",
        )
        self.assertEqual(res.status_code, 201, res.content)
        return res.json()

    def _act(self, code: str, payload: dict, *, player: str | None = None, host: str | None = None):
        headers = {}
        if player:
            headers[PLAYER_HEADER] = player
        if host:
            headers[HOST_HEADER] = host
        return self.client.post(
            f"/api/v1/queries/sessions/{code}/action/",
            payload,
            format="json",
            **headers,
        )

    def test_host_is_player_one_and_start_deals_prompt(self):
        created = self._create_room()
        code = created["short_code"]
        joined = self._join(code)
        start = self._act(code, {"type": "start_game"}, host=created["host_secret"])
        self.assertEqual(start.status_code, 200, start.content)
        body = start.json()
        self.assertEqual(body["status"], "playing")
        self.assertEqual(body["current_round"], 1)
        self.assertTrue(body["state"]["prompt_text"])
        host_player = next(p for p in body["players"] if p["is_host"])
        self.assertEqual(host_player["seat_order"], 0)
        self.assertEqual(body["state"]["reader_player_id"], host_player["id"])
        self.assertTrue(Profile.objects.get(user=self.host).queries_enrolled_session)
        self.assertTrue(Profile.objects.get(user=self.guest_user).queries_enrolled_session)
        self.assertTrue(joined["player_secret"])

    def test_skip_keeps_reader_next_passes_reader(self):
        created = self._create_room()
        code = created["short_code"]
        joined = self._join(code)
        start = self._act(code, {"type": "start_game"}, host=created["host_secret"]).json()
        first_prompt = start["state"]["prompt_id"]
        reader_id = start["state"]["reader_player_id"]
        skipped = self._act(
            code, {"type": "skip"}, player=created["player_secret"]
        ).json()
        self.assertEqual(skipped["state"]["reader_player_id"], reader_id)
        self.assertEqual(skipped["current_round"], 1)
        self.assertNotEqual(skipped["state"]["prompt_id"], first_prompt)
        prompt = QueryPrompt.objects.get(id=first_prompt)
        self.assertEqual(prompt.times_skipped, 1)

        QueryPlayer.objects.filter(session__short_code=code).update(connection_count=1)
        nxt = self._act(code, {"type": "next"}, player=created["player_secret"]).json()
        self.assertEqual(nxt["current_round"], 2)
        self.assertNotEqual(nxt["state"]["reader_player_id"], reader_id)
        guest_id = joined["player"]["id"]
        self.assertEqual(nxt["state"]["reader_player_id"], guest_id)

    def test_skip_motions_stack_and_reader_can_approve_or_decline(self):
        created = self._create_room()
        code = created["short_code"]
        joined = self._join(code)
        self._act(code, {"type": "start_game"}, host=created["host_secret"])
        motion = self._act(code, {"type": "motion_skip"}, player=joined["player_secret"])
        self.assertEqual(motion.status_code, 200, motion.content)
        hand = self.client.get(
            f"/api/v1/queries/sessions/{code}/hand/",
            **{PLAYER_HEADER: created["player_secret"]},
        ).json()
        self.assertEqual(hand["state"]["skip_motion_count"], 1)
        declined = self._act(
            code,
            {"type": "resolve_skip", "approve": False},
            player=created["player_secret"],
        ).json()
        self.assertEqual(declined["state"]["skip_motion_count"], 0)
        self._act(code, {"type": "motion_skip"}, player=joined["player_secret"])
        before = declined["state"]["prompt_id"]
        approved = self._act(
            code,
            {"type": "resolve_skip", "approve": True},
            player=created["player_secret"],
        ).json()
        self.assertNotEqual(approved["state"]["prompt_id"], before)

    def test_pool_exhaustion_ends_game(self):
        QueryPrompt.objects.all().delete()
        QueryPrompt.objects.create(text="Only prompt?")
        created = self._create_room()
        code = created["short_code"]
        self._join(code)
        start = self._act(code, {"type": "start_game"}, host=created["host_secret"]).json()
        self.assertEqual(start["status"], "playing")
        ended = self._act(code, {"type": "skip"}, player=created["player_secret"]).json()
        self.assertEqual(ended["status"], "ended")
        self.assertEqual(ended["ended_reason"], "no_more_prompts")

    def test_stale_sessions_close_after_24_hours(self):
        created = self._create_room()
        session = QuerySession.objects.get(short_code=created["short_code"])
        QuerySession.objects.filter(id=session.id).update(
            created_at=timezone.now() - timedelta(hours=25)
        )
        self.client.force_login(self.host)
        mine = self.client.get("/api/v1/queries/sessions/mine/")
        self.assertEqual(mine.status_code, 200)
        session.refresh_from_db()
        self.assertEqual(session.status, Status.ENDED)
        self.assertEqual(session.ended_reason, "stale_session")

    def test_propose_requires_enrollment(self):
        self.client.force_login(self.guest_user)
        denied = self.client.post(
            "/api/v1/queries/prompts/propose/",
            {"text": "What made you smile today?"},
            format="json",
        )
        self.assertEqual(denied.status_code, 403)
        Profile.objects.filter(user=self.guest_user).update(queries_enrolled_session=True)
        ok = self.client.post(
            "/api/v1/queries/prompts/propose/",
            {"text": "What made you smile today?"},
            format="json",
        )
        self.assertEqual(ok.status_code, 201, ok.content)
        prompt = QueryPrompt.objects.get(text="What made you smile today?")
        self.assertEqual(prompt.review_status, ReviewStatus.PENDING)
        self.assertFalse(prompt.is_active)

    def test_hearts_require_login_and_list_for_user(self):
        created = self._create_room()
        code = created["short_code"]
        self._join(code)
        start = self._act(code, {"type": "start_game"}, host=created["host_secret"]).json()
        prompt_id = start["state"]["prompt_id"]
        self.client.force_login(self.host)
        heart = self._act(code, {"type": "toggle_heart"}, player=created["player_secret"])
        self.assertEqual(heart.status_code, 200, heart.content)
        self.assertTrue(QueryHeart.objects.filter(user=self.host, prompt_id=prompt_id).exists())
        listed = self.client.get("/api/v1/queries/hearts/")
        self.assertEqual(listed.status_code, 200)
        self.assertEqual(listed.json()[0]["id"], prompt_id)

    def test_solo_journal_defaults_private(self):
        self.client.force_login(self.host)
        started = self.client.post("/api/v1/queries/solo/start/", {}, format="json")
        self.assertEqual(started.status_code, 200, started.content)
        body = started.json()
        self.assertIsNotNone(body["prompt"])
        self.assertFalse(body["journal"]["shared"])
        saved = self.client.post(
            "/api/v1/queries/solo/action/",
            {"type": "save", "body": "A quiet paragraph.", "shared": False},
            format="json",
        )
        self.assertEqual(saved.status_code, 200, saved.content)
        entry = QueryJournalEntry.objects.get(user=self.host)
        self.assertEqual(entry.body, "A quiet paragraph.")
        self.assertFalse(entry.shared)
        self.assertTrue(Profile.objects.get(user=self.host).queries_enrolled_session)

        nxt = self.client.post(
            "/api/v1/queries/solo/action/",
            {"type": "next"},
            format="json",
        )
        self.assertEqual(nxt.status_code, 200, nxt.content)
        self.assertFalse(nxt.json()["journal"]["shared"])
        self.assertEqual(nxt.json()["journal"]["body"], "")

    def test_staff_bulk_import_and_pending_count(self):
        self.client.force_login(self.staff)
        imported = self.client.post(
            "/api/v1/queries/prompts/bulk-import/",
            {"text": "A fresh prompt?\nPrompt 0?\n- Another fresh prompt?"},
            format="json",
        )
        self.assertEqual(imported.status_code, 201, imported.content)
        self.assertEqual(imported.json()["created_count"], 2)
        self.assertEqual(imported.json()["skipped_count"], 1)
        QueryPrompt.objects.create(
            text="Pending prompt?",
            review_status=ReviewStatus.PENDING,
            is_active=False,
            proposed_by=self.guest_user,
        )
        pending = self.client.get("/api/v1/queries/pending-count/")
        self.assertEqual(pending.json()["pending_count"], 1)

    def test_seed_command_is_idempotent(self):
        call_command("seed_queries_content")
        first = QueryPrompt.objects.count()
        call_command("seed_queries_content")
        self.assertEqual(QueryPrompt.objects.count(), first)
        self.assertGreaterEqual(first, 8)
