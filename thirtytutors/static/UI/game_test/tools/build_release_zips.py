"""Builds the zips of the asset releases that are uploaded to GitHub.

Run it without arguments (VS Code Run button). It writes four files into release_assets/:

  avatars.zip     every *_th.glb of release_assets/avatar/ at the zip's root, plus LICENSE.txt (the app's license
                  with a line saying the models are the author's own).
  voices.zip      every .wav of the app's data folder (assets/voices), at the zip's root.
  photos.zip      every .webp of the app's data folder (assets/photos), at the zip's root.
                  These three go into the avatars release (assets-vN).
  animations.zip  the packed clips file release_assets/animations/clips.json (built by tools/pack_clips.html from the
                  clips of Game_FBX_Animations/), plus a short notice about where the clips come from. Upload it to
                  the game release (game-vN) together with house_assets.zip, which tools/build_credits.py builds.

The app extracts each zip flat into its own folder, so nothing is nested inside an extra top-level folder.
"""

import json
import os
import sys
import zipfile
from pathlib import Path

GAME_DIR = Path(__file__).resolve().parents[1]
REPO_DIR = GAME_DIR.parents[3]
RELEASE_DIR = GAME_DIR / "release_assets"
AVATAR_DIR = RELEASE_DIR / "avatar"
ANIMATION_PACK = RELEASE_DIR / "animations" / "clips.json"
APP_LICENSE = REPO_DIR / "LICENSE"

AVATARS_ZIP = RELEASE_DIR / "avatars.zip"
VOICES_ZIP = RELEASE_DIR / "voices.zip"
PHOTOS_ZIP = RELEASE_DIR / "photos.zip"
ANIMATIONS_ZIP = RELEASE_DIR / "animations.zip"

EXPECTED_AVATARS = 30
EXPECTED_VOICES = 30
EXPECTED_PHOTOS = 30
EXPECTED_CLIPS = 23

AVATAR_LICENSE_INTRO = (
    "These avatar models were created by Wissam Metawee with VRoid Studio and are distributed with "
    "ThirtyTutors under the license below.\n\n"
)

ANIMATION_NOTICE = (
    "The animation clips in clips.json come from Mixamo (https://www.mixamo.com).\n"
    "They are used by the ThirtyTutors game world and are not licensed separately by this project.\n"
)


def write_zip(zip_path, entries):
    """Writes (archive name, source path or text) pairs into a new zip, replacing an existing one."""
    zip_path.parent.mkdir(parents=True, exist_ok=True)
    if zip_path.exists():
        zip_path.unlink()
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, source in entries:
            if isinstance(source, Path):
                archive.write(source, name)
            else:
                archive.writestr(name, source)


def check_zip(zip_path):
    """Number of files and total size; raises when the zip is damaged or has a top-level folder around everything."""
    with zipfile.ZipFile(zip_path) as archive:
        bad = archive.testzip()
        if bad is not None:
            raise RuntimeError(f"{zip_path.name}: damaged entry {bad}")
        names = archive.namelist()
    top_level = {name.split("/")[0] for name in names}
    if len(top_level) == 1 and all("/" in name for name in names):
        raise RuntimeError(f"{zip_path.name}: everything sits inside the folder '{next(iter(top_level))}'")
    return len(names), zip_path.stat().st_size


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


def build_folder_zip(folder, pattern, zip_path, expected):
    """Zips the files of a folder that match the pattern at the zip's root; a file of any other kind stops it."""
    if not folder.is_dir():
        raise RuntimeError(f"{folder} does not exist")
    files = sorted(path for path in folder.iterdir() if path.is_file())
    others = [path.name for path in files if not path.match(pattern)]
    if others:
        raise RuntimeError(f"{folder} holds files that are not {pattern}: {others}")
    if not files:
        raise RuntimeError(f"No {pattern} files in {folder}")
    if len(files) != expected:
        print(f"WARNING: {len(files)} files in {folder.name}, {expected} expected")
    write_zip(zip_path, [(path.name, path) for path in files])
    return check_zip(zip_path)


def build_avatars():
    avatars = sorted(AVATAR_DIR.glob("*_th.glb"))
    if not avatars:
        raise RuntimeError(f"No *_th.glb files in {AVATAR_DIR}")
    if not APP_LICENSE.is_file():
        raise RuntimeError(f"The app license was not found: {APP_LICENSE}")
    if len(avatars) != EXPECTED_AVATARS:
        print(f"WARNING: {len(avatars)} avatars found, {EXPECTED_AVATARS} expected")
    license_text = AVATAR_LICENSE_INTRO + APP_LICENSE.read_text(encoding="utf-8")
    entries = [(path.name, path) for path in avatars] + [("LICENSE.txt", license_text)]
    write_zip(AVATARS_ZIP, entries)
    return check_zip(AVATARS_ZIP)


def build_animations():
    if not ANIMATION_PACK.is_file():
        raise RuntimeError(f"{ANIMATION_PACK} does not exist; pack the clips with tools/pack_clips.html first")
    pack = json.loads(ANIMATION_PACK.read_text(encoding="utf-8"))
    clips = pack.get("clips") if isinstance(pack, dict) else None
    if not clips:
        raise RuntimeError(f"{ANIMATION_PACK} holds no clips")
    if len(clips) != EXPECTED_CLIPS:
        print(f"WARNING: {len(clips)} clips in the pack, {EXPECTED_CLIPS} expected")
    write_zip(ANIMATIONS_ZIP, [("clips.json", ANIMATION_PACK), ("NOTICE.txt", ANIMATION_NOTICE)])
    return check_zip(ANIMATIONS_ZIP)


def main():
    voices_dir = data_dir() / "assets" / "voices"
    photos_dir = data_dir() / "assets" / "photos"
    builds = (
        ("avatars.zip", build_avatars),
        ("voices.zip", lambda: build_folder_zip(voices_dir, "*.wav", VOICES_ZIP, EXPECTED_VOICES)),
        ("photos.zip", lambda: build_folder_zip(photos_dir, "*.webp", PHOTOS_ZIP, EXPECTED_PHOTOS)),
        ("animations.zip", build_animations),
    )
    for label, build in builds:
        count, size = build()
        print(f"{label}: {count} files, {size / 1024 / 1024:.1f} MB")
    print(f"Written to {RELEASE_DIR}")


if __name__ == "__main__":
    main()
