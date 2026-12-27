import re

DISPLAY_NAME_RE = re.compile(r"^[A-Za-z0-9 ]{1,12}$")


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
    cleaned = re.sub(r"[^A-Za-z0-9 ]", "", raw or "")
    cleaned = re.sub(r"\s+", " ", cleaned).strip()[:12].strip()
    return cleaned or "Host"
