import re

DISPLAY_NAME_RE = re.compile(r"^[A-Za-z0-9 ]{1,12}$")

_CONTROL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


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


def validate_journal_body(value: str, *, max_length: int) -> str:
    s = (value or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if len(s) > max_length:
        raise ValueError(f"Journal entry must be at most {max_length} characters.")
    if _CONTROL_CHAR_RE.search(s):
        raise ValueError("Journal entry contains unsupported characters.")
    return s
