MAX_PLAYERS = 8
# Absolute minimum to start (2 seats is always head-to-head).
MIN_PLAYERS = 2
# Collaborative and competitive tables require at least this many seats.
STANDARD_MIN_PLAYERS = 3

MODE_COLLABORATIVE = "collaborative"
MODE_COMPETITIVE = "competitive"
MODE_HEAD_TO_HEAD = "head_to_head"
# Modes the host can pick for a 3+ seat table.
STANDARD_MODES = (MODE_COLLABORATIVE, MODE_COMPETITIVE)
DEFAULT_MODE = MODE_COLLABORATIVE

# Each seat is the Subject this many times (host-selected for 3+ seats).
ROUNDS_PER_PLAYER_CHOICES = (1, 2, 3)
DEFAULT_ROUNDS_PER_PLAYER = 2
# Head-to-head: 3 subject turns each.
HEAD_TO_HEAD_ROUNDS_PER_PLAYER = 3
HEAD_TO_HEAD_ROUND_COUNT = 6

CARDS_PER_ROUND = 5

# Points for each card placed in the Subject's exact position. Correct sequential runs
# add their length. No mode assigns negative points.
MATCH_POINTS = 1
# A perfect guess: every card exact, plus one run spanning every card.
MAX_ROUND_POINTS = CARDS_PER_ROUND * MATCH_POINTS + CARDS_PER_ROUND

# Lobby sessions older than this are auto-closed when a user visits the entry page.
STALE_OPEN_LOBBY_AGE_HOURS = 24

TOPIC_TEXT_MAX = 80

AVATAR_EMOJIS = [
    "🦊",
    "🐻",
    "🐼",
    "🐸",
    "🦉",
    "🐧",
    "🐙",
    "🦁",
    "🐯",
    "🐢",
    "🐠",
    "🦈",
    "🦦",
    "🐹",
    "🦀",
    "🐝",
    "🦆",
    "🦩",
    "🦜",
    "🐷",
    "🐺",
    "🐮",
]


def is_head_to_head_table(player_count: int) -> bool:
    return int(player_count) == 2


def mode_for_table(player_count: int, requested_mode: str | None) -> str:
    """2 seats are always head-to-head; otherwise the host's pick (default collaborative)."""
    if is_head_to_head_table(player_count):
        return MODE_HEAD_TO_HEAD
    return requested_mode if requested_mode in STANDARD_MODES else DEFAULT_MODE


def rounds_per_player_for_table(player_count: int, requested: int | None) -> int:
    if is_head_to_head_table(player_count):
        return HEAD_TO_HEAD_ROUNDS_PER_PLAYER
    value = int(requested or DEFAULT_ROUNDS_PER_PLAYER)
    return value if value in ROUNDS_PER_PLAYER_CHOICES else DEFAULT_ROUNDS_PER_PLAYER


def round_count_for_table(player_count: int, rounds_per_player: int | None) -> int | None:
    """Total rounds for a table of this size; None when the size is unsupported."""
    n = int(player_count)
    if n < MIN_PLAYERS or n > MAX_PLAYERS:
        return None
    if is_head_to_head_table(n):
        return HEAD_TO_HEAD_ROUND_COUNT
    return n * rounds_per_player_for_table(n, rounds_per_player)


def min_active_for_mode(mode: str) -> int:
    return MIN_PLAYERS if mode == MODE_HEAD_TO_HEAD else STANDARD_MIN_PLAYERS
