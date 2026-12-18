"""The app's own settings for this computer: one JSON file, DATA_DIR/app_settings.json.

Holds the interface language ("ui_language", a code from static/UI/locales/languages.json). The setting belongs to the
computer, not to a profile, because the profile picker and the landing page come before any profile is chosen. The file
is replaced atomically on every write; a key that is not sent keeps its stored value.
"""

import json
import os

from .constants import DATA_DIR

SETTINGS_PATH = DATA_DIR / "app_settings.json"
_KEYS = ("ui_language",)


def load_settings() -> dict:
    """The stored settings, or an empty dict when there is no readable file."""
    try:
        data = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def update_settings(changes: dict) -> dict:
    """Stores the known keys of `changes`; returns all settings."""
    settings = load_settings()
    for key in _KEYS:
        if key in changes:
            settings[key] = changes[key]
    SETTINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
    temp_path = SETTINGS_PATH.with_suffix(".json.tmp")
    temp_path.write_text(json.dumps(settings, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(temp_path, SETTINGS_PATH)
    return settings
