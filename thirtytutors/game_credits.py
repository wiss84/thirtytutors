"""The credits of the game world's assets.

credits.json is built together with the asset bundle (the house and its license files) and travels with it: the
copy in the downloaded assets (ASSETS_DIR/game/credits.json) is used first, and the copy in a source checkout's
build folder (static/UI/game_test/release_assets/house/credits.json) when the assets are not downloaded.
"""

import json
from pathlib import Path

from .constants import ASSETS_DIR

_CREDITS_FILES = (
    ASSETS_DIR / "game" / "credits.json",
    Path(__file__).parent / "static" / "UI" / "game_test" / "release_assets" / "house" / "credits.json",
)


def load_credits() -> dict | None:
    """The credits (notice and sections of entries), or None when no readable credits file exists."""
    for path in _CREDITS_FILES:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if isinstance(data, dict):
            return data
    return None
