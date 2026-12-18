"""The game world's settings: one JSON file for this computer, DATA_DIR/game_world/settings.json.

Holds the player's key bindings ("controls") and the graphics settings ("graphics"). The file is replaced
atomically on every write; a part that is not sent keeps its stored value.
"""

import json
import os

from .constants import DATA_DIR

SETTINGS_PATH = DATA_DIR / "game_world" / "settings.json"
_PARTS = ("controls", "graphics")


def load_settings() -> dict:
    """The stored settings, or an empty dict when there is no readable file."""
    try:
        data = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def update_settings(changes: dict) -> dict:
    """Stores the parts of `changes` that are known settings parts (each a dict); returns all settings."""
    settings = load_settings()
    for part in _PARTS:
        if isinstance(changes.get(part), dict):
            settings[part] = changes[part]
    SETTINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
    temp_path = SETTINGS_PATH.with_suffix(".json.tmp")
    temp_path.write_text(json.dumps(settings, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(temp_path, SETTINGS_PATH)
    return settings
