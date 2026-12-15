import re

DISPLAY_NAME_RE = re.compile(r"^[A-Za-z0-9 ]{1,12}$")

_CONTROL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")
_WHITESPACE_RE = re.compile(r"\s")


def validate_display_name(value: str) -> str:
    s = value.strip()
    if not s:
        raise ValueError("Display name is required.")
    if not DISPLAY_NAME_RE.fullmatch(s):
        raise ValueError(
            "Display name must be 1–12 characters: letters, digits, and spaces only."
        )
    return s


def display_name_from_profile(raw: str) -> str:
    """Best-effort seat name for the room creator when they did not type one."""
    cleaned = re.sub(r"[^A-Za-z0-9 ]", "", raw or "")
    cleaned = re.sub(r"\s+", " ", cleaned).strip()[:12].strip()
    return cleaned or "Host"


def validate_text_field(name: str, value: str, *, max_length: int) -> str:
    """Collapse whitespace, then require non-empty text without control characters."""
    s = re.sub(r"\s+", " ", value or "").strip()
    if not s:
        raise ValueError(f"{name} is required.")
    if len(s) > max_length:
        raise ValueError(f"{name} must be at most {max_length} characters.")
    if _CONTROL_CHAR_RE.search(s):
        raise ValueError(f"{name} contains unsupported characters.")
    return s


def validate_single_word(name: str, value: str, *, max_length: int) -> str:
    """Like `validate_text_field` but the result must be one whitespace-free token."""
    s = validate_text_field(name, value, max_length=max_length)
    if _WHITESPACE_RE.search(s):
        raise ValueError(f"{name} must be a single word.")
    return s


def validate_clue(value: str, *, secret_word: str, max_length: int) -> str:
    """A clue is one token (word, digit, acronym, sound, symbol). Other rules are honor-system."""
    raw = (value or "").strip()
    if not raw:
        raise ValueError("Enter a clue.")
    if _WHITESPACE_RE.search(raw):
        raise ValueError("A clue must be a single word with no spaces.")
    if len(raw) > max_length:
        raise ValueError(f"A clue must be at most {max_length} characters.")
    if _CONTROL_CHAR_RE.search(raw):
        raise ValueError("That clue contains unsupported characters.")
    if raw.casefold() == (secret_word or "").strip().casefold():
        raise ValueError("A clue cannot be the secret word itself.")
    return raw
