"""Tile dealing and prompt drawing.

Tiles in session state are keyed by word id. That id is unique within one player's holdings
because a player holds at most one copy of each glue word and non-glue words are held by at
most one player in the whole session.
"""

from __future__ import annotations

import random
from collections import Counter

from django.db.models import F

from blinktwice import constants
from blinktwice.models import (
    BlinkTwicePrompt,
    BlinkTwicePromptSession,
    BlinkTwiceSession,
    BlinkTwiceWord,
    ReviewStatus,
)

GLUE = BlinkTwiceWord.Category.GLUE
HOLDING_ZONES = ("pool", "board", "trash")
CATEGORY_ORDER_SET = frozenset(constants.CATEGORY_ORDER)


def category_quotas(tiles_per_round: int) -> dict[str, int]:
    """Base quota N // 4 per category; N % 4 extras go round-robin in CATEGORY_ORDER."""
    n = max(0, int(tiles_per_round))
    base, extra = divmod(n, len(constants.CATEGORY_ORDER))
    return {
        cat: base + (1 if i < extra else 0)
        for i, cat in enumerate(constants.CATEGORY_ORDER)
    }


def empty_player_state() -> dict:
    return {
        "pool": [],
        "board": [],
        "trash": [],
        "submitted": False,
        "passed_reading": False,
        "ranking": None,
    }


def player_state(state: dict, player_id: int) -> dict:
    players = state.setdefault("players", {})
    key = str(player_id)
    ps = players.get(key)
    if not isinstance(ps, dict):
        ps = empty_player_state()
        players[key] = ps
    for k, v in empty_player_state().items():
        ps.setdefault(k, v if not isinstance(v, list) else [])
    return ps


def player_held_tiles(ps: dict) -> list[dict]:
    out: list[dict] = []
    for zone in HOLDING_ZONES:
        out.extend(ps.get(zone) or [])
    return out


def player_held_word_ids(ps: dict) -> set[int]:
    return {int(t["id"]) for t in player_held_tiles(ps)}


def held_unique_word_ids(state: dict) -> set[int]:
    """Non-glue word ids held by any player (pool, board, or trash)."""
    held: set[int] = set()
    for ps in (state.get("players") or {}).values():
        if not isinstance(ps, dict):
            continue
        for t in player_held_tiles(ps):
            if t.get("category") != GLUE:
                held.add(int(t["id"]))
    return held


def _dealable_words_by_category() -> dict[str, list[dict]]:
    rows = BlinkTwiceWord.objects.filter(
        is_active=True,
        review_status=ReviewStatus.APPROVED,
        deleted_at__isnull=True,
    ).values("id", "text", "category", "times_dealt")
    out: dict[str, list[dict]] = {cat: [] for cat in constants.CATEGORY_ORDER}
    for row in rows:
        out.setdefault(row["category"], []).append(dict(row))
    return out


def _pick_least_dealt(candidates: list[dict], dealt_now: Counter) -> dict | None:
    if not candidates:
        return None
    tier = min(int(c["times_dealt"]) + dealt_now[c["id"]] for c in candidates)
    pool = [c for c in candidates if int(c["times_dealt"]) + dealt_now[c["id"]] == tier]
    return random.choice(pool)


def refill_players(state: dict, player_ids: list[int], tiles_per_round: int) -> dict[int, int]:
    """
    Top up each player's holdings to the category quotas for `tiles_per_round`.

    Deals round-robin across players within each category so early seats are not richer.
    Picks uniformly at random among the least-dealt tier. A dry category leaves a shortfall.
    Returns {word_id: copies_dealt} and persists `times_dealt` increments.
    """
    quotas = category_quotas(tiles_per_round)
    bank = _dealable_words_by_category()
    held_unique = held_unique_word_ids(state)
    dealt_now: Counter = Counter()

    for category in constants.CATEGORY_ORDER:
        words = bank.get(category) or []
        shortfall: dict[int, int] = {}
        for pid in player_ids:
            ps = player_state(state, pid)
            have = sum(1 for t in player_held_tiles(ps) if t.get("category") == category)
            shortfall[pid] = max(0, quotas[category] - have)

        while any(n > 0 for n in shortfall.values()):
            for pid in player_ids:
                if shortfall[pid] <= 0:
                    continue
                ps = player_state(state, pid)
                if category == GLUE:
                    mine = player_held_word_ids(ps)
                    candidates = [w for w in words if w["id"] not in mine]
                else:
                    candidates = [w for w in words if w["id"] not in held_unique]
                choice = _pick_least_dealt(candidates, dealt_now)
                if choice is None:
                    shortfall[pid] = 0
                    continue
                ps["pool"].append(
                    {"id": choice["id"], "text": choice["text"], "category": category}
                )
                dealt_now[choice["id"]] += 1
                if category != GLUE:
                    held_unique.add(choice["id"])
                shortfall[pid] -= 1

    increments_by_count: dict[int, list[int]] = {}
    for word_id, n in dealt_now.items():
        increments_by_count.setdefault(n, []).append(word_id)
    for n, ids in increments_by_count.items():
        BlinkTwiceWord.objects.filter(id__in=ids).update(times_dealt=F("times_dealt") + n)
    return dict(dealt_now)


def draw_prompt(session: BlinkTwiceSession) -> BlinkTwicePrompt | None:
    """Least-used unused-in-session prompt (random within tier); marks it used."""
    used_ids = session.prompt_usages.values_list("prompt_id", flat=True)
    pool = BlinkTwicePrompt.objects.filter(
        is_active=True,
        review_status=ReviewStatus.APPROVED,
        deleted_at__isnull=True,
    ).exclude(id__in=used_ids)
    min_used = pool.order_by("times_used").values_list("times_used", flat=True).first()
    if min_used is None:
        return None
    prompt = pool.filter(times_used=min_used).order_by("?").first()
    if prompt is None:
        return None
    BlinkTwicePromptSession.objects.create(prompt=prompt, session=session)
    BlinkTwicePrompt.objects.filter(id=prompt.id).update(times_used=F("times_used") + 1)
    return prompt


def has_drawable_prompt(session: BlinkTwiceSession) -> bool:
    used_ids = session.prompt_usages.values_list("prompt_id", flat=True)
    return (
        BlinkTwicePrompt.objects.filter(
            is_active=True,
            review_status=ReviewStatus.APPROVED,
            deleted_at__isnull=True,
        )
        .exclude(id__in=used_ids)
        .exists()
    )
