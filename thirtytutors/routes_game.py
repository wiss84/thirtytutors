"""Game world endpoints: the save slots of a profile (see game_saves.py), the game settings of this
computer (see game_settings.py) and the credits of the game assets (see game_credits.py)."""

from fastapi import APIRouter, HTTPException, Request

from . import game_conversations, game_credits, game_saves, game_settings
from .profiles_store import get_profile_by_id

router = APIRouter()


def _require_profile(profile_id: str) -> dict:
    profile = get_profile_by_id(profile_id)
    if profile is None:
        raise HTTPException(status_code=404, detail="Profile not found")
    return profile


@router.get("/api/profiles/{profile_id}/game-saves")
def list_game_saves(profile_id: str):
    _require_profile(profile_id)
    return {"saves": game_saves.list_slots(profile_id)}


@router.post("/api/profiles/{profile_id}/game-saves")
async def create_game_save(profile_id: str, request: Request):
    profile = _require_profile(profile_id)
    body = await request.json()
    voice_name = str(body.get("voice_name") or "").strip()
    target_language = str(body.get("target_language") or "").strip()
    if not voice_name or not target_language:
        raise HTTPException(status_code=400, detail="voice_name and target_language are required")
    slot = game_saves.create_slot(
        profile_id,
        profile.get("name", ""),
        voice_name,
        profile.get("native_language", ""),
        target_language,
    )
    game_conversations.ensure_slot_conversation(profile, slot)
    return slot


@router.get("/api/profiles/{profile_id}/game-saves/{slot_id}")
def get_game_save(profile_id: str, slot_id: str):
    profile = _require_profile(profile_id)
    try:
        slot = game_saves.read_slot(profile_id, slot_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid save id")
    if slot is None:
        raise HTTPException(status_code=404, detail="Save not found")
    game_conversations.ensure_slot_conversation(profile, slot)
    return slot


@router.get("/api/profiles/{profile_id}/game-saves/{slot_id}/transcript")
def get_game_transcript(profile_id: str, slot_id: str):
    """What the tutor said in this game so far (see game_conversations.tutor_answers)."""
    _require_profile(profile_id)
    try:
        slot = game_saves.read_slot(profile_id, slot_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid save id")
    if slot is None:
        raise HTTPException(status_code=404, detail="Save not found")
    return {"answers": game_conversations.tutor_answers(slot)}


@router.post("/api/profiles/{profile_id}/game-saves/{slot_id}/state")
async def save_game_state(profile_id: str, slot_id: str, request: Request):
    """Stores where the character stands and what changed in the world (see game_saves.update_state)."""
    _require_profile(profile_id)
    body = await request.json()
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="The state must be an object")
    try:
        summary = game_saves.update_state(profile_id, slot_id, body)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))
    if summary is None:
        raise HTTPException(status_code=404, detail="Save not found")
    return summary


@router.delete("/api/profiles/{profile_id}/game-saves/{slot_id}")
def delete_game_save(profile_id: str, slot_id: str):
    _require_profile(profile_id)
    try:
        slot = game_saves.read_slot(profile_id, slot_id)
        existed = game_saves.delete_slot(profile_id, slot_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid save id")
    if not existed:
        raise HTTPException(status_code=404, detail="Save not found")
    if slot is not None:
        game_conversations.delete_slot_conversation(slot)
    return {"deleted": True}


@router.get("/api/game-settings")
def get_game_settings():
    return game_settings.load_settings()


@router.put("/api/game-settings")
async def put_game_settings(request: Request):
    body = await request.json()
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Settings must be an object")
    return game_settings.update_settings(body)


@router.get("/api/game-credits")
def get_game_credits():
    credits = game_credits.load_credits()
    if credits is None:
        raise HTTPException(status_code=404, detail="Credits are not available")
    return credits
