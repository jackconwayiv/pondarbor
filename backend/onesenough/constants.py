MAX_PLAYERS = 8
# Absolute minimum to start (2-player is exhibition mode).
MIN_PLAYERS = 2
# Standard cooperative games require at least this many seats.
STANDARD_MIN_PLAYERS = 3

# Players -> total rounds. Fixed when the host starts the game.
# 2-player = exhibition (4 guesses each); comparing is skipped.
ROUNDS_BY_PLAYERS: dict[int, int] = {2: 8, 3: 12, 4: 12, 5: 15, 6: 12, 7: 14, 8: 16}
# Players -> how many times each seat is the guesser (rounds / players).
GUESSES_BY_PLAYERS: dict[int, int] = {n: rounds // n for n, rounds in ROUNDS_BY_PLAYERS.items()}

# Clue counts: exhibition (1 giver) = 3; 3-player (2 givers) = 2 each; otherwise 1.
CLUES_PER_GIVER_EXHIBITION = 3
CLUES_PER_GIVER_THREE_PLAYER = 2
CLUES_PER_GIVER_DEFAULT = 1

# Guess votes lock as soon as either option reaches this many votes.
# Exhibition has a single clue giver, so one Yes/No is enough.
VOTE_LOCK_THRESHOLD = 2
VOTE_LOCK_THRESHOLD_EXHIBITION = 1

# Team points per round outcome.
OUTCOME_SUCCESS = "success"
OUTCOME_FAIL = "fail"
OUTCOME_SKIP = "skip"
OUTCOME_ALL_CANCELLED = "all_cancelled"
OUTCOME_POINTS: dict[str, int] = {
    OUTCOME_SUCCESS: 1,
    OUTCOME_FAIL: -1,
    OUTCOME_SKIP: 0,
    OUTCOME_ALL_CANCELLED: 0,
}

# Lobby sessions older than this are auto-closed when a user visits the entry page.
STALE_OPEN_LOBBY_AGE_HOURS = 24

SECRET_WORD_TEXT_MAX = 64
MARQUEE_TEXT_MAX = 200
CLUE_TEXT_MAX = 40
SUGGEST_AXIS_LABEL_MAX = 40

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


def round_count_for_players(player_count: int) -> int | None:
    """Total rounds for a table of this size; None when the size is unsupported."""
    return ROUNDS_BY_PLAYERS.get(int(player_count))


def guesses_per_player(player_count: int) -> int | None:
    return GUESSES_BY_PLAYERS.get(int(player_count))


def clues_per_giver(player_count: int) -> int:
    n = int(player_count)
    if n == 2:
        return CLUES_PER_GIVER_EXHIBITION
    if n == 3:
        return CLUES_PER_GIVER_THREE_PLAYER
    return CLUES_PER_GIVER_DEFAULT


def is_exhibition_table(player_count: int) -> bool:
    return int(player_count) == 2


def min_active_for_session(*, exhibition: bool) -> int:
    return MIN_PLAYERS if exhibition else STANDARD_MIN_PLAYERS


def vote_lock_threshold(*, exhibition: bool) -> int:
    return VOTE_LOCK_THRESHOLD_EXHIBITION if exhibition else VOTE_LOCK_THRESHOLD
