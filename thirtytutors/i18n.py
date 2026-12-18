"""The interface language: the locale files of static/UI/locales, the language this computer uses, and the translator
that the page templates call.

Every language has one flat file <code>.json (dotted keys, whole sentences, {name} placeholders); languages.json lists
the languages and says for each its native name, its writing direction and its script. English is the source and the
fallback: a key that the active language does not have shows the English text, and a key English does not have shows the
key itself. The chosen language is stored per computer (app_settings.py) and read for every page that is rendered, so a
change shows on the next load.

Counted sentences (plural forms) are only built in the browser (static/UI/scripts/i18n.js), so templates and Python code
use `translate` for plain sentences only.
"""

import json
import logging
import re
from pathlib import Path

from markupsafe import Markup, escape

from . import app_settings

logger = logging.getLogger(__name__)

LOCALES_DIR = Path(__file__).parent / "static" / "UI" / "locales"
MANIFEST_PATH = LOCALES_DIR / "languages.json"
SOURCE_LANGUAGE = "en"

_PLACEHOLDER = re.compile(r"\{(\w+)\}")
# The only markup a message may contain when it is shown with `translate_html`.
_ALLOWED_MARKUP = ("em", "strong")
# Characters that could end a <script> block early or confuse a parser when JSON is embedded in a page.
_SCRIPT_ESCAPES = {ord("<"): "\\u003c", ord(">"): "\\u003e", ord("&"): "\\u0026", 0x2028: "\\u2028", 0x2029: "\\u2029"}

_file_cache: dict[Path, tuple[tuple[int, int], object]] = {}
_reported_keys: set[tuple[str, str]] = set()


def _read_json(path: Path):
    """The parsed content of a JSON file, read again only when the file changed; None when it cannot be read.
    The returned object is shared, so callers must not change it."""
    try:
        info = path.stat()
    except OSError:
        _file_cache.pop(path, None)
        return None
    stamp = (info.st_mtime_ns, info.st_size)
    cached = _file_cache.get(path)
    if cached and cached[0] == stamp:
        return cached[1]
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        logger.warning("Could not read %s", path)
        return None
    _file_cache[path] = (stamp, data)
    return data


def languages() -> list[dict]:
    """The manifest entries of the languages that can be chosen: those whose locale file exists."""
    manifest = _read_json(MANIFEST_PATH)
    if not isinstance(manifest, list):
        return []
    return [
        entry
        for entry in manifest
        if isinstance(entry, dict) and isinstance(entry.get("code"), str) and (LOCALES_DIR / f"{entry['code']}.json").is_file()
    ]


def _entry(code: str) -> dict | None:
    return next((entry for entry in languages() if entry["code"] == code), None)


def is_available(code) -> bool:
    return isinstance(code, str) and _entry(code) is not None


def active_language() -> str:
    """The code of the interface language of this computer; English when none is stored or its file is missing."""
    stored = (_read_json(app_settings.SETTINGS_PATH) or {}).get("ui_language")
    return stored if is_available(stored) else SOURCE_LANGUAGE


def active_direction() -> str:
    entry = _entry(active_language())
    return "rtl" if entry and entry.get("dir") == "rtl" else "ltr"


def active_script() -> str:
    entry = _entry(active_language())
    return str(entry.get("script", "latin")) if entry else "latin"


def dictionary(code: str) -> dict:
    """The messages of one language ({} when the language is not available)."""
    if not is_available(code):
        return {}
    data = _read_json(LOCALES_DIR / f"{code}.json")
    return data if isinstance(data, dict) else {}


def interpolate(template: str, params: dict) -> str:
    """Puts the values of `params` into the {name} placeholders of a message; a placeholder without a value stays."""
    return _PLACEHOLDER.sub(lambda match: str(params[match.group(1)]) if match.group(1) in params else match.group(0), template)


def _message(key: str) -> str:
    """The message of `key` in the active language, else in English, else the key itself."""
    code = active_language()
    message = dictionary(code).get(key)
    if not isinstance(message, str) and code != SOURCE_LANGUAGE:
        message = dictionary(SOURCE_LANGUAGE).get(key)
    if not isinstance(message, str):
        if (code, key) not in _reported_keys:
            _reported_keys.add((code, key))
            logger.warning("Missing translation key %r", key)
        return key
    return message


def translate(key: str, **params) -> str:
    """The message of `key` in the active language, else in English, else the key itself."""
    message = _message(key)
    return interpolate(message, params) if params else message


def translate_html(key: str, **params) -> Markup:
    """Like `translate`, for a message that has <em> or <strong> in it (a word that is stressed inside a sentence).
    Everything else in the message and in the values is escaped, so a locale file cannot put other markup in a page."""
    text = str(escape(_message(key)))
    for tag in _ALLOWED_MARKUP:
        text = text.replace(f"&lt;{tag}&gt;", f"<{tag}>").replace(f"&lt;/{tag}&gt;", f"</{tag}>")
    return Markup(interpolate(text, {name: escape(value) for name, value in params.items()}))


def page_data() -> dict:
    """What a page needs to translate in the browser: the language and the messages (English as the fallback)."""
    code = active_language()
    return {
        "lang": code,
        "dir": active_direction(),
        "script": active_script(),
        "messages": dictionary(code),
        "fallback": dictionary(SOURCE_LANGUAGE) if code != SOURCE_LANGUAGE else {},
    }


def page_data_json() -> Markup:
    """page_data() as JSON that is safe inside a <script type="application/json"> block."""
    return Markup(json.dumps(page_data(), ensure_ascii=False).translate(_SCRIPT_ESCAPES))


def install_jinja(templates) -> None:
    """Gives the templates of `templates` (a Jinja2Templates) the translator and the language of this computer."""
    templates.env.globals.update(
        t=translate,
        t_html=translate_html,
        ui_lang=active_language,
        ui_dir=active_direction,
        ui_script=active_script,
        i18n_json=page_data_json,
    )
