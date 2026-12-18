"""Checks what a release would contain and writes a report to read: release_assets/release_check_report.txt.

Run it without arguments (VS Code Run button), from the environment the project is developed in. It changes nothing
in git (it only reads the status) and builds a wheel into a temporary folder.

  1. Git: the branch, how many tracked files changed, and what `git add .` would add (files that are not ignored
     and not tracked yet), with the biggest ones, large files and kinds of files that do not belong in git.
  2. Wheel: builds the wheel the way PyPI's would be built and checks its size, that no developer file of the
     game is inside, that the game's own files are, and that no Python module sits under static/.
  3. Microsoft Store build: the files packaging/windows/ThirtyTutors.spec would take from static/ compared with
     the wheel's (the file exists only on the developer's machine).
"""

import fnmatch
import os
import shutil
import subprocess
import sys
import tempfile
import tomllib
import zipfile
from pathlib import Path

GAME_DIR = Path(__file__).resolve().parents[1]
REPO_DIR = GAME_DIR.parents[3]
PACKAGE_DIR = REPO_DIR / "thirtytutors"
REPORT = GAME_DIR / "release_assets" / "release_check_report.txt"
SPEC = REPO_DIR / "packaging" / "windows" / "ThirtyTutors.spec"

GAME_PREFIX = "thirtytutors/static/UI/game_test/"
LARGE_FILE_BYTES = 5 * 1024 * 1024
PYPI_FILE_LIMIT_BYTES = 100 * 1024 * 1024
WHEEL_WARNING_BYTES = 90 * 1024 * 1024

# Folders of the game that git must not receive (they are in .gitignore), and kinds of file that do not belong in git.
GIT_FORBIDDEN_FOLDERS = (
    "blender_scripts", "design_docs", "Game_FBX_Animations", "legacy", "release_assets", "rooms_scenes_models",
)
GIT_FORBIDDEN_SUFFIXES = {
    ".glb", ".gltf", ".fbx", ".blend", ".blend1", ".zip", ".wav", ".mp4", ".pfx", ".pem", ".key", ".env", ".vrm",
}
# Files of the game that must be in the wheel.
WHEEL_REQUIRED = ("scene.html", "room.js", "asset_paths.js", "character_clips.js", "clip_pack.js")


def mb(size):
    return f"{size / 1024 / 1024:.1f} MB"


def run(command, **kwargs):
    return subprocess.run(command, capture_output=True, text=True, encoding="utf-8", errors="replace", **kwargs)


def check_git(out, problems):
    out.append("== 1. Git (nothing is added or changed) ==")
    git = shutil.which("git")
    if not git:
        problems.append("git was not found on PATH")
        out.append("git was not found on PATH")
        return
    branch = run([git, "-C", str(REPO_DIR), "rev-parse", "--abbrev-ref", "HEAD"]).stdout.strip()
    status = run([git, "-C", str(REPO_DIR), "status", "--short"]).stdout.splitlines()
    modified = [line for line in status if not line.startswith("??")]
    untracked = run([git, "-C", str(REPO_DIR), "ls-files", "--others", "--exclude-standard", "-z"]).stdout
    new_files = [Path(name) for name in untracked.split("\0") if name]

    out.append(f"Branch: {branch}")
    out.append(f"Tracked files with changes: {len(modified)}")
    for line in modified[:40]:
        out.append(f"   {line}")
    if len(modified) > 40:
        out.append(f"   ... and {len(modified) - 40} more")

    sizes = []
    for path in new_files:
        full = REPO_DIR / path
        if full.is_file():
            sizes.append((full.stat().st_size, path.as_posix()))
    out.append(f"\nFiles `git add .` would add: {len(sizes)}, {mb(sum(size for size, _ in sizes))} in total")
    for size, name in sorted(sizes, reverse=True)[:15]:
        out.append(f"   {mb(size):>9}  {name}")

    for size, name in sizes:
        parts = name.split("/")
        if size >= LARGE_FILE_BYTES:
            problems.append(f"git would add a large file ({mb(size)}): {name}")
        if Path(name).suffix.lower() in GIT_FORBIDDEN_SUFFIXES or Path(name).name == ".env":
            problems.append(f"git would add a file of a kind that does not belong in git: {name}")
        if GAME_PREFIX.rstrip("/").split("/") == parts[:4] and len(parts) > 4 and parts[4] in GIT_FORBIDDEN_FOLDERS:
            problems.append(f"git would add a file of an ignored game folder: {name}")


def excluded_patterns():
    with open(REPO_DIR / "pyproject.toml", "rb") as handle:
        return tomllib.load(handle)["tool"]["setuptools"]["exclude-package-data"]["thirtytutors"]


def build_wheel(out, problems):
    out.append("\n== 2. Wheel ==")
    # setuptools builds inside the project and reuses build/lib; an old copy there can put files into the wheel
    # that the current rules leave out.
    for stale in [REPO_DIR / "build" / "lib", *(REPO_DIR / "build").glob("bdist.*")]:
        if stale.is_dir():
            shutil.rmtree(stale, ignore_errors=True)
            out.append(f"Removed the old setuptools folder {stale.relative_to(REPO_DIR)}")
    target = Path(tempfile.mkdtemp(prefix="thirtytutors-wheel-"))
    result = run([sys.executable, "-m", "pip", "wheel", str(REPO_DIR), "--no-deps", "-w", str(target)])
    wheels = sorted(target.glob("*.whl"))
    if result.returncode != 0 or not wheels:
        problems.append("the wheel could not be built")
        out.append("The wheel could not be built. The end of pip's output:")
        out.extend(f"   {line}" for line in (result.stdout + result.stderr).splitlines()[-15:])
        return None
    wheel = wheels[0]
    size = wheel.stat().st_size
    out.append(f"Built {wheel.name}: {mb(size)}")
    if size > PYPI_FILE_LIMIT_BYTES:
        problems.append(f"the wheel is {mb(size)}; PyPI refuses files over {mb(PYPI_FILE_LIMIT_BYTES)}")
    elif size > WHEEL_WARNING_BYTES:
        problems.append(f"the wheel is {mb(size)}, close to PyPI's limit of {mb(PYPI_FILE_LIMIT_BYTES)}")

    with zipfile.ZipFile(wheel) as archive:
        infos = [info for info in archive.infolist() if not info.is_dir()]
    names = [info.filename for info in infos]
    out.append("Biggest files in the wheel:")
    for info in sorted(infos, key=lambda info: info.file_size, reverse=True)[:8]:
        out.append(f"   {mb(info.file_size):>9}  {info.filename}")

    patterns = excluded_patterns()
    leaked = [
        name for name in names
        if name.startswith("thirtytutors/") and any(fnmatch.fnmatchcase(name[len("thirtytutors/"):], p) for p in patterns)
    ]
    for name in leaked:
        problems.append(f"the wheel holds a developer file: {name}")
    modules = [name for name in names if name.startswith("thirtytutors/static/") and name.endswith(".py")]
    for name in modules:
        problems.append(f"the wheel holds a Python file under static/: {name}")
    for required in WHEEL_REQUIRED:
        if GAME_PREFIX + required not in names:
            problems.append(f"the wheel does not hold the game file {required}")

    game = sorted(name for name in names if name.startswith(GAME_PREFIX))
    for name in game:
        if Path(name).suffix.lower() in {".glb", ".gltf", ".fbx", ".blend", ".zip", ".vrm"}:
            problems.append(f"the wheel holds a model or archive file in the game folder (those are downloaded): {name}")
    out.append(f"\nGame files in the wheel: {len(game)}")
    out.extend(f"   {name[len(GAME_PREFIX):]}" for name in game)
    out.append(f"Developer files found in the wheel: {len(leaked)}")
    return {name[len("thirtytutors/static/"):] for name in names if name.startswith("thirtytutors/static/")}


def check_store_build(out, problems, wheel_static_files):
    out.append("\n== 3. Microsoft Store build ==")
    if not SPEC.is_file():
        out.append("packaging/windows/ThirtyTutors.spec is not here (it exists only on the developer's machine); skipped")
        return
    if wheel_static_files is None:
        out.append("skipped, there is no wheel to compare with")
        return
    text = SPEC.read_text(encoding="utf-8")
    namespace = {"SPECPATH": str(SPEC.parent), "__file__": str(SPEC)}
    try:
        exec(compile(text.split("a = Analysis(")[0], str(SPEC), "exec"), namespace)
        datas = namespace["_collect_static_datas"](namespace["STATIC_SRC"], "thirtytutors/static", namespace["_excluded_patterns"]())
    except Exception as error:
        problems.append(f"the Store spec could not be evaluated: {error}")
        out.append(f"The spec could not be evaluated: {error}")
        return
    store_files = {Path(os.path.relpath(source, namespace["STATIC_SRC"])).as_posix() for source, _ in datas}
    out.append(f"Files the Store build takes from static/: {len(store_files)}")
    only_store = sorted(store_files - wheel_static_files)
    only_wheel = sorted(wheel_static_files - store_files)
    for name in only_store:
        problems.append(f"the Store build takes a file the wheel does not: {name}")
    for name in only_wheel:
        problems.append(f"the wheel holds a file the Store build does not take: {name}")
    out.append("Same files as the wheel" if not only_store and not only_wheel else "The two differ, see the problems below")


def main():
    out = [f"Release check of {REPO_DIR}"]
    problems = []
    check_git(out, problems)
    wheel_static_files = build_wheel(out, problems)
    check_store_build(out, problems, wheel_static_files)

    out.append("\n== Result ==")
    if problems:
        out.append(f"{len(problems)} problem(s):")
        out.extend(f"   - {problem}" for problem in problems)
    else:
        out.append("No problems found.")
    report = "\n".join(out) + "\n"
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(report, encoding="utf-8")
    print(report)
    print(f"Report written to {REPORT}")
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()
