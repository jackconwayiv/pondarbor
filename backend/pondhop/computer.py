"""Fair-information Pondhop computer opponent."""

from __future__ import annotations

import copy
import random
from typing import Any

from pondhop import constants
from pondhop.engine import (
    PondhopError,
    _action_matches,
    apply_action,
    draw_area_has_cards,
    find_board_frog,
    find_hand_card,
    find_shore_frog,
    formation_points,
    frog_destination_absolute,
    legal_actions,
    local_to_absolute,
    other_player_id,
    parse_card,
    player_state,
    seat_for_player,
)


def difficulty_name(difficulty: str) -> str:
    return constants.COMPUTER_DIFFICULTY_NAMES.get(
        difficulty, constants.COMPUTER_DIFFICULTY_NAMES[constants.DEFAULT_COMPUTER_DIFFICULTY]
    )


def known_card_ids(state: dict, player_id: int) -> set[str]:
    known: set[str] = set()
    for card in player_state(state, player_id).get("hand") or []:
        known.add(str(card["id"]))
    for pid in state.get("player_ids") or []:
        ps = player_state(state, int(pid))
        for frog in ps.get("shore") or []:
            known.add(str(frog["card"]["id"]))
        for item in ps.get("score_pile") or []:
            card = item.get("card") or {}
            if card.get("kind") == "frog" and card.get("id"):
                known.add(str(card["id"]))
    for cell in (state.get("board") or {}).values():
        if cell and cell.get("kind") == "frog":
            known.add(str(cell["frog"]["card"]["id"]))
    for card in state.get("face_up") or []:
        if card:
            known.add(str(card["id"]))
    return known


def unseen_cards(state: dict, player_id: int) -> list[dict[str, Any]]:
    known = known_card_ids(state, player_id)
    return [parse_card(code) for code in constants.DECK_CODES if code not in known]


def _frog_for_advance(state: dict, player_id: int, card_id: str) -> dict | None:
    frog = find_shore_frog(state, player_id, card_id)
    if frog is not None:
        return frog
    found = find_board_frog(state, card_id)
    if found is None:
        return None
    return found[1]


def advance_is_gift(state: dict, player_id: int, card_id: str) -> bool:
    frog = _frog_for_advance(state, player_id, card_id)
    if frog is None or int(frog["stop_index"]) >= 3:
        return False
    dest = frog_destination_absolute(state, frog, int(frog["stop_index"]) + 1)
    occupant = (state.get("board") or {}).get(str(dest))
    return bool(
        occupant
        and occupant.get("kind") == "frog"
        and int(occupant["frog"]["owner_id"]) == int(player_id)
    )


def _card_draw_value(state: dict, player_id: int, card: dict) -> float:
    seat = seat_for_player(state, player_id)
    dest = local_to_absolute(seat, int(card["route"][0]))
    occupant = (state.get("board") or {}).get(str(dest))
    value = 1.0
    if occupant is None:
        value += 0.4
    elif occupant.get("kind") == "fly":
        value += 0.8
    elif occupant.get("kind") == "frog":
        if int(occupant["frog"]["owner_id"]) == int(player_id):
            value -= 1.4
        else:
            value += 1.2
    value += 0.25 * formation_points(state, player_id, card)
    return value


def _own_next_hops(state: dict, player_id: int) -> set[int]:
    pads: set[int] = set()
    ps = player_state(state, player_id)
    frogs = list(ps.get("shore") or [])
    for cell in (state.get("board") or {}).values():
        if cell and cell.get("kind") == "frog" and int(cell["frog"]["owner_id"]) == int(player_id):
            frogs.append(cell["frog"])
    for frog in frogs:
        if int(frog["stop_index"]) >= 3:
            continue
        pads.add(frog_destination_absolute(state, frog, int(frog["stop_index"]) + 1))
    return pads


def _opponent_next_hops(state: dict, player_id: int) -> set[int]:
    return _own_next_hops(state, other_player_id(state, player_id))


def _hand_size(ps: dict) -> int:
    if ps.get("hand"):
        return len(ps["hand"])
    return int(ps.get("hand_count") or 0)


def _public_mobility(state: dict, player_id: int) -> int:
    ps = player_state(state, player_id)
    moves = 0
    if _hand_size(ps) and len(ps.get("shore") or []) < constants.SHORE_CAPACITY:
        moves += _hand_size(ps)
    moves += len(ps.get("shore") or [])
    for cell in (state.get("board") or {}).values():
        if not cell or cell.get("kind") != "frog":
            continue
        frog = cell["frog"]
        if int(frog["owner_id"]) != int(player_id):
            continue
        if int(frog["stop_index"]) <= 3:
            moves += 1
    return moves


def evaluate_position(state: dict, player_id: int) -> float:
    opponent_id = other_player_id(state, player_id)
    own = player_state(state, player_id)
    opp = player_state(state, opponent_id)
    score = 10.0 * (int(own.get("score") or 0) - int(opp.get("score") or 0))
    remaining_draw = draw_area_has_cards(state)
    own_moves = _public_mobility(state, player_id)
    opp_moves = _public_mobility(state, opponent_id)
    if remaining_draw:
        score += 1.4 * (own_moves - opp_moves)
    else:
        score += 0.4 * (own_moves - opp_moves)
        if int(own.get("score") or 0) == int(opp.get("score") or 0):
            score += 0.8 * (own_moves - opp_moves)

    own_hops = _own_next_hops(state, player_id)
    opp_hops = _opponent_next_hops(state, player_id)
    for pad in range(1, 10):
        cell = (state.get("board") or {}).get(str(pad))
        if not cell or cell.get("kind") != "frog":
            continue
        frog = cell["frog"]
        owner = int(frog["owner_id"])
        finished = int(frog["stop_index"]) == 3
        if owner == int(player_id):
            score += 1.6 if finished else 0.35
            if pad in own_hops:
                score -= 1.8
            if pad in opp_hops:
                score -= 1.1
        else:
            if finished:
                score -= 1.2
            if pad in own_hops:
                score += 1.5
    for card in own.get("hand") or []:
        score += 0.2 * formation_points(state, player_id, card)
    return score


def _score_after_action(state: dict, player_id: int, action: dict, rng: random.Random) -> float:
    kind = str(action.get("type") or "")
    if kind == "draw_card":
        if action.get("source") == "face_up":
            idx = int(action.get("index") or 0)
            card = (state.get("face_up") or [None])[idx]
            return 2.0 + (_card_draw_value(state, player_id, card) if card else 0.0)
        unseen = unseen_cards(state, player_id)
        if not unseen:
            return 1.5
        return 1.5 + sum(_card_draw_value(state, player_id, card) for card in unseen) / len(unseen)

    preview = copy.deepcopy(state)
    if kind == "place_fly":
        pad = int(action["pad"])
        own_hops = _own_next_hops(preview, player_id)
        opp_hops = _opponent_next_hops(preview, player_id)
        value = 1.0
        if pad in own_hops:
            value += 1.3
        if pad in opp_hops:
            value -= 1.1
        return value

    try:
        nxt = apply_action(preview, player_id, action)
    except PondhopError:
        return -999.0
    gained = int(player_state(nxt, player_id).get("score") or 0) - int(
        player_state(state, player_id).get("score") or 0
    )
    lost_to_gift = int(player_state(nxt, other_player_id(nxt, player_id)).get("score") or 0) - int(
        player_state(state, other_player_id(state, player_id)).get("score") or 0
    )
    value = 3.0 * gained - 3.2 * lost_to_gift
    if kind == "score_frog":
        value += 2.4
    elif kind == "score_formation":
        points = int(action.get("points") or 0)
        shore_room = len(player_state(state, player_id).get("shore") or []) < constants.SHORE_CAPACITY
        value += 1.1 * points
        if points <= 1 and shore_room:
            value -= 0.8
    elif kind == "play_shore":
        card = find_hand_card(state, player_id, str(action.get("card_id") or ""))
        if card:
            value += 0.5 * _card_draw_value(state, player_id, card)
    elif kind == "advance":
        value += 0.4
        if advance_is_gift(state, player_id, str(action.get("card_id") or "")):
            value -= 4.0
    if nxt.get("pending"):
        value += 0.6
    value += 0.15 * evaluate_position(nxt, player_id)
    del rng
    return value


def _pick_best(scored: list[tuple[float, dict]], rng: random.Random) -> dict:
    best = max(item[0] for item in scored)
    top = [action for score, action in scored if score >= best - 1e-9]
    return rng.choice(top)


def _choose_easy(state: dict, player_id: int, legal: list[dict], rng: random.Random) -> dict:
    if state.get("pending"):
        return rng.choice(legal)
    safe = [
        action
        for action in legal
        if not (
            action.get("type") == "advance"
            and advance_is_gift(state, player_id, str(action.get("card_id") or ""))
        )
    ]
    return rng.choice(safe or legal)


def _choose_medium(state: dict, player_id: int, legal: list[dict], rng: random.Random) -> dict:
    scored = [(_score_after_action(state, player_id, action, rng), action) for action in legal]
    return _pick_best(scored, rng)


def _determinize(state: dict, player_id: int, rng: random.Random) -> dict:
    clone = copy.deepcopy(state)
    unseen = unseen_cards(clone, player_id)
    rng.shuffle(unseen)
    opponent_id = other_player_id(clone, player_id)
    hand_count = len(player_state(clone, opponent_id).get("hand") or [])
    player_state(clone, opponent_id)["hand"] = unseen[:hand_count]
    clone["deck"] = unseen[hand_count:]
    return clone


def _finish_pending_with_medium(state: dict, player_id: int, rng: random.Random) -> dict:
    current = state
    guard = 0
    while current.get("pending") and int(current["pending"]["player_id"]) == int(player_id) and guard < 6:
        guard += 1
        legal = legal_actions(current, player_id)
        if not legal:
            break
        current = apply_action(current, player_id, _choose_medium(current, player_id, legal, rng))
    return current


def _best_public_reply(state: dict, human_id: int, rng: random.Random) -> float:
    legal = [
        action
        for action in legal_actions(state, human_id)
        if action.get("type") in {"advance", "score_frog"}
    ]
    if not legal:
        return 0.0
    best = -999.0
    for action in legal:
        try:
            nxt = apply_action(copy.deepcopy(state), human_id, action)
        except PondhopError:
            continue
        best = max(best, evaluate_position(nxt, human_id))
    del rng
    return 0.0 if best < -900 else best


def _choose_hard(state: dict, player_id: int, legal: list[dict], rng: random.Random) -> dict:
    scored: list[tuple[float, dict]] = []
    human_id = other_player_id(state, player_id)
    for action in legal:
        total = 0.0
        samples = 3
        for _ in range(samples):
            sim = _determinize(state, player_id, rng)
            try:
                nxt = apply_action(sim, player_id, action)
            except PondhopError:
                total -= 50.0
                continue
            nxt = _finish_pending_with_medium(nxt, player_id, rng)
            value = evaluate_position(nxt, player_id)
            if not nxt.get("ended") and int(nxt.get("turn_player_id") or 0) == int(human_id):
                value -= 0.35 * _best_public_reply(nxt, human_id, rng)
            if draw_area_has_cards(nxt):
                value += 0.5 * (
                    _public_mobility(nxt, player_id) - _public_mobility(nxt, human_id)
                )
            total += value
        scored.append((total / samples, action))
    return _pick_best(scored, rng)


def choose_action(
    state: dict,
    player_id: int,
    difficulty: str,
    rng: random.Random | None = None,
) -> dict:
    rng = rng or random.Random()
    legal = legal_actions(state, player_id)
    if not legal:
        raise PondhopError("The computer has no legal action.")
    try:
        if difficulty == "easy":
            chosen = _choose_easy(state, player_id, legal, rng)
        elif difficulty == "hard":
            chosen = _choose_hard(state, player_id, legal, rng)
        else:
            chosen = _choose_medium(state, player_id, legal, rng)
        if any(_action_matches(candidate, chosen) for candidate in legal):
            return chosen
    except Exception:
        pass
    return rng.choice(legal)


def computer_player_id(state: dict, players) -> int | None:
    del state
    for player in players:
        if getattr(player, "is_computer", False):
            return int(player.id)
    return None


def computer_to_act(state: dict, computer_id: int) -> bool:
    if state.get("ended"):
        return False
    pending = state.get("pending")
    if pending:
        return int(pending.get("player_id") or 0) == int(computer_id)
    return int(state.get("turn_player_id") or 0) == int(computer_id)


def play_computer_burst(
    state: dict,
    computer_id: int,
    difficulty: str,
    rng: random.Random | None = None,
) -> dict:
    rng = rng or random.Random()
    current = state
    guard = 0
    while computer_to_act(current, computer_id) and guard < 40:
        guard += 1
        action = choose_action(current, computer_id, difficulty, rng=rng)
        current = apply_action(current, computer_id, action)
    return current
