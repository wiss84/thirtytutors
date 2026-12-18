"""The files of the 3D game that ship with the app.

The wheel and the Microsoft Store build leave out the developer files of static/UI/game_test (the placement tool,
the Blender scripts, the source models, ...). The list is under [tool.setuptools.exclude-package-data] in
pyproject.toml. These tests check that the files that do ship never import or load one of the files that do not.
"""

import fnmatch
import re
import tomllib
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
PACKAGE_DIR = REPO_ROOT / "thirtytutors"
GAME_DIR = PACKAGE_DIR / "static" / "UI" / "game_test"

# Folders of game_test whose files are developer files; every file in them must be left out of the build.
DEVELOPER_FOLDERS = [
    "blender_scripts",
    "design_docs",
    "Game_FBX_Animations",
    "legacy",
    "release_assets",
    "rooms_scenes_models",
    "tools",
]

# Addresses into those folders as they appear in code: /game_test/<folder>/...
DEVELOPER_ADDRESS = re.compile(rf"/game_test/(?:{'|'.join(DEVELOPER_FOLDERS)})/")

# Shipped files that name a developer folder on purpose, and why.
ALLOWED_DEVELOPER_ADDRESSES = {
    "asset_paths.js": "the addresses of developer mode, which reads the working files",
    "character_config.js": "the clip folders, read only by tools/pack_clips.html",
    "room.js": "the city model, which is not released (the app opens the house only)",
}

STATIC_IMPORT = re.compile(r"""(?m)^[ \t]*(?:import|export)\b[^;'"]*?\bfrom\s*["']([^"']+)["']""")
SIDE_EFFECT_IMPORT = re.compile(r"""(?m)^[ \t]*import\s*["']([^"']+)["']""")

pytestmark = pytest.mark.skipif(not GAME_DIR.is_dir(), reason="the game folder is not in this checkout")


def _excluded_patterns():
    with open(REPO_ROOT / "pyproject.toml", "rb") as handle:
        return tomllib.load(handle)["tool"]["setuptools"]["exclude-package-data"]["thirtytutors"]


def _is_excluded(path):
    relative = path.relative_to(PACKAGE_DIR).as_posix()
    return any(fnmatch.fnmatchcase(relative, pattern) for pattern in _excluded_patterns())


def _shipped_game_files():
    return [path for path in sorted(GAME_DIR.rglob("*")) if path.is_file() and not _is_excluded(path)]


def _shipped_code_files():
    return [path for path in _shipped_game_files() if path.suffix in {".js", ".html"}]


def _static_imports(text):
    return STATIC_IMPORT.findall(text) + SIDE_EFFECT_IMPORT.findall(text)


def _resolve(specifier, importing_file):
    """The file in game_test that an import specifier names, or None for anything outside it (three, /vendor, ...)."""
    if specifier.startswith("/game_test/"):
        return GAME_DIR / specifier[len("/game_test/") :]
    if specifier.startswith("."):
        return (importing_file.parent / specifier).resolve()
    return None


def test_every_developer_folder_is_left_out():
    for folder in DEVELOPER_FOLDERS:
        for path in (GAME_DIR / folder).rglob("*"):
            if path.is_file():
                assert _is_excluded(path), f"{path.relative_to(PACKAGE_DIR)} would ship"


def test_every_folder_of_the_game_is_a_known_developer_folder():
    """No folder of game_test ships. A new folder must be listed in DEVELOPER_FOLDERS and in pyproject.toml."""
    folders = {path.name for path in GAME_DIR.iterdir() if path.is_dir() and path.name != "__pycache__"}
    unknown = folders - set(DEVELOPER_FOLDERS)
    assert not unknown, f"decide whether these folders ship, and list them in pyproject.toml: {sorted(unknown)}"


def test_the_placement_tool_is_left_out_and_the_game_is_not():
    assert _is_excluded(GAME_DIR / "placement.js")
    assert _is_excluded(GAME_DIR / "placement_patches.js")
    for name in ("scene.html", "room.js", "asset_paths.js", "character_clips.js", "clip_pack.js"):
        assert (GAME_DIR / name).is_file(), f"{name} is missing"
        assert not _is_excluded(GAME_DIR / name), f"{name} would be left out"


def test_shipped_files_import_only_files_that_ship():
    problems = []
    for path in _shipped_code_files():
        for specifier in _static_imports(path.read_text(encoding="utf-8")):
            target = _resolve(specifier, path)
            if target is None:
                continue
            if not target.is_file():
                problems.append(f"{path.name} imports {specifier}, which does not exist")
            elif _is_excluded(target):
                problems.append(f"{path.name} imports {specifier}, which does not ship")
    assert not problems, "\n".join(problems)


def test_shipped_files_name_no_developer_folder():
    problems = []
    for path in _shipped_code_files():
        if path.name in ALLOWED_DEVELOPER_ADDRESSES and path.parent == GAME_DIR:
            continue
        for found in DEVELOPER_ADDRESS.finditer(path.read_text(encoding="utf-8")):
            problems.append(f"{path.relative_to(GAME_DIR).as_posix()} names {found.group(0)}")
    assert not problems, "\n".join(problems)
