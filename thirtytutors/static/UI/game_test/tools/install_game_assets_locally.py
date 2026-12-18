"""Installs the release zips into the app's data folder the way the app itself does after a download.

Run it without arguments (VS Code Run button) after tools/build_release_zips.py and tools/build_credits.py:

  house_assets.zip  -> <data folder>/assets/game/
  animations.zip    -> <data folder>/assets/game/animations/ (the folder is emptied first, so nothing of an earlier
                       set of clips stays behind)
  and the version marker the app checks, so it treats the game assets as installed.

Because it unpacks the real zips, it also shows whether they have the right layout. Set INSTALL_AVATARS to True
to also unpack avatars.zip over the avatars in <data folder>/assets/avatar/ (same file names, so they are replaced).
"""

import os
import re
import shutil
import sys
import zipfile
from pathlib import Path

GAME_DIR = Path(__file__).resolve().parents[1]
REPO_DIR = GAME_DIR.parents[3]
RELEASE_DIR = GAME_DIR / "release_assets"
CONSTANTS_FILE = REPO_DIR / "thirtytutors" / "constants.py"

INSTALL_AVATARS = True


def data_dir():
    """The app's data folder: the same place thirtytutors/constants.py puts DATA_DIR."""
    try:
        from platformdirs import user_data_dir

        return Path(user_data_dir("ThirtyTutors", appauthor=False))
    except ImportError:
        pass
    if sys.platform == "win32":
        return Path(os.environ["LOCALAPPDATA"]) / "ThirtyTutors"
    return Path.home() / ".local" / "share" / "ThirtyTutors"


def constant(name):
    """The string value of a module-level constant of thirtytutors/constants.py."""
    found = re.search(rf'^{name}\s*=\s*"([^"]*)"', CONSTANTS_FILE.read_text(encoding="utf-8"), re.MULTILINE)
    if found is None:
        raise RuntimeError(f"{name} not found in {CONSTANTS_FILE}")
    return found.group(1)


def unpack(zip_name, destination):
    zip_path = RELEASE_DIR / zip_name
    if not zip_path.is_file():
        raise RuntimeError(f"{zip_path} does not exist; build it first")
    destination.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zip_path) as archive:
        bad = archive.testzip()
        if bad is not None:
            raise RuntimeError(f"{zip_name}: damaged entry {bad}")
        archive.extractall(destination)
        count = len(archive.namelist())
    print(f"{zip_name}: {count} files -> {destination}")


def main():
    assets = data_dir() / "assets"
    game = assets / "game"
    unpack("house_assets.zip", game)
    shutil.rmtree(game / "animations", ignore_errors=True)
    unpack("animations.zip", game / "animations")
    if INSTALL_AVATARS:
        unpack("avatars.zip", assets / "avatar")

    if not (game / "Home_House.glb").is_file():
        raise RuntimeError("Home_House.glb is not at the root of house_assets.zip")
    if not (game / "animations" / "clips.json").is_file():
        raise RuntimeError("clips.json is not at the root of animations.zip")

    marker = game / ".game_assets_version"
    marker.write_text(constant("GAME_ASSETS_VERSION"), encoding="utf-8")
    print(f"Marker written: {marker}")


if __name__ == "__main__":
    main()
