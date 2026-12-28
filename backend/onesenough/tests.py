import json
import random

from asgiref.sync import async_to_sync
from channels.db import database_sync_to_async
from channels.routing import URLRouter
from channels.testing import WebsocketCommunicator
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase, TransactionTestCase
from rest_framework.test import APIClient

from achievements.models import UserAchievement
from onesenough import constants
from onesenough.deal import draw_marquee, draw_secret_word
from onesenough.models import (
    OnesEnoughGameResult,
    OnesEnoughMarqueeSession,
    OnesEnoughPlayer,
    OnesEnoughSecretWord,
    OnesEnoughSession,
    OnesEnoughSessionPlacement,
    OnesEnoughSuggestAxis,
    OnesEnoughUserStats,
    OnesEnoughWaitingMarquee,
    OnesEnoughWordSession,
)
from onesenough.presence import adjust_player_connection
from onesenough.routing import websocket_urlpatterns

User = get_user_model()
Status = OnesEnoughSession.Status

ROUNDS_EXPECTED = {2: 8, 3: 12, 4: 12, 5: 15, 6: 12, 7: 14, 8: 16}


def _approved_user(email: str, **extra) -> "User":
    user = User.objects.create_user(email=email, password="secret12345", **extra)
    user.account_status = User.AccountStatus.APPROVED
    user.save(update_fields=["account_status"])
    return user


def _seed_words(n: int = 40) -> None:
    OnesEnoughSecretWord.objects.bulk_create([OnesEnoughSecretWord(text=f"Secret{i}") for i in range(n)])


def _seed_marquees(n: int = 25) -> None:
    OnesEnoughWaitingMarquee.objects.bulk_create(
        [OnesEnoughWaitingMarquee(text=f"do thing number {i}") for i in range(n)]
    )


class ConsumerPresenceTests(TransactionTestCase):
    def test_ws_requires_token_and_tracks_connection_count(self):
        session = OnesEnoughSession.objects.create(short_code="WSWS")
        player = OnesEnoughPlayer.objects.create(session=session, display_name="A", avatar_emoji="🦊")
        app = URLRouter(websocket_urlpatterns)

        async def run():
            missing = WebsocketCommunicator(app, "/api/v1/onesenough/ws/session/NONE/")
            connected, _ = await missing.connect()
            self.assertFalse(connected)

            spectator = WebsocketCommunicator(app, "/api/v1/onesenough/ws/session/WSWS/")
            connected, _ = await spectator.connect()
            self.assertTrue(connected)
            hello = await spectator.receive_json_from()
            self.assertEqual(hello["type"], "connected")
            tv_count = await database_sync_to_async(
                lambda: OnesEnoughSession.objects.get(id=session.id).tv_connection_count
            )()
            self.assertEqual(tv_count, 1)
            seat_count = await database_sync_to_async(
                lambda: OnesEnoughPlayer.objects.get(id=player.id).connection_count
            )()
            self.assertEqual(seat_count, 0)
            await spectator.disconnect()
            tv_count = await database_sync_to_async(
                lambda: OnesEnoughSession.objects.get(id=session.id).tv_connection_count
            )()
            self.assertEqual(tv_count, 0)

            comm = WebsocketCommunicator(
                app, f"/api/v1/onesenough/ws/session/WSWS/?player_token={player.player_secret}"
            )
            connected, _ = await comm.connect()
            self.assertTrue(connected)
            hello = await comm.receive_json_from()
            self.assertEqual(hello["type"], "connected")
            count = await database_sync_to_async(
                lambda: OnesEnoughPlayer.objects.get(id=player.id).connection_count
            )()
            self.assertEqual(count, 1)
            await comm.disconnect()

        async_to_sync(run)()
        self.assertEqual(OnesEnoughPlayer.objects.get(id=player.id).connection_count, 0)


class SeedCommandTests(TestCase):
    def test_seed_dedupes_and_is_idempotent(self):
        from onesenough.management.commands.seed_onesenough_content import dedupe_texts
        from onesenough.seed_data import MARQUEES, SECRET_WORDS, SUGGEST_AXES

        kept, dropped = dedupe_texts(["Hammer", "hammer", " Chile "], max_length=64)
        self.assertEqual(kept, ["Hammer", "Chile"])
        self.assertEqual(dropped, ["hammer"])

        expected_words = len({w.casefold() for w in SECRET_WORDS})
        expected_marquees = len({m.casefold() for m in MARQUEES})
        call_command("seed_onesenough_content", stdout=open("/dev/null", "w"))
        self.assertEqual(OnesEnoughSecretWord.objects.count(), expected_words)
        self.assertEqual(OnesEnoughWaitingMarquee.objects.count(), expected_marquees)
        self.assertEqual(OnesEnoughSuggestAxis.objects.count(), len(SUGGEST_AXES))
        self.assertEqual(
            set(OnesEnoughSuggestAxis.objects.filter(axis="a").values_list("label", flat=True)),
            {"historical", "nerdy", "sporty", "sexy", "businessy", "spooky", "futuristic"},
        )
        call_command("seed_onesenough_content", stdout=open("/dev/null", "w"))
        self.assertEqual(OnesEnoughSecretWord.objects.count(), expected_words)
        self.assertEqual(OnesEnoughWaitingMarquee.objects.count(), expected_marquees)
        self.assertEqual(OnesEnoughSuggestAxis.objects.count(), len(SUGGEST_AXES))


class OnesEnoughGameTestBase(TestCase):
    def setUp(self):
        random.seed(1234)
        _seed_words()
        _seed_marquees()
        self.host_user = _approved_user("host@example.com")
        self.client = APIClient()
        self.client.force_authenticate(self.host_user)
        self.tokens: dict[int, str] = {}
        self.guest_users: list = []

    # -- room helpers -------------------------------------------------------

    def _create_room(self, *, guests: int = 3, guest_accounts: bool = False) -> str:
        res = self.client.post("/api/v1/onesenough/sessions/", {"display_name": "Host"}, format="json")
        self.assertEqual(res.status_code, 201, res.content)
        data = res.json()
        self.code = data["short_code"]
        self.host_secret = data["host_secret"]
        self.host_player_id = data["player"]["id"]
        self.tokens[self.host_player_id] = data["player_secret"]
        for i in range(guests):
            guest_client = APIClient()
            if guest_accounts:
                user = _approved_user(f"guest{i}@example.com")
                self.guest_users.append(user)
                guest_client.force_authenticate(user)
            joined = guest_client.post(
                f"/api/v1/onesenough/sessions/{self.code}/join/",
                {"display_name": f"Guest {i}"},
                format="json",
            )
            self.assertEqual(joined.status_code, 201, joined.content)
            self.tokens[joined.json()["player"]["id"]] = joined.json()["player_secret"]
        return self.code

    def _connect_all(self) -> None:
        OnesEnoughPlayer.objects.filter(session__short_code=self.code).update(connection_count=1)

    def _action(self, payload: dict, *, player_id: int | None = None, host: bool = False):
        headers = {}
        if player_id is not None:
            headers["HTTP_X_ONESENOUGH_PLAYER_TOKEN"] = self.tokens[player_id]
        if host:
            headers["HTTP_X_ONESENOUGH_HOST_TOKEN"] = self.host_secret
        return self.client.post(
            f"/api/v1/onesenough/sessions/{self.code}/action/", payload, format="json", **headers
        )

    def _ok(self, payload: dict, **kwargs):
        res = self._action(payload, **kwargs)
        self.assertEqual(res.status_code, 200, res.content)
        return res.json()

    def _start(self):
        self._connect_all()
        return self._ok({"type": "start_game"}, host=True)

    def _session(self) -> OnesEnoughSession:
        return OnesEnoughSession.objects.get(short_code=self.code)

    def _state(self) -> dict:
        return self._session().state

    def _player_ids(self) -> list[int]:
        return list(
            OnesEnoughPlayer.objects.filter(session__short_code=self.code)
            .order_by("seat_order", "id")
            .values_list("id", flat=True)
        )

    def _hand(self, pid: int) -> dict:
        res = self.client.get(
            f"/api/v1/onesenough/sessions/{self.code}/hand/",
            HTTP_X_ONESENOUGH_PLAYER_TOKEN=self.tokens[pid],
        )
        self.assertEqual(res.status_code, 200, res.content)
        return res.json()

    def _guesser(self) -> int:
        return self._state()["guesser_player_id"]

    def _givers(self) -> list[int]:
        guesser = self._guesser()
        return [pid for pid in self._player_ids() if pid != guesser]

    # -- round helpers ------------------------------------------------------

    def _write_clues(self, *, texts: dict[int, list[str]] | None = None) -> None:
        required = self._state()["clues_per_giver"]
        for pid in self._givers():
            for k in range(required):
                text = (texts or {}).get(pid, [None] * required)[k] or f"clue{pid}n{k}"
                self._ok({"type": "submit_clue", "text": text}, player_id=pid)

    def _confirm_all(self) -> None:
        for pid in self._givers():
            self._ok({"type": "confirm_comparing"}, player_id=pid)

    def _to_guessing(self) -> None:
        self._write_clues()
        self.assertEqual(self._session().status, Status.COMPARING)
        self._confirm_all()
        self.assertEqual(self._session().status, Status.GUESSING)

    def _play_round(self, outcome: str) -> None:
        """Drive one full round to round_result with the given scoring outcome."""
        self._to_guessing()
        guesser = self._guesser()
        if outcome == "skip":
            self._ok({"type": "skip_guess"}, player_id=guesser)
        else:
            vote = "yes" if outcome == "success" else "no"
            for pid in self._givers()[: constants.VOTE_LOCK_THRESHOLD]:
                self._ok({"type": "vote_guess", "vote": vote}, player_id=pid)
        self.assertEqual(self._session().status, Status.ROUND_RESULT)

    def _advance(self) -> dict:
        actor = self._hand(self._guesser())["state"]["next_actor_player_id"]
        return self._ok({"type": "next_round"}, player_id=actor)


class RoundCountTests(OnesEnoughGameTestBase):
    def test_round_count_by_table_size(self):
        for size, rounds in ROUNDS_EXPECTED.items():
            with self.subTest(players=size):
                self.tokens = {}
                self._create_room(guests=size - 1)
                body = self._start()
                self.assertEqual(body["round_count"], rounds)
                self.assertEqual(body["state"]["round_count"], rounds)
                self.assertEqual(body["state"]["guesses_per_player"], rounds // size)
                self.assertEqual(self._session().round_count, rounds)
                expected_clues = {2: 3, 3: 2}.get(size, 1)
                self.assertEqual(body["state"]["clues_per_giver"], expected_clues)
                self.assertEqual(bool(body["state"]["exhibition"]), size == 2)
                self.assertEqual(self._session().is_exhibition, size == 2)

    def test_lobby_projects_round_count_and_start_needs_two(self):
        self._create_room(guests=0)
        lobby = self.client.get(f"/api/v1/onesenough/sessions/{self.code}/").json()
        self.assertEqual(lobby["round_count"], 0)
        self.assertIsNone(lobby["state"]["projected_round_count"])
        denied = APIClient().post(
            f"/api/v1/onesenough/sessions/{self.code}/action/",
            {"type": "start_game"},
            format="json",
        )
        self.assertEqual(denied.status_code, 403)
        res = self._action({"type": "start_game"}, host=True)
        self.assertEqual(res.status_code, 400)
        self.assertEqual(self._session().status, Status.LOBBY)

    def test_two_player_lobby_projects_exhibition_rounds(self):
        self._create_room(guests=1)
        lobby = self.client.get(f"/api/v1/onesenough/sessions/{self.code}/").json()
        self.assertEqual(lobby["state"]["projected_round_count"], 8)
        self.assertEqual(lobby["state"]["clues_per_giver"], 3)

    def test_start_needs_enough_secret_words(self):
        OnesEnoughSecretWord.objects.filter(text__in=[f"Secret{i}" for i in range(30)]).delete()
        self._create_room(guests=3)
        self._connect_all()
        res = self._action({"type": "start_game"}, host=True)
        self.assertEqual(res.status_code, 400)
        self.assertIn("Not enough secret words", res.json()["detail"])


class FourPlayerRoundTests(OnesEnoughGameTestBase):
    def test_full_round_with_auto_duplicate_cancel_and_two_vote_lock(self):
        self._create_room(guests=3)
        self.assertEqual(self._start()["status"], Status.CLUE_WRITING)
        state = self._state()
        self.assertEqual(state["guesser_player_id"], self.host_player_id)
        secret = state["secret_word_text"]
        givers = self._givers()
        self.assertEqual(len(givers), 3)

        # Secrets never appear in the shared view, and the guesser never gets the word.
        public = json.dumps(self.client.get(f"/api/v1/onesenough/sessions/{self.code}/").json())
        self.assertNotIn(secret, public)
        guesser_hand = self._hand(self.host_player_id)["state"]
        self.assertIsNone(guesser_hand["you"]["secret_word"])
        self.assertEqual(guesser_hand["you"]["role"], "guesser")
        self.assertTrue(guesser_hand["you"]["marquee_text"])
        giver_hand = self._hand(givers[0])["state"]
        self.assertEqual(giver_hand["you"]["secret_word"], secret)
        self.assertTrue(giver_hand["you"]["can_submit_clue"])

        # Validation: guesser, empty, multi-token, and the secret word itself are all rejected.
        self.assertEqual(
            self._action({"type": "submit_clue", "text": "nope"}, player_id=self.host_player_id).status_code,
            400,
        )
        for bad in ("", "   ", "two words", secret, secret.upper()):
            res = self._action({"type": "submit_clue", "text": bad}, player_id=givers[0])
            self.assertEqual(res.status_code, 400, bad)
        self.assertEqual(self._session().status, Status.CLUE_WRITING)

        # Two givers submit the same clue with different casing; the third is unique.
        self._ok({"type": "submit_clue", "text": "Rock"}, player_id=givers[0])
        self.assertEqual(
            self._action({"type": "submit_clue", "text": "again"}, player_id=givers[0]).status_code, 400
        )
        self._ok({"type": "submit_clue", "text": "ROCK"}, player_id=givers[1])
        self.assertEqual(self._session().status, Status.CLUE_WRITING)
        body = self._ok({"type": "submit_clue", "text": "911"}, player_id=givers[2])
        self.assertEqual(body["status"], Status.COMPARING)

        clues = self._hand(givers[0])["state"]["you"]["comparing_clues"]
        by_text = {c["text"]: c for c in clues}
        self.assertTrue(by_text["Rock"]["cancelled"] and by_text["Rock"]["auto_duplicate"])
        self.assertTrue(by_text["ROCK"]["cancelled"] and by_text["ROCK"]["auto_duplicate"])
        self.assertFalse(by_text["911"]["cancelled"])
        self.assertFalse(by_text["911"]["auto_duplicate"])
        self.assertEqual(self._hand(self.host_player_id)["state"]["you"]["comparing_clues"], [])
        self.assertNotIn("Rock", json.dumps(self.client.get(f"/api/v1/onesenough/sessions/{self.code}/").json()))

        for pid in givers[:2]:
            body = self._ok({"type": "confirm_comparing"}, player_id=pid)
            self.assertEqual(body["status"], Status.COMPARING)
        body = self._ok({"type": "confirm_comparing"}, player_id=givers[2])
        self.assertEqual(body["status"], Status.GUESSING)

        # Guesser sees only the surviving clue, without authorship; givers see the word + tallies.
        guesser_state = self._hand(self.host_player_id)["state"]
        self.assertEqual([c["text"] for c in guesser_state["you"]["remaining_clues"]], ["911"])
        self.assertNotIn("player_id", guesser_state["you"]["remaining_clues"][0])
        self.assertTrue(guesser_state["you"]["can_skip"])
        self.assertFalse(guesser_state["you"]["can_vote"])
        self.assertEqual(self._hand(givers[0])["state"]["you"]["secret_word"], secret)

        # Votes are changeable until two agree.
        self.assertEqual(
            self._action({"type": "vote_guess", "vote": "yes"}, player_id=self.host_player_id).status_code, 400
        )
        self._ok({"type": "vote_guess", "vote": "yes"}, player_id=givers[0])
        body = self._ok({"type": "vote_guess", "vote": "no"}, player_id=givers[0])
        self.assertEqual(body["state"]["guess_no"], 1)
        self.assertEqual(body["state"]["guess_yes"], 0)
        self.assertEqual(self._hand(givers[0])["state"]["you"]["my_vote"], "no")
        self._ok({"type": "vote_guess", "vote": "yes"}, player_id=givers[1])
        self.assertEqual(self._session().status, Status.GUESSING)
        body = self._ok({"type": "vote_guess", "vote": "yes"}, player_id=givers[2])
        self.assertEqual(body["status"], Status.ROUND_RESULT)
        self.assertEqual(body["state"]["round_outcome"], "success")
        self.assertEqual(body["state"]["team_points"], 1)
        last = body["state"]["last_round"]
        self.assertEqual(last["secret_word"], secret)
        self.assertEqual(last["delta"], 1)
        self.assertEqual(len(last["clues"]), 3)
        # Votes are final once locked.
        self.assertEqual(
            self._action({"type": "vote_guess", "vote": "no"}, player_id=givers[0]).status_code, 400
        )

        # Only the incoming guesser may continue.
        incoming = self._hand(givers[0])["state"]["incoming_guesser_player_id"]
        self.assertEqual(incoming, self._player_ids()[1])
        wrong = self._action({"type": "next_round"}, player_id=self.host_player_id)
        self.assertEqual(wrong.status_code, 403)
        self.assertTrue(self._hand(incoming)["state"]["you"]["can_advance"])
        self.assertEqual(self._hand(incoming)["state"]["you"]["advance_label"], "Next Round")
        body = self._ok({"type": "next_round"}, player_id=incoming)
        self.assertEqual(body["status"], Status.CLUE_WRITING)
        self.assertEqual(body["state"]["round"], 2)
        self.assertEqual(body["state"]["guesser_player_id"], incoming)
        self.assertNotEqual(self._state()["secret_word_text"], secret)
        self.assertEqual(self._state()["clues"], [])

    def test_two_no_votes_fail_the_round(self):
        self._create_room(guests=3)
        self._start()
        self._play_round("fail")
        state = self._state()
        self.assertEqual(state["team_points"], -1)
        self.assertEqual(state["round_outcome"], "fail")

    def test_vote_lock_ignores_one_vote_each_way(self):
        self._create_room(guests=3)
        self._start()
        self._to_guessing()
        a, b, _ = self._givers()
        self._ok({"type": "vote_guess", "vote": "yes"}, player_id=a)
        self._ok({"type": "vote_guess", "vote": "no"}, player_id=b)
        self.assertEqual(self._session().status, Status.GUESSING)


class ConfirmToggleTests(OnesEnoughGameTestBase):
    def _comparing(self):
        self._create_room(guests=3)
        self._start()
        self._write_clues()
        self.assertEqual(self._session().status, Status.COMPARING)
        self.givers = self._givers()
        self.clue_ids = [c["clue_id"] for c in self._state()["clues"]]

    def test_confirm_locks_own_toggles_but_not_others(self):
        self._comparing()
        a, b, c = self.givers
        cid = self.clue_ids[0]
        self._ok({"type": "toggle_cancel", "clue_id": cid}, player_id=a)
        self.assertTrue(self._state()["clues"][0]["cancelled"])
        self._ok({"type": "confirm_comparing"}, player_id=a)
        self.assertEqual(
            self._action({"type": "confirm_comparing"}, player_id=a).status_code, 400, "double confirm"
        )

        res = self._action({"type": "toggle_cancel", "clue_id": cid}, player_id=a)
        self.assertEqual(res.status_code, 400)
        self.assertTrue(self._state()["clues"][0]["cancelled"])
        self.assertFalse(self._hand(a)["state"]["you"]["can_toggle_cancel"])

        # Others may keep toggling, and a's confirm is NOT reset by that.
        self._ok({"type": "toggle_cancel", "clue_id": cid}, player_id=b)
        self.assertFalse(self._state()["clues"][0]["cancelled"])
        self.assertIn(a, self._state()["cancel_confirmed"])

        # a unconfirms and can toggle again.
        self._ok({"type": "unconfirm_comparing"}, player_id=a)
        self.assertNotIn(a, self._state()["cancel_confirmed"])
        self._ok({"type": "toggle_cancel", "clue_id": cid}, player_id=a)
        self.assertTrue(self._state()["clues"][0]["cancelled"])
        self.assertEqual(
            self._action({"type": "unconfirm_comparing"}, player_id=a).status_code, 400, "not confirmed"
        )

    def test_unconfirm_rejected_after_everyone_confirmed(self):
        self._comparing()
        self._confirm_all()
        self.assertEqual(self._session().status, Status.GUESSING)
        res = self._action({"type": "unconfirm_comparing"}, player_id=self.givers[0])
        self.assertEqual(res.status_code, 400)
        res = self._action({"type": "toggle_cancel", "clue_id": self.clue_ids[0]}, player_id=self.givers[0])
        self.assertEqual(res.status_code, 400)

    def test_guesser_cannot_compare_and_unknown_clue_rejected(self):
        self._comparing()
        for payload in (
            {"type": "toggle_cancel", "clue_id": self.clue_ids[0]},
            {"type": "confirm_comparing"},
        ):
            self.assertEqual(self._action(payload, player_id=self.host_player_id).status_code, 400)
        self.assertEqual(
            self._action({"type": "toggle_cancel", "clue_id": 999}, player_id=self.givers[0]).status_code, 400
        )
        self.assertEqual(self._action({"type": "toggle_cancel"}, player_id=self.givers[0]).status_code, 400)

    def test_partial_cancel_keeps_remaining_clues_for_guesser(self):
        self._comparing()
        a = self.givers[0]
        self._ok({"type": "toggle_cancel", "clue_id": self.clue_ids[0]}, player_id=a)
        self._confirm_all()
        remaining = self._hand(self.host_player_id)["state"]["you"]["remaining_clues"]
        self.assertEqual(len(remaining), 2)
        self.assertNotIn(self.clue_ids[0], [c["clue_id"] for c in remaining])


class ThreePlayerTests(OnesEnoughGameTestBase):
    def test_two_clues_each_and_twelve_rounds(self):
        self._create_room(guests=2)
        body = self._start()
        self.assertEqual(body["round_count"], 12)
        self.assertEqual(body["state"]["guesses_per_player"], 4)
        self.assertEqual(body["state"]["clues_per_giver"], 2)
        givers = self._givers()
        self.assertEqual(len(givers), 2)
        a, b = givers

        self._ok({"type": "submit_clue", "text": "one"}, player_id=a)
        # Same player cannot repeat their own clue; guesser cannot play.
        self.assertEqual(self._action({"type": "submit_clue", "text": "ONE"}, player_id=a).status_code, 400)
        self.assertEqual(self._hand(a)["state"]["you"]["clues_required"], 2)
        self._ok({"type": "submit_clue", "text": "two"}, player_id=a)
        self.assertEqual(self._action({"type": "submit_clue", "text": "three"}, player_id=a).status_code, 400)
        self.assertFalse(self._hand(a)["state"]["you"]["can_submit_clue"])
        self._ok({"type": "submit_clue", "text": "alpha"}, player_id=b)
        self.assertEqual(self._session().status, Status.CLUE_WRITING)
        body = self._ok({"type": "submit_clue", "text": "beta"}, player_id=b)
        self.assertEqual(body["status"], Status.COMPARING)
        self.assertEqual(len(self._hand(a)["state"]["you"]["comparing_clues"]), 4)
        self.assertEqual(body["state"]["clue_count"], 4)

    def test_both_givers_must_agree_to_lock(self):
        self._create_room(guests=2)
        self._start()
        self._to_guessing()
        a, b = self._givers()
        self._ok({"type": "vote_guess", "vote": "yes"}, player_id=a)
        self.assertEqual(self._session().status, Status.GUESSING)
        self._ok({"type": "vote_guess", "vote": "yes"}, player_id=b)
        self.assertEqual(self._session().status, Status.ROUND_RESULT)

    def test_perfect_three_player_game_ends_with_result_and_achievements(self):
        self._create_room(guests=2, guest_accounts=True)
        self._start()
        guessers: list[int] = []
        for round_no in range(1, 13):
            self.assertEqual(self._state()["round"], round_no)
            guessers.append(self._guesser())
            self._play_round("success")
            state = self._state()
            self.assertEqual(state["team_points"], round_no)
            if round_no < 12:
                body = self._advance()
                self.assertEqual(body["status"], Status.CLUE_WRITING)

        # Each seat guessed four times.
        self.assertEqual({g: guessers.count(g) for g in guessers}, {pid: 4 for pid in self._player_ids()})
        # Finish is by the guesser who just finished.
        final_hand = self._hand(self._guesser())["state"]
        self.assertTrue(final_hand["is_final_round"])
        self.assertEqual(final_hand["you"]["advance_label"], "Finish")
        self.assertEqual(
            self._action(
                {"type": "next_round"}, player_id=[p for p in self._player_ids() if p != self._guesser()][0]
            ).status_code,
            403,
        )
        body = self._advance()
        self.assertEqual(body["status"], Status.ENDED)
        self.assertEqual(body["ended_reason"], "completed")
        final = body["state"]["final"]
        self.assertEqual((final["points"], final["rounds"], final["percent"]), (12, 12, 100.0))
        self.assertTrue(final["perfect"])

        session = self._session()
        result = OnesEnoughGameResult.objects.get(session=session)
        self.assertEqual((result.points, result.rounds, result.percent), (12, 12, 100.0))
        self.assertEqual(len(result.roster), 3)
        self.assertEqual(OnesEnoughSessionPlacement.objects.filter(session=session).count(), 3)
        self.assertEqual(len({w.word_id for w in OnesEnoughWordSession.objects.filter(session=session)}), 12)

        stats = OnesEnoughUserStats.objects.get(user=self.host_user)
        self.assertEqual(stats.games_completed, 1)
        self.assertEqual(stats.perfect_games, 1)
        self.assertEqual(stats.highest_percent, 100.0)
        self.assertEqual(stats.lowest_percent, 100.0)
        self.assertEqual(stats.guesses_correct, 4)
        self.assertEqual(stats.clue_led_successes, 8)
        self.host_user.profile.refresh_from_db()
        self.assertTrue(self.host_user.profile.onesenough_completed_session)
        for user in [self.host_user, *self.guest_users]:
            self.assertTrue(
                UserAchievement.objects.filter(user=user, achievement__slug="onesenough_won_one").exists()
            )
        self.assertTrue(body["state"]["your_lifetime"]["is_personal_best_this_session"])
        lifetime = self.client.get("/api/v1/onesenough/lifetime-stats/").json()
        self.assertEqual(lifetime["perfect_games"], 1)
        self.assertEqual(lifetime["highest_percent"], 100.0)
        self.assertEqual([r["display_name"] for r in lifetime["highest_percent_roster"]][0], "Host")
        mine = self.client.get("/api/v1/onesenough/sessions/mine/").json()
        self.assertEqual(mine["completed"][0]["result"]["percent"], 100.0)


class ExhibitionTests(OnesEnoughGameTestBase):
    def test_skips_comparing_three_clues_and_single_vote_lock(self):
        self._create_room(guests=1)
        body = self._start()
        self.assertTrue(body["state"]["exhibition"])
        self.assertTrue(self._session().is_exhibition)
        self.assertEqual(body["round_count"], 8)
        self.assertEqual(body["state"]["clues_per_giver"], 3)
        self.assertEqual(body["state"]["vote_lock_threshold"], 1)

        giver = self._givers()[0]
        self._ok({"type": "submit_clue", "text": "alpha"}, player_id=giver)
        self._ok({"type": "submit_clue", "text": "bravo"}, player_id=giver)
        self.assertEqual(self._session().status, Status.CLUE_WRITING)
        body = self._ok({"type": "submit_clue", "text": "charlie"}, player_id=giver)
        self.assertEqual(body["status"], Status.GUESSING)
        remaining = body["state"]["you"]["remaining_clues"] if body["state"].get("you") else None
        # Guesser hand has the three clues; giver hand has secret + vote.
        guesser_hand = self._hand(self._guesser())["state"]["you"]
        self.assertEqual([c["text"] for c in guesser_hand["remaining_clues"]], ["alpha", "bravo", "charlie"])
        self.assertTrue(guesser_hand["can_skip"])
        giver_hand = self._hand(giver)["state"]["you"]
        self.assertTrue(giver_hand["can_vote"])
        self._ok({"type": "vote_guess", "vote": "yes"}, player_id=giver)
        self.assertEqual(self._session().status, Status.ROUND_RESULT)
        self.assertEqual(self._state()["round_outcome"], "success")

    def test_exhibition_unlocks_propose_but_not_achievements(self):
        self._create_room(guests=1, guest_accounts=True)
        self._start()
        for round_no in range(1, 9):
            self.assertEqual(self._state()["round"], round_no)
            giver = self._givers()[0]
            for k in range(3):
                self._ok({"type": "submit_clue", "text": f"r{round_no}c{k}"}, player_id=giver)
            self.assertEqual(self._session().status, Status.GUESSING)
            self._ok({"type": "vote_guess", "vote": "yes"}, player_id=giver)
            self.assertEqual(self._session().status, Status.ROUND_RESULT)
            if round_no < 8:
                self._advance()
            else:
                body = self._advance()
                self.assertEqual(body["status"], Status.ENDED)

        self.assertTrue(self._session().is_exhibition)
        self.host_user.profile.refresh_from_db()
        self.assertTrue(self.host_user.profile.onesenough_completed_session)
        self.assertFalse(
            UserAchievement.objects.filter(
                user=self.host_user, achievement__slug="onesenough_won_one"
            ).exists()
        )
        # Session history is kept; lifetime counters and achievements are not.
        result = OnesEnoughGameResult.objects.get(session=self._session())
        self.assertEqual(result.percent, 100.0)
        self.assertFalse(OnesEnoughUserStats.objects.filter(user=self.host_user).exists())
        ended = self._hand(self.host_player_id)["state"]
        self.assertNotIn("your_lifetime", ended)


class OutcomeTests(OnesEnoughGameTestBase):
    def test_all_cancelled_scores_zero_and_skips_guessing(self):
        self._create_room(guests=3, guest_accounts=True)
        self._start()
        word = self._state()["secret_word_text"]
        self._write_clues(texts={pid: ["same"] for pid in self._givers()})
        clues = self._state()["clues"]
        self.assertTrue(all(c["cancelled"] and c["auto_duplicate"] for c in clues))
        self._confirm_all()
        session = self._session()
        self.assertEqual(session.status, Status.ROUND_RESULT)
        self.assertEqual(session.state["round_outcome"], "all_cancelled")
        self.assertEqual(session.state["team_points"], 0)
        self.assertEqual(session.state["round_results"][0]["delta"], 0)
        row = OnesEnoughSecretWord.objects.get(text=word)
        self.assertEqual((row.times_dealt, row.clues_shown_sum, row.clues_cancelled_sum), (1, 3, 3))
        self.assertEqual((row.times_guessed, row.times_skipped, row.resolved_count), (0, 0, 1))
        self.assertEqual(row.cancel_percent, 100.0)
        self.assertEqual(row.success_percent, 0.0)
        # Every cancelled clue counts against its author.
        for user in self.guest_users:
            self.assertEqual(OnesEnoughUserStats.objects.get(user=user).clues_eliminated, 1)

    def test_manually_cancelling_everything_also_scores_zero(self):
        self._create_room(guests=3)
        self._start()
        self._write_clues()
        giver = self._givers()[0]
        for clue in self._state()["clues"]:
            self._ok({"type": "toggle_cancel", "clue_id": clue["clue_id"]}, player_id=giver)
        self._confirm_all()
        self.assertEqual(self._session().state["round_outcome"], "all_cancelled")

    def test_skip_scores_zero_and_only_guesser_may_skip(self):
        self._create_room(guests=3, guest_accounts=True)
        self._start()
        self._to_guessing()
        guesser = self._guesser()
        word = self._state()["secret_word_text"]
        res = self._action({"type": "skip_guess"}, player_id=self._givers()[0])
        self.assertEqual(res.status_code, 403)
        body = self._ok({"type": "skip_guess"}, player_id=guesser)
        self.assertEqual(body["status"], Status.ROUND_RESULT)
        self.assertEqual(body["state"]["round_outcome"], "skip")
        self.assertEqual(body["state"]["team_points"], 0)
        self.assertEqual(OnesEnoughSecretWord.objects.get(text=word).times_skipped, 1)
        self.assertEqual(OnesEnoughUserStats.objects.get(user=self.host_user).guesses_skipped, 1)
        # Cannot skip once locked.
        self.assertEqual(self._action({"type": "skip_guess"}, player_id=guesser).status_code, 400)

    def test_success_and_fail_update_word_and_user_counters(self):
        self._create_room(guests=3, guest_accounts=True)
        self._start()
        word = self._state()["secret_word_text"]
        self._play_round("success")
        row = OnesEnoughSecretWord.objects.get(text=word)
        self.assertEqual((row.times_guessed, row.success_count, row.resolved_count), (1, 1, 1))
        self.assertEqual(row.success_percent, 100.0)
        host_stats = OnesEnoughUserStats.objects.get(user=self.host_user)
        self.assertEqual(host_stats.guesses_correct, 1)
        for user in self.guest_users:
            self.assertEqual(OnesEnoughUserStats.objects.get(user=user).clue_led_successes, 1)

        self._advance()
        self._play_round("fail")
        guesser_user = self.guest_users[0]
        self.assertEqual(OnesEnoughUserStats.objects.get(user=guesser_user).guesses_incorrect, 1)
        self.assertEqual(self._state()["team_points"], 0)

    def test_mixed_four_player_game_percent_and_records(self):
        self._create_room(guests=3, guest_accounts=True)
        self._start()
        outcomes = ["success"] * 8 + ["fail", "skip"] + ["success"] * 2
        for i, outcome in enumerate(outcomes):
            self._play_round(outcome)
            if i < len(outcomes) - 1:
                self._advance()
        self.assertEqual(self._state()["team_points"], 9)
        body = self._advance()
        self.assertEqual(body["status"], Status.ENDED)
        self.assertEqual(body["state"]["final"]["percent"], 75.0)
        result = OnesEnoughGameResult.objects.get(session=self._session())
        self.assertEqual(result.percent, 75.0)
        stats = OnesEnoughUserStats.objects.get(user=self.host_user)
        self.assertEqual((stats.perfect_games, stats.lowest_percent, stats.highest_percent), (0, 75.0, 75.0))
        self.assertFalse(
            UserAchievement.objects.filter(user=self.host_user, achievement__slug="onesenough_won_one").exists()
        )

    def test_negative_game_is_recorded_as_lowest(self):
        self._create_room(guests=2)
        self._start()
        for i in range(12):
            self._play_round("fail")
            if i < 11:
                self._advance()
        body = self._advance()
        self.assertEqual(body["state"]["final"]["points"], -12)
        self.assertEqual(body["state"]["final"]["percent"], -100.0)
        stats = OnesEnoughUserStats.objects.get(user=self.host_user)
        self.assertEqual(stats.lowest_percent, -100.0)


class PresenceTests(OnesEnoughGameTestBase):
    def test_disconnected_giver_is_excluded_from_quorum(self):
        self._create_room(guests=4)  # 5 players: guesser + 4 givers
        self._start()
        a, b, c, d = self._givers()
        OnesEnoughPlayer.objects.filter(id=d).update(connection_count=0)
        for pid in (a, b, c):
            self._ok({"type": "submit_clue", "text": f"w{pid}"}, player_id=pid)
        self.assertEqual(self._session().status, Status.COMPARING)
        # Only live givers need to confirm.
        for pid in (a, b, c):
            self._ok({"type": "confirm_comparing"}, player_id=pid)
        self.assertEqual(self._session().status, Status.GUESSING)

    def test_table_below_three_active_waits(self):
        self._create_room(guests=2)
        self._start()
        a, b = self._givers()
        OnesEnoughPlayer.objects.filter(id=b).update(connection_count=0)
        self._ok({"type": "submit_clue", "text": "x"}, player_id=a)
        self._ok({"type": "submit_clue", "text": "y"}, player_id=a)
        # b is away so the table is blocked; the phase does not advance on its own.
        public = self.client.get(f"/api/v1/onesenough/sessions/{self.code}/").json()
        self.assertTrue(public["state"]["waiting_for_players"])
        self.assertEqual(self._session().status, Status.CLUE_WRITING)
        self.assertEqual(self._action({"type": "submit_clue", "text": "z"}, player_id=b).status_code, 409)
        # Reconnecting re-checks quorum.
        OnesEnoughPlayer.objects.filter(id=b).update(connection_count=0)
        adjust_player_connection(self._session().id, b, 1)
        self.assertEqual(self._session().status, Status.CLUE_WRITING)
        self._ok({"type": "submit_clue", "text": "alpha"}, player_id=b)
        self._ok({"type": "submit_clue", "text": "beta"}, player_id=b)
        self.assertEqual(self._session().status, Status.COMPARING)

    def test_incoming_guesser_skips_away_seats(self):
        self._create_room(guests=3)
        self._start()
        self._play_round("skip")
        ids = self._player_ids()
        OnesEnoughPlayer.objects.filter(id=ids[1]).update(connection_count=0)
        state = self._hand(ids[2])["state"]
        self.assertEqual(state["incoming_guesser_player_id"], ids[2])
        self.assertEqual(state["next_actor_player_id"], ids[2])
        body = self._ok({"type": "next_round"}, player_id=ids[2])
        self.assertEqual(body["state"]["guesser_player_id"], ids[2])

    def test_host_can_pause_seat_but_not_below_minimum(self):
        self._create_room(guests=3)
        self._start()
        target = self._player_ids()[2]
        res = self._action(
            {"type": "set_player_paused", "target_player_id": target, "paused": True}, host=True
        )
        self.assertEqual(res.status_code, 200, res.content)
        res = self._action(
            {"type": "set_player_paused", "target_player_id": self._player_ids()[3], "paused": True},
            host=True,
        )
        self.assertEqual(res.status_code, 400)
        denied = APIClient().post(
            f"/api/v1/onesenough/sessions/{self.code}/action/",
            {"type": "set_player_paused", "target_player_id": target, "paused": False},
            format="json",
        )
        self.assertEqual(denied.status_code, 403)


class DealTests(OnesEnoughGameTestBase):
    def test_words_and_marquees_never_repeat_in_a_session(self):
        self._create_room(guests=3)
        self._start()
        words, marquees = [], []
        for i in range(12):
            state = self._state()
            words.append(state["secret_word_text"])
            marquees.append(state["marquee_text"])
            self._play_round("skip")
            if i < 11:
                self._advance()
        self.assertEqual(len(set(words)), 12)
        self.assertEqual(len(set(marquees)), 12)
        session = self._session()
        self.assertEqual(OnesEnoughMarqueeSession.objects.filter(session=session).count(), 12)
        self.assertEqual(
            sum(OnesEnoughWaitingMarquee.objects.values_list("times_revealed", flat=True)), 12
        )

    def test_least_dealt_tier_first(self):
        OnesEnoughSecretWord.objects.all().update(times_dealt=3)
        fresh = list(OnesEnoughSecretWord.objects.order_by("id")[:5])
        OnesEnoughSecretWord.objects.filter(id__in=[w.id for w in fresh]).update(times_dealt=0)
        session = OnesEnoughSession.objects.create(short_code="DEAL")
        drawn = {draw_secret_word(session).id for _ in range(5)}
        self.assertEqual(drawn, {w.id for w in fresh})
        # Tier exhausted: next comes from the next-least-used tier.
        nxt = draw_secret_word(session)
        self.assertEqual(nxt.times_dealt, 3)
        self.assertNotIn(nxt.id, drawn)

    def test_inactive_pending_rejected_and_deleted_are_not_dealt(self):
        OnesEnoughSecretWord.objects.all().delete()
        OnesEnoughSecretWord.objects.create(text="Live")
        OnesEnoughSecretWord.objects.create(text="Off", is_active=False)
        OnesEnoughSecretWord.objects.create(text="Wait", review_status="pending", is_active=False)
        OnesEnoughSecretWord.objects.create(text="Nope", review_status="rejected", is_active=False)
        OnesEnoughWaitingMarquee.objects.all().delete()
        session = OnesEnoughSession.objects.create(short_code="LIVE")
        self.assertEqual(draw_secret_word(session).text, "Live")
        self.assertIsNone(draw_secret_word(session))
        self.assertIsNone(draw_marquee(session))


class ContentAdminTests(TestCase):
    def setUp(self):
        self.member = _approved_user("member@example.com")
        self.staff = _approved_user("staff@example.com", is_staff=True)
        self.client = APIClient()
        self.client.force_authenticate(self.member)
        self.staff_client = APIClient()
        self.staff_client.force_authenticate(self.staff)

    def test_secret_word_crud_and_case_insensitive_uniqueness(self):
        self.assertEqual(self.client.get("/api/v1/onesenough/secret-words/").status_code, 403)
        res = self.staff_client.post("/api/v1/onesenough/secret-words/", {"text": " Hammer "}, format="json")
        self.assertEqual(res.status_code, 201, res.content)
        word_id = res.json()["id"]
        self.assertEqual(res.json()["text"], "Hammer")
        self.assertIsNone(res.json()["cancel_percent"])
        dup = self.staff_client.post("/api/v1/onesenough/secret-words/", {"text": "hAMMER"}, format="json")
        self.assertEqual(dup.status_code, 400)

        res = self.staff_client.patch(
            f"/api/v1/onesenough/secret-words/{word_id}/", {"text": "Mallet", "is_active": False}, format="json"
        )
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(OnesEnoughSecretWord.objects.get(id=word_id).text, "Mallet")
        self.assertFalse(OnesEnoughSecretWord.objects.get(id=word_id).is_active)

        res = self.staff_client.delete(f"/api/v1/onesenough/secret-words/{word_id}/")
        self.assertEqual(res.status_code, 204)
        self.assertEqual(self.staff_client.get("/api/v1/onesenough/secret-words/").json(), [])
        # Soft-deleted text may be re-created.
        res = self.staff_client.post("/api/v1/onesenough/secret-words/", {"text": "mallet"}, format="json")
        self.assertEqual(res.status_code, 201, res.content)

    def test_bulk_import_dedupes_case_insensitively(self):
        OnesEnoughSecretWord.objects.create(text="Hammer")
        self.assertEqual(
            self.client.post("/api/v1/onesenough/secret-words/bulk-import/", {"text": "a"}, format="json").status_code,
            403,
        )
        res = self.staff_client.post(
            "/api/v1/onesenough/secret-words/bulk-import/",
            {"text": "hammer, Chile, chile, gumbo,\nGumbo,  Pope ,,"},
            format="json",
        )
        self.assertEqual(res.status_code, 201, res.content)
        body = res.json()
        self.assertEqual(body["created_count"], 3)
        self.assertEqual(body["skipped_count"], 3)
        self.assertEqual([w["text"] for w in body["words"]], ["Chile", "gumbo", "Pope"])
        self.assertEqual(OnesEnoughSecretWord.objects.count(), 4)

        again = self.staff_client.post(
            "/api/v1/onesenough/secret-words/bulk-import/", {"text": "POPE, chile"}, format="json"
        )
        self.assertEqual(again.json()["created_count"], 0)
        self.assertEqual(again.json()["skipped"], ["POPE", "chile"])

        self.assertEqual(
            self.staff_client.post(
                "/api/v1/onesenough/secret-words/bulk-import/", {"text": "x" * 200}, format="json"
            ).status_code,
            400,
        )
        self.assertEqual(
            self.staff_client.post("/api/v1/onesenough/secret-words/bulk-import/", {"text": " "}, format="json").status_code,
            400,
        )

    def test_marquee_crud_and_bulk_import(self):
        res = self.staff_client.post("/api/v1/onesenough/marquees/", {"text": "pet the dog"}, format="json")
        self.assertEqual(res.status_code, 201, res.content)
        marquee_id = res.json()["id"]
        self.assertEqual(
            self.staff_client.post("/api/v1/onesenough/marquees/", {"text": "Pet The Dog"}, format="json").status_code,
            400,
        )
        res = self.staff_client.post(
            "/api/v1/onesenough/marquees/bulk-import/",
            {"text": "-Pet the dog\n- hydrate\n•stretch your legs, then breathe\n\nHYDRATE"},
            format="json",
        )
        self.assertEqual(res.status_code, 201, res.content)
        body = res.json()
        self.assertEqual(body["created_count"], 2)
        self.assertEqual(body["skipped"], ["Pet the dog", "HYDRATE"])
        self.assertEqual(
            sorted(m["text"] for m in body["marquees"]), ["hydrate", "stretch your legs, then breathe"]
        )
        res = self.staff_client.patch(
            f"/api/v1/onesenough/marquees/{marquee_id}/", {"is_active": False}, format="json"
        )
        self.assertFalse(res.json()["is_active"])
        self.assertEqual(self.staff_client.delete(f"/api/v1/onesenough/marquees/{marquee_id}/").status_code, 204)
        self.assertEqual(len(self.staff_client.get("/api/v1/onesenough/marquees/").json()), 2)

    def test_suggest_axes_crud_and_pair(self):
        self.assertEqual(self.client.get("/api/v1/onesenough/suggest-axes/").status_code, 403)
        self.assertEqual(self.client.get("/api/v1/onesenough/suggest-axes/pair/").status_code, 404)
        for axis, label in (("a", "nerdy"), ("a", "spooky"), ("b", "places"), ("b", "ideas")):
            res = self.staff_client.post(
                "/api/v1/onesenough/suggest-axes/", {"axis": axis, "label": label}, format="json"
            )
            self.assertEqual(res.status_code, 201, res.content)
        self.assertEqual(
            self.staff_client.post(
                "/api/v1/onesenough/suggest-axes/", {"axis": "a", "label": "NERDY"}, format="json"
            ).status_code,
            400,
        )
        seen_a, seen_b = set(), set()
        for _ in range(2):
            pair = self.client.get("/api/v1/onesenough/suggest-axes/pair/").json()
            seen_a.add(pair["a"]["label"])
            seen_b.add(pair["b"]["label"])
        # Least-shown rotation: two draws cover both labels on each axis.
        self.assertEqual(seen_a, {"nerdy", "spooky"})
        self.assertEqual(seen_b, {"places", "ideas"})
        rows = self.staff_client.get("/api/v1/onesenough/suggest-axes/").json()
        self.assertEqual({r["times_shown"] for r in rows}, {1})

        axis_id = rows[0]["id"]
        res = self.staff_client.patch(f"/api/v1/onesenough/suggest-axes/{axis_id}/", {"label": "geeky"}, format="json")
        self.assertEqual(res.json()["label"], "geeky")
        self.assertEqual(self.staff_client.delete(f"/api/v1/onesenough/suggest-axes/{axis_id}/").status_code, 204)


class ProposalTests(TestCase):
    def setUp(self):
        self.member = _approved_user("member@example.com")
        self.member.profile.display_name = "Mel"
        self.member.profile.onesenough_completed_session = True
        self.member.profile.save(update_fields=["display_name", "onesenough_completed_session"])
        self.staff = _approved_user("staff@example.com", is_staff=True)
        self.client = APIClient()
        self.client.force_authenticate(self.member)
        self.staff_client = APIClient()
        self.staff_client.force_authenticate(self.staff)

    def _propose(self, text: str = "Kumquat"):
        return self.client.post("/api/v1/onesenough/secret-words/propose/", {"text": text}, format="json")

    def test_propose_requires_completed_game(self):
        self.member.profile.onesenough_completed_session = False
        self.member.profile.save(update_fields=["onesenough_completed_session"])
        self.assertEqual(self._propose().status_code, 403)
        self.assertFalse(OnesEnoughSecretWord.objects.exists())

    def test_propose_creates_pending_inactive(self):
        res = self._propose()
        self.assertEqual(res.status_code, 201, res.content)
        word = OnesEnoughSecretWord.objects.get(id=res.json()["id"])
        self.assertEqual(word.review_status, "pending")
        self.assertFalse(word.is_active)
        self.assertEqual(word.proposed_by_id, self.member.id)

    def test_invalid_and_duplicate_proposals_rejected(self):
        OnesEnoughSecretWord.objects.create(text="Kumquat")
        self.assertEqual(self._propose("kUMQUAT").status_code, 400)
        self.assertEqual(self._propose("two words").status_code, 400)
        self.assertEqual(self._propose("   ").status_code, 400)
        self.assertEqual(self._propose("x" * 200).status_code, 400)
        self.assertEqual(self._propose("Lychee").status_code, 201)
        self.assertEqual(self._propose("LYCHEE").status_code, 400)
        self.assertEqual(OnesEnoughSecretWord.objects.count(), 2)

    def test_pending_count_and_staff_approve_reject(self):
        word_id = self._propose("Lychee").json()["id"]
        other_id = self._propose("Durian").json()["id"]
        self.assertEqual(self.client.get("/api/v1/onesenough/pending-count/").status_code, 403)
        counts = self.staff_client.get("/api/v1/onesenough/pending-count/").json()
        self.assertEqual(counts, {"pending_words": 2, "pending_marquees": 0, "pending_count": 2})

        listed = self.staff_client.get("/api/v1/onesenough/secret-words/").json()
        self.assertEqual(listed[0]["proposed_by"]["email"], "member@example.com")
        self.assertEqual(listed[0]["proposed_by"]["display_name"], "Mel")

        res = self.staff_client.patch(
            f"/api/v1/onesenough/secret-words/{word_id}/",
            {"review_status": "approved", "is_active": True},
            format="json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        word = OnesEnoughSecretWord.objects.get(id=word_id)
        self.assertEqual((word.review_status, word.is_active), ("approved", True))
        res = self.staff_client.patch(
            f"/api/v1/onesenough/secret-words/{other_id}/",
            {"review_status": "rejected", "is_active": False},
            format="json",
        )
        self.assertEqual(res.status_code, 200, res.content)
        other = OnesEnoughSecretWord.objects.get(id=other_id)
        self.assertEqual((other.review_status, other.is_active), ("rejected", False))
        self.assertEqual(self.staff_client.get("/api/v1/onesenough/pending-count/").json()["pending_count"], 0)

    def test_action_helpers_require_pending_and_staff(self):
        from onesenough.actions import (
            OnesEnoughActionError,
            approve_proposed_secret_word,
            reject_proposed_secret_word,
        )

        word_id = self._propose().json()["id"]
        with self.assertRaises(OnesEnoughActionError):
            approve_proposed_secret_word(staff_user=self.member, word_id=word_id)
        approve_proposed_secret_word(staff_user=self.staff, word_id=word_id)
        with self.assertRaises(OnesEnoughActionError):
            reject_proposed_secret_word(staff_user=self.staff, word_id=word_id)

    def test_one_more_achievement_on_first_approval(self):
        from onesenough.actions import approve_proposed_secret_word

        def has_one_more() -> bool:
            return UserAchievement.objects.filter(
                user=self.member, achievement__slug="onesenough_one_more"
            ).exists()

        word_id = self._propose().json()["id"]
        self.assertFalse(has_one_more())
        approve_proposed_secret_word(staff_user=self.staff, word_id=word_id)
        self.assertTrue(has_one_more())

    def test_staff_pending_summary_includes_onesenough(self):
        self._propose()
        body = self.staff_client.get("/api/v1/users/staff/pending-summary/").json()
        self.assertEqual(body["pending_onesenough"], 1)


class AchievementTests(OnesEnoughGameTestBase):
    def test_fives_enough_after_five_completed_games(self):
        def make_session(i: int, *, reason: str) -> None:
            session = OnesEnoughSession.objects.create(
                short_code=f"FV{chr(65 + i)}{chr(65 + i)}",
                status=Status.ENDED,
                ended_reason=reason,
                round_count=12,
            )
            OnesEnoughPlayer.objects.create(
                session=session, user=self.host_user, display_name="Host", avatar_emoji="🦊"
            )

        from achievements.services import evaluate_after_onesenough_session_ended

        def has_fives() -> bool:
            return UserAchievement.objects.filter(
                user=self.host_user, achievement__slug="onesenough_fives_enough"
            ).exists()

        make_session(9, reason="stale_lobby")
        for i in range(4):
            make_session(i, reason="completed")
        evaluate_after_onesenough_session_ended(OnesEnoughSession.objects.get(short_code="FVAA").id)
        self.assertFalse(has_fives())
        make_session(5, reason="completed")
        evaluate_after_onesenough_session_ended(OnesEnoughSession.objects.get(short_code="FVFF").id)
        self.assertTrue(has_fives())


class LobbyTests(OnesEnoughGameTestBase):
    def test_join_rules_and_leave(self):
        self._create_room(guests=1)
        guest_client = APIClient()
        dup = guest_client.post(
            f"/api/v1/onesenough/sessions/{self.code}/join/", {"display_name": "guest 0"}, format="json"
        )
        self.assertEqual(dup.status_code, 400)
        bad_name = guest_client.post(
            f"/api/v1/onesenough/sessions/{self.code}/join/", {"display_name": "no!"}, format="json"
        )
        self.assertEqual(bad_name.status_code, 400)

        # Host cannot leave; a guest can.
        self.assertEqual(self._action({"type": "leave_game"}, player_id=self.host_player_id).status_code, 400)
        guest_id = self._player_ids()[1]
        self._ok({"type": "leave_game"}, player_id=guest_id)
        self.assertEqual(len(self._player_ids()), 1)

    def test_room_full_and_started_rooms_reject_joins(self):
        self._create_room(guests=constants.MAX_PLAYERS - 1)
        res = APIClient().post(
            f"/api/v1/onesenough/sessions/{self.code}/join/", {"display_name": "Extra"}, format="json"
        )
        self.assertEqual(res.status_code, 400)
        self._start()
        res = APIClient().post(
            f"/api/v1/onesenough/sessions/{self.code}/join/", {"display_name": "Late"}, format="json"
        )
        self.assertEqual(res.status_code, 400)

    def test_resume_host_and_hand_token_required(self):
        self._create_room(guests=2)
        res = self.client.post(f"/api/v1/onesenough/sessions/{self.code}/resume-host/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["host_secret"], self.host_secret)
        other = APIClient()
        other.force_authenticate(_approved_user("other@example.com"))
        self.assertEqual(other.post(f"/api/v1/onesenough/sessions/{self.code}/resume-host/").status_code, 403)
        self.assertEqual(self.client.get(f"/api/v1/onesenough/sessions/{self.code}/hand/").status_code, 403)

    def test_state_etag_not_modified(self):
        self._create_room(guests=2)
        res = self.client.get(f"/api/v1/onesenough/sessions/{self.code}/")
        version = res.json()["state_version"]
        again = self.client.get(f"/api/v1/onesenough/sessions/{self.code}/?since={version}")
        self.assertEqual(again.status_code, 304)

    def test_stale_open_lobby_closed(self):
        from datetime import timedelta

        from django.utils import timezone

        from onesenough.gameplay import close_stale_open_lobby_sessions

        self._create_room(guests=1)
        OnesEnoughSession.objects.filter(short_code=self.code).update(
            created_at=timezone.now() - timedelta(hours=constants.STALE_OPEN_LOBBY_AGE_HOURS + 1)
        )
        self.assertEqual(close_stale_open_lobby_sessions(), 1)
        session = self._session()
        self.assertEqual((session.status, session.ended_reason), (Status.ENDED, "stale_lobby"))
        self.assertFalse(OnesEnoughGameResult.objects.filter(session=session).exists())


class PlaytestFeedbackTests(OnesEnoughGameTestBase):
    def test_clue_givers_see_all_clues_with_authors_while_guessing(self):
        self._create_room(guests=3)
        self._start()
        givers = self._givers()
        texts = {
            givers[0]: ["Rock"],
            givers[1]: ["ROCK"],
            givers[2]: ["911"],
        }
        self._write_clues(texts=texts)
        self._confirm_all()
        self.assertEqual(self._session().status, Status.GUESSING)

        giver_you = self._hand(givers[0])["state"]["you"]
        clues = giver_you["guessing_clues"]
        self.assertEqual(sorted(c["text"] for c in clues), ["911", "ROCK", "Rock"])
        self.assertEqual({c["player_id"] for c in clues}, set(givers))
        self.assertEqual(sorted(c["text"] for c in clues if c["cancelled"]), ["ROCK", "Rock"])

        guesser_you = self._hand(self._guesser())["state"]["you"]
        self.assertEqual(guesser_you["guessing_clues"], [])
        self.assertEqual([c["text"] for c in guesser_you["remaining_clues"]], ["911"])
        self.assertNotIn("player_id", guesser_you["remaining_clues"][0])

    def test_two_clue_giver_votes_replace_secret_word_during_clue_writing(self):
        self._create_room(guests=3)
        self._start()
        givers = self._givers()
        guesser = self._guesser()
        round_no = self._state()["round"]
        old_word = self._state()["secret_word_text"]
        self._ok({"type": "submit_clue", "text": "alpha"}, player_id=givers[0])

        self.assertEqual(
            self._action({"type": "vote_skip_word"}, player_id=guesser).status_code, 403
        )
        body = self._ok({"type": "vote_skip_word"}, player_id=givers[0])
        self.assertEqual(body["state"]["word_skip_votes"], 1)
        self.assertEqual(self._state()["secret_word_text"], old_word)
        self.assertTrue(self._hand(givers[0])["state"]["you"]["my_word_skip_vote"])

        # A vote can be withdrawn before the second vote arrives.
        body = self._ok({"type": "vote_skip_word"}, player_id=givers[0])
        self.assertEqual(body["state"]["word_skip_votes"], 0)
        self.assertFalse(self._hand(givers[0])["state"]["you"]["my_word_skip_vote"])

        self._ok({"type": "vote_skip_word"}, player_id=givers[0])
        body = self._ok({"type": "vote_skip_word"}, player_id=givers[1])
        state = self._state()
        self.assertEqual(self._session().status, Status.CLUE_WRITING)
        self.assertNotEqual(state["secret_word_text"], old_word)
        self.assertEqual(state["guesser_player_id"], guesser)
        self.assertEqual(state["round"], round_no)
        self.assertEqual(state["clues"], [])
        self.assertEqual(body["state"]["word_skip_votes"], 0)
        self.assertEqual(
            OnesEnoughWordSession.objects.filter(session=self._session()).count(), 2
        )

        # Larger tables may skip the replacement word again.
        self._ok({"type": "vote_skip_word"}, player_id=givers[1])
        self._ok({"type": "vote_skip_word"}, player_id=givers[2])
        self.assertNotIn(self._state()["secret_word_text"], (old_word, state["secret_word_text"]))
        self.assertEqual(self._state()["round"], round_no)

    def test_word_skip_vote_rejected_outside_clue_writing(self):
        self._create_room(guests=3)
        self._start()
        giver = self._givers()[0]
        self._write_clues()
        self.assertEqual(self._session().status, Status.COMPARING)
        self.assertEqual(self._action({"type": "vote_skip_word"}, player_id=giver).status_code, 400)
        self._confirm_all()
        self.assertEqual(self._session().status, Status.GUESSING)
        self.assertEqual(self._action({"type": "vote_skip_word"}, player_id=giver).status_code, 400)

    def test_exhibition_clue_giver_skips_once_per_round(self):
        self._create_room(guests=1)
        self._start()
        giver = self._givers()[0]
        guesser = self._guesser()
        old_word = self._state()["secret_word_text"]
        self._ok({"type": "submit_clue", "text": "alpha"}, player_id=giver)

        body = self._ok({"type": "vote_skip_word"}, player_id=giver)
        state = self._state()
        self.assertEqual(body["status"], Status.CLUE_WRITING)
        self.assertNotEqual(state["secret_word_text"], old_word)
        self.assertEqual(state["guesser_player_id"], guesser)
        self.assertEqual(state["round"], 1)
        self.assertEqual(state["clues"], [])
        self.assertTrue(state["word_skip_used"])

        you = self._hand(giver)["state"]["you"]
        self.assertFalse(you["can_vote_skip_word"])
        self.assertTrue(you["word_skip_used"])
        self.assertEqual(self._action({"type": "vote_skip_word"}, player_id=giver).status_code, 400)

        self._write_clues()
        self.assertEqual(self._session().status, Status.GUESSING)
        self._ok({"type": "vote_guess", "vote": "yes"}, player_id=giver)
        self._advance()
        self.assertEqual(self._state()["round"], 2)
        self.assertFalse(self._state()["word_skip_used"])
        self.assertTrue(self._hand(self._givers()[0])["state"]["you"]["can_vote_skip_word"])

    def test_skip_keeps_word_when_no_replacement_remains(self):
        self._create_room(guests=1)
        self._start()
        giver = self._givers()[0]
        old_word = self._state()["secret_word_text"]
        used = OnesEnoughWordSession.objects.filter(session=self._session()).values("word_id")
        OnesEnoughSecretWord.objects.exclude(id__in=used).update(is_active=False)
        self.assertFalse(self._hand(giver)["state"]["you"]["can_vote_skip_word"])
        self.assertEqual(self._action({"type": "vote_skip_word"}, player_id=giver).status_code, 400)
        self.assertEqual(self._state()["secret_word_text"], old_word)


class InGameProposalTests(TestCase):
    def setUp(self):
        self.member = _approved_user("newcomer@example.com")
        self.member.profile.onesenough_completed_session = False
        self.member.profile.save(update_fields=["onesenough_completed_session"])
        self.client = APIClient()
        self.client.force_authenticate(self.member)

    def test_signed_in_player_without_completed_game_can_propose_in_game(self):
        outside = self.client.post(
            "/api/v1/onesenough/secret-words/propose/", {"text": "Kumquat"}, format="json"
        )
        self.assertEqual(outside.status_code, 403)

        res = self.client.post(
            "/api/v1/onesenough/secret-words/propose-in-game/", {"text": "Kumquat"}, format="json"
        )
        self.assertEqual(res.status_code, 201, res.content)
        word = OnesEnoughSecretWord.objects.get(id=res.json()["id"])
        self.assertEqual(word.review_status, "pending")
        self.assertFalse(word.is_active)
        self.assertEqual(word.proposed_by_id, self.member.id)

        dup = self.client.post(
            "/api/v1/onesenough/secret-words/propose-in-game/", {"text": "kumquat"}, format="json"
        )
        self.assertEqual(dup.status_code, 400)

    def test_in_game_proposal_requires_sign_in(self):
        anon = APIClient()
        res = anon.post(
            "/api/v1/onesenough/secret-words/propose-in-game/", {"text": "Lychee"}, format="json"
        )
        self.assertIn(res.status_code, (401, 403))
        self.assertFalse(OnesEnoughSecretWord.objects.exists())


class TvHostAndRejoinTests(OnesEnoughGameTestBase):
    def test_tv_create_does_not_seat_the_owner(self):
        res = self.client.post("/api/v1/onesenough/sessions/", {"tv_hosted": True}, format="json")
        self.assertEqual(res.status_code, 201, res.content)
        data = res.json()
        self.assertIsNone(data["player"])
        self.assertIsNone(data["player_secret"])
        self.assertTrue(data["tv_hosted"])
        self.code = data["short_code"]
        self.host_secret = data["host_secret"]
        self.assertEqual(OnesEnoughPlayer.objects.filter(session__short_code=self.code).count(), 0)
        public = self.client.get(f"/api/v1/onesenough/sessions/{self.code}/").json()
        self.assertEqual(public["players"], [])
        self.assertTrue(public["tv_hosted"])
        self.assertNotIn("secret_word", public["state"])
        self.assertEqual(public["state"]["remaining_clues"], [])

    def test_owner_joins_tv_room_and_can_start_without_host_token(self):
        created = self.client.post(
            "/api/v1/onesenough/sessions/", {"tv_hosted": True}, format="json"
        ).json()
        self.code = created["short_code"]
        joined = self.client.post(
            f"/api/v1/onesenough/sessions/{self.code}/join/",
            {"display_name": "Host"},
            format="json",
        )
        self.assertEqual(joined.status_code, 201, joined.content)
        self.assertEqual(joined.json()["host_secret"], created["host_secret"])
        self.host_player_id = joined.json()["player"]["id"]
        self.tokens[self.host_player_id] = joined.json()["player_secret"]
        self.assertTrue(joined.json()["player"]["is_host"])
        for i in range(2):
            guest = APIClient().post(
                f"/api/v1/onesenough/sessions/{self.code}/join/",
                {"display_name": f"Guest {i}"},
                format="json",
            )
            self.assertEqual(guest.status_code, 201, guest.content)
            self.tokens[guest.json()["player"]["id"]] = guest.json()["player_secret"]
        self._connect_all()
        started = self.client.post(
            f"/api/v1/onesenough/sessions/{self.code}/action/",
            {"type": "start_game"},
            format="json",
        )
        self.assertEqual(started.status_code, 200, started.content)
        self.assertEqual(started.json()["status"], Status.CLUE_WRITING)

    def test_public_state_hides_secret_and_shows_surviving_clues_only_while_guessing(self):
        self._create_room(guests=3)
        self._start()
        secret = self._state()["secret_word_text"]
        public = self.client.get(f"/api/v1/onesenough/sessions/{self.code}/").json()
        self.assertNotIn(secret, json.dumps(public))
        self.assertEqual(public["state"]["remaining_clues"], [])

        givers = self._givers()
        self._ok({"type": "submit_clue", "text": "Rock"}, player_id=givers[0])
        self._ok({"type": "submit_clue", "text": "ROCK"}, player_id=givers[1])
        self._ok({"type": "submit_clue", "text": "911"}, player_id=givers[2])
        self.assertEqual(self._session().status, Status.COMPARING)
        public = json.dumps(self.client.get(f"/api/v1/onesenough/sessions/{self.code}/").json())
        self.assertNotIn(secret, public)
        self.assertNotIn("911", public)
        self.assertNotIn("Rock", public)

        self._confirm_all()
        self.assertEqual(self._session().status, Status.GUESSING)
        public = self.client.get(f"/api/v1/onesenough/sessions/{self.code}/").json()
        self.assertNotIn(secret, json.dumps(public))
        remaining = public["state"]["remaining_clues"]
        self.assertEqual([c["text"] for c in remaining], ["911"])
        self.assertNotIn("player_id", remaining[0])
        self.assertNotIn("cancelled", remaining[0])

        for pid in givers[:2]:
            self._ok({"type": "vote_guess", "vote": "yes"}, player_id=pid)
        self.assertEqual(self._session().status, Status.ROUND_RESULT)
        public = self.client.get(f"/api/v1/onesenough/sessions/{self.code}/").json()
        self.assertEqual(public["state"]["remaining_clues"], [])
        self.assertEqual(public["state"]["last_round"]["secret_word"], secret)

    def test_signed_in_player_can_rejoin_after_start(self):
        self._create_room(guests=2, guest_accounts=True)
        self._start()
        guest = self.guest_users[0]
        guest_client = APIClient()
        guest_client.force_authenticate(guest)
        seat = OnesEnoughPlayer.objects.get(session__short_code=self.code, user_id=guest.id)
        rejoined = guest_client.post(f"/api/v1/onesenough/sessions/{self.code}/rejoin/", format="json")
        self.assertEqual(rejoined.status_code, 200, rejoined.content)
        self.assertEqual(rejoined.json()["player_secret"], str(seat.player_secret))
        self.assertEqual(rejoined.json()["player"]["id"], seat.id)
        self.assertNotIn("host_secret", rejoined.json())
        owner = self.client.post(f"/api/v1/onesenough/sessions/{self.code}/rejoin/", format="json")
        self.assertEqual(owner.status_code, 200, owner.content)
        self.assertEqual(owner.json()["player_secret"], self.tokens[self.host_player_id])
        self.assertEqual(owner.json()["host_secret"], self.host_secret)
        stranger = APIClient()
        stranger.force_authenticate(_approved_user("stranger@example.com"))
        denied = stranger.post(f"/api/v1/onesenough/sessions/{self.code}/rejoin/", format="json")
        self.assertEqual(denied.status_code, 404, denied.content)
        anonymous = APIClient().post(f"/api/v1/onesenough/sessions/{self.code}/rejoin/", format="json")
        self.assertIn(anonymous.status_code, (401, 403), anonymous.content)
