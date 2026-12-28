MIN_PLAYERS = 2
MAX_PLAYERS = 2
SHORE_CAPACITY = 2
FIRST_PLAYER_HAND = 2
SECOND_PLAYER_HAND = 3
FACE_UP_SLOTS = 3
STALE_SESSION_AGE_HOURS = 24
ACTION_ANIMATION_MS = 5000
HEADLINE_MS = 5000

ENDED_HOST = "host_ended"
ENDED_STALE = "stale_session"
ENDED_EXHAUSTION = "exhaustion"
ENDED_VICTORY = "victory"

AVATAR_EMOJIS = ["🐸", "🪰", "🪷", "🐢", "🦆", "🐟", "🦀", "🦉"]

# Route before hyphen (4 stops), Formation after (3 checkmarks). Pads 1-9, top-left to bottom-right.
DECK_CODES = (
    "7423-145",
    "9524-168",
    "8521-347",
    "9571-348",
    "8621-357",
    "8962-147",
    "9413-678",
    "8612-459",
    "7654-389",
    "7516-239",
    "8531-269",
    "7931-248",
    "9436-257",
    "7563-189",
    "8759-246",
    "8426-135",
    "7432-569",
    "9834-127",
)

CENTER_FLY_PADS = (4, 5, 6)

COMPUTER_DIFFICULTIES = ("easy", "medium", "hard")
COMPUTER_DIFFICULTY_NAMES = {
    "easy": "Easy",
    "medium": "Medium",
    "hard": "Hard",
}
DEFAULT_COMPUTER_DIFFICULTY = "medium"
