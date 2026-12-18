"""Events the game sends to the tutor's live session as text turns.

An item query tells the tutor which item the player asked about. The game sends the fields (`item`, and
optionally `room` and `hint`); the text the model receives is built here.
"""

import re

_STRUCTURE_CHARACTERS = re.compile(r'["\[\]\r\n\t]+')


def _clean(value) -> str:
    """The text of one field with the characters that would break the message's own format (quotes, brackets and
    line breaks) replaced by spaces; "" for anything but text."""
    if not isinstance(value, str):
        return ""
    return _STRUCTURE_CHARACTERS.sub(" ", value).strip()


def item_name(fields: dict) -> str:
    """The name of the item a query is about (colour, material and name as the game labels it); "" when it has none."""
    return _clean(fields.get("item"))


def format_item_query(fields: dict) -> str | None:
    """The text turn for an item query, or None when the item has no name."""
    item = item_name(fields)
    if not item:
        return None
    text = f'[ITEM_QUERY] item="{item}"'
    room = _clean(fields.get("room"))
    if room:
        text += f' room="{room}"'
    hint = _clean(fields.get("hint"))
    if hint:
        text += f' hint="{hint}"'
    return text
