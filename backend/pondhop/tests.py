import random
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils.dateparse import parse_datetime
from rest_framework.test import APIClient

from pondhop.constants import DECK_CODES, SHORE_CAPACITY
from pondhop.computer import advance_is_gift, choose_action, play_computer_burst, unseen_cards
from pondhop.engine import (
    apply_action,
    build_deck,
    legal_actions,
    local_to_absolute,
    parse_card,
    public_hand_view,
    start_game,
    surrender,
)
from achievements.models import UserAchievement
from pondhop.endgame import record_completed_game, record_completed_game_and_achievements
from pondhop.models import PondhopPlayer, PondhopSession, PondhopUserStats
from users.models import Profile

User = get_user_model()


def _players():
    return [(1, "Host", 0), (2, "Guest", 1)]


def _started(seed: int = 1) -> dict:
    return start_game(players=_players(), rng=random.Random(seed))


class DeckTests(TestCase):
    def test_deck_has_eighteen_valid_cards(self):
        self.assertEqual(len(DECK_CODES), 18)
        deck = build_deck()
        self.assertEqual(len(deck), 18)
        self.assertEqual(len({card["id"] for card in deck}), 18)
        for code in DECK_CODES:
            card = parse_card(code)
            self.assertEqual(card["route"][0] in (7, 8, 9), True)


class PerspectiveTests(TestCase):
    def test_guest_near_row_maps_to_host_far_row(self):
        self.assertEqual(local_to_absolute(0, 7), 7)
        self.assertEqual(local_to_absolute(1, 7), 3)
        self.assertEqual(local_to_absolute(1, 1), 9)


class StartGameTests(TestCase):
    def test_deal_flies_and_draw_area(self):
        state = _started()
        first = state["first_player_id"]
        second = state["second_player_id"]
        self.assertEqual(len(state["players"][str(first)]["hand"]), 2)
        self.assertEqual(len(state["players"][str(second)]["hand"]), 3)
        self.assertEqual(len(state["face_up"]), 3)
        self.assertEqual(len(state["deck"]), 10)
        flies = [state["board"][str(pad)] for pad in (4, 5, 6)]
        self.assertTrue(all(cell and cell["kind"] == "fly" for cell in flies))
        self.assertEqual(state["turn_player_id"], first)

    def test_starting_player_is_randomized(self):
        firsts = {_started(seed)["first_player_id"] for seed in range(20)}
        self.assertEqual(firsts, {1, 2})


class ActionTests(TestCase):
    def test_play_shore_and_capacity(self):
        state = _started()
        actor = state["turn_player_id"]
        hand = list(state["players"][str(actor)]["hand"])
        state = apply_action(state, actor, {"type": "play_shore", "card_id": hand[0]["id"]})
        self.assertEqual(len(state["players"][str(actor)]["shore"]), 1)
        # Give the same player another turn by forcing turn and a second card.
        actor_state = state["players"][str(actor)]
        if not actor_state["hand"]:
            actor_state["hand"].append(parse_card("7423-145"))
        actor_state["shore"].append(
            {"card": parse_card("9524-168"), "owner_id": actor, "stop_index": -1}
        )
        state["turn_player_id"] = actor
        state["pending"] = None
        legal = legal_actions(state, actor)
        self.assertFalse(any(a["type"] == "play_shore" for a in legal))
        self.assertEqual(len(actor_state["shore"]), SHORE_CAPACITY)

    def test_advance_from_shore_onto_empty_or_fly(self):
        state = _started(seed=3)
        actor = state["turn_player_id"]
        card = state["players"][str(actor)]["hand"][0]
        state["players"][str(actor)]["hand"] = [card]
        state = apply_action(state, actor, {"type": "play_shore", "card_id": card["id"]})
        # Opponent may have a turn; force actor again for a deterministic hop.
        state["turn_player_id"] = actor
        state = apply_action(state, actor, {"type": "advance", "card_id": card["id"]})
        frog_pads = [
            pad
            for pad in range(1, 10)
            if state["board"][str(pad)] and state["board"][str(pad)].get("kind") == "frog"
        ]
        self.assertEqual(len(frog_pads), 1)

    def test_formation_counts_any_frog(self):
        state = _started()
        actor = state["turn_player_id"]
        # Put a guest frog on host-local pad 1 (absolute 1 for host).
        guest = 2 if actor == 1 else 1
        card = parse_card("7423-145")  # formation 1,4,5
        state["board"]["1"] = {
            "kind": "frog",
            "frog": {"card": parse_card("9524-168"), "owner_id": guest, "stop_index": 0},
        }
        state["players"][str(actor)]["hand"] = [card]
        state["seats"][str(actor)] = 0
        points_actions = [
            a for a in legal_actions(state, actor) if a["type"] == "score_formation"
        ]
        self.assertTrue(points_actions)
        self.assertEqual(points_actions[0]["points"], 1)
        state = apply_action(state, actor, {"type": "score_formation", "card_id": card["id"]})
        self.assertEqual(state["players"][str(actor)]["score"], 1)

    def test_hidden_opponent_hand(self):
        state = _started()
        view = public_hand_view(state, 1)
        self.assertEqual(view["players"]["2"]["hand"], [])
        self.assertGreaterEqual(view["opponent"]["hand_count"], 2)
        self.assertTrue(view["you"]["hand"])

    def test_opponent_face_down_draw_hides_card_id(self):
        state = _started()
        actor = 1
        card = parse_card("7654-389")
        fly = state["board"]["4"]["fly"]
        state["board"]["4"] = None
        state["board"]["7"] = {"kind": "fly", "fly": fly}
        state["turn_player_id"] = actor
        state["pending"] = None
        state["ended"] = False
        state["seats"] = {"1": 0, "2": 1}
        state["players"]["1"]["shore"] = [
            {"card": card, "owner_id": 1, "stop_index": -1}
        ]
        state = apply_action(state, actor, {"type": "advance", "card_id": card["id"]})
        drawn_id = state["deck"][0]["id"]
        state = apply_action(state, actor, {"type": "draw_card", "source": "deck"})
        own_view = public_hand_view(state, actor)
        opp_view = public_hand_view(state, 2)
        own_draw = next(event for event in own_view["events"] if event["type"] == "draw")
        opp_draw = next(event for event in opp_view["events"] if event["type"] == "draw")
        self.assertEqual(own_draw["payload"]["card_id"], drawn_id)
        self.assertNotIn("card_id", opp_draw["payload"])
        persisted = next(event for event in state["events"] if event["type"] == "draw")
        self.assertEqual(persisted["payload"]["card_id"], drawn_id)

    def test_capture_and_gift(self):
        state = _started()
        actor = 1
        opponent = 2
        mover = parse_card("7423-145")  # starts at 7
        prey = parse_card("9524-168")
        state["turn_player_id"] = actor
        state["pending"] = None
        state["ended"] = False
        state["seats"] = {"1": 0, "2": 1}
        state["players"]["1"]["shore"] = [
            {"card": mover, "owner_id": 1, "stop_index": -1}
        ]
        state["board"]["7"] = {
            "kind": "frog",
            "frog": {"card": prey, "owner_id": opponent, "stop_index": 0},
        }
        state = apply_action(state, actor, {"type": "advance", "card_id": mover["id"]})
        self.assertEqual(state["players"]["1"]["score"], 1)
        self.assertEqual(state["board"]["7"]["frog"]["card"]["id"], mover["id"])

        # Gift: land on own frog.
        state["turn_player_id"] = actor
        state["ended"] = False
        own = parse_card("8521-347")  # starts at 8
        state["players"]["1"]["shore"] = [
            {"card": own, "owner_id": 1, "stop_index": -1}
        ]
        state["board"]["8"] = {
            "kind": "frog",
            "frog": {"card": parse_card("8621-357"), "owner_id": 1, "stop_index": 1},
        }
        before = state["players"]["2"]["score"]
        state = apply_action(state, actor, {"type": "advance", "card_id": own["id"]})
        self.assertEqual(state["players"]["2"]["score"], before + 1)

    def test_fly_draw_required_then_place(self):
        state = _started()
        actor = 1
        card = parse_card("7654-389")  # starts at 7, not a center fly
        # Move fly onto pad 7 so the first hop hits it.
        fly = state["board"]["4"]["fly"]
        state["board"]["4"] = None
        state["board"]["7"] = {"kind": "fly", "fly": fly}
        state["turn_player_id"] = actor
        state["pending"] = None
        state["ended"] = False
        state["seats"] = {"1": 0, "2": 1}
        state["players"]["1"]["shore"] = [
            {"card": card, "owner_id": 1, "stop_index": -1}
        ]
        state = apply_action(state, actor, {"type": "advance", "card_id": card["id"]})
        self.assertEqual(state["pending"]["kind"], "draw_fly")
        legal = legal_actions(state, actor)
        self.assertTrue(any(a["type"] == "draw_card" for a in legal))
        self.assertFalse(any(a["type"] == "play_shore" for a in legal))
        state = apply_action(state, actor, {"type": "draw_card", "source": "deck"})
        self.assertEqual(state["pending"]["kind"], "place_fly")
        empty = next(a["pad"] for a in legal_actions(state, actor) if a["type"] == "place_fly")
        state = apply_action(state, actor, {"type": "place_fly", "pad": empty})
        self.assertIsNone(state["pending"])
        self.assertEqual(state["board"][str(empty)]["kind"], "fly")

    def test_claim_fly_when_draw_area_empty(self):
        state = _started()
        actor = 1
        card = parse_card("7654-389")
        fly = state["board"]["4"]["fly"]
        state["board"]["4"] = None
        state["board"]["7"] = {"kind": "fly", "fly": fly}
        state["deck"] = []
        state["face_up"] = [None, None, None]
        state["turn_player_id"] = actor
        state["pending"] = None
        state["ended"] = False
        state["seats"] = {"1": 0, "2": 1}
        state["players"]["1"]["shore"] = [
            {"card": card, "owner_id": 1, "stop_index": -1}
        ]
        state = apply_action(state, actor, {"type": "advance", "card_id": card["id"]})
        self.assertIsNone(state["pending"])
        self.assertEqual(state["players"]["1"]["score"], 1)

    def test_claim_fly_when_board_full(self):
        state = _started()
        actor = 1
        card = parse_card("7654-389")
        fly = {"id": "fly-x", "kind": "fly"}
        # Fill every pad, with a fly on 7.
        for pad in range(1, 10):
            filler = parse_card(DECK_CODES[pad - 1])
            filler = {**filler, "id": f"filler-{pad}"}
            state["board"][str(pad)] = {
                "kind": "frog",
                "frog": {"card": filler, "owner_id": 2, "stop_index": 0},
            }
        state["board"]["7"] = {"kind": "fly", "fly": fly}
        state["turn_player_id"] = actor
        state["pending"] = None
        state["ended"] = False
        state["seats"] = {"1": 0, "2": 1}
        state["players"]["1"]["shore"] = [
            {"card": card, "owner_id": 1, "stop_index": -1}
        ]
        # Leave draw cards so claim is due to full board, not empty draw area.
        self.assertTrue(state["deck"] or any(state["face_up"]))
        state = apply_action(state, actor, {"type": "advance", "card_id": card["id"]})
        self.assertIsNone(state["pending"])
        self.assertEqual(state["players"]["1"]["score"], 1)

    def test_score_finished_frog(self):
        state = _started()
        actor = 1
        card = parse_card("7423-145")
        state["turn_player_id"] = actor
        state["pending"] = None
        state["ended"] = False
        state["seats"] = {"1": 0, "2": 1}
        state["board"]["3"] = {
            "kind": "frog",
            "frog": {"card": card, "owner_id": 1, "stop_index": 3},
        }
        legal = legal_actions(state, actor)
        self.assertTrue(any(a["type"] == "score_frog" and a["card_id"] == card["id"] for a in legal))
        self.assertFalse(any(a["type"] == "advance" and a["card_id"] == card["id"] for a in legal))
        state = apply_action(state, actor, {"type": "score_frog", "card_id": card["id"]})
        self.assertEqual(state["players"]["1"]["score"], 2)
        self.assertIsNone(state["board"]["3"])

    def test_exhaustion_when_draw_area_remains(self):
        state = _started()
        actor = state["turn_player_id"]
        opponent = 2 if actor == 1 else 1
        # Empty actor options, leave opponent with a card so the turn pass ends the game
        # only if opponent also has no moves. Force actor to take a last play, then
        # strip opponent.
        state["players"][str(actor)]["hand"] = [parse_card("7423-145")]
        state["players"][str(actor)]["shore"] = []
        state = apply_action(
            state, actor, {"type": "play_shore", "card_id": "7423-145"}
        )
        # After play, opponent's turn. Strip opponent of all actions.
        state["players"][str(opponent)]["hand"] = []
        state["players"][str(opponent)]["shore"] = []
        # Re-run end check by giving opponent a dummy no-op situation: apply a fake finish
        from pondhop.engine import _finish_turn

        state["turn_player_id"] = actor
        state["ended"] = False
        _finish_turn(state)
        self.assertTrue(state["ended"])
        self.assertEqual(state["result"]["loser_tag"], "exhaustion")
        self.assertEqual(state["result"]["winner_tag"], "endurance")

    def test_victory_and_tie_when_draw_area_empty(self):
        state = _started()
        actor = 1
        opponent = 2
        state["deck"] = []
        state["face_up"] = [None, None, None]
        state["players"]["1"]["score"] = 3
        state["players"]["2"]["score"] = 1
        state["players"]["2"]["hand"] = []
        state["players"]["2"]["shore"] = []
        state["turn_player_id"] = actor
        from pondhop.engine import _finish_turn

        _finish_turn(state)
        self.assertTrue(state["ended"])
        self.assertEqual(state["result"]["winner_id"], 1)
        self.assertEqual(state["result"]["winner_tag"], "victory")

        state = _started()
        state["deck"] = []
        state["face_up"] = [None, None, None]
        state["players"]["1"]["score"] = 2
        state["players"]["2"]["score"] = 2
        state["players"]["2"]["hand"] = []
        state["players"]["2"]["shore"] = []
        state["turn_player_id"] = 1
        _finish_turn(state)
        self.assertEqual(state["result"]["loser_id"], 2)
        self.assertEqual(state["result"]["winner_tag"], "victory")
        self.assertEqual(state["result"]["loser_tag"], "defeat")


def _approved_user(email: str):
    user = User.objects.create_user(email=email, password="secret12345")
    user.account_status = User.AccountStatus.APPROVED
    user.save(update_fields=["account_status"])
    return user


class SessionApiTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.host = _approved_user("pondhop-host@example.com")

    def test_create_join_start(self):
        self.client.force_authenticate(self.host)
        created = self.client.post("/api/v1/pondhop/sessions/", {"display_name": "Host"}, format="json")
        self.assertEqual(created.status_code, 201, created.content)
        code = created.json()["short_code"]
        host_secret = created.json()["host_secret"]
        player_secret = created.json()["player_secret"]

        guest_client = APIClient()
        joined = guest_client.post(
            f"/api/v1/pondhop/sessions/{code}/join/",
            {"display_name": "Guest"},
            format="json",
        )
        self.assertEqual(joined.status_code, 201, joined.content)

        started = self.client.post(
            f"/api/v1/pondhop/sessions/{code}/action/",
            {"type": "start_game"},
            format="json",
            HTTP_X_PONDHOP_HOST_TOKEN=host_secret,
            HTTP_X_PONDHOP_PLAYER_TOKEN=player_secret,
        )
        self.assertEqual(started.status_code, 200, started.content)
        body = started.json()
        self.assertEqual(body["status"], "playing")
        session = PondhopSession.objects.get(short_code=code)
        self.assertIn(session.state["first_player_id"], [p.id for p in session.players.all()])

    def test_open_until_is_24_hours_after_last_update(self):
        self.client.force_authenticate(self.host)
        created = self.client.post("/api/v1/pondhop/sessions/", {"display_name": "Host"}, format="json")
        code = created.json()["short_code"]
        session = PondhopSession.objects.get(short_code=code)
        expected = session.updated_at + timedelta(hours=24)
        mine = self.client.get("/api/v1/pondhop/sessions/mine/").json()
        self.assertEqual(parse_datetime(mine["open_lobby"][0]["open_until"]), expected)
        public = APIClient().get(f"/api/v1/pondhop/sessions/{code}/").json()
        self.assertEqual(parse_datetime(public["open_until"]), expected)
        ended = self.client.post(
            f"/api/v1/pondhop/sessions/{code}/action/",
            {"type": "end_game"},
            format="json",
            HTTP_X_PONDHOP_HOST_TOKEN=created.json()["host_secret"],
        )
        self.assertIsNone(ended.json()["open_until"])

    def test_surrender_off_turn_counts_as_defeat_and_victory(self):
        guest_user = _approved_user("pondhop-surrender@example.com")
        self.client.force_authenticate(self.host)
        created = self.client.post("/api/v1/pondhop/sessions/", {"display_name": "Host"}, format="json").json()
        code = created["short_code"]
        guest_client = APIClient()
        guest_client.force_authenticate(guest_user)
        joined = guest_client.post(
            f"/api/v1/pondhop/sessions/{code}/join/", {"display_name": "Guest"}, format="json"
        ).json()
        url = f"/api/v1/pondhop/sessions/{code}/action/"
        early = guest_client.post(
            url, {"type": "surrender"}, format="json", HTTP_X_PONDHOP_PLAYER_TOKEN=joined["player_secret"]
        )
        self.assertEqual(early.status_code, 400)
        self.client.post(
            url,
            {"type": "start_game"},
            format="json",
            HTTP_X_PONDHOP_HOST_TOKEN=created["host_secret"],
            HTTP_X_PONDHOP_PLAYER_TOKEN=created["player_secret"],
        )
        session = PondhopSession.objects.get(short_code=code)
        session.state["turn_player_id"] = created["player"]["id"]
        session.state["pending"] = {"kind": "draw_fly", "player_id": created["player"]["id"]}
        session.save(update_fields=["state", "updated_at"])

        resp = guest_client.post(
            url, {"type": "surrender"}, format="json", HTTP_X_PONDHOP_PLAYER_TOKEN=joined["player_secret"]
        )
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.json()
        self.assertEqual(body["status"], "ended")
        self.assertEqual(body["ended_reason"], "victory")
        result = body["state"]["result"]
        self.assertEqual(result["winner_id"], created["player"]["id"])
        self.assertEqual(result["surrendered_player_id"], joined["player"]["id"])
        self.assertIsNone(body["state"]["pending"])
        self.assertEqual(PondhopUserStats.objects.get(user=self.host).victory_wins, 1)
        self.assertEqual(PondhopUserStats.objects.get(user=guest_user).defeat_losses, 1)

    def test_surrender_is_not_a_legal_action(self):
        state = _started()
        actor = int(state["turn_player_id"])
        self.assertFalse(any(a["type"] == "surrender" for a in legal_actions(state, actor)))
        after = surrender(state, actor)
        self.assertFalse(state["ended"])
        self.assertEqual(after["result"]["loser_id"], actor)


def _ended_state(*, winner_id: int, loser_id: int, events: list[dict] | None = None) -> dict:
    return {
        "ended": True,
        "ended_reason": "victory",
        "result": {"winner_id": winner_id, "loser_id": loser_id},
        "events": events or [],
    }


class LifetimeStatsTests(TestCase):
    def setUp(self):
        self.host = _approved_user("pondhop-stats-host@example.com")
        self.guest_user = _approved_user("pondhop-stats-guest@example.com")

    def _session_with_players(self, *, guest_user=None, code="STAT"):
        session = PondhopSession.objects.create(short_code=code, owner=self.host, status="ended")
        host_player = PondhopPlayer.objects.create(
            session=session,
            user=self.host,
            display_name="Host",
            avatar_emoji="🐸",
            seat_order=0,
        )
        guest_player = PondhopPlayer.objects.create(
            session=session,
            user=guest_user,
            display_name="Guest",
            avatar_emoji="🪰",
            seat_order=1,
        )
        return session, host_player, guest_player

    def test_completed_game_records_win_loss_and_scoring_once(self):
        session, host_player, guest_player = self._session_with_players(guest_user=self.guest_user)
        session.ended_reason = "victory"
        session.state = _ended_state(
            winner_id=host_player.id,
            loser_id=guest_player.id,
            events=[
                {"type": "score", "payload": {"player_id": host_player.id, "source": "fly"}},
                {"type": "score_frog", "payload": {"player_id": host_player.id}},
                {"type": "score_formation", "payload": {"player_id": guest_player.id, "points": 2}},
                {"type": "score_formation", "payload": {"player_id": host_player.id, "points": 1}},
                {"type": "score_formation", "payload": {"player_id": host_player.id, "points": 3}},
                {"type": "score", "payload": {"player_id": host_player.id, "source": "frog", "points": 1}},
            ],
        )
        session.save(update_fields=["ended_reason", "state", "updated_at"])

        self.assertTrue(record_completed_game(session))
        self.assertFalse(record_completed_game(session))

        host_stats = PondhopUserStats.objects.get(user=self.host)
        guest_stats = PondhopUserStats.objects.get(user=self.guest_user)
        self.assertEqual(host_stats.games_completed, 1)
        self.assertEqual(host_stats.wins, 1)
        self.assertEqual(host_stats.losses, 0)
        self.assertEqual(host_stats.flies_claimed, 1)
        self.assertEqual(host_stats.frogs_scored, 1)
        self.assertEqual(host_stats.victory_wins, 1)
        self.assertEqual(host_stats.endurance_wins, 0)
        self.assertEqual(host_stats.defeat_losses, 0)
        self.assertEqual(host_stats.exhaustion_losses, 0)
        self.assertEqual(host_stats.formations_scored, 2)
        self.assertEqual(host_stats.formations_1, 1)
        self.assertEqual(host_stats.formations_2, 0)
        self.assertEqual(host_stats.formations_3, 1)
        self.assertEqual(guest_stats.games_completed, 1)
        self.assertEqual(guest_stats.wins, 0)
        self.assertEqual(guest_stats.losses, 1)
        self.assertEqual(guest_stats.victory_wins, 0)
        self.assertEqual(guest_stats.defeat_losses, 1)
        self.assertEqual(guest_stats.exhaustion_losses, 0)
        self.assertEqual(guest_stats.formations_scored, 1)
        self.assertEqual(guest_stats.formations_1, 0)
        self.assertEqual(guest_stats.formations_2, 1)
        self.assertEqual(guest_stats.formations_3, 0)
        self.assertTrue(Profile.objects.get(user=self.host).pondhop_completed_session)

    def test_guest_seat_is_skipped_but_signed_in_player_counts(self):
        session, host_player, guest_player = self._session_with_players(code="GUES")
        session.ended_reason = "exhaustion"
        session.state = _ended_state(winner_id=host_player.id, loser_id=guest_player.id)
        session.save(update_fields=["ended_reason", "state", "updated_at"])

        record_completed_game_and_achievements(session)

        host_stats = PondhopUserStats.objects.get(user=self.host)
        self.assertEqual(host_stats.wins, 1)
        self.assertEqual(host_stats.endurance_wins, 1)
        self.assertEqual(host_stats.victory_wins, 0)
        self.assertEqual(host_stats.exhaustion_losses, 0)
        self.assertFalse(PondhopUserStats.objects.filter(user=self.guest_user).exists())
        self.assertTrue(
            UserAchievement.objects.filter(user=self.host, achievement__slug="pondhop_bog_boss").exists()
        )

    def test_exhaustion_records_endurance_win_and_exhaustion_loss(self):
        session, host_player, guest_player = self._session_with_players(
            guest_user=self.guest_user,
            code="EXHS",
        )
        session.ended_reason = "exhaustion"
        session.state = _ended_state(winner_id=guest_player.id, loser_id=host_player.id)
        session.save(update_fields=["ended_reason", "state", "updated_at"])

        self.assertTrue(record_completed_game(session))

        host_stats = PondhopUserStats.objects.get(user=self.host)
        guest_stats = PondhopUserStats.objects.get(user=self.guest_user)
        self.assertEqual(host_stats.losses, 1)
        self.assertEqual(host_stats.exhaustion_losses, 1)
        self.assertEqual(host_stats.defeat_losses, 0)
        self.assertEqual(host_stats.endurance_wins, 0)
        self.assertEqual(guest_stats.wins, 1)
        self.assertEqual(guest_stats.endurance_wins, 1)
        self.assertEqual(guest_stats.victory_wins, 0)
        self.assertEqual(guest_stats.exhaustion_losses, 0)

    def test_stale_close_does_not_count(self):
        session, host_player, guest_player = self._session_with_players(
            guest_user=self.guest_user,
            code="STAL",
        )
        session.status = "ended"
        session.ended_reason = "stale_session"
        session.state = {"ended": True, "ended_reason": "stale_session", "result": None}
        session.save(update_fields=["status", "ended_reason", "state", "updated_at"])
        self.assertFalse(record_completed_game(session))
        self.assertFalse(PondhopUserStats.objects.filter(user=self.host).exists())

    def test_host_end_does_not_count(self):
        client = APIClient()
        client.force_authenticate(self.host)
        created = client.post("/api/v1/pondhop/sessions/", {"display_name": "Host"}, format="json")
        code = created.json()["short_code"]
        guest_client = APIClient()
        guest_client.post(f"/api/v1/pondhop/sessions/{code}/join/", {"display_name": "Guest"}, format="json")
        started = client.post(
            f"/api/v1/pondhop/sessions/{code}/action/",
            {"type": "start_game"},
            format="json",
            HTTP_X_PONDHOP_HOST_TOKEN=created.json()["host_secret"],
            HTTP_X_PONDHOP_PLAYER_TOKEN=created.json()["player_secret"],
        )
        self.assertEqual(started.status_code, 200, started.content)
        ended = client.post(
            f"/api/v1/pondhop/sessions/{code}/action/",
            {"type": "end_game"},
            format="json",
            HTTP_X_PONDHOP_HOST_TOKEN=created.json()["host_secret"],
        )
        self.assertEqual(ended.status_code, 200, ended.content)
        self.assertFalse(PondhopUserStats.objects.filter(user=self.host).exists())

    def test_pondhopper_unlocks_on_fifth_completed_game(self):
        for index in range(5):
            session, host_player, guest_player = self._session_with_players(
                guest_user=self.guest_user,
                code=f"GM{chr(65 + index)}A",
            )
            session.ended_reason = "victory"
            session.state = _ended_state(winner_id=host_player.id, loser_id=guest_player.id)
            session.save(update_fields=["ended_reason", "state", "updated_at"])
            record_completed_game_and_achievements(session)
            unlocked = UserAchievement.objects.filter(
                user=self.host, achievement__slug="pondhop_pondhopper"
            ).exists()
            self.assertEqual(unlocked, index == 4)

    def test_lifetime_stats_api_requires_sign_in(self):
        client = APIClient()
        denied = client.get("/api/v1/pondhop/lifetime-stats/")
        self.assertIn(denied.status_code, (401, 403))
        client.force_authenticate(self.host)
        empty = client.get("/api/v1/pondhop/lifetime-stats/")
        self.assertEqual(empty.status_code, 200)
        self.assertEqual(empty.json()["games_completed"], 0)
        self.assertEqual(empty.json()["endurance_wins"], 0)
        self.assertEqual(empty.json()["victory_wins"], 0)
        self.assertEqual(empty.json()["exhaustion_losses"], 0)
        self.assertEqual(empty.json()["defeat_losses"], 0)
        self.assertEqual(empty.json()["formations_1"], 0)
        self.assertEqual(empty.json()["formations_2"], 0)
        self.assertEqual(empty.json()["formations_3"], 0)
        self.assertEqual(empty.json()["computer_games_completed"], 0)
        self.assertEqual(empty.json()["computer_wins"], 0)


class ComputerOpponentTests(TestCase):
    def setUp(self):
        self.host = _approved_user("pondhop-cpu-host@example.com")
        self.client = APIClient()
        self.client.force_authenticate(self.host)

    def test_choose_action_is_always_legal(self):
        state = _started(3)
        actor = int(state["turn_player_id"])
        for difficulty in ("easy", "medium", "hard"):
            action = choose_action(state, actor, difficulty, rng=random.Random(4))
            legal = legal_actions(state, actor)
            self.assertTrue(any(item["type"] == action["type"] for item in legal))
            apply_action(state, actor, action)

    def test_easy_avoids_gift_when_another_action_exists(self):
        state = _started(5)
        actor = 1
        mover = parse_card("7423-145")
        blocker = parse_card("9524-168")
        state["turn_player_id"] = actor
        state["pending"] = None
        state["ended"] = False
        state["seats"] = {"1": 0, "2": 1}
        state["players"]["1"]["hand"] = [parse_card("8521-347")]
        state["players"]["1"]["shore"] = [{"card": mover, "owner_id": 1, "stop_index": 0}]
        state["board"]["7"] = None
        state["board"]["4"] = {"kind": "frog", "frog": {"card": blocker, "owner_id": 1, "stop_index": 1}}
        self.assertTrue(advance_is_gift(state, actor, mover["id"]))
        action = choose_action(state, actor, "easy", rng=random.Random(1))
        self.assertFalse(action.get("type") == "advance" and action.get("card_id") == mover["id"])

    def test_medium_prefers_capture_over_quiet_hop(self):
        state = _started(6)
        actor = 1
        mover = parse_card("7423-145")
        prey = parse_card("9524-168")
        quiet = parse_card("8531-269")
        state["turn_player_id"] = actor
        state["pending"] = None
        state["ended"] = False
        state["seats"] = {"1": 0, "2": 1}
        state["players"]["1"]["hand"] = []
        state["players"]["1"]["shore"] = [
            {"card": mover, "owner_id": 1, "stop_index": 0},
            {"card": quiet, "owner_id": 1, "stop_index": -1},
        ]
        state["board"]["4"] = {"kind": "frog", "frog": {"card": prey, "owner_id": 2, "stop_index": 1}}
        action = choose_action(state, actor, "medium", rng=random.Random(2))
        self.assertEqual(action["type"], "advance")
        self.assertEqual(action["card_id"], mover["id"])

    def test_hard_does_not_need_the_human_hand_identity(self):
        state = _started(7)
        computer = 2
        human_ids = {card["id"] for card in state["players"]["1"]["hand"]}
        unseen = {card["id"] for card in unseen_cards(state, computer)}
        self.assertTrue(human_ids.issubset(unseen))
        state["turn_player_id"] = computer
        action = choose_action(state, computer, "hard", rng=random.Random(8))
        apply_action(state, computer, action)

    def test_broken_chooser_falls_back_to_legal_action(self):
        state = _started(8)
        actor = int(state["turn_player_id"])
        from pondhop import computer as computer_mod

        original = computer_mod._choose_medium
        computer_mod._choose_medium = lambda *args, **kwargs: {"type": "not_a_move"}
        try:
            action = choose_action(state, actor, "medium", rng=random.Random(9))
        finally:
            computer_mod._choose_medium = original
        apply_action(state, actor, action)

    def test_solo_create_join_reject_and_table_ready(self):
        created = self.client.post(
            "/api/v1/pondhop/sessions/solo/",
            {"display_name": "Host", "difficulty": "easy"},
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.content)
        body = created.json()
        self.assertTrue(body["is_solo"])
        self.assertEqual(body["computer_difficulty"], "easy")
        self.assertEqual(body["status"], "playing")
        self.assertEqual(body["players"][1]["display_name"], "Easy")
        self.assertTrue(body["players"][1]["is_computer"])
        code = body["short_code"]
        guest = APIClient()
        joined = guest.post(
            f"/api/v1/pondhop/sessions/{code}/join/",
            {"display_name": "Guest"},
            format="json",
        )
        self.assertEqual(joined.status_code, 400)
        opening = self.client.get(
            f"/api/v1/pondhop/sessions/{code}/hand/",
            HTTP_X_PONDHOP_PLAYER_TOKEN=body["player_secret"],
        )
        self.assertEqual(opening.status_code, 200, opening.content)
        opening_events = opening.json()["state"]["events"]
        self.assertEqual([event["type"] for event in opening_events], ["game_start"])
        ready = self.client.post(
            f"/api/v1/pondhop/sessions/{code}/action/",
            {"type": "table_ready"},
            format="json",
            HTTP_X_PONDHOP_PLAYER_TOKEN=body["player_secret"],
        )
        self.assertEqual(ready.status_code, 200, ready.content)
        ready_state = ready.json()["state"]
        self.assertTrue(ready_state.get("players"))
        self.assertTrue(ready_state.get("board"))
        if int(ready_state["first_player_id"]) == int(body["players"][1]["id"]):
            self.assertGreater(len(ready_state["events"]), 1)
            self.assertTrue(ready_state["your_turn"] or ready_state.get("ended"))

    def test_solo_surrender_counts_as_computer_defeat(self):
        body = self.client.post(
            "/api/v1/pondhop/sessions/solo/",
            {"display_name": "Host", "difficulty": "easy"},
            format="json",
        ).json()
        resp = self.client.post(
            f"/api/v1/pondhop/sessions/{body['short_code']}/action/",
            {"type": "surrender"},
            format="json",
            HTTP_X_PONDHOP_PLAYER_TOKEN=body["player_secret"],
        )
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["state"]["result"]["winner_id"], body["players"][1]["id"])
        stats = PondhopUserStats.objects.get(user=self.host)
        self.assertEqual(stats.computer_defeat_losses, 1)
        self.assertEqual(stats.games_completed, 0)

    def test_computer_can_finish_a_seeded_game(self):
        for difficulty in ("easy", "medium", "hard"):
            state = start_game(players=[(1, "Host", 0), (2, difficulty.title(), 1)], rng=random.Random(11))
            guard = 0
            while not state.get("ended") and guard < 200:
                guard += 1
                actor = int(state["pending"]["player_id"]) if state.get("pending") else int(state["turn_player_id"])
                if actor == 2:
                    state = play_computer_burst(state, 2, difficulty, rng=random.Random(guard))
                    continue
                legal = legal_actions(state, actor)
                self.assertTrue(legal)
                state = apply_action(state, actor, legal[0])
            self.assertTrue(state.get("ended"), difficulty)

    def test_solo_stats_stay_off_human_counters_and_achievements(self):
        session = PondhopSession.objects.create(
            short_code="SOLO",
            owner=self.host,
            status="ended",
            ended_reason="victory",
            is_solo=True,
            computer_difficulty="medium",
        )
        host_player = PondhopPlayer.objects.create(
            session=session,
            user=self.host,
            display_name="Host",
            avatar_emoji="🐸",
            seat_order=0,
        )
        computer = PondhopPlayer.objects.create(
            session=session,
            user=None,
            display_name="Medium",
            avatar_emoji="🦉",
            seat_order=1,
            is_computer=True,
        )
        session.state = _ended_state(
            winner_id=host_player.id,
            loser_id=computer.id,
            events=[{"type": "score_frog", "payload": {"player_id": host_player.id}}],
        )
        session.save(update_fields=["state", "updated_at"])
        record_completed_game_and_achievements(session)
        stats = PondhopUserStats.objects.get(user=self.host)
        self.assertEqual(stats.games_completed, 0)
        self.assertEqual(stats.wins, 0)
        self.assertEqual(stats.computer_games_completed, 1)
        self.assertEqual(stats.computer_wins, 1)
        self.assertEqual(stats.computer_victory_wins, 1)
        self.assertEqual(stats.computer_frogs_scored, 1)
        self.assertFalse(
            UserAchievement.objects.filter(user=self.host, achievement__slug="pondhop_bog_boss").exists()
        )
