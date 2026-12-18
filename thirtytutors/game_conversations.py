"""The conversation behind a game save slot.

Every slot has its own conversation (kind GAME_CONVERSATION_KIND) that holds what the tutor said and what it
remembers of that game, so a game with a language and tutor continues where it stopped. The slot file stores the
conversation's id as `conversation_id`; the game passes it in the init message of the live session.
"""

from . import game_saves, memory
from .constants import DEFAULT_DIFFICULTY, GAME_CONVERSATION_KIND, GAME_MODEL


def ensure_slot_conversation(profile: dict, slot: dict) -> str:
    """The id of the slot's conversation. A slot without one, or whose conversation no longer exists, gets a new
    conversation with the slot's tutor and language pair, and its id is stored in the slot file."""
    conversation_id = slot.get("conversation_id")
    if conversation_id and memory.get_conversation(conversation_id) is not None:
        return conversation_id
    conversation = memory.create_conversation(
        profile["id"],
        {
            "kind": GAME_CONVERSATION_KIND,
            "voice_name": slot.get("voice_name"),
            "native_language": slot.get("native_language"),
            "target_language": slot.get("target_language"),
            "model_name": GAME_MODEL,
            "difficulty": profile.get("default_difficulty") or DEFAULT_DIFFICULTY,
        },
    )
    slot["conversation_id"] = conversation["id"]
    game_saves.write_slot(profile["id"], slot)
    return conversation["id"]


def delete_slot_conversation(slot: dict) -> None:
    """Deletes the slot's conversation with its turns and summary; nothing happens for a slot without one."""
    conversation_id = slot.get("conversation_id")
    if conversation_id:
        memory.delete_conversation(conversation_id)


def tutor_answers(slot: dict) -> list[str]:
    """What the tutor said in the slot's conversation, one text per answer, oldest first; empty for a slot without a
    conversation."""
    conversation_id = slot.get("conversation_id")
    if not conversation_id:
        return []
    return [turn["text"] for turn in memory.get_turns(conversation_id) if turn["role"] == "tutor" and turn["text"]]
