MAX_PLAYERS = 8
MIN_PLAYERS = 3
# Two-player practice mode: no ranking/scores/achievements/lifetime; still unlocks propose.
MIN_EXHIBITION_PLAYERS = 2
MAX_EXHIBITION_PLAYERS = 2

DEFAULT_ROUND_COUNT = 5
DEFAULT_TILES_PER_ROUND = 30

# Points awarded for 1st / 2nd / 3rd place in each round's ranking.
ROUND_POINTS = [3, 2, 1]

# Shared pause on the round results before the next round (or the final standings).
# Keep in sync with frontend RESULTS_PAUSE_MS in blinktwiceScoreReveal.ts.
RESULTS_PAUSE_MS = 5000

TILES_MIN = 8
TILES_MAX = 40
ROUNDS_MIN = 1
ROUNDS_MAX = 15

# Deal order for category quotas; extra slots (tiles_per_round % 4) go round-robin in this order.
CATEGORY_ORDER = ["glue", "verb", "noun", "adjective"]

# Lobby sessions older than this are auto-closed when a user visits the entry page.
STALE_OPEN_LOBBY_AGE_HOURS = 24

# Board tile placement bounds (normalized 0..1 coordinates, rotation in degrees).
BOARD_COORD_MIN = 0.0
BOARD_COORD_MAX = 1.0
TILE_ROTATION_MAX_DEGREES = 45.0

WORD_TEXT_MAX = 64
PROMPT_TEXT_MAX = 500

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
