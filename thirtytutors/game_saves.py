"""Game world save slots.

One JSON file per game under DATA_DIR/game_world/saves/<profile_id>/<slot_id>.json. A slot is one whole game of
one profile: the tutor, the language pair and the state of the world. A write goes to a temporary file that then
replaces the slot file, and the previous version is kept next to it as <slot_id>.json.bak.
"""

import json
import math
import os
import re
import shutil
import uuid
from datetime import UTC, datetime

from .constants import DATA_DIR

SAVES_DIR = DATA_DIR / "game_world" / "saves"
FORMAT_VERSION = 1

_ID_PATTERN = re.compile(r"[A-Za-z0-9_-]{1,64}")
_SUMMARY_FIELDS = (
    "voice_name",
    "native_language",
    "target_language",
    "created",
    "last_played",
    "play_seconds",
)

# Limits for the state a game sends (see update_state).
_MAX_NAME_LENGTH = 200
_MAX_OPENINGS = 5000
_MAX_VEHICLES = 200
_MAX_MOVED_ITEMS = 5000
_MAX_PLAY_SECONDS_STEP = 3600
_MAX_COORDINATE = 1_000_000.0
_MOVED_ITEM_FIELDS = ("position", "rotation", "scale")


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _check_id(value: str) -> str:
    """An id that is safe to use in a file path; ValueError otherwise."""
    if not isinstance(value, str) or not _ID_PATTERN.fullmatch(value):
        raise ValueError("invalid id")
    return value


def _profile_dir(profile_id: str):
    return SAVES_DIR / _check_id(profile_id)


def _slot_path(profile_id: str, slot_id: str):
    return _profile_dir(profile_id) / f"{_check_id(slot_id)}.json"


def _read_json(path) -> dict | None:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def read_slot(profile_id: str, slot_id: str) -> dict | None:
    """The slot from its file or, when that cannot be read, from its backup; None when neither can be read."""
    path = _slot_path(profile_id, slot_id)
    return _read_json(path) or _read_json(path.with_suffix(".json.bak"))


def write_slot(profile_id: str, slot: dict) -> None:
    """Replaces the slot file atomically; the previous file becomes the backup when it still parses."""
    path = _slot_path(profile_id, slot["slot_id"])
    path.parent.mkdir(parents=True, exist_ok=True)
    if _read_json(path) is not None:
        shutil.copyfile(path, path.with_suffix(".json.bak"))
    temp_path = path.with_suffix(".json.tmp")
    temp_path.write_text(json.dumps(slot, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(temp_path, path)


def create_slot(profile_id: str, profile_name: str, voice_name: str, native_language: str, target_language: str) -> dict:
    """A new game: the chosen tutor and languages, the character not placed yet and an untouched world."""
    now = _now()
    slot = {
        "format_version": FORMAT_VERSION,
        "slot_id": uuid.uuid4().hex,
        "profile_id": profile_id,
        "profile_name": profile_name,
        "voice_name": voice_name,
        "native_language": native_language,
        "target_language": target_language,
        "created": now,
        "last_played": now,
        "play_seconds": 0,
        "world_version": None,
        "character": None,
        "world": {"openings": {}, "vehicles": {}, "moved_items": {}},
    }
    write_slot(profile_id, slot)
    return slot


def list_slots(profile_id: str) -> list[dict]:
    """Summaries of a profile's slots, the most recently played first."""
    folder = _profile_dir(profile_id)
    if not folder.is_dir():
        return []
    summaries = []
    for path in folder.glob("*.json"):
        slot = read_slot(profile_id, path.stem)
        if slot is None:
            continue
        summary = {key: slot.get(key) for key in _SUMMARY_FIELDS}
        summary["slot_id"] = path.stem
        summaries.append(summary)
    summaries.sort(key=lambda item: item.get("last_played") or "", reverse=True)
    return summaries


def delete_slot(profile_id: str, slot_id: str) -> bool:
    """Removes a slot with its backup; whether the slot existed."""
    path = _slot_path(profile_id, slot_id)
    existed = path.exists()
    for candidate in (path, path.with_suffix(".json.bak"), path.with_suffix(".json.tmp")):
        candidate.unlink(missing_ok=True)
    return existed


def delete_profile_slots(profile_id: str) -> None:
    """Removes every slot of a profile."""
    shutil.rmtree(_profile_dir(profile_id), ignore_errors=True)


def _number(value, field: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{field} must be a number")
    if not math.isfinite(value) or abs(value) > _MAX_COORDINATE:
        raise ValueError(f"{field} is out of range")
    return float(value)


def _object_name(value) -> str:
    if not isinstance(value, str) or not 0 < len(value) <= _MAX_NAME_LENGTH:
        raise ValueError("invalid object name")
    return value


def _object_of(value, field: str) -> dict:
    if not isinstance(value, dict):
        raise ValueError(f"{field} must be an object")
    return value


def _clean_character(value) -> dict | None:
    if value is None:
        return None
    value = _object_of(value, "character")
    return {key: _number(value.get(key), f"character.{key}") for key in ("x", "y", "z", "facing")}


def _clean_openings(value) -> dict:
    value = _object_of(value, "openings")
    if len(value) > _MAX_OPENINGS:
        raise ValueError("too many openings")
    return {_object_name(name): True for name, is_open in value.items() if is_open is True}


def _clean_vehicles(value) -> dict:
    value = _object_of(value, "vehicles")
    if len(value) > _MAX_VEHICLES:
        raise ValueError("too many vehicles")
    cleaned = {}
    for name, pose in value.items():
        pose = _object_of(pose, "vehicle")
        cleaned[_object_name(name)] = {
            "x": _number(pose.get("x"), "vehicle.x"),
            "z": _number(pose.get("z"), "vehicle.z"),
            "yaw": _number(pose.get("yaw"), "vehicle.yaw"),
            "headlights": pose.get("headlights") is True,
        }
    return cleaned


def _clean_moved_items(value) -> dict:
    value = _object_of(value, "moved_items")
    if len(value) > _MAX_MOVED_ITEMS:
        raise ValueError("too many moved items")
    cleaned = {}
    for name, item in value.items():
        item = _object_of(item, "moved item")
        entry = {}
        for field in _MOVED_ITEM_FIELDS:
            if field not in item:
                continue
            triple = item[field]
            if not isinstance(triple, list) or len(triple) != 3:
                raise ValueError(f"moved item {field} must be three numbers")
            entry[field] = [_number(part, f"moved item {field}") for part in triple]
        cleaned[_object_name(name)] = entry
    return cleaned


def clean_state(state: dict) -> dict:
    """The parts of a game state sent by the browser that a slot keeps, checked; ValueError when one is invalid.

    The state holds: `character` (where the character stands: x, y, z and the facing angle, or null),
    `world` (`openings`: the doors and drawers that are open; `vehicles`: the pose of each vehicle that
    was moved; `moved_items`), `world_version` (which build of the world the names belong to) and
    `play_seconds_delta` (seconds played since the previous save).
    """
    world = _object_of(state.get("world"), "world")
    version = state.get("world_version")
    if version is not None and (not isinstance(version, str) or len(version) > 64):
        raise ValueError("invalid world_version")
    delta = state.get("play_seconds_delta", 0)
    if isinstance(delta, bool) or not isinstance(delta, (int, float)) or not math.isfinite(delta):
        raise ValueError("play_seconds_delta must be a number")
    return {
        "character": _clean_character(state.get("character")),
        "world": {
            "openings": _clean_openings(world.get("openings", {})),
            "vehicles": _clean_vehicles(world.get("vehicles", {})),
            "moved_items": _clean_moved_items(world.get("moved_items", {})),
        },
        "world_version": version,
        "play_seconds_delta": int(min(max(delta, 0), _MAX_PLAY_SECONDS_STEP)),
    }


def update_state(profile_id: str, slot_id: str, state: dict) -> dict | None:
    """Stores the state of a running game in its slot and marks the slot as played now.

    The world part replaces the stored one as a whole (it holds only the differences from the untouched
    world); the character is kept as it was when the state has none. Returns the slot's summary, or None
    when the slot does not exist; ValueError when an id or the state is invalid.
    """
    _slot_path(profile_id, slot_id)
    clean = clean_state(state)
    slot = read_slot(profile_id, slot_id)
    if slot is None:
        return None
    slot.setdefault("slot_id", slot_id)
    if clean["character"] is not None:
        slot["character"] = clean["character"]
    slot["world"] = clean["world"]
    slot["world_version"] = clean["world_version"]
    played = slot.get("play_seconds")
    slot["play_seconds"] = (played if isinstance(played, int) else 0) + clean["play_seconds_delta"]
    slot["last_played"] = _now()
    write_slot(profile_id, slot)
    summary = {key: slot.get(key) for key in _SUMMARY_FIELDS}
    summary["slot_id"] = slot_id
    return summary
