import random
from datetime import timedelta

from asgiref.sync import async_to_sync
from channels.db import database_sync_to_async
from channels.routing import URLRouter
from channels.testing import WebsocketCommunicator
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase, TransactionTestCase
from django.utils import timezone
from rest_framework.test import APIClient

from achievements.models import UserAchievement
from getranked import constants
from getranked.deal import draw_topics, replace_topic
from getranked.endgame import compute_standings, full_lifetime_stats_for_user
from getranked.gameplay import count_matches, rank_distance, run_lengths, score_guess
from getranked.models import (
    GetRankedGameResult,
    GetRankedPlayer,
    GetRankedSession,
    GetRankedSessionPlacement,
    GetRankedTopic,
    GetRankedTopicSession,
    GetRankedUserStats,
    ReviewStatus,
)
from getranked.routing import websocket_urlpatterns
from users.models import Profile

User = get_user_model()
Status = GetRankedSession.Status


def _approved_user(email: str, **extra) -> "User":
    user = User.objects.create_user(email=email, password="secret12345", **extra)
    user.account_status = User.AccountStatus.APPROVED
    user.save(update_fields=["account_status"])
    return user


def _seed_topics(n: int = 200) -> None:
    GetRankedTopic.objects.bulk_create([GetRankedTopic(text=f"Topic {i}") for i in range(n)])


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------


class ScoringHelperTests(TestCase):
    def test_exact_position_matches_and_distance(self):
        subject = [1, 2, 3, 4, 5]
        self.assertEqual(count_matches([1, 2, 3, 4, 5], subject), 5)
        self.assertEqual(count_matches([2, 1, 3, 4, 5], subject), 3)
        self.assertEqual(count_matches([5, 4, 3, 2, 1], subject), 1)
        self.assertEqual(rank_distance([1, 2, 3, 4, 5], subject), 0)
        self.assertEqual(rank_distance([2, 1, 3, 4, 5], subject), 2)
        self.assertEqual(rank_distance([5, 4, 3, 2, 1], subject), 12)

    def test_score_guess_exact_positions_plus_run_lengths(self):
        subject = [1, 2, 3, 4, 5]
        perfect = score_guess(subject, subject)
        self.assertEqual(perfect["run_lengths"], [5])
        self.assertEqual(perfect["earned"], 10)
        self.assertEqual(perfect["delta"], 10)
        self.assertTrue(perfect["nailed_it"])
        swapped = score_guess([2, 1, 3, 4, 5], subject)
        self.assertEqual(swapped["matches"], 3)
        self.assertEqual(swapped["run_lengths"], [3])
        self.assertEqual(swapped["delta"], 6)
        self.assertFalse(swapped["nailed_it"])
        rotated = score_guess([2, 3, 4, 5, 1], subject)
        self.assertEqual(rotated["matches"], 0)
        self.assertEqual(rotated["run_lengths"], [4])
        self.assertEqual(rotated["delta"], 4)
        # Subject A B C D E, guess B C D A E: run B C D adds 3, E is exact and adds 1.
        example = score_guess([2, 3, 4, 1, 5], subject)
        self.assertEqual(example["matches"], 1)
        self.assertEqual(example["run_lengths"], [3])
        self.assertEqual(example["earned"], 4)
        self.assertEqual(example["delta"], 4)

    def test_runs_require_neighbors_in_both_orders_and_same_direction(self):
        subject = [1, 2, 3, 4, 5]
        guess = [3, 1, 2, 4, 5]
        self.assertEqual(count_matches(guess, subject), 2)
        self.assertEqual(run_lengths(guess, subject), [2, 2])
        self.assertEqual(score_guess(guess, subject)["earned"], 6)
        # 2 and 4 are in the right order but are not neighbors for the Subject.
        self.assertEqual(run_lengths([1, 2, 4, 3, 5], subject), [2])
        # Reversed neighbors do not form a run.
        self.assertEqual(run_lengths([5, 4, 3, 2, 1], subject), [])
        reversed_score = score_guess([5, 4, 3, 2, 1], subject)
        self.assertEqual(reversed_score["earned"], 1)
        self.assertGreaterEqual(reversed_score["delta"], 0)

    def test_constants_round_counts(self):
        self.assertEqual(constants.round_count_for_table(2, 1), 6)
        self.assertEqual(constants.mode_for_table(2, constants.MODE_COLLABORATIVE), "head_to_head")
        self.assertEqual(constants.round_count_for_table(3, 1), 3)
        self.assertEqual(constants.round_count_for_table(5, 3), 15)
        self.assertEqual(constants.round_count_for_table(8, 2), 16)
        self.assertIsNone(constants.round_count_for_table(9, 2))
        self.assertIsNone(constants.round_count_for_table(1, 2))


class StandingsTiebreakTests(TestCase):
    def setUp(self):
        self.session = GetRankedSession.objects.create(short_code="TIEB")
        self.players = [
            GetRankedPlayer.objects.create(
                session=self.session, display_name=n, avatar_emoji="🦊", seat_order=i
            )
            for i, n in enumerate(["A", "B", "C"])
        ]

    def _g(self, p, *, delta, matches, distance):
        return {"player_id": p.id, "delta": delta, "matches": matches, "distance": distance}

    def test_score_then_rank_distance(self):
        a, b, c = self.players
        results = [
            {"subject_player_id": c.id, "guesses": [
                self._g(a, delta=1, matches=3, distance=4),
                self._g(b, delta=1, matches=3, distance=2),
            ]},
        ]
        order = [r["player_id"] for r in compute_standings(self.players, results)]
        self.assertEqual(order, [b.id, a.id, c.id])
        standings = compute_standings(self.players, results)
        self.assertTrue(standings[0]["is_winner"])
        self.assertEqual(standings[0]["decided_by"], "rank_distance")

    def test_best_round_matches_breaks_distance_tie(self):
        a, b, c = self.players
        results = [
            {"subject_player_id": c.id, "guesses": [
                self._g(a, delta=-1, matches=2, distance=4),
                self._g(b, delta=1, matches=3, distance=4),
            ]},
            {"subject_player_id": c.id, "guesses": [
                self._g(a, delta=3, matches=4, distance=2),
                self._g(b, delta=1, matches=3, distance=2),
            ]},
        ]
        standings = compute_standings(self.players, results)
        self.assertEqual(standings[0]["player_id"], a.id)
        self.assertEqual(standings[0]["decided_by"], "best_round_matches")

    def test_direct_taste_head_to_head(self):
        a, b, c = self.players
        # Same totals; A earned more in B's subject round than B earned in A's.
        results = [
            {"subject_player_id": a.id, "guesses": [
                self._g(b, delta=-1, matches=2, distance=4),
                self._g(c, delta=-5, matches=0, distance=12),
            ]},
            {"subject_player_id": b.id, "guesses": [
                self._g(a, delta=1, matches=3, distance=4),
                self._g(c, delta=-5, matches=0, distance=12),
            ]},
            {"subject_player_id": c.id, "guesses": [
                self._g(a, delta=-1, matches=2, distance=4),
                self._g(b, delta=1, matches=3, distance=4),
            ]},
        ]
        standings = compute_standings(self.players, results)
        self.assertEqual([r["player_id"] for r in standings[:2]], [a.id, b.id])
        self.assertEqual(standings[0]["score"], standings[1]["score"])
        self.assertEqual(standings[0]["decided_by"], "taste_head_to_head")
        self.assertTrue(standings[0]["is_winner"])

    def test_dead_heat_falls_back_to_seat_order_without_winner(self):
        a, b, c = self.players
        results = [
            {"subject_player_id": c.id, "guesses": [
                self._g(a, delta=1, matches=3, distance=2),
                self._g(b, delta=1, matches=3, distance=2),
            ]},
        ]
        standings = compute_standings(self.players, results)
        self.assertEqual(standings[0]["player_id"], a.id)
        self.assertEqual(standings[0]["decided_by"], "seat_order")
        self.assertFalse(any(r["is_winner"] for r in standings))


# ---------------------------------------------------------------------------
# Dealing
# ---------------------------------------------------------------------------


class DealTests(TestCase):
    def setUp(self):
        random.seed(42)
        self.session = GetRankedSession.objects.create(short_code="DEAL")

    def test_draws_five_unique_and_marks_dealt(self):
        _seed_topics(12)
        cards = draw_topics(self.session)
        self.assertEqual(len(cards), 5)
        self.assertEqual(len({c.id for c in cards}), 5)
        self.assertEqual(GetRankedTopicSession.objects.filter(session=self.session).count(), 5)
        for c in cards:
            self.assertEqual(GetRankedTopic.objects.get(id=c.id).times_shown, 1)

    def test_prefers_least_shown_and_never_repeats_in_session(self):
        _seed_topics(10)
        GetRankedTopic.objects.filter(text__in=[f"Topic {i}" for i in range(5)]).update(times_shown=3)
        fresh = set(GetRankedTopic.objects.filter(times_shown=0).values_list("id", flat=True))
        first = {c.id for c in draw_topics(self.session)}
        self.assertEqual(first, fresh)
        second = {c.id for c in draw_topics(self.session)}
        self.assertFalse(first & second)
        self.assertEqual(draw_topics(self.session), [])

    def test_insufficient_pool_deals_nothing(self):
        _seed_topics(4)
        self.assertEqual(draw_topics(self.session), [])
        self.assertFalse(GetRankedTopicSession.objects.exists())

    def test_inactive_pending_deleted_are_excluded(self):
        _seed_topics(5)
        GetRankedTopic.objects.create(text="Pending", review_status=ReviewStatus.PENDING)
        GetRankedTopic.objects.create(text="Inactive", is_active=False)
        GetRankedTopic.objects.create(text="Deleted", deleted_at=timezone.now())
        texts = {c.text for c in draw_topics(self.session)}
        self.assertEqual(texts, {f"Topic {i}" for i in range(5)})

    def test_replace_topic_bumps_skipped(self):
        _seed_topics(6)
        cards = draw_topics(self.session)
        new = replace_topic(self.session, cards[0].id)
        self.assertIsNotNone(new)
        self.assertNotIn(new.id, {c.id for c in cards})
        self.assertEqual(GetRankedTopic.objects.get(id=cards[0].id).times_skipped, 1)
        self.assertIsNone(replace_topic(self.session, cards[1].id))
        self.assertEqual(GetRankedTopic.objects.get(id=cards[1].id).times_skipped, 0)


class SeedCommandTests(TestCase):
    def test_seed_dedupes_and_is_idempotent(self):
        from getranked.management.commands.seed_getranked_content import dedupe_texts
        from getranked.seed_data import TOPICS

        kept, dropped = dedupe_texts(["Pickles", "pickles", " Tacos "], max_length=80)
        self.assertEqual(kept, ["Pickles", "Tacos"])
        self.assertEqual(dropped, ["pickles"])

        expected = len({t.casefold() for t in TOPICS})
        self.assertGreaterEqual(expected, 24 * constants.CARDS_PER_ROUND)
        call_command("seed_getranked_content", stdout=open("/dev/null", "w"))
        self.assertEqual(GetRankedTopic.objects.count(), expected)
        self.assertTrue(GetRankedTopic.objects.filter(text="Pineapple on pizza").exists())
        call_command("seed_getranked_content", stdout=open("/dev/null", "w"))
        self.assertEqual(GetRankedTopic.objects.count(), expected)


# ---------------------------------------------------------------------------
# Game flow via the API
# ---------------------------------------------------------------------------


class GetRankedGameTestBase(TestCase):
    def setUp(self):
        random.seed(1234)
        _seed_topics()
        self.host_user = _approved_user("host@example.com")
        self.client = APIClient()
        self.client.force_authenticate(self.host_user)
        self.tokens: dict[int, str] = {}
        self.guest_users: list = []

    def _create_room(self, *, guests: int = 2, guest_accounts: bool = False, **opts) -> str:
        res = self.client.post(
            "/api/v1/getranked/sessions/", {"display_name": "Host", **opts}, format="json"
        )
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
                f"/api/v1/getranked/sessions/{self.code}/join/",
                {"display_name": f"Guest {i}"},
                format="json",
            )
            self.assertEqual(joined.status_code, 201, joined.content)
            self.tokens[joined.json()["player"]["id"]] = joined.json()["player_secret"]
        return self.code

    def _connect_all(self) -> None:
        GetRankedPlayer.objects.filter(session__short_code=self.code).update(connection_count=1)

    def _action(self, payload: dict, *, player_id: int | None = None, host: bool = False):
        headers = {}
        if player_id is not None:
            headers["HTTP_X_GETRANKED_PLAYER_TOKEN"] = self.tokens[player_id]
        if host:
            headers["HTTP_X_GETRANKED_HOST_TOKEN"] = self.host_secret
        return self.client.post(
            f"/api/v1/getranked/sessions/{self.code}/action/", payload, format="json", **headers
        )

    def _ok(self, payload: dict, **kwargs):
        res = self._action(payload, **kwargs)
        self.assertEqual(res.status_code, 200, res.content)
        return res.json()

    def _err(self, payload: dict, code: int = 400, **kwargs):
        res = self._action(payload, **kwargs)
        self.assertEqual(res.status_code, code, res.content)
        return res.json()

    def _start(self, **opts):
        self._connect_all()
        return self._ok({"type": "start_game", **opts}, host=True)

    def _session(self) -> GetRankedSession:
        return GetRankedSession.objects.get(short_code=self.code)

    def _state(self) -> dict:
        return self._session().state

    def _player_ids(self) -> list[int]:
        return list(
            GetRankedPlayer.objects.filter(session__short_code=self.code)
            .order_by("seat_order", "id")
            .values_list("id", flat=True)
        )

    def _hand(self, pid: int) -> dict:
        res = self.client.get(
            f"/api/v1/getranked/sessions/{self.code}/hand/",
            HTTP_X_GETRANKED_PLAYER_TOKEN=self.tokens[pid],
        )
        self.assertEqual(res.status_code, 200, res.content)
        return res.json()

    def _subject(self) -> int:
        return self._state()["subject_player_id"]

    def _guessers(self) -> list[int]:
        subject = self._subject()
        return [pid for pid in self._player_ids() if pid != subject]

    def _cards(self) -> list[int]:
        return [c["topic_id"] for c in self._state()["cards"]]

    def _next(self):
        from getranked.gameplay import designated_next_actor_id, ordered_players

        session = self._session()
        actor = designated_next_actor_id(
            session.state, ordered_players(session), session.status, session.round_count
        )
        return self._ok({"type": "next_round"}, player_id=actor)


class LobbyAndStartTests(GetRankedGameTestBase):
    def test_two_seats_is_always_head_to_head_six_rounds(self):
        self._create_room(guests=1, mode="collaborative", rounds_per_player=1)
        lobby = self.client.get(f"/api/v1/getranked/sessions/{self.code}/").json()
        self.assertEqual(lobby["state"]["mode"], "head_to_head")
        self.assertEqual(lobby["state"]["projected_round_count"], 6)
        body = self._start()
        self.assertEqual(body["status"], "ranking")
        session = self._session()
        self.assertEqual(session.mode, "head_to_head")
        self.assertEqual(session.round_count, 6)
        self.assertEqual(session.rounds_per_player, 3)
        self.assertEqual(len(body["state"]["cards"]), 5)

    def test_host_options_set_mode_and_round_count(self):
        self._create_room(guests=2)
        self._ok({"type": "set_options", "mode": "competitive", "rounds_per_player": 3}, host=True)
        lobby = self.client.get(f"/api/v1/getranked/sessions/{self.code}/").json()
        self.assertEqual(lobby["state"]["projected_round_count"], 9)
        self._start()
        session = self._session()
        self.assertEqual(session.mode, "competitive")
        self.assertEqual(session.round_count, 9)

    def test_host_removes_player_before_start(self):
        self._create_room(guests=2)
        guest = next(pid for pid in self._player_ids() if pid != self.host_player_id)
        guest_token = self.tokens[guest]
        denied = APIClient().post(
            f"/api/v1/getranked/sessions/{self.code}/action/",
            {"type": "remove_player", "target_player_id": guest},
            format="json",
            HTTP_X_GETRANKED_PLAYER_TOKEN=guest_token,
        )
        self.assertEqual(denied.status_code, 403, denied.content)
        self._err(
            {"type": "remove_player", "target_player_id": self.host_player_id},
            host=True,
        )
        body = self._ok({"type": "remove_player", "target_player_id": guest}, host=True)
        self.assertEqual([p["id"] for p in body["players"]], [pid for pid in self._player_ids()])
        self.assertNotIn(guest, self._player_ids())
        hand = self.client.get(
            f"/api/v1/getranked/sessions/{self.code}/hand/",
            HTTP_X_GETRANKED_PLAYER_TOKEN=guest_token,
        )
        self.assertEqual(hand.status_code, 403)
        rejoined = APIClient().post(
            f"/api/v1/getranked/sessions/{self.code}/join/",
            {"display_name": "Guest 0"},
            format="json",
        )
        self.assertEqual(rejoined.status_code, 201, rejoined.content)
        self._connect_all()
        self._start()
        self._err(
            {"type": "remove_player", "target_player_id": rejoined.json()["player"]["id"]},
            host=True,
        )

    def test_set_options_validation_and_host_gate(self):
        self._create_room(guests=2)
        self._err({"type": "set_options", "mode": "head_to_head"}, host=True)
        self._err({"type": "set_options", "rounds_per_player": 4}, host=True)
        guest = APIClient()
        denied = guest.post(
            f"/api/v1/getranked/sessions/{self.code}/action/",
            {"type": "set_options", "mode": "competitive"},
            format="json",
            HTTP_X_GETRANKED_PLAYER_TOKEN=self.tokens[self.host_player_id],
        )
        self.assertEqual(denied.status_code, 403, denied.content)

    def test_default_collaborative(self):
        self._create_room(guests=3)
        self._start()
        session = self._session()
        self.assertEqual(session.mode, "collaborative")
        self.assertEqual(session.round_count, 4 * constants.DEFAULT_ROUNDS_PER_PLAYER)

    def test_start_requires_enough_topics(self):
        GetRankedTopic.objects.all().delete()
        _seed_topics(14)
        self._create_room(guests=2, rounds_per_player=1)
        self._connect_all()
        self._err({"type": "start_game"}, host=True)
        GetRankedTopic.objects.create(text="One more")
        self._ok({"type": "start_game"}, host=True)

    def test_join_closed_after_start_and_max_players(self):
        self._create_room(guests=7)
        res = APIClient().post(
            f"/api/v1/getranked/sessions/{self.code}/join/", {"display_name": "Late"}, format="json"
        )
        self.assertEqual(res.status_code, 400)
        self.assertIn("full", res.json()["detail"])


class SkipAndDownvoteTests(GetRankedGameTestBase):
    def setUp(self):
        super().setUp()
        self._create_room(guests=2, mode="competitive")
        self._start()

    def test_subject_skips_once_and_resets_rankings(self):
        subject = self._subject()
        guesser = self._guessers()[0]
        cards = self._cards()
        self._err({"type": "submit_ranking", "ranking": cards}, player_id=guesser)
        self.assertNotIn(str(guesser), self._state()["rankings"])

        body = self._ok({"type": "skip_card", "topic_id": cards[2]}, player_id=subject)
        new_cards = self._cards()
        self.assertEqual(len(new_cards), 5)
        self.assertNotIn(cards[2], new_cards)
        self.assertEqual(new_cards[:2], cards[:2])
        self.assertEqual(self._state()["rankings"], {})
        self.assertTrue(body["state"]["skip_used"])
        self.assertEqual(GetRankedTopic.objects.get(id=cards[2]).times_skipped, 1)
        replacement = (set(new_cards) - set(cards)).pop()
        self.assertEqual(GetRankedTopic.objects.get(id=replacement).times_shown, 1)

        self._err({"type": "skip_card", "topic_id": new_cards[0]}, player_id=subject)

    def test_only_subject_can_skip_and_card_must_be_on_table(self):
        subject = self._subject()
        guesser = self._guessers()[0]
        self._err({"type": "skip_card", "topic_id": self._cards()[0]}, code=403, player_id=guesser)
        self._err({"type": "skip_card", "topic_id": 999999}, player_id=subject)

    def test_skip_with_empty_pool_does_not_consume_skip(self):
        used = GetRankedTopicSession.objects.filter(session=self._session()).values("topic_id")
        GetRankedTopic.objects.exclude(id__in=used).update(is_active=False)
        self._err({"type": "skip_card", "topic_id": self._cards()[0]}, code=409, player_id=self._subject())
        self.assertFalse(self._state()["skip_used"])

    def test_flag_once_per_player_per_card_including_subject(self):
        subject = self._subject()
        g1, g2 = self._guessers()
        card = self._cards()[0]
        cards_before = self._cards()
        self._err({"type": "downvote_card", "topic_id": card}, player_id=g1)
        self._ok({"type": "submit_ranking", "ranking": cards_before}, player_id=subject)
        self._ok({"type": "downvote_card", "topic_id": card}, player_id=g1)
        self._err({"type": "downvote_card", "topic_id": card}, player_id=g1)
        self._ok({"type": "downvote_card", "topic_id": card}, player_id=g2)
        self._ok({"type": "downvote_card", "topic_id": card}, player_id=subject)
        self.assertEqual(GetRankedTopic.objects.get(id=card).downvote_count, 3)
        self.assertEqual(self._hand(g1)["state"]["you"]["my_downvoted_topic_ids"], [card])
        self.assertEqual(self._hand(subject)["state"]["you"]["my_downvoted_topic_ids"], [card])
        self.assertTrue(self._hand(subject)["state"]["you"]["can_downvote"])
        self.assertEqual(self._cards(), cards_before)


class CollaborativeTests(GetRankedGameTestBase):
    def setUp(self):
        super().setUp()
        self._create_room(guests=3, guest_accounts=True, rounds_per_player=1)
        self._start()

    def _ranker(self) -> int:
        return self._state()["ranker_player_id"]

    def _watchers(self) -> list[int]:
        return [g for g in self._guessers() if g != self._ranker()]

    def test_ranker_only_controls_sync_and_single_confirm(self):
        subject = self._subject()
        ranker = self._ranker()
        watcher = self._watchers()[0]
        cards = self._cards()
        self.assertEqual(self._state()["shared_ranking"], cards)

        # Guessers cannot submit private rankings; the subject cannot touch the shared one.
        self._err({"type": "submit_ranking", "ranking": cards}, player_id=ranker)
        self._err({"type": "update_shared_ranking", "ranking": cards}, code=403, player_id=subject)

        self._err({"type": "confirm_shared_ranking"}, player_id=ranker)
        self._err({"type": "update_shared_ranking", "ranking": cards}, player_id=ranker)
        waiting = self._hand(watcher)["state"]
        self.assertEqual(waiting["cards"], [])
        self.assertTrue(waiting["you"]["waiting_for_subject"])
        self.assertEqual(waiting["ranker_player_id"], ranker)
        self.assertIsNone(waiting["grade"])
        self.assertEqual(len(self._hand(subject)["state"]["cards"]), 5)

        self._ok({"type": "submit_ranking", "ranking": cards}, player_id=subject)
        self._err({"type": "submit_ranking", "ranking": list(reversed(cards))}, player_id=subject)
        self.assertEqual(self._state()["rankings"][str(subject)], cards)

        self._err({"type": "update_shared_ranking", "ranking": cards}, code=403, player_id=watcher)
        self._err({"type": "confirm_shared_ranking"}, code=403, player_id=watcher)

        v_before = self._session().state_version
        shared = [cards[1], cards[0], *cards[2:]]
        self._ok({"type": "update_shared_ranking", "ranking": shared}, player_id=ranker)
        self.assertGreater(self._session().state_version, v_before)
        seen = self._hand(watcher)["state"]
        self.assertEqual(len(seen["cards"]), 5)
        self.assertEqual(seen["you"]["shared_ranking"], shared)
        self.assertFalse(seen["you"]["can_edit_shared_ranking"])
        self.assertFalse(seen["you"]["can_confirm"])
        self.assertTrue(seen["you"]["can_downvote"])
        self.assertTrue(self._hand(ranker)["state"]["you"]["can_edit_shared_ranking"])
        self.assertIsNone(self._hand(subject)["state"]["you"]["shared_ranking"])

        body = self._ok({"type": "confirm_shared_ranking"}, player_id=ranker)
        self.assertEqual(body["status"], "reveal")
        last = body["state"]["last_round"]
        self.assertEqual(last["matches"], 3)
        self.assertEqual(last["run_lengths"], [3])
        self.assertEqual(last["group_delta"], 6)
        self.assertEqual(last["possible_points"], 10)
        self.assertEqual(last["grade"], 60.0)
        self.assertEqual(last["ranker_player_id"], ranker)
        self.assertFalse(last["nailed_it"])
        self.assertEqual(body["state"]["group_points"], 6)
        self.assertEqual(body["state"]["grade"], 60.0)
        self.assertEqual(last["subject_ranking"], cards)
        self.assertEqual(GetRankedTopic.objects.get(id=cards[0]).miss_count, 1)
        self.assertEqual(GetRankedTopic.objects.get(id=cards[4]).match_count, 1)
        self.assertEqual(GetRankedTopic.objects.get(id=cards[0]).points_total, 0)

    def test_invalid_ranking_rejected(self):
        ranker = self._ranker()
        cards = self._cards()
        self._ok({"type": "submit_ranking", "ranking": cards}, player_id=self._subject())
        self._err({"type": "update_shared_ranking", "ranking": cards[:4]}, player_id=ranker)
        self._err({"type": "update_shared_ranking", "ranking": [cards[0]] * 5}, player_id=ranker)
        self._err(
            {"type": "update_shared_ranking", "ranking": [*cards[:4], 999999]}, player_id=ranker
        )

    def _play_round(self, *, perfect: bool):
        subject = self._subject()
        cards = self._cards()
        self._ok({"type": "submit_ranking", "ranking": cards}, player_id=subject)
        guess = cards if perfect else [cards[1], cards[2], cards[3], cards[4], cards[0]]
        self._ok({"type": "update_shared_ranking", "ranking": guess}, player_id=self._ranker())
        self._ok({"type": "confirm_shared_ranking"}, player_id=self._ranker())
        self.assertEqual(self._session().status, Status.REVEAL)

    def test_ranker_follows_subject_and_wraps_around(self):
        seats = self._player_ids()
        pairs = []
        for _ in range(4):
            pairs.append((self._subject(), self._ranker()))
            self._play_round(perfect=True)
            self._next()
        self.assertEqual(pairs, [(seats[i], seats[(i + 1) % 4]) for i in range(4)])

    def test_ranker_skips_unavailable_player_at_round_start(self):
        seats = self._player_ids()
        self._play_round(perfect=True)
        GetRankedPlayer.objects.filter(id=seats[2]).update(connection_count=0)
        self._next()
        self.assertEqual(self._subject(), seats[1])
        self.assertEqual(self._ranker(), seats[3])
        GetRankedPlayer.objects.filter(id=seats[2]).update(connection_count=1)
        self.assertEqual(self._hand(seats[2])["state"]["ranker_player_id"], seats[3])

    def test_assume_ranker_when_ranker_is_away(self):
        subject = self._subject()
        ranker = self._ranker()
        w1, w2 = self._watchers()
        cards = self._cards()
        self._err({"type": "assume_ranker"}, code=409, player_id=w1)

        # Available while the Subject is still ranking.
        GetRankedPlayer.objects.filter(id=ranker).update(connection_count=0)
        self.assertTrue(self._hand(w1)["state"]["you"]["can_assume_ranker"])
        self.assertFalse(self._hand(subject)["state"]["you"]["can_assume_ranker"])
        self._err({"type": "assume_ranker"}, code=403, player_id=subject)
        GetRankedPlayer.objects.filter(id=ranker).update(connection_count=1)
        self.assertFalse(self._hand(w1)["state"]["you"]["can_assume_ranker"])

        self._ok({"type": "submit_ranking", "ranking": cards}, player_id=subject)
        shared = list(reversed(cards))
        self._ok({"type": "update_shared_ranking", "ranking": shared}, player_id=ranker)
        GetRankedPlayer.objects.filter(id=ranker).update(connection_count=0)
        body = self._ok({"type": "assume_ranker"}, player_id=w1)
        self.assertEqual(body["state"]["ranker_player_id"], w1)
        self.assertEqual(body["state"]["you"]["shared_ranking"], shared)
        self.assertTrue(body["state"]["you"]["can_edit_shared_ranking"])
        self.assertFalse(self._hand(w2)["state"]["you"]["can_assume_ranker"])
        self._err({"type": "assume_ranker"}, code=409, player_id=w2)

        GetRankedPlayer.objects.filter(id=ranker).update(connection_count=1)
        self.assertEqual(self._hand(ranker)["state"]["ranker_player_id"], w1)
        self._err({"type": "confirm_shared_ranking"}, code=403, player_id=ranker)

        GetRankedPlayer.objects.filter(id=w1).update(host_paused=True)
        self.assertTrue(self._hand(w2)["state"]["you"]["can_assume_ranker"])
        self._ok({"type": "assume_ranker"}, player_id=w2)
        body = self._ok({"type": "confirm_shared_ranking"}, player_id=w2)
        self.assertEqual(body["status"], "reveal")

    def test_full_game_records_grade_and_stats(self):
        subjects = []
        grades = []
        for i in range(4):
            subjects.append(self._subject())
            self._play_round(perfect=i < 3)
            grades.append(self._state()["round_results"][-1]["grade"])
            self._next()
        self.assertEqual(grades, [100.0, 100.0, 100.0, 85.0])
        self.assertEqual(sorted(subjects), sorted(self._player_ids()))
        session = self._session()
        self.assertEqual(session.status, Status.ENDED)
        self.assertEqual(session.ended_reason, "completed")
        final = session.state["final"]
        self.assertEqual(final["group_points"], 34)
        self.assertEqual(final["possible_points"], 40)
        self.assertEqual(final["grade"], 85.0)
        self.assertTrue(session.state["round_results"][0]["nailed_it"])
        self.assertFalse(session.state["round_results"][3]["nailed_it"])

        result = GetRankedGameResult.objects.get(session=session)
        self.assertEqual(result.mode, "collaborative")
        self.assertEqual(result.group_points, 34)
        self.assertEqual(result.possible_points, 40)
        placements = GetRankedSessionPlacement.objects.filter(session=session)
        self.assertEqual(placements.count(), 4)
        self.assertTrue(all(not p.is_winner and p.rank is None for p in placements))

        mine = self.client.get("/api/v1/getranked/sessions/mine/").json()
        self.assertEqual(mine["completed"][0]["result"]["grade"], 85.0)

        for user in [self.host_user, *self.guest_users]:
            stats = GetRankedUserStats.objects.get(user=user)
            self.assertEqual(stats.games_completed, 1)
            self.assertEqual(stats.points_scored, 34)
            lifetime = full_lifetime_stats_for_user(user.id)
            self.assertEqual(lifetime["best_collaborative_grade"], 85.0)
            self.assertEqual(lifetime["average_collaborative_grade"], 85.0)
            self.assertTrue(Profile.objects.get(user=user).getranked_completed_session)
            self.assertFalse(
                UserAchievement.objects.filter(
                    user=user, achievement__slug="getranked_got_ranked"
                ).exists()
            )

    def test_lifetime_grades_average_each_game_equally(self):
        for _ in range(4):
            self._play_round(perfect=True)
            self._next()
        other = GetRankedSession.objects.create(short_code="OTHR", mode="collaborative")
        seat = GetRankedPlayer.objects.create(
            session=other, user=self.host_user, display_name="Host", avatar_emoji="🦊"
        )
        GetRankedGameResult.objects.create(
            session=other, mode="collaborative", group_points=15, possible_points=30, rounds=3
        )
        GetRankedSessionPlacement.objects.create(
            session=other, player=seat, user=self.host_user, mode="collaborative"
        )
        lifetime = full_lifetime_stats_for_user(self.host_user.id)
        self.assertEqual(lifetime["best_collaborative_grade"], 100.0)
        self.assertEqual(lifetime["average_collaborative_grade"], 75.0)

    def test_grade_backfill_rescores_stored_rounds(self):
        from importlib import import_module

        from django.apps import apps

        for _ in range(4):
            self._play_round(perfect=False)
            self._next()
        session = self._session()
        state = session.state
        for rr in state["round_results"]:
            rr["earned"] = 3
            rr.pop("possible")
        state["group_points"] = 12
        GetRankedSession.objects.filter(id=session.id).update(state=state)
        GetRankedGameResult.objects.filter(session=session).update(group_points=12, possible_points=0)

        import_module("getranked.migrations.0002_collaborative_grade").backfill_grades(apps, None)
        result = GetRankedGameResult.objects.get(session=session)
        self.assertEqual((result.group_points, result.possible_points), (16, 40))
        self.assertEqual(self._state()["final"]["grade"], 40.0)


class CompetitiveTests(GetRankedGameTestBase):
    def setUp(self):
        super().setUp()
        self._create_room(guests=2, guest_accounts=True, mode="competitive", rounds_per_player=1)
        self._start()

    def test_private_rankings_scoring_and_no_subject_points(self):
        subject = self._subject()
        g1, g2 = self._guessers()
        cards = self._cards()
        self._err({"type": "submit_ranking", "ranking": cards}, player_id=g1)
        self.assertEqual(self._hand(g1)["state"]["cards"], [])
        self._ok({"type": "submit_ranking", "ranking": cards}, player_id=subject)
        self._err({"type": "submit_ranking", "ranking": list(reversed(cards))}, player_id=subject)
        self._ok({"type": "submit_ranking", "ranking": cards}, player_id=g1)

        # Secrets: nobody sees another seat's ranking before the reveal.
        hand_g2 = self._hand(g2)["state"]
        self.assertIsNone(hand_g2["you"]["my_ranking"])
        self.assertTrue(hand_g2["players"][str(g1)]["submitted"])
        self.assertNotIn("rankings", hand_g2)
        self.assertIsNone(hand_g2["last_round"])
        public = self.client.get(f"/api/v1/getranked/sessions/{self.code}/").json()["state"]
        self.assertNotIn("rankings", public)
        self.assertNotIn("shared_ranking", public)
        self.assertEqual(self._hand(g1)["state"]["you"]["my_ranking"], cards)

        self.assertEqual(self._session().status, Status.RANKING)
        swapped = [cards[1], cards[0], *cards[2:]]
        body = self._ok({"type": "submit_ranking", "ranking": swapped}, player_id=g2)

        self.assertEqual(body["status"], "reveal")
        guesses = {g["player_id"]: g for g in body["state"]["last_round"]["guesses"]}
        self.assertEqual(set(guesses), {g1, g2})
        self.assertEqual(guesses[g1]["delta"], 10)
        self.assertEqual(guesses[g1]["earned"], 10)
        self.assertTrue(guesses[g1]["nailed_it"])
        self.assertEqual(guesses[g2]["delta"], 6)
        self.assertFalse(guesses[g2]["nailed_it"])
        self.assertEqual(guesses[g2]["ranking"], swapped)
        scores = {p.id: p.score for p in GetRankedPlayer.objects.filter(session=self._session())}
        self.assertEqual(scores[g1], 10)
        self.assertEqual(scores[g2], 6)
        self.assertEqual(scores[subject], 0)
        self.assertIsNone(body["state"]["group_points"])

    def test_guesser_can_resubmit_before_quorum(self):
        g1 = self._guessers()[0]
        cards = self._cards()
        self._ok({"type": "submit_ranking", "ranking": cards}, player_id=self._subject())
        self._ok({"type": "submit_ranking", "ranking": cards}, player_id=g1)
        self._ok({"type": "submit_ranking", "ranking": list(reversed(cards))}, player_id=g1)
        self.assertEqual(self._state()["rankings"][str(g1)], list(reversed(cards)))

    def test_full_game_records_standings_and_winner(self):
        host = self.host_player_id
        for _ in range(3):
            subject = self._subject()
            cards = self._cards()
            self._ok({"type": "submit_ranking", "ranking": cards}, player_id=subject)
            for g in self._guessers():
                guess = cards if g == host else [*cards[1:], cards[0]]
                self._ok({"type": "submit_ranking", "ranking": guess}, player_id=g)
            self._next()
        session = self._session()
        self.assertEqual(session.status, Status.ENDED)
        standings = session.state["final"]["standings"]
        self.assertEqual(standings[0]["player_id"], host)
        self.assertEqual(standings[0]["score"], 20)
        self.assertTrue(standings[0]["is_winner"])

        result = GetRankedGameResult.objects.get(session=session)
        self.assertEqual(result.outcome, "")
        self.assertEqual(result.scores_snapshot[0]["player_id"], host)
        winner = GetRankedSessionPlacement.objects.get(session=session, rank=1)
        self.assertEqual(winner.player_id, host)
        self.assertTrue(winner.is_winner)
        self.assertEqual(GetRankedUserStats.objects.get(user=self.host_user).competitive_wins, 1)
        self.assertEqual(GetRankedUserStats.objects.get(user=self.host_user).points_scored, 20)
        self.assertTrue(
            UserAchievement.objects.filter(
                user=self.host_user, achievement__slug="getranked_got_ranked"
            ).exists()
        )
        for user in self.guest_users:
            self.assertFalse(
                UserAchievement.objects.filter(user=user, achievement__slug="getranked_got_ranked").exists()
            )
            self.assertEqual(GetRankedUserStats.objects.get(user=user).competitive_wins, 0)


class HeadToHeadTests(GetRankedGameTestBase):
    def test_six_rounds_alternating_subjects_and_h2h_win(self):
        self._create_room(guests=1, guest_accounts=True)
        self._start()
        host, guest = self._player_ids()
        subjects = []
        for _ in range(6):
            subject = self._subject()
            subjects.append(subject)
            cards = self._cards()
            self._ok({"type": "submit_ranking", "ranking": cards}, player_id=subject)
            other = guest if subject == host else host
            guess = cards if other == guest else [*cards[1:], cards[0]]
            self._ok({"type": "submit_ranking", "ranking": guess}, player_id=other)
            self._next()
        self.assertEqual(subjects, [host, guest] * 3)
        session = self._session()
        self.assertEqual(session.status, Status.ENDED)
        standings = session.state["final"]["standings"]
        self.assertEqual(standings[0]["player_id"], guest)
        self.assertEqual(standings[0]["score"], 30)
        self.assertEqual(standings[1]["score"], 12)
        guest_user = self.guest_users[0]
        self.assertEqual(GetRankedUserStats.objects.get(user=guest_user).h2h_wins, 1)
        self.assertEqual(GetRankedUserStats.objects.get(user=self.host_user).h2h_wins, 0)
        self.assertTrue(
            UserAchievement.objects.filter(user=guest_user, achievement__slug="getranked_got_ranked").exists()
        )


class PresenceTests(GetRankedGameTestBase):
    def test_paused_guesser_does_not_block_competitive_round(self):
        self._create_room(guests=3, mode="competitive", rounds_per_player=1)
        self._start()
        subject = self._subject()
        g1, g2, g3 = self._guessers()
        cards = self._cards()
        GetRankedPlayer.objects.filter(id=g3).update(connection_count=0)
        self._ok({"type": "submit_ranking", "ranking": cards}, player_id=subject)
        self._ok({"type": "submit_ranking", "ranking": cards}, player_id=g1)
        body = self._ok({"type": "submit_ranking", "ranking": cards}, player_id=g2)
        self.assertEqual(body["status"], "reveal")
        self._err({"type": "downvote_card", "topic_id": cards[0]}, code=409, player_id=g3)

    def test_table_blocked_below_minimum(self):
        self._create_room(guests=2, mode="competitive", rounds_per_player=1)
        self._start()
        subject = self._subject()
        g1, g2 = self._guessers()
        cards = self._cards()
        self._ok({"type": "submit_ranking", "ranking": cards}, player_id=subject)
        self._ok({"type": "submit_ranking", "ranking": cards}, player_id=g1)
        GetRankedPlayer.objects.filter(id=g2).update(connection_count=0)
        body = self._ok({"type": "downvote_card", "topic_id": cards[0]}, player_id=subject)
        self.assertEqual(body["status"], "ranking")
        self.assertTrue(body["state"]["waiting_for_players"])

    def test_adjust_connection_reaches_quorum(self):
        from getranked.presence import adjust_player_connection

        self._create_room(guests=3, mode="competitive", rounds_per_player=1)
        self._start()
        subject = self._subject()
        g1, g2, g3 = self._guessers()
        cards = self._cards()
        for pid in (subject, g1, g2):
            self._ok({"type": "submit_ranking", "ranking": cards}, player_id=pid)
        self.assertEqual(self._session().status, Status.RANKING)
        session = self._session()
        adjust_player_connection(session.id, g3, -1)
        self.assertEqual(self._session().status, Status.REVEAL)


class StaleLobbyTests(GetRankedGameTestBase):
    def test_list_mine_closes_stale_lobby(self):
        self._create_room(guests=0)
        GetRankedSession.objects.filter(short_code=self.code).update(
            created_at=timezone.now() - timedelta(hours=constants.STALE_OPEN_LOBBY_AGE_HOURS + 1)
        )
        res = self.client.get("/api/v1/getranked/sessions/mine/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["completed"][0]["short_code"], self.code)
        self.assertEqual(self._session().ended_reason, "stale_lobby")


class ContentAndApprovalTests(TestCase):
    def setUp(self):
        self.staff = _approved_user("staff@example.com", is_staff=True)
        self.member = _approved_user("member@example.com")
        self.staff_client = APIClient()
        self.staff_client.force_authenticate(self.staff)
        self.member_client = APIClient()
        self.member_client.force_authenticate(self.member)

    def test_propose_requires_completed_game_then_approve_unlocks_rank_and_file(self):
        res = self.member_client.post(
            "/api/v1/getranked/topics/propose/", {"text": "Sourdough"}, format="json"
        )
        self.assertEqual(res.status_code, 403)
        Profile.objects.filter(user=self.member).update(getranked_completed_session=True)
        res = self.member_client.post(
            "/api/v1/getranked/topics/propose/", {"text": "Sourdough"}, format="json"
        )
        self.assertEqual(res.status_code, 201, res.content)
        topic_id = res.json()["id"]
        self.assertEqual(res.json()["review_status"], "pending")

        summary = self.staff_client.get("/api/v1/users/staff/pending-summary/")
        self.assertEqual(summary.status_code, 200, summary.content)
        self.assertEqual(summary.json()["pending_getranked"], 1)

        res = self.staff_client.patch(
            f"/api/v1/getranked/topics/{topic_id}/", {"review_status": "approved"}, format="json"
        )
        self.assertEqual(res.status_code, 200, res.content)
        topic = GetRankedTopic.objects.get(id=topic_id)
        self.assertTrue(topic.is_active)
        self.assertEqual(GetRankedUserStats.objects.get(user=self.member).topics_proposed_approved, 1)
        self.assertTrue(
            UserAchievement.objects.filter(
                user=self.member, achievement__slug="getranked_rank_and_file"
            ).exists()
        )

    def test_reject_and_duplicate(self):
        from getranked.actions import GetRankedActionError, reject_proposed_topic

        GetRankedTopic.objects.create(text="Pickles")
        Profile.objects.filter(user=self.member).update(getranked_completed_session=True)
        res = self.member_client.post(
            "/api/v1/getranked/topics/propose/", {"text": "pickles"}, format="json"
        )
        self.assertEqual(res.status_code, 400)
        pending = GetRankedTopic.objects.create(
            text="Jorts", review_status=ReviewStatus.PENDING, is_active=False, proposed_by=self.member
        )
        reject_proposed_topic(staff_user=self.staff, topic_id=pending.id)
        pending.refresh_from_db()
        self.assertEqual(pending.review_status, ReviewStatus.REJECTED)
        with self.assertRaises(GetRankedActionError):
            reject_proposed_topic(staff_user=self.staff, topic_id=pending.id)
        with self.assertRaises(GetRankedActionError):
            reject_proposed_topic(staff_user=self.member, topic_id=pending.id)

    def test_staff_bulk_import_and_pending_count(self):
        res = self.staff_client.post(
            "/api/v1/getranked/topics/bulk-import/",
            {"text": "- Pickles\n• Tacos\npickles\n"},
            format="json",
        )
        self.assertEqual(res.status_code, 201, res.content)
        self.assertEqual(res.json()["created_count"], 2)
        self.assertEqual(res.json()["skipped"], ["pickles"])
        res = self.member_client.get("/api/v1/getranked/topics/")
        self.assertEqual(res.status_code, 403)
        res = self.staff_client.get("/api/v1/getranked/pending-count/")
        self.assertEqual(res.json()["pending_topics"], 0)


class ConsumerPresenceTests(TransactionTestCase):
    def test_ws_requires_token_and_tracks_connection_count(self):
        session = GetRankedSession.objects.create(short_code="WSWS")
        player = GetRankedPlayer.objects.create(session=session, display_name="A", avatar_emoji="🦊")
        app = URLRouter(websocket_urlpatterns)

        async def run():
            missing = WebsocketCommunicator(app, "/api/v1/getranked/ws/session/NONE/")
            connected, _ = await missing.connect()
            self.assertFalse(connected)

            spectator = WebsocketCommunicator(app, "/api/v1/getranked/ws/session/WSWS/")
            connected, _ = await spectator.connect()
            self.assertTrue(connected)
            hello = await spectator.receive_json_from()
            self.assertEqual(hello["type"], "connected")
            tv_count = await database_sync_to_async(
                lambda: GetRankedSession.objects.get(id=session.id).tv_connection_count
            )()
            self.assertEqual(tv_count, 1)
            seat_count = await database_sync_to_async(
                lambda: GetRankedPlayer.objects.get(id=player.id).connection_count
            )()
            self.assertEqual(seat_count, 0)
            await spectator.disconnect()
            tv_count = await database_sync_to_async(
                lambda: GetRankedSession.objects.get(id=session.id).tv_connection_count
            )()
            self.assertEqual(tv_count, 0)

            comm = WebsocketCommunicator(
                app, f"/api/v1/getranked/ws/session/WSWS/?player_token={player.player_secret}"
            )
            connected, _ = await comm.connect()
            self.assertTrue(connected)
            hello = await comm.receive_json_from()
            self.assertEqual(hello["type"], "connected")
            count = await database_sync_to_async(
                lambda: GetRankedPlayer.objects.get(id=player.id).connection_count
            )()
            self.assertEqual(count, 1)
            await comm.disconnect()

        async_to_sync(run)()
        self.assertEqual(GetRankedPlayer.objects.get(id=player.id).connection_count, 0)


class TvHostAndAwardTests(GetRankedGameTestBase):
    def test_tv_create_does_not_seat_the_owner(self):
        res = self.client.post(
            "/api/v1/getranked/sessions/", {"tv_hosted": True}, format="json"
        )
        self.assertEqual(res.status_code, 201, res.content)
        data = res.json()
        self.assertIsNone(data["player"])
        self.assertIsNone(data["player_secret"])
        self.assertTrue(data["tv_hosted"])
        self.code = data["short_code"]
        self.host_secret = data["host_secret"]
        self.assertEqual(GetRankedPlayer.objects.filter(session__short_code=self.code).count(), 0)
        public = self.client.get(f"/api/v1/getranked/sessions/{self.code}/").json()
        self.assertEqual(public["players"], [])
        self.assertTrue(public["tv_hosted"])
        self.assertNotIn("rankings", public["state"])

    def test_owner_joins_tv_room_and_can_start_without_host_token(self):
        created = self.client.post(
            "/api/v1/getranked/sessions/", {"tv_hosted": True}, format="json"
        ).json()
        self.code = created["short_code"]
        joined = self.client.post(
            f"/api/v1/getranked/sessions/{self.code}/join/",
            {"display_name": "Host"},
            format="json",
        )
        self.assertEqual(joined.status_code, 201, joined.content)
        self.host_player_id = joined.json()["player"]["id"]
        self.tokens[self.host_player_id] = joined.json()["player_secret"]
        self.assertTrue(joined.json()["player"]["is_host"])
        guest = APIClient().post(
            f"/api/v1/getranked/sessions/{self.code}/join/",
            {"display_name": "Guest"},
            format="json",
        )
        self.tokens[guest.json()["player"]["id"]] = guest.json()["player_secret"]
        self._connect_all()
        started = self.client.post(
            f"/api/v1/getranked/sessions/{self.code}/action/",
            {"type": "start_game"},
            format="json",
        )
        self.assertEqual(started.status_code, 200, started.content)
        self.assertEqual(started.json()["status"], "ranking")

    def test_tv_client_cannot_run_host_actions(self):
        self._create_room(guests=1)
        denied = APIClient().post(
            f"/api/v1/getranked/sessions/{self.code}/action/",
            {"type": "start_game"},
            format="json",
        )
        self.assertEqual(denied.status_code, 403, denied.content)

    def test_public_state_hides_live_rankings_and_records_timer(self):
        self._create_room(guests=2, mode="competitive", rounds_per_player=1)
        self._start()
        state = self._state()
        self.assertTrue(state.get("round_started_at"))
        public = APIClient().get(f"/api/v1/getranked/sessions/{self.code}/").json()
        self.assertEqual(public["state"]["cards"], [])
        self.assertTrue(public["state"]["waiting_for_subject"])
        self.assertTrue(public["state"]["round_started_at"])
        subject = self._subject()
        ranking = self._cards()
        self._ok({"type": "submit_ranking", "ranking": ranking}, player_id=subject)
        public = APIClient().get(f"/api/v1/getranked/sessions/{self.code}/").json()
        self.assertEqual(len(public["state"]["cards"]), 5)
        self.assertNotIn(str(subject), public["state"].get("rankings") or {})
        self.assertTrue(self._state().get("guessing_opened_at"))
        self.assertIn(str(subject), self._state().get("lock_in_at") or {})

    def test_completed_game_includes_awards(self):
        self._create_room(guests=1, rounds_per_player=1)
        self._start()
        for _ in range(6):
            subject = self._subject()
            order = self._cards()
            self._ok({"type": "submit_ranking", "ranking": order}, player_id=subject)
            guesser = self._guessers()[0]
            self._ok({"type": "submit_ranking", "ranking": order}, player_id=guesser)
            self._next()
        session = self._session()
        self.assertEqual(session.status, Status.ENDED)
        awards = (session.state.get("final") or {}).get("awards") or {}
        self.assertEqual(awards.get("mode"), "competitive")
        self.assertTrue(awards.get("most_nailed_it"))
        public = APIClient().get(f"/api/v1/getranked/sessions/{self.code}/").json()
        self.assertEqual(public["state"]["final"]["awards"]["mode"], "competitive")

    def test_phone_create_still_seats_the_host(self):
        self._create_room(guests=0)
        self.assertEqual(len(self._player_ids()), 1)
        self.assertTrue(
            GetRankedPlayer.objects.get(id=self.host_player_id).user_id == self.host_user.id
        )

    def test_signed_in_player_can_rejoin_after_start(self):
        self._create_room(guests=2, guest_accounts=True)
        self._start()
        guest = self.guest_users[0]
        guest_client = APIClient()
        guest_client.force_authenticate(guest)
        seat = GetRankedPlayer.objects.get(session__short_code=self.code, user_id=guest.id)
        rejoined = guest_client.post(f"/api/v1/getranked/sessions/{self.code}/rejoin/", format="json")
        self.assertEqual(rejoined.status_code, 200, rejoined.content)
        self.assertEqual(rejoined.json()["player_secret"], str(seat.player_secret))
        self.assertEqual(rejoined.json()["player"]["id"], seat.id)
        self.assertNotIn("host_secret", rejoined.json())
        owner = self.client.post(f"/api/v1/getranked/sessions/{self.code}/rejoin/", format="json")
        self.assertEqual(owner.status_code, 200, owner.content)
        self.assertEqual(owner.json()["player_secret"], self.tokens[self.host_player_id])
        self.assertEqual(owner.json()["host_secret"], self.host_secret)
        stranger = APIClient()
        stranger.force_authenticate(_approved_user("stranger@example.com"))
        denied = stranger.post(f"/api/v1/getranked/sessions/{self.code}/rejoin/", format="json")
        self.assertEqual(denied.status_code, 404, denied.content)
        anonymous = APIClient().post(f"/api/v1/getranked/sessions/{self.code}/rejoin/", format="json")
        self.assertIn(anonymous.status_code, (401, 403), anonymous.content)
