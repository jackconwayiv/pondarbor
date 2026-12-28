"""Pondhop rules engine. Pure state mutations; callers persist the result."""

from __future__ import annotations

import copy
import random
from datetime import datetime, timezone
from typing import Any

from pondhop import constants

PadMap = dict[str, Any]


class PondhopError(Exception):
    def __init__(self, message: str, status_code: int = 400):
        self.message = message
        self.status_code = status_code
        super().__init__(message)


def parse_card(code: str) -> dict[str, Any]:
    route_s, formation_s = code.split("-", 1)
    route = [int(ch) for ch in route_s]
    formation = [int(ch) for ch in formation_s]
    if len(route) != 4 or len(set(route)) != 4:
        raise ValueError(f"Invalid route on {code}")
    if route[0] not in (7, 8, 9):
        raise ValueError(f"Route must start on the near row: {code}")
    if len(formation) != 3 or len(set(formation)) != 3:
        raise ValueError(f"Invalid formation on {code}")
    if any(n < 1 or n > 9 for n in route + formation):
        raise ValueError(f"Pad out of range on {code}")
    return {"id": code, "kind": "frog", "route": route, "formation": formation}


def build_deck() -> list[dict[str, Any]]:
    return [parse_card(code) for code in constants.DECK_CODES]


def other_player_id(state: dict, player_id: int) -> int:
    ids = [int(pid) for pid in state["player_ids"]]
    if ids[0] == int(player_id):
        return ids[1]
    return ids[0]


def seat_for_player(state: dict, player_id: int) -> int:
    return int(state["seats"][str(player_id)])


def local_to_absolute(seat: int, local_pad: int) -> int:
    return int(local_pad) if int(seat) == 0 else 10 - int(local_pad)


def absolute_to_local(seat: int, absolute_pad: int) -> int:
    return int(absolute_pad) if int(seat) == 0 else 10 - int(absolute_pad)


def empty_board() -> dict[str, Any]:
    return {str(pad): None for pad in range(1, 10)}


def player_state(state: dict, player_id: int) -> dict:
    return state["players"][str(player_id)]


def draw_area_has_cards(state: dict) -> bool:
    if state.get("deck"):
        return True
    return any(slot is not None for slot in state.get("face_up") or [])


def empty_pads(state: dict) -> list[int]:
    board = state["board"]
    return [pad for pad in range(1, 10) if board[str(pad)] is None]


def _next_seq(state: dict) -> int:
    seq = int(state.get("event_seq") or 0) + 1
    state["event_seq"] = seq
    return seq


def append_event(state: dict, event_type: str, headline: str, payload: dict | None = None) -> dict:
    event = {
        "seq": _next_seq(state),
        "type": event_type,
        "headline": headline,
        "at": datetime.now(timezone.utc).isoformat(),
        "payload": payload or {},
    }
    state.setdefault("events", []).append(event)
    return event


def _player_name(state: dict, player_id: int) -> str:
    names = state.get("player_names") or {}
    return str(names.get(str(player_id)) or "A player")


def find_shore_frog(state: dict, player_id: int, card_id: str) -> dict | None:
    for frog in player_state(state, player_id)["shore"]:
        if frog["card"]["id"] == card_id:
            return frog
    return None


def find_board_frog(state: dict, card_id: str) -> tuple[int, dict] | None:
    for pad in range(1, 10):
        cell = state["board"][str(pad)]
        if cell and cell.get("kind") == "frog" and cell["frog"]["card"]["id"] == card_id:
            return pad, cell["frog"]
    return None


def find_hand_card(state: dict, player_id: int, card_id: str) -> dict | None:
    for card in player_state(state, player_id)["hand"]:
        if card["id"] == card_id:
            return card
    return None


def frog_destination_absolute(state: dict, frog: dict, next_stop: int) -> int:
    owner_seat = seat_for_player(state, int(frog["owner_id"]))
    local_pad = int(frog["card"]["route"][next_stop])
    return local_to_absolute(owner_seat, local_pad)


def formation_points(state: dict, player_id: int, card: dict) -> int:
    seat = seat_for_player(state, player_id)
    points = 0
    for local_pad in card["formation"]:
        absolute = local_to_absolute(seat, int(local_pad))
        cell = state["board"][str(absolute)]
        if cell and cell.get("kind") == "frog":
            points += 1
    return points


def _add_score(state: dict, player_id: int, *, source: str, points: int, card: dict, headline: str) -> None:
    ps = player_state(state, player_id)
    ps["score"] = int(ps["score"]) + int(points)
    ps["score_pile"].append({"source": source, "points": int(points), "card": copy.deepcopy(card)})
    append_event(
        state,
        "score",
        headline,
        {"player_id": player_id, "points": points, "source": source, "card_id": card.get("id")},
    )


def legal_actions(state: dict, player_id: int) -> list[dict[str, Any]]:
    if state.get("ended"):
        return []
    pending = state.get("pending")
    if pending:
        if int(pending["player_id"]) != int(player_id):
            return []
        if pending["kind"] == "draw_fly":
            actions: list[dict[str, Any]] = []
            for idx, card in enumerate(state["face_up"]):
                if card is not None:
                    actions.append({"type": "draw_card", "source": "face_up", "index": idx})
            if state.get("deck"):
                actions.append({"type": "draw_card", "source": "deck"})
            return actions
        if pending["kind"] == "place_fly":
            return [{"type": "place_fly", "pad": pad} for pad in empty_pads(state)]
        return []

    if int(state.get("turn_player_id") or 0) != int(player_id):
        return []

    actions = []
    ps = player_state(state, player_id)
    if ps["hand"] and len(ps["shore"]) < constants.SHORE_CAPACITY:
        for card in ps["hand"]:
            actions.append({"type": "play_shore", "card_id": card["id"]})

    for frog in ps["shore"]:
        actions.append({"type": "advance", "card_id": frog["card"]["id"]})

    for pad in range(1, 10):
        cell = state["board"][str(pad)]
        if not cell or cell.get("kind") != "frog":
            continue
        frog = cell["frog"]
        if int(frog["owner_id"]) != int(player_id):
            continue
        if int(frog["stop_index"]) < 3:
            actions.append({"type": "advance", "card_id": frog["card"]["id"]})
        elif int(frog["stop_index"]) == 3:
            actions.append({"type": "score_frog", "card_id": frog["card"]["id"]})

    for card in ps["hand"]:
        points = formation_points(state, player_id, card)
        if points >= 1:
            actions.append({"type": "score_formation", "card_id": card["id"], "points": points})
    return actions


def _refill_face_up(state: dict, index: int) -> None:
    if state["deck"]:
        state["face_up"][index] = state["deck"].pop(0)
    else:
        state["face_up"][index] = None


def _take_draw(state: dict, source: str, index: int | None) -> dict:
    if source == "deck":
        if not state["deck"]:
            raise PondhopError("The face-down deck is empty.")
        return state["deck"].pop(0)
    if source != "face_up" or index is None or index < 0 or index >= constants.FACE_UP_SLOTS:
        raise PondhopError("Choose a face-up card or the face-down deck.")
    card = state["face_up"][index]
    if card is None:
        raise PondhopError("That Draw Area slot is empty.")
    _refill_face_up(state, index)
    return card


def _finish_turn(state: dict) -> None:
    state["pending"] = None
    current = int(state["turn_player_id"])
    nxt = other_player_id(state, current)
    state["turn_player_id"] = nxt
    if not legal_actions(state, nxt):
        _end_game(state, actor_id=nxt)


def _end_game(state: dict, *, actor_id: int) -> None:
    opponent_id = other_player_id(state, actor_id)
    actor_score = int(player_state(state, actor_id)["score"])
    opponent_score = int(player_state(state, opponent_id)["score"])
    actor_name = _player_name(state, actor_id)
    opponent_name = _player_name(state, opponent_id)
    if draw_area_has_cards(state):
        winner_id = opponent_id
        loser_id = actor_id
        winner_tag = "endurance"
        loser_tag = "exhaustion"
        headline = f"{actor_name} is out of moves. {opponent_name} wins by Endurance!"
        reason = constants.ENDED_EXHAUSTION
    else:
        if actor_score > opponent_score:
            winner_id, loser_id = actor_id, opponent_id
        else:
            # Higher score wins. A tie goes to the player who still had a turn coming? 
            # Spec: the player who ran out of actions loses.
            winner_id, loser_id = opponent_id, actor_id
        winner_tag = "victory"
        loser_tag = "defeat"
        winner_name = _player_name(state, winner_id)
        headline = f"{winner_name} wins by Victory!"
        reason = constants.ENDED_VICTORY
    state["ended"] = True
    state["ended_reason"] = reason
    state["result"] = {
        "winner_id": winner_id,
        "loser_id": loser_id,
        "winner_tag": winner_tag,
        "loser_tag": loser_tag,
        "scores": {
            str(actor_id): actor_score,
            str(opponent_id): opponent_score,
        },
        "exhausted_player_id": actor_id,
    }
    append_event(state, "game_end", headline, state["result"])


def surrender(state: dict, player_id: int) -> dict:
    """Concede the game on either turn. Counts as Defeat for the player and Victory for the opponent."""
    state = copy.deepcopy(state)
    if state.get("ended"):
        raise PondhopError("This game has ended.")
    loser_id = int(player_id)
    if loser_id not in [int(pid) for pid in state.get("player_ids") or []]:
        raise PondhopError("You are not seated in this game.")
    winner_id = other_player_id(state, loser_id)
    state["pending"] = None
    state["ended"] = True
    state["ended_reason"] = constants.ENDED_VICTORY
    state["result"] = {
        "winner_id": winner_id,
        "loser_id": loser_id,
        "winner_tag": "victory",
        "loser_tag": "defeat",
        "scores": {
            str(loser_id): int(player_state(state, loser_id)["score"]),
            str(winner_id): int(player_state(state, winner_id)["score"]),
        },
        "exhausted_player_id": None,
        "surrendered_player_id": loser_id,
    }
    headline = f"{_player_name(state, loser_id)} surrenders. {_player_name(state, winner_id)} wins by Victory!"
    append_event(state, "game_end", headline, state["result"])
    return state


def start_game(
    *,
    players: list[tuple[int, str, int]],
    rng: random.Random | None = None,
) -> dict:
    """players: list of (player_id, display_name, seat_order)."""
    if len(players) != 2:
        raise PondhopError("Pondhop needs exactly two players.")
    rng = rng or random.Random()
    ordered = sorted(players, key=lambda row: (row[2], row[0]))
    first, second = ordered[0], ordered[1]
    if rng.randrange(2) == 1:
        first, second = second, first

    deck = build_deck()
    rng.shuffle(deck)
    first_hand = deck[: constants.FIRST_PLAYER_HAND]
    second_hand = deck[constants.FIRST_PLAYER_HAND : constants.FIRST_PLAYER_HAND + constants.SECOND_PLAYER_HAND]
    rest = deck[constants.FIRST_PLAYER_HAND + constants.SECOND_PLAYER_HAND :]
    face_up = rest[: constants.FACE_UP_SLOTS]
    draw_pile = rest[constants.FACE_UP_SLOTS :]

    state: dict[str, Any] = {
        "player_ids": [ordered[0][0], ordered[1][0]],
        "player_names": {str(pid): name for pid, name, _seat in ordered},
        "seats": {str(pid): int(seat) for pid, _name, seat in ordered},
        "first_player_id": first[0],
        "second_player_id": second[0],
        "turn_player_id": first[0],
        "players": {
            str(first[0]): {
                "hand": first_hand,
                "shore": [],
                "score_pile": [],
                "score": 0,
            },
            str(second[0]): {
                "hand": second_hand,
                "shore": [],
                "score_pile": [],
                "score": 0,
            },
        },
        "board": empty_board(),
        "flies": {},
        "deck": draw_pile,
        "face_up": face_up,
        "pending": None,
        "events": [],
        "event_seq": 0,
        "ended": False,
        "ended_reason": "",
        "result": None,
        "host_player_id": ordered[0][0],
    }
    for i, pad in enumerate(constants.CENTER_FLY_PADS, start=1):
        fly = {"id": f"fly-{i}", "kind": "fly"}
        state["flies"][fly["id"]] = fly
        state["board"][str(pad)] = {"kind": "fly", "fly": fly}

    append_event(
        state,
        "game_start",
        f"{first[1]} goes first!",
        {"first_player_id": first[0], "second_player_id": second[0]},
    )
    if not legal_actions(state, first[0]):
        _end_game(state, actor_id=first[0])
    return state


def apply_action(state: dict, player_id: int, action: dict) -> dict:
    state = copy.deepcopy(state)
    if state.get("ended"):
        raise PondhopError("This game has ended.")
    action_type = str(action.get("type") or "")
    legal = legal_actions(state, player_id)
    if not any(_action_matches(candidate, action) for candidate in legal):
        raise PondhopError("That action is not legal right now.")

    if action_type == "play_shore":
        _play_shore(state, player_id, str(action["card_id"]))
        _finish_turn(state)
    elif action_type == "advance":
        _advance(state, player_id, str(action["card_id"]))
        if not state.get("pending"):
            _finish_turn(state)
    elif action_type == "score_frog":
        _score_frog(state, player_id, str(action["card_id"]))
        _finish_turn(state)
    elif action_type == "score_formation":
        _score_formation(state, player_id, str(action["card_id"]))
        _finish_turn(state)
    elif action_type == "draw_card":
        _draw_card(state, player_id, str(action.get("source") or ""), action.get("index"))
    elif action_type == "place_fly":
        _place_fly(state, player_id, int(action["pad"]))
        _finish_turn(state)
    else:
        raise PondhopError("Unknown action.")
    return state


def _action_matches(candidate: dict, action: dict) -> bool:
    if candidate.get("type") != action.get("type"):
        return False
    for key in ("card_id", "source", "index", "pad"):
        if key in candidate and candidate.get(key) != action.get(key):
            # index may arrive as string from JSON
            if key == "index" and int(candidate.get(key)) == int(action.get(key) or -1):
                continue
            if key == "pad" and int(candidate.get(key)) == int(action.get(key) or -1):
                continue
            return False
    return True


def _play_shore(state: dict, player_id: int, card_id: str) -> None:
    card = find_hand_card(state, player_id, card_id)
    if card is None:
        raise PondhopError("That card is not in your hand.")
    ps = player_state(state, player_id)
    if len(ps["shore"]) >= constants.SHORE_CAPACITY:
        raise PondhopError("Your shore already has two frogs.")
    ps["hand"] = [c for c in ps["hand"] if c["id"] != card_id]
    frog = {"card": card, "owner_id": player_id, "stop_index": -1}
    ps["shore"].append(frog)
    append_event(
        state,
        "play_shore",
        f"{_player_name(state, player_id)} plays a frog to the shore.",
        {"player_id": player_id, "card_id": card_id},
    )


def _remove_frog_from_play(state: dict, frog: dict) -> None:
    owner_id = int(frog["owner_id"])
    card_id = frog["card"]["id"]
    ps = player_state(state, owner_id)
    ps["shore"] = [f for f in ps["shore"] if f["card"]["id"] != card_id]
    found = find_board_frog(state, card_id)
    if found:
        pad, _ = found
        state["board"][str(pad)] = None


def _advance(state: dict, player_id: int, card_id: str) -> None:
    frog = find_shore_frog(state, player_id, card_id)
    from_shore = frog is not None
    from_pad = None
    if frog is None:
        found = find_board_frog(state, card_id)
        if found is None or int(found[1]["owner_id"]) != int(player_id):
            raise PondhopError("That frog is not yours to advance.")
        from_pad, frog = found
    if int(frog["stop_index"]) >= 3:
        raise PondhopError("That frog has finished its Route.")

    next_stop = int(frog["stop_index"]) + 1
    dest = frog_destination_absolute(state, frog, next_stop)
    occupant = state["board"][str(dest)]
    _remove_frog_from_play(state, frog)
    frog["stop_index"] = next_stop
    name = _player_name(state, player_id)
    append_event(
        state,
        "advance",
        f"{name} hops a frog to the next stop.",
        {
            "player_id": player_id,
            "card_id": card_id,
            "from_shore": from_shore,
            "from_pad": from_pad,
            "to_pad": dest,
            "stop_index": next_stop,
        },
    )

    if occupant is None:
        state["board"][str(dest)] = {"kind": "frog", "frog": frog}
        return

    if occupant.get("kind") == "fly":
        state["board"][str(dest)] = {"kind": "frog", "frog": frog}
        fly = occupant["fly"]
        append_event(
            state,
            "land_fly",
            f"{name} lands on a fly!",
            {"player_id": player_id, "pad": dest, "fly_id": fly["id"]},
        )
        if (not draw_area_has_cards(state)) or (not empty_pads(state)):
            _add_score(
                state,
                player_id,
                source="fly",
                points=1,
                card=fly,
                headline=f"{name} claims the fly for 1 point.",
            )
            return
        state["pending"] = {
            "kind": "draw_fly",
            "player_id": player_id,
            "pad": dest,
            "fly": fly,
        }
        return

    if occupant.get("kind") == "frog":
        captured = occupant["frog"]
        state["board"][str(dest)] = {"kind": "frog", "frog": frog}
        captured_owner = int(captured["owner_id"])
        if captured_owner == int(player_id):
            scorer = other_player_id(state, player_id)
            _add_score(
                state,
                scorer,
                source="frog",
                points=1,
                card=captured["card"],
                headline=f"{name} lands on their own frog. {_player_name(state, scorer)} scores 1.",
            )
            append_event(
                state,
                "gift_frog",
                f"{_player_name(state, scorer)} takes the bumped frog.",
                {"player_id": player_id, "scorer_id": scorer, "card_id": captured["card"]["id"]},
            )
        else:
            _add_score(
                state,
                player_id,
                source="frog",
                points=1,
                card=captured["card"],
                headline=f"{name} captures a frog for 1 point.",
            )
            append_event(
                state,
                "capture",
                f"{name} captures {_player_name(state, captured_owner)}'s frog.",
                {"player_id": player_id, "card_id": captured["card"]["id"], "pad": dest},
            )
        return

    raise PondhopError("That lilypad is blocked.")


def _draw_card(state: dict, player_id: int, source: str, index: Any) -> None:
    pending = state.get("pending") or {}
    if pending.get("kind") != "draw_fly" or int(pending["player_id"]) != int(player_id):
        raise PondhopError("There is no fly draw to resolve.")
    idx = None if index is None else int(index)
    card = _take_draw(state, source, idx)
    player_state(state, player_id)["hand"].append(card)
    append_event(
        state,
        "draw",
        f"{_player_name(state, player_id)} draws a frog card.",
        {"player_id": player_id, "source": source, "index": idx, "card_id": card["id"]},
    )
    state["pending"] = {
        "kind": "place_fly",
        "player_id": player_id,
        "fly": pending["fly"],
        "from_pad": pending["pad"],
    }


def _place_fly(state: dict, player_id: int, pad: int) -> None:
    pending = state.get("pending") or {}
    if pending.get("kind") != "place_fly" or int(pending["player_id"]) != int(player_id):
        raise PondhopError("There is no fly to place.")
    if pad < 1 or pad > 9 or state["board"][str(pad)] is not None:
        raise PondhopError("Place the fly on an empty lilypad.")
    fly = pending["fly"]
    state["board"][str(pad)] = {"kind": "fly", "fly": fly}
    append_event(
        state,
        "place_fly",
        f"{_player_name(state, player_id)} sets the fly on a new lilypad.",
        {"player_id": player_id, "pad": pad, "fly_id": fly["id"]},
    )
    state["pending"] = None


def _score_frog(state: dict, player_id: int, card_id: str) -> None:
    found = find_board_frog(state, card_id)
    if found is None:
        raise PondhopError("That frog is not on the pond.")
    pad, frog = found
    if int(frog["owner_id"]) != int(player_id) or int(frog["stop_index"]) != 3:
        raise PondhopError("Only a finished frog of yours can be scored.")
    state["board"][str(pad)] = None
    _add_score(
        state,
        player_id,
        source="frog",
        points=2,
        card=frog["card"],
        headline=f"{_player_name(state, player_id)} scores a finished frog for 2.",
    )
    append_event(
        state,
        "score_frog",
        f"{_player_name(state, player_id)} lifts a finished frog from the pond.",
        {"player_id": player_id, "card_id": card_id, "pad": pad},
    )


def _score_formation(state: dict, player_id: int, card_id: str) -> None:
    card = find_hand_card(state, player_id, card_id)
    if card is None:
        raise PondhopError("That card is not in your hand.")
    points = formation_points(state, player_id, card)
    if points < 1:
        raise PondhopError("That Formation does not score any frogs.")
    ps = player_state(state, player_id)
    ps["hand"] = [c for c in ps["hand"] if c["id"] != card_id]
    _add_score(
        state,
        player_id,
        source="formation",
        points=points,
        card=card,
        headline=f"{_player_name(state, player_id)} scores a Formation for {points}.",
    )
    append_event(
        state,
        "score_formation",
        f"{_player_name(state, player_id)} discards a Formation card.",
        {"player_id": player_id, "card_id": card_id, "points": points},
    )


def _redact_events_for_viewer(events: list, player_id: int) -> list:
    """Hide an opponent's face-down draw identity from this seat."""
    redacted = []
    for event in events or []:
        item = copy.deepcopy(event)
        payload = dict(item.get("payload") or {})
        if (
            item.get("type") == "draw"
            and str(payload.get("source") or "") == "deck"
            and int(payload.get("player_id") or 0) != int(player_id)
        ):
            payload.pop("card_id", None)
        item["payload"] = payload
        redacted.append(item)
    return redacted


def public_hand_view(state: dict, player_id: int) -> dict:
    """Seat-private view: own hand, opponent hand count, legal actions."""
    view = copy.deepcopy(state)
    view["events"] = _redact_events_for_viewer(view.get("events") or [], player_id)
    you = player_state(view, player_id)
    opponent_id = other_player_id(view, player_id)
    opponent = player_state(view, opponent_id)
    view["you"] = {
        "player_id": player_id,
        "seat": seat_for_player(view, player_id),
        "hand": you["hand"],
        "shore": you["shore"],
        "score": you["score"],
        "score_pile": you["score_pile"],
    }
    view["opponent"] = {
        "player_id": opponent_id,
        "seat": seat_for_player(view, opponent_id),
        "hand_count": len(opponent["hand"]),
        "shore": opponent["shore"],
        "score": opponent["score"],
        "score_pile": opponent["score_pile"],
    }
    view["legal_actions"] = legal_actions(state, player_id)
    view["your_turn"] = int(state.get("turn_player_id") or 0) == int(player_id) or (
        bool(state.get("pending")) and int(state["pending"]["player_id"]) == int(player_id)
    )
    # Hide raw private hands from the shared blob.
    for pid, ps in view["players"].items():
        if int(pid) != int(player_id):
            ps["hand"] = []
            ps["hand_count"] = len(player_state(state, int(pid))["hand"])
        else:
            ps["hand_count"] = len(ps["hand"])
    view["deck_count"] = len(state.get("deck") or [])
    view.pop("deck", None)
    return view
