import random
from collections import Counter

from asgiref.sync import async_to_sync
from channels.db import database_sync_to_async
from channels.routing import URLRouter
from channels.testing import WebsocketCommunicator
from django.contrib.auth import get_user_model
from django.test import TestCase, TransactionTestCase
from rest_framework.test import APIClient

from achievements.models import UserAchievement
from blinktwice.deal import category_quotas, refill_players
from blinktwice.models import (
    BlinkTwiceGameResult,
    BlinkTwicePlayer,
    BlinkTwicePrompt,
    BlinkTwiceSession,
    BlinkTwiceSessionPlacement,
    BlinkTwiceUserStats,
    BlinkTwiceWord,
)
from blinktwice.presence import adjust_player_connection
from blinktwice.routing import websocket_urlpatterns

User = get_user_model()

CATEGORIES = ("glue", "verb", "noun", "adjective")


def _seed_words(per_category: int = 40) -> None:
    BlinkTwiceWord.objects.bulk_create(
        [
            BlinkTwiceWord(text=f"{cat}{i}", category=cat)
            for cat in CATEGORIES
            for i in range(per_category)
        ]
    )


def _seed_prompts(n: int = 6) -> None:
    BlinkTwicePrompt.objects.bulk_create(
        [BlinkTwicePrompt(text=f"Prompt number {i}") for i in range(n)]
    )


class ConsumerPresenceTests(TransactionTestCase):
    def test_ws_spectator_and_player_track_separately(self):
        session = BlinkTwiceSession.objects.create(short_code="WSWS")
        player = BlinkTwicePlayer.objects.create(session=session, display_name="A", avatar_emoji="🦊")
        app = URLRouter(websocket_urlpatterns)

        async def run():
            missing = WebsocketCommunicator(app, "/api/v1/blinktwice/ws/session/NONE/")
            connected, _ = await missing.connect()
            self.assertFalse(connected)

            spectator = WebsocketCommunicator(app, "/api/v1/blinktwice/ws/session/WSWS/")
            connected, _ = await spectator.connect()
            self.assertTrue(connected)
            hello = await spectator.receive_json_from()
            self.assertEqual(hello["type"], "connected")
            tv_count = await database_sync_to_async(
                lambda: BlinkTwiceSession.objects.get(id=session.id).tv_connection_count
            )()
            self.assertEqual(tv_count, 1)
            seat_count = await database_sync_to_async(
                lambda: BlinkTwicePlayer.objects.get(id=player.id).connection_count
            )()
            self.assertEqual(seat_count, 0)
            await spectator.disconnect()
            tv_count = await database_sync_to_async(
                lambda: BlinkTwiceSession.objects.get(id=session.id).tv_connection_count
            )()
            self.assertEqual(tv_count, 0)

            comm = WebsocketCommunicator(
                app, f"/api/v1/blinktwice/ws/session/WSWS/?player_token={player.player_secret}"
            )
            connected, _ = await comm.connect()
            self.assertTrue(connected)
            hello = await comm.receive_json_from()
            self.assertEqual(hello["type"], "connected")
            count = await database_sync_to_async(
                lambda: BlinkTwicePlayer.objects.get(id=player.id).connection_count
            )()
            self.assertEqual(count, 1)
            await comm.disconnect()

        async_to_sync(run)()
        self.assertEqual(BlinkTwicePlayer.objects.get(id=player.id).connection_count, 0)


class SeedCommandTests(TestCase):
    def test_seed_dedupes_and_is_idempotent(self):
        from django.core.management import call_command

        from blinktwice.management.commands.seed_blinktwice_content import dedupe_word_bank

        kept, dropped = dedupe_word_bank({"glue": ["the", "run"], "verb": ["run", "hide"]})
        self.assertEqual(kept, [("glue", "the"), ("glue", "run"), ("verb", "hide")])
        self.assertEqual(dropped, [("verb", "run")])

        from blinktwice.seed_data import PROMPTS, WORD_BANK

        expected_words, _ = dedupe_word_bank(WORD_BANK)
        expected_prompts = len({p.strip() for p in PROMPTS if p.strip()})

        call_command("seed_blinktwice_content", stdout=open("/dev/null", "w"))
        words = BlinkTwiceWord.objects.count()
        prompts = BlinkTwicePrompt.objects.count()
        self.assertEqual(words, len(expected_words))
        self.assertEqual(prompts, expected_prompts)
        call_command("seed_blinktwice_content", stdout=open("/dev/null", "w"))
        self.assertEqual(BlinkTwiceWord.objects.count(), words)
        self.assertEqual(BlinkTwicePrompt.objects.count(), prompts)


class BlinkTwiceGameTestBase(TestCase):
    def setUp(self):
        random.seed(1234)
        _seed_words()
        _seed_prompts()
        self.host_user = User.objects.create_user(email="host@example.com", password="secret12345")
        self.host_user.account_status = User.AccountStatus.APPROVED
        self.host_user.save(update_fields=["account_status"])
        self.client = APIClient()
        self.client.force_authenticate(self.host_user)
        self.tokens: dict[int, str] = {}

    def _create_room(self, *, guests: int = 2, round_count: int | None = None) -> str:
        body = {"display_name": "Host"}
        if round_count is not None:
            body["round_count"] = round_count
        res = self.client.post("/api/v1/blinktwice/sessions/", body, format="json")
        self.assertEqual(res.status_code, 201, res.content)
        data = res.json()
        self.code = data["short_code"]
        self.host_secret = data["host_secret"]
        self.host_player_id = data["player"]["id"]
        self.tokens[self.host_player_id] = data["player_secret"]
        guest_client = APIClient()
        for i in range(guests):
            joined = guest_client.post(
                f"/api/v1/blinktwice/sessions/{self.code}/join/",
                {"display_name": f"Guest {i}"},
                format="json",
            )
            self.assertEqual(joined.status_code, 201, joined.content)
            self.tokens[joined.json()["player"]["id"]] = joined.json()["player_secret"]
        return self.code

    def _connect_all(self) -> None:
        BlinkTwicePlayer.objects.filter(session__short_code=self.code).update(connection_count=1)

    def _action(self, payload: dict, *, player_id: int | None = None, host: bool = False):
        headers = {}
        if player_id is not None:
            headers["HTTP_X_BLINKTWICE_PLAYER_TOKEN"] = self.tokens[player_id]
        if host:
            headers["HTTP_X_BLINKTWICE_HOST_TOKEN"] = self.host_secret
        return self.client.post(
            f"/api/v1/blinktwice/sessions/{self.code}/action/", payload, format="json", **headers
        )

    def _start(self):
        self._connect_all()
        res = self._action({"type": "start_game"}, host=True)
        self.assertEqual(res.status_code, 200, res.content)
        return res.json()

    def _session(self) -> BlinkTwiceSession:
        return BlinkTwiceSession.objects.get(short_code=self.code)

    def _ps(self, player_id: int) -> dict:
        return self._session().state["players"][str(player_id)]

    def _player_ids(self) -> list[int]:
        return list(
            BlinkTwicePlayer.objects.filter(session__short_code=self.code)
            .order_by("seat_order", "id")
            .values_list("id", flat=True)
        )

    def _place_and_submit(self, player_id: int) -> None:
        tile = self._ps(player_id)["pool"][0]
        res = self._action(
            {"type": "move_tile", "tile_id": tile["id"], "destination": "board", "x": 0.5, "y": 0.5},
            player_id=player_id,
        )
        self.assertEqual(res.status_code, 200, res.content)
        res = self._action({"type": "submit_note"}, player_id=player_id)
        self.assertEqual(res.status_code, 200, res.content)

    def _expire_results_pause(self) -> None:
        from datetime import timedelta

        from django.utils import timezone

        session = self._session()
        if session.status != BlinkTwiceSession.Status.RESULTS:
            return
        state = dict(session.state)
        state["results_advance_not_before"] = (timezone.now() - timedelta(seconds=1)).isoformat()
        session.state = state
        session.save(update_fields=["state"])

    def _finish_results_pause(self) -> dict:
        self._expire_results_pause()
        pid = self._player_ids()[0]
        res = self.client.get(
            f"/api/v1/blinktwice/sessions/{self.code}/hand/",
            HTTP_X_BLINKTWICE_PLAYER_TOKEN=self.tokens[pid],
        )
        self.assertEqual(res.status_code, 200, res.content)
        return res.json()

    def _compose_and_read_all(self) -> None:
        for pid in self._player_ids():
            self._place_and_submit(pid)
        self.assertEqual(self._session().status, BlinkTwiceSession.Status.READING)
        while self._session().status == BlinkTwiceSession.Status.READING:
            reader = self._session().state["reading_player_id"]
            res = self._action({"type": "pass_reading"}, player_id=reader)
            self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(self._session().status, BlinkTwiceSession.Status.RANKING)


class CreateJoinStartTests(BlinkTwiceGameTestBase):
    def test_create_join_start(self):
        self._create_room(guests=2)
        session = self._session()
        self.assertEqual(session.status, BlinkTwiceSession.Status.LOBBY)
        self.assertEqual(session.players.count(), 3)
        self.assertEqual(session.state["host_player_id"], self.host_player_id)

        res = self._action({"type": "start_game"})
        self.assertEqual(res.status_code, 403)

        body = self._start()
        self.assertEqual(body["status"], "compose")
        self.assertTrue(body["state"]["prompt_text"])
        session = self._session()
        self.assertEqual(session.current_round, 1)
        for pid in self._player_ids():
            self.assertEqual(len(self._ps(pid)["pool"]), 30)

    def test_start_requires_three_players(self):
        self._create_room(guests=1)
        self._connect_all()
        res = self._action({"type": "start_game"}, host=True)
        self.assertEqual(res.status_code, 400)

    def test_hand_hides_other_pools(self):
        self._create_room(guests=2)
        self._start()
        pid = self._player_ids()[1]
        res = self.client.get(
            f"/api/v1/blinktwice/sessions/{self.code}/hand/",
            HTTP_X_BLINKTWICE_PLAYER_TOKEN=self.tokens[pid],
        )
        self.assertEqual(res.status_code, 200)
        state = res.json()["state"]
        self.assertEqual(len(state["you"]["pool"]), 30)
        for other in state["players"].values():
            self.assertNotIn("pool", other)
            self.assertIsNone(other["board"])


class DealTests(BlinkTwiceGameTestBase):
    def test_quotas_seven_each_for_28(self):
        self.assertEqual(category_quotas(28), {c: 7 for c in CATEGORIES})
        self.assertEqual(category_quotas(30), {"glue": 8, "verb": 8, "noun": 7, "adjective": 7})
        self._create_room(guests=2)
        self._start()
        for pid in self._player_ids():
            counts = Counter(t["category"] for t in self._ps(pid)["pool"])
            self.assertEqual(counts, Counter({"glue": 8, "verb": 8, "noun": 7, "adjective": 7}))

    def test_glue_unique_per_player(self):
        self._create_room(guests=3)
        self._start()
        for pid in self._player_ids():
            glue_ids = [t["id"] for t in self._ps(pid)["pool"] if t["category"] == "glue"]
            self.assertEqual(len(glue_ids), len(set(glue_ids)))

    def test_non_glue_unique_across_players(self):
        self._create_room(guests=3)
        self._start()
        seen: list[int] = []
        for pid in self._player_ids():
            seen.extend(t["id"] for t in self._ps(pid)["pool"] if t["category"] != "glue")
        self.assertEqual(len(seen), len(set(seen)))

    def test_least_dealt_tier_first(self):
        BlinkTwiceWord.objects.filter(category="noun").update(times_dealt=5)
        fresh = list(
            BlinkTwiceWord.objects.filter(category="noun").order_by("id")[:7].values_list("id", flat=True)
        )
        BlinkTwiceWord.objects.filter(id__in=fresh).update(times_dealt=0)
        state: dict = {"players": {}}
        refill_players(state, [1], 28)
        nouns = {t["id"] for t in state["players"]["1"]["pool"] if t["category"] == "noun"}
        self.assertEqual(nouns, set(fresh))
        self.assertEqual(
            BlinkTwiceWord.objects.filter(id__in=fresh, times_dealt=1).count(), len(fresh)
        )


class ComposeTests(BlinkTwiceGameTestBase):
    def test_submit_needs_at_least_one_tile(self):
        self._create_room(guests=2)
        self._start()
        pid = self._player_ids()[0]
        res = self._action({"type": "submit_note"}, player_id=pid)
        self.assertEqual(res.status_code, 400)
        self._place_and_submit(pid)
        ps = self._ps(pid)
        self.assertTrue(ps["submitted"])
        word = BlinkTwiceWord.objects.get(id=ps["board"][0]["id"])
        self.assertEqual(word.times_submitted, 1)

    def test_board_locked_after_submit_but_trash_open(self):
        self._create_room(guests=2)
        self._start()
        pid = self._player_ids()[0]
        self._place_and_submit(pid)
        board_tile = self._ps(pid)["board"][0]
        res = self._action(
            {"type": "move_tile", "tile_id": board_tile["id"], "destination": "pool"}, player_id=pid
        )
        self.assertEqual(res.status_code, 400)
        pool_tile = self._ps(pid)["pool"][0]
        res = self._action(
            {"type": "move_tile", "tile_id": pool_tile["id"], "destination": "trash"}, player_id=pid
        )
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(self._ps(pid)["trash"][0]["id"], pool_tile["id"])

    def test_majority_skip(self):
        self._create_room(guests=3)
        self._start()
        pids = self._player_ids()
        first_prompt_id = self._session().state["prompt_id"]
        tile = self._ps(pids[3])["pool"][0]
        self._action(
            {"type": "move_tile", "tile_id": tile["id"], "destination": "board", "x": 0.1, "y": 0.1},
            player_id=pids[3],
        )

        for pid in pids[:2]:
            res = self._action({"type": "vote_skip_prompt"}, player_id=pid)
            self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(self._session().state["prompt_id"], first_prompt_id)
        self.assertEqual(res.json()["state"]["skip_votes_needed"], 3)

        res = self._action({"type": "vote_skip_prompt"}, player_id=pids[2])
        self.assertEqual(res.status_code, 200, res.content)
        state = self._session().state
        self.assertNotEqual(state["prompt_id"], first_prompt_id)
        self.assertEqual(state["skip_votes"], [])
        self.assertEqual(BlinkTwicePrompt.objects.get(id=first_prompt_id).times_skipped, 1)
        self.assertEqual(self._ps(pids[3])["board"], [])
        self.assertEqual(len(self._ps(pids[3])["pool"]), 30)

    def test_paused_player_excluded_from_submit_quorum(self):
        self._create_room(guests=3)
        self._start()
        pids = self._player_ids()
        session = self._session()
        adjust_player_connection(session.id, pids[3], -1)
        for pid in pids[:3]:
            self._place_and_submit(pid)
        self.assertEqual(self._session().status, BlinkTwiceSession.Status.READING)


class RankingTests(BlinkTwiceGameTestBase):
    def test_ranking_points_three_two_one(self):
        self._create_room(guests=3)
        self._start()
        self._compose_and_read_all()
        a, b, c, d = self._player_ids()
        rankings = {a: [b, c, d], b: [c, a, d], c: [b, a, d], d: [b, c, a]}
        for pid, places in rankings.items():
            res = self._action({"type": "submit_ranking", "places": places}, player_id=pid)
            self.assertEqual(res.status_code, 200, res.content)
        scores = dict(
            BlinkTwicePlayer.objects.filter(session__short_code=self.code).values_list("id", "score")
        )
        self.assertEqual(scores, {a: 2 + 2 + 1, b: 3 + 3 + 3, c: 2 + 3 + 2, d: 1 + 1 + 1})
        session = self._session()
        self.assertEqual(session.status, BlinkTwiceSession.Status.RESULTS)
        self.assertEqual(session.current_round, 1)
        self.assertTrue(session.state["results_revealed_at"])
        self.assertTrue(session.state["results_advance_not_before"])
        self.assertEqual(session.state["last_round"]["round"], 1)

        body = self._finish_results_pause()
        self.assertEqual(body["status"], "compose")
        session = self._session()
        self.assertEqual(session.status, BlinkTwiceSession.Status.COMPOSE)
        self.assertEqual(session.current_round, 2)
        for pid in (a, b, c, d):
            ps = self._ps(pid)
            self.assertEqual(ps["board"], [])
            self.assertEqual(len(ps["pool"]), 30)

    def test_adaptive_three_player_ranks_two_places(self):
        self._create_room(guests=2)
        self._start()
        self._compose_and_read_all()
        a, b, c = self._player_ids()
        hand = self.client.get(
            f"/api/v1/blinktwice/sessions/{self.code}/hand/",
            HTTP_X_BLINKTWICE_PLAYER_TOKEN=self.tokens[a],
        ).json()
        self.assertEqual(hand["state"]["you"]["rank_places"], 2)
        res = self._action({"type": "submit_ranking", "places": [b]}, player_id=a)
        self.assertEqual(res.status_code, 400)
        res = self._action({"type": "submit_ranking", "places": [a, b]}, player_id=a)
        self.assertEqual(res.status_code, 400)
        for pid, places in {a: [b, c], b: [a, c], c: [b, a]}.items():
            res = self._action({"type": "submit_ranking", "places": places}, player_id=pid)
            self.assertEqual(res.status_code, 200, res.content)
        scores = dict(
            BlinkTwicePlayer.objects.filter(session__short_code=self.code).values_list("id", "score")
        )
        self.assertEqual(scores, {a: 3 + 2, b: 3 + 3, c: 2 + 2})

    def test_final_round_ends_with_placements_and_achievements(self):
        self._create_room(guests=2, round_count=1)
        self._start()
        self._compose_and_read_all()
        a, b, c = self._player_ids()
        for pid, places in {a: [b, c], b: [a, c], c: [a, b]}.items():
            self._action({"type": "submit_ranking", "places": places}, player_id=pid)
        session = self._session()
        self.assertEqual(session.status, BlinkTwiceSession.Status.RESULTS)
        self.assertFalse(BlinkTwiceSessionPlacement.objects.filter(session=session).exists())
        self._finish_results_pause()
        session = self._session()
        self.assertEqual(session.status, BlinkTwiceSession.Status.ENDED)
        self.assertTrue(session.state.get("final_reveal_at"))
        self.assertEqual(session.ended_reason, "completed")
        self.assertEqual(BlinkTwiceSessionPlacement.objects.filter(session=session).count(), 3)
        result = BlinkTwiceGameResult.objects.get(session=session)
        self.assertEqual(result.winner_player_id, a)
        stats = BlinkTwiceUserStats.objects.get(user=self.host_user)
        self.assertEqual(stats.games_completed, 1)
        self.assertEqual(stats.gold_medals, 1)
        self.assertEqual(stats.round_golds, 1)
        self.assertEqual(stats.notes_submitted, 1)
        self.host_user.profile.refresh_from_db()
        self.assertTrue(self.host_user.profile.blinktwice_completed_session)
        self.assertTrue(
            UserAchievement.objects.filter(
                user=self.host_user, achievement__slug="blinktwice_prime_suspect"
            ).exists()
        )


def _approved_user(email: str, **extra) -> "User":
    user = User.objects.create_user(email=email, password="secret12345", **extra)
    user.account_status = User.AccountStatus.APPROVED
    user.save(update_fields=["account_status"])
    return user


class ProposalTests(TestCase):
    def setUp(self):
        self.member = _approved_user("member@example.com")
        self.member.profile.display_name = "Mel"
        self.member.profile.blinktwice_completed_session = True
        self.member.profile.save(update_fields=["display_name", "blinktwice_completed_session"])
        self.staff = _approved_user("staff@example.com", is_staff=True)
        self.client = APIClient()
        self.client.force_authenticate(self.member)
        self.staff_client = APIClient()
        self.staff_client.force_authenticate(self.staff)

    def _propose_word(self, text: str = "kumquat", category: str = "noun"):
        return self.client.post(
            "/api/v1/blinktwice/words/propose/", {"text": text, "category": category}, format="json"
        )

    def _propose_prompt(self, text: str = "Apologize to a goose"):
        return self.client.post("/api/v1/blinktwice/prompts/propose/", {"text": text}, format="json")

    def test_propose_requires_completed_game(self):
        self.member.profile.blinktwice_completed_session = False
        self.member.profile.save(update_fields=["blinktwice_completed_session"])
        self.assertEqual(self._propose_word().status_code, 403)
        self.assertEqual(self._propose_prompt().status_code, 403)
        self.assertFalse(BlinkTwiceWord.objects.exists())
        self.assertFalse(BlinkTwicePrompt.objects.exists())

    def test_propose_creates_pending_inactive(self):
        res = self._propose_word()
        self.assertEqual(res.status_code, 201, res.content)
        word = BlinkTwiceWord.objects.get(id=res.json()["id"])
        self.assertEqual(word.review_status, "pending")
        self.assertFalse(word.is_active)
        self.assertEqual(word.proposed_by_id, self.member.id)

        res = self._propose_prompt()
        self.assertEqual(res.status_code, 201, res.content)
        prompt = BlinkTwicePrompt.objects.get(id=res.json()["id"])
        self.assertEqual(prompt.review_status, "pending")
        self.assertFalse(prompt.is_active)
        self.assertEqual(prompt.proposed_by_id, self.member.id)

    def test_duplicate_rejected(self):
        BlinkTwiceWord.objects.create(text="kumquat", category="noun")
        BlinkTwicePrompt.objects.create(text="Apologize to a goose")
        self.assertEqual(self._propose_word().status_code, 400)
        self.assertEqual(self._propose_prompt().status_code, 400)
        self.assertEqual(self._propose_prompt("  Apologize   to a goose ").status_code, 400)

    def test_pending_count_and_staff_approve_reject(self):
        word_id = self._propose_word().json()["id"]
        prompt_id = self._propose_prompt().json()["id"]
        self.assertEqual(self.client.get("/api/v1/blinktwice/pending-count/").status_code, 403)
        counts = self.staff_client.get("/api/v1/blinktwice/pending-count/").json()
        self.assertEqual(counts, {"pending_words": 1, "pending_prompts": 1, "pending_count": 2})

        listed = self.staff_client.get("/api/v1/blinktwice/words/").json()
        self.assertEqual(listed[0]["id"], word_id)
        self.assertEqual(listed[0]["proposed_by"]["email"], "member@example.com")
        self.assertEqual(listed[0]["proposed_by"]["display_name"], "Mel")

        res = self.staff_client.patch(
            f"/api/v1/blinktwice/words/{word_id}/",
            {"review_status": "approved", "is_active": True},
            format="json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        word = BlinkTwiceWord.objects.get(id=word_id)
        self.assertEqual(word.review_status, "approved")
        self.assertTrue(word.is_active)

        res = self.staff_client.patch(
            f"/api/v1/blinktwice/prompts/{prompt_id}/",
            {"review_status": "rejected", "is_active": False},
            format="json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        prompt = BlinkTwicePrompt.objects.get(id=prompt_id)
        self.assertEqual(prompt.review_status, "rejected")
        self.assertFalse(prompt.is_active)

        counts = self.staff_client.get("/api/v1/blinktwice/pending-count/").json()
        self.assertEqual(counts["pending_count"], 0)

    def test_action_helpers_require_pending_and_staff(self):
        from blinktwice.actions import BlinkTwiceActionError, approve_proposed_word, reject_proposed_prompt

        word_id = self._propose_word().json()["id"]
        prompt_id = self._propose_prompt().json()["id"]
        with self.assertRaises(BlinkTwiceActionError):
            approve_proposed_word(staff_user=self.member, word_id=word_id)
        approve_proposed_word(staff_user=self.staff, word_id=word_id)
        with self.assertRaises(BlinkTwiceActionError):
            approve_proposed_word(staff_user=self.staff, word_id=word_id)
        reject_proposed_prompt(staff_user=self.staff, prompt_id=prompt_id)
        prompt = BlinkTwicePrompt.objects.get(id=prompt_id)
        self.assertEqual(prompt.review_status, "rejected")
        self.assertFalse(prompt.is_active)

    def test_tipster_unlocks_at_five_approved(self):
        from blinktwice.actions import approve_proposed_prompt, approve_proposed_word

        ids = [("w", self._propose_word(f"word{i}").json()["id"]) for i in range(3)]
        ids += [("p", self._propose_prompt(f"Prompt idea {i}").json()["id"]) for i in range(2)]

        def has_tipster() -> bool:
            return UserAchievement.objects.filter(
                user=self.member, achievement__slug="blinktwice_tipster"
            ).exists()

        for idx, (kind, row_id) in enumerate(ids):
            self.assertFalse(has_tipster(), f"unlocked early at {idx}")
            if kind == "w":
                approve_proposed_word(staff_user=self.staff, word_id=row_id)
            else:
                approve_proposed_prompt(staff_user=self.staff, prompt_id=row_id)
        self.assertTrue(has_tipster())

    def test_staff_pending_summary_includes_blinktwice(self):
        self._propose_word()
        self._propose_prompt()
        body = self.staff_client.get("/api/v1/users/staff/pending-summary/").json()
        self.assertEqual(body["pending_blinktwice"], 2)


class ResultsPauseTests(BlinkTwiceGameTestBase):
    def _rank_all(self) -> None:
        ids = self._player_ids()
        for pid in ids:
            others = [other for other in ids if other != pid]
            places = self._session().state and others[:2]
            res = self._action({"type": "submit_ranking", "places": places}, player_id=pid)
            self.assertEqual(res.status_code, 200, res.content)

    def test_pause_stays_until_deadline_and_ignores_conditional_version(self):
        self._create_room(guests=2)
        self._start()
        self._compose_and_read_all()
        self._rank_all()
        session = self._session()
        self.assertEqual(session.status, BlinkTwiceSession.Status.RESULTS)
        pid = self._player_ids()[0]
        url = f"/api/v1/blinktwice/sessions/{self.code}/hand/"
        early = self.client.get(
            url,
            {"since": session.state_version},
            HTTP_X_BLINKTWICE_PLAYER_TOKEN=self.tokens[pid],
        )
        self.assertEqual(early.status_code, 304)
        hand = self.client.get(url, HTTP_X_BLINKTWICE_PLAYER_TOKEN=self.tokens[pid]).json()
        self.assertEqual(hand["status"], "results")
        self.assertIsNotNone(hand["state"]["results_revealed_at"])
        self.assertIsNotNone(hand["state"]["server_now"])
        self.assertTrue(hand["state"]["last_round"]["boards"])

        version = session.state_version
        self._expire_results_pause()
        late = self.client.get(
            url,
            {"since": version},
            HTTP_X_BLINKTWICE_PLAYER_TOKEN=self.tokens[pid],
        )
        self.assertEqual(late.status_code, 200, late.content)
        self.assertEqual(late.json()["status"], "compose")
        self.assertEqual(late.json()["state"]["round"], 2)

    def test_pause_advances_when_players_are_disconnected(self):
        self._create_room(guests=2)
        self._start()
        self._compose_and_read_all()
        self._rank_all()
        session = self._session()
        for pid in self._player_ids():
            BlinkTwicePlayer.objects.filter(id=pid).update(connection_count=0)
            adjust_player_connection(session.id, pid, 0)
        self._expire_results_pause()
        res = self.client.get(f"/api/v1/blinktwice/sessions/{self.code}/")
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res.json()["status"], "compose")

    def test_results_counts_as_in_progress(self):
        from blinktwice.gameplay import IN_GAME_STATUSES

        self.assertIn(BlinkTwiceSession.Status.RESULTS, IN_GAME_STATUSES)


class CasualModeTests(BlinkTwiceGameTestBase):
    def _enable_casual(self) -> None:
        res = self._action({"type": "update_settings", "is_exhibition": True}, host=True)
        self.assertEqual(res.status_code, 200, res.content)
        self.assertTrue(res.json()["is_exhibition"])
        self.assertTrue(res.json()["is_casual"])
        self.assertEqual(res.json()["max_players"], 8)
        self.assertEqual(res.json()["min_players"], 2)

    def _compose_and_read_casual(self) -> None:
        for pid in self._player_ids():
            self._place_and_submit(pid)
        self.assertEqual(self._session().status, BlinkTwiceSession.Status.READING)
        while self._session().status == BlinkTwiceSession.Status.READING:
            reader = self._session().state["reading_player_id"]
            res = self._action({"type": "pass_reading"}, player_id=reader)
            self.assertEqual(res.status_code, 200, res.content)

    def test_can_enable_with_more_than_two(self):
        self._create_room(guests=2)
        self._enable_casual()
        body = self._start()
        self.assertTrue(body["is_casual"])
        self.assertEqual(self._session().players.count(), 3)

    def test_skips_ranking_and_scores(self):
        self._create_room(guests=1, round_count=2)
        self._enable_casual()
        body = self._start()
        self.assertTrue(body["is_exhibition"])
        self.assertTrue(body["state"]["is_exhibition"])
        self.assertTrue(body["state"]["is_casual"])
        self.assertEqual(body["state"]["rank_places"], 0)
        self.assertEqual(self._session().players.count(), 2)

        self._compose_and_read_casual()
        session = self._session()
        self.assertEqual(session.status, BlinkTwiceSession.Status.COMPOSE)
        self.assertEqual(session.current_round, 2)
        self.assertFalse(session.state.get("exhibition_reveal"))
        last = session.state["last_round"]
        self.assertTrue(last.get("exhibition"))
        self.assertTrue(last.get("casual"))
        self.assertEqual(last["podium_player_ids"], [])
        self.assertTrue(all(v == 0 for v in last["points"].values()))
        self.assertTrue(all(p.score == 0 for p in session.players.all()))

        self._compose_and_read_casual()
        session = self._session()
        self.assertEqual(session.status, BlinkTwiceSession.Status.ENDED)
        self.assertEqual(session.ended_reason, "completed")
        self.assertFalse(BlinkTwiceSessionPlacement.objects.filter(session=session).exists())
        self.assertFalse(BlinkTwiceGameResult.objects.filter(session=session).exists())
        self.assertFalse(BlinkTwiceUserStats.objects.filter(user=self.host_user).exists())
        self.host_user.profile.refresh_from_db()
        self.assertTrue(self.host_user.profile.blinktwice_completed_session)
        self.assertFalse(
            UserAchievement.objects.filter(
                user=self.host_user, achievement__slug="blinktwice_prime_suspect"
            ).exists()
        )
        hand = self.client.get(
            f"/api/v1/blinktwice/sessions/{self.code}/hand/",
            HTTP_X_BLINKTWICE_PLAYER_TOKEN=self.tokens[self.host_player_id],
        ).json()
        self.assertNotIn("your_lifetime", hand["state"])

    def test_last_reader_goes_to_next_round_without_continue(self):
        self._create_room(guests=1, round_count=2)
        self._enable_casual()
        self._start()
        for pid in self._player_ids():
            self._place_and_submit(pid)
        a, b = self._player_ids()
        while self._session().status == BlinkTwiceSession.Status.READING:
            reader = self._session().state["reading_player_id"]
            res = self._action({"type": "pass_reading"}, player_id=reader)
            self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(self._session().status, BlinkTwiceSession.Status.COMPOSE)
        self.assertEqual(self._session().current_round, 2)

        res = self._action({"type": "continue_exhibition"}, player_id=a)
        self.assertEqual(res.status_code, 400)
        del b

    def test_default_round_count_is_3(self):
        self._create_room(guests=2)
        self.assertEqual(self._session().round_count, 3)

    def test_mode_switch_keeps_round_count(self):
        self._create_room(guests=1)
        res = self._action({"type": "update_settings", "round_count": 7}, host=True)
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res.json()["round_count"], 7)
        self._enable_casual()
        self.assertEqual(self._session().round_count, 7)
        res = self._action({"type": "update_settings", "is_exhibition": False}, host=True)
        self.assertEqual(res.status_code, 200, res.content)
        self.assertFalse(res.json()["is_exhibition"])
        self.assertEqual(self._session().round_count, 7)

    def test_default_tiles_per_round_is_30(self):
        self._create_room(guests=2)
        session = self._session()
        self.assertEqual(session.tiles_per_round, 30)
        self._start()
        for pid in self._player_ids():
            self.assertEqual(len(self._ps(pid)["pool"]), 30)
        self.assertEqual(category_quotas(30), {"glue": 8, "verb": 8, "noun": 7, "adjective": 7})

    def test_third_player_can_join_casual(self):
        self._create_room(guests=1)
        self._enable_casual()
        guest = APIClient()
        res = guest.post(
            f"/api/v1/blinktwice/sessions/{self.code}/join/",
            {"display_name": "Third"},
            format="json",
        )
        self.assertEqual(res.status_code, 201, res.content)
        self.assertEqual(self._session().players.count(), 3)


class TvHostTests(BlinkTwiceGameTestBase):
    def test_tv_create_does_not_seat_the_owner(self):
        res = self.client.post(
            "/api/v1/blinktwice/sessions/", {"tv_hosted": True}, format="json"
        )
        self.assertEqual(res.status_code, 201, res.content)
        data = res.json()
        self.assertIsNone(data["player"])
        self.assertIsNone(data["player_secret"])
        self.assertTrue(data["tv_hosted"])
        self.code = data["short_code"]
        self.host_secret = data["host_secret"]
        self.assertEqual(BlinkTwicePlayer.objects.filter(session__short_code=self.code).count(), 0)
        public = self.client.get(f"/api/v1/blinktwice/sessions/{self.code}/").json()
        self.assertEqual(public["players"], [])
        self.assertTrue(public["tv_hosted"])

    def test_owner_joins_tv_room_gets_host_secret(self):
        created = self.client.post(
            "/api/v1/blinktwice/sessions/", {"tv_hosted": True}, format="json"
        ).json()
        self.code = created["short_code"]
        joined = self.client.post(
            f"/api/v1/blinktwice/sessions/{self.code}/join/",
            {"display_name": "Host"},
            format="json",
        )
        self.assertEqual(joined.status_code, 201, joined.content)
        body = joined.json()
        self.assertTrue(body["player"]["is_host"])
        self.assertEqual(body["host_secret"], created["host_secret"])
        self.host_player_id = body["player"]["id"]
        self.tokens[self.host_player_id] = body["player_secret"]
        self.host_secret = body["host_secret"]
        guest = APIClient()
        guest_join = guest.post(
            f"/api/v1/blinktwice/sessions/{self.code}/join/",
            {"display_name": "Guest 0"},
            format="json",
        )
        self.tokens[guest_join.json()["player"]["id"]] = guest_join.json()["player_secret"]
        guest2 = guest.post(
            f"/api/v1/blinktwice/sessions/{self.code}/join/",
            {"display_name": "Guest 1"},
            format="json",
        )
        self.tokens[guest2.json()["player"]["id"]] = guest2.json()["player_secret"]
        started = self._start()
        self.assertEqual(started["status"], "compose")

    def test_rejoin_returns_existing_seat(self):
        self._create_room(guests=0)
        res = self.client.post(f"/api/v1/blinktwice/sessions/{self.code}/rejoin/")
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertEqual(body["player_secret"], self.tokens[self.host_player_id])
        self.assertEqual(body["host_secret"], self.host_secret)

    def test_tv_view_shows_current_reader_note_phone_hides_it(self):
        self._create_room(guests=2)
        self._start()
        for pid in self._player_ids():
            self._place_and_submit(pid)
        self.assertEqual(self._session().status, BlinkTwiceSession.Status.READING)
        reader = self._session().state["reading_player_id"]
        public = self.client.get(f"/api/v1/blinktwice/sessions/{self.code}/").json()
        self.assertIsNone(public["state"].get("reading_board"))
        self.assertIsNone(public["state"]["players"][str(reader)]["board"])
        tv = self.client.get(f"/api/v1/blinktwice/sessions/{self.code}/?view=tv").json()
        self.assertEqual(tv["state"]["reading_board"]["player_id"], reader)
        self.assertTrue(tv["state"]["reading_board"]["board"])
        self.assertIsNone(tv["state"]["players"][str(reader)]["board"])

    def test_tv_client_cannot_run_host_actions(self):
        self._create_room(guests=2)
        denied = APIClient().post(
            f"/api/v1/blinktwice/sessions/{self.code}/action/",
            {"type": "start_game"},
            format="json",
        )
        self.assertEqual(denied.status_code, 403, denied.content)


class RejoinAfterDisconnectTests(BlinkTwiceGameTestBase):
    def _approved_user(self, email: str):
        user = User.objects.create_user(email=email, password="secret12345")
        user.account_status = User.AccountStatus.APPROVED
        user.save(update_fields=["account_status"])
        return user

    def test_signed_in_player_can_rejoin_after_start(self):
        self._create_room(guests=0)
        guest = self._approved_user("guest@example.com")
        guest_client = APIClient()
        guest_client.force_authenticate(guest)
        joined = guest_client.post(
            f"/api/v1/blinktwice/sessions/{self.code}/join/",
            {"display_name": "Guest"},
            format="json",
        )
        self.assertEqual(joined.status_code, 201, joined.content)
        guest_join_id = joined.json()["player"]["id"]
        self.tokens[guest_join_id] = joined.json()["player_secret"]
        extra = APIClient().post(
            f"/api/v1/blinktwice/sessions/{self.code}/join/",
            {"display_name": "Guest 1"},
            format="json",
        )
        self.assertEqual(extra.status_code, 201, extra.content)
        self.tokens[extra.json()["player"]["id"]] = extra.json()["player_secret"]
        self._start()

        seat = BlinkTwicePlayer.objects.get(id=guest_join_id)
        rejoined = guest_client.post(f"/api/v1/blinktwice/sessions/{self.code}/rejoin/", format="json")
        self.assertEqual(rejoined.status_code, 200, rejoined.content)
        self.assertEqual(rejoined.json()["player_secret"], str(seat.player_secret))
        self.assertEqual(rejoined.json()["player"]["id"], seat.id)
        self.assertEqual(rejoined.json()["status"], "compose")
        self.assertNotIn("host_secret", rejoined.json())

        owner = self.client.post(f"/api/v1/blinktwice/sessions/{self.code}/rejoin/", format="json")
        self.assertEqual(owner.status_code, 200, owner.content)
        self.assertEqual(owner.json()["player_secret"], self.tokens[self.host_player_id])
        self.assertEqual(owner.json()["host_secret"], self.host_secret)

        mine = guest_client.get("/api/v1/blinktwice/sessions/mine/")
        self.assertEqual(mine.status_code, 200, mine.content)
        row = next(r for r in mine.json()["in_progress"] if r["short_code"] == self.code)
        self.assertEqual(row["player_secret"], str(seat.player_secret))

        stranger = APIClient()
        stranger.force_authenticate(self._approved_user("stranger@example.com"))
        denied = stranger.post(f"/api/v1/blinktwice/sessions/{self.code}/rejoin/", format="json")
        self.assertEqual(denied.status_code, 404, denied.content)
        anonymous = APIClient().post(f"/api/v1/blinktwice/sessions/{self.code}/rejoin/", format="json")
        self.assertIn(anonymous.status_code, (401, 403), anonymous.content)

        hand = guest_client.get(
            f"/api/v1/blinktwice/sessions/{self.code}/hand/",
            HTTP_X_BLINKTWICE_PLAYER_TOKEN=rejoined.json()["player_secret"],
        )
        self.assertEqual(hand.status_code, 200, hand.content)
        self.assertEqual(hand.json()["state"]["you"]["player_id"], seat.id)

    def test_new_player_cannot_join_after_start(self):
        self._create_room(guests=2)
        self._start()
        late = APIClient().post(
            f"/api/v1/blinktwice/sessions/{self.code}/join/",
            {"display_name": "Late"},
            format="json",
        )
        self.assertEqual(late.status_code, 400, late.content)
        self.assertIn("already started", late.json().get("detail", "").lower())


class PromptCreditTests(BlinkTwiceGameTestBase):
    def _hand(self, pid: int) -> dict:
        return self.client.get(
            f"/api/v1/blinktwice/sessions/{self.code}/hand/",
            HTTP_X_BLINKTWICE_PLAYER_TOKEN=self.tokens[pid],
        ).json()

    def test_staff_seeded_prompt_has_no_credit(self):
        self._create_room(guests=2)
        body = self._start()
        self.assertIsNone(body["state"]["proposed_by"])

    def test_community_prompt_credit_in_session_and_hand(self):
        proposer = _approved_user("proposer@example.com")
        proposer.profile.display_name = "Pat"
        proposer.profile.save(update_fields=["display_name"])
        BlinkTwicePrompt.objects.all().update(proposed_by=proposer)
        self._create_room(guests=2)
        body = self._start()
        self.assertEqual(body["state"]["proposed_by"]["display_name"], "Pat")
        self.assertIn("avatar_url", body["state"]["proposed_by"])
        hand = self._hand(self._player_ids()[1])
        self.assertEqual(hand["state"]["proposed_by"]["display_name"], "Pat")
        public = self.client.get(f"/api/v1/blinktwice/sessions/{self.code}/").json()
        self.assertEqual(public["state"]["proposed_by"]["display_name"], "Pat")
