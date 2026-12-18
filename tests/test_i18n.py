"""Tests for the interface language: the locale files that ship with the app (i18n.py, static/UI/locales), the
stored choice (app_settings.py) and its endpoints (routes_app_settings.py). The tests check structure and behavior,
never the wording of a message."""

import itertools
import json
import re
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from thirtytutors import app_settings, i18n, routes_app_settings

pytestmark = pytest.mark.integration

_PLACEHOLDER = re.compile(r"\{(\w+)\}")


def _write_locales(directory, manifest, messages):
    directory.mkdir(exist_ok=True)
    (directory / "languages.json").write_text(json.dumps(manifest), encoding="utf-8")
    for code, content in messages.items():
        (directory / f"{code}.json").write_text(json.dumps(content), encoding="utf-8")


@pytest.fixture
def locales(tmp_path, monkeypatch):
    """A small locale directory: English, Arabic (right to left) with one key missing and one script-breaking value."""
    directory = tmp_path / "locales"
    _write_locales(
        directory,
        [
            {"code": "en", "english": "English", "native": "English", "dir": "ltr", "script": "latin"},
            {"code": "ar", "english": "Arabic", "native": "AR", "dir": "rtl", "script": "arabic"},
            {"code": "zz", "english": "Missing file", "native": "ZZ", "dir": "ltr", "script": "latin"},
        ],
        {
            "en": {"a.hello": "Hello {name}", "a.only_english": "English only", "a.plain": "Plain"},
            "ar": {"a.hello": "AR {name}", "a.plain": "</script><b>&"},
        },
    )
    monkeypatch.setattr(i18n, "LOCALES_DIR", directory)
    monkeypatch.setattr(i18n, "MANIFEST_PATH", directory / "languages.json")
    return directory


def _choose(code):
    app_settings.update_settings({"ui_language": code})


def _english_counterpart(key, english, plural_categories):
    """The English message that a key of another language answers: the key itself, or for a counted sentence
    (<base>.<category>) the <base>.other message."""
    if key in english:
        return english[key]
    base, _, category = key.rpartition(".")
    if category in plural_categories and f"{base}.other" in english:
        return english[f"{base}.other"]
    return None


def test_shipped_locale_files_follow_english():
    english = i18n.dictionary(i18n.SOURCE_LANGUAGE)
    assert english
    for entry in i18n.languages():
        messages = i18n.dictionary(entry["code"])
        assert messages, entry["code"]
        for key, message in messages.items():
            assert isinstance(message, str)
            counterpart = _english_counterpart(key, english, entry.get("plurals", []))
            assert counterpart is not None, f"{entry['code']} has a key that English does not have: {key}"
            placeholders = set(_PLACEHOLDER.findall(message))
            expected = set(_PLACEHOLDER.findall(counterpart))
            base, _, category = key.rpartition(".")
            if category in entry.get("plurals", []) and f"{base}.other" in english:
                # A counted sentence may leave the number out of the forms that stand for one ("one", "two").
                counterpart = english[f"{base}.other"]
                expected = set(_PLACEHOLDER.findall(counterpart))
                assert placeholders <= expected, f"{entry['code']}: {key}"
            else:
                assert placeholders == expected, f"{entry['code']}: {key}"


_TAG = re.compile(r"</?\w+>")


def test_shipped_locale_files_are_complete_and_keep_markup():
    """Every shipped language answers every English message (a counted sentence in every plural form that the language
    has) and keeps the HTML tags of the message it answers."""
    english = i18n.dictionary(i18n.SOURCE_LANGUAGE)
    counted = {key.rpartition(".")[0] for key in english if key.endswith(".one") and f"{key[:-4]}.other" in english}
    plain = [key for key in english if key.rpartition(".")[0] not in counted]
    for entry in i18n.languages():
        messages = i18n.dictionary(entry["code"])
        categories = entry.get("plurals") or ["one", "other"]
        required = plain + [f"{base}.{category}" for base in sorted(counted) for category in categories]
        missing = [key for key in required if key not in messages]
        assert not missing, f"{entry['code']} lacks {missing}"
        for key, message in messages.items():
            counterpart = _english_counterpart(key, english, entry.get("plurals", []))
            assert _TAG.findall(message) == _TAG.findall(counterpart), f"{entry['code']}: {key}"


_STATIC_UI = Path(i18n.__file__).parent / "static" / "UI"
_USED_KEY = re.compile(r"""\b(t|t_html|tn)\(\s*['"]([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)['"]""")


def test_every_message_the_pages_ask_for_exists_in_english():
    english = i18n.dictionary(i18n.SOURCE_LANGUAGE)
    missing = []
    for path in _STATIC_UI.rglob("*"):
        if path.suffix not in (".html", ".js") or "release_assets" in path.parts or "locales" in path.parts:
            continue
        text = path.read_text(encoding="utf-8", errors="ignore")
        for function, key in _USED_KEY.findall(text):
            wanted = f"{key}.other" if function == "tn" else key
            if wanted not in english:
                missing.append(f"{path.relative_to(_STATIC_UI)}: {wanted}")
    assert not missing, missing


def test_translate_html_allows_only_emphasis(locales):
    (locales / "en.json").write_text(json.dumps({"a.em": "Say <em>{word}</em> <b>now</b> <script>x</script>"}), encoding="utf-8")
    html = i18n.translate_html("a.em", word="<i>")
    assert "<em>&lt;i&gt;</em>" in html
    assert "<b>" not in html and "<script>" not in html


def test_shipped_manifest_entries_are_complete():
    codes = [entry["code"] for entry in i18n.languages()]
    assert i18n.SOURCE_LANGUAGE in codes
    assert len(codes) == len(set(codes))
    for entry in i18n.languages():
        assert entry["dir"] in ("ltr", "rtl")
        assert entry["native"] and entry["english"] and entry["script"]


def test_language_without_a_file_is_not_available(locales):
    assert i18n.is_available("ar")
    assert not i18n.is_available("zz")
    assert not i18n.is_available("../en")
    assert not i18n.is_available(None)


def test_active_language_defaults_to_english(locales):
    assert i18n.active_language() == "en"
    _choose("zz")
    assert i18n.active_language() == "en"
    _choose("ar")
    assert i18n.active_language() == "ar"


def test_translate_falls_back_to_english_then_to_the_key(locales):
    _choose("ar")
    assert i18n.translate("a.hello", name="X") == "AR X"
    assert i18n.translate("a.only_english") == "English only"
    assert i18n.translate("a.missing") == "a.missing"


def test_translate_keeps_a_placeholder_without_a_value(locales):
    assert i18n.translate("a.hello") == "Hello {name}"
    assert i18n.translate("a.hello", name="Ann") == "Hello Ann"


def test_direction_and_script_follow_the_active_language(locales):
    assert (i18n.active_direction(), i18n.active_script()) == ("ltr", "latin")
    _choose("ar")
    assert (i18n.active_direction(), i18n.active_script()) == ("rtl", "arabic")


def test_page_data_carries_english_as_the_fallback_only_for_other_languages(locales):
    english_page = i18n.page_data()
    assert english_page["fallback"] == {}
    _choose("ar")
    arabic_page = i18n.page_data()
    assert arabic_page["lang"] == "ar" and arabic_page["dir"] == "rtl"
    assert arabic_page["fallback"] == i18n.dictionary("en")


def test_embedded_json_cannot_close_the_script_block(locales):
    _choose("ar")
    embedded = str(i18n.page_data_json())
    assert "<" not in embedded and ">" not in embedded and "&" not in embedded
    assert json.loads(embedded)["messages"]["a.plain"] == "</script><b>&"


def test_edited_locale_file_is_read_again(locales):
    assert i18n.translate("a.plain") == "Plain"
    (locales / "en.json").write_text(json.dumps({"a.plain": "Changed, with a longer text"}), encoding="utf-8")
    assert i18n.translate("a.plain") == "Changed, with a longer text"


@pytest.fixture
def client(locales):
    app = FastAPI()
    app.include_router(routes_app_settings.router)
    return TestClient(app)


def test_get_app_settings_lists_the_available_languages(client):
    body = client.get("/api/app-settings").json()
    assert body["ui_language"] == "en"
    assert [entry["code"] for entry in body["languages"]] == ["en", "ar"]


def test_put_app_settings_stores_the_language(client):
    response = client.put("/api/app-settings", json={"ui_language": "ar"})
    assert response.status_code == 200
    assert response.json()["ui_language"] == "ar"
    assert client.get("/api/app-settings").json()["ui_language"] == "ar"
    assert app_settings.load_settings()["ui_language"] == "ar"


def test_put_app_settings_refuses_an_unknown_language(client):
    for code in ("zz", "xx", "../en", 5):
        assert client.put("/api/app-settings", json={"ui_language": code}).status_code == 400
    assert client.get("/api/app-settings").json()["ui_language"] == "en"


def test_put_app_settings_refuses_a_body_that_is_not_an_object(client):
    assert client.put("/api/app-settings", json=["ar"]).status_code == 400


def test_put_app_settings_ignores_unknown_keys(client):
    client.put("/api/app-settings", json={"ui_language": "ar", "other": 1})
    assert "other" not in app_settings.load_settings()


def test_every_language_name_has_an_english_message():
    """languageAutocomplete.js shows a stored English name through the message language.<slug> (slug: lower case, runs
    of other characters become one underscore, none at the ends); English carries every name as it is stored."""
    from thirtytutors.languages import LANGUAGES

    english = i18n.dictionary(i18n.SOURCE_LANGUAGE)
    slugs = [re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_") for name in LANGUAGES]
    assert len(slugs) == len(set(slugs))
    for name, slug in zip(LANGUAGES, slugs):
        assert english.get(f"language.{slug}") == name, name


_LANGUAGE_INDEPENDENT_KEYS = {
    "game_credits.line",
    "game_saves.row_title",
    "quiz.score",
    "settings.contact_linkedin",
    "update.step_percent",
}
_BRAND_WORDS = {"ThirtyTutors", "Gemini", "Langfuse", "LinkedIn", "GitHub", "Microsoft", "Store", "Word", "API"}
_MAX_UNTRANSLATED_SHARE = 0.15
_MAX_COPIED_SHARE = 0.75
_DAMAGED_TEXT = re.compile(r"\?\?|(?<=\w)\?(?=\w)|(?<!\w)\?(?=\w)")
_UNSPACED_SCRIPTS = {"khmer", "lao", "myanmar", "thai", "cjk"}


def test_shipped_locale_files_are_translated():
    """A language may keep some English values (loan words, brand names), but never most of them: values identical
    to English stay below a share of the messages that contain words to translate."""
    english = i18n.dictionary(i18n.SOURCE_LANGUAGE)
    untranslated = {}
    for entry in i18n.languages():
        if entry["code"] == i18n.SOURCE_LANGUAGE:
            continue
        messages = i18n.dictionary(entry["code"])
        translatable = [
            key
            for key, text in english.items()
            if key in messages
            and key not in _LANGUAGE_INDEPENDENT_KEYS
            and set(re.findall(r"[A-Za-z]{3,}", _PLACEHOLDER.sub("", _TAG.sub("", text)))) - _BRAND_WORDS
        ]
        identical = [key for key in translatable if messages[key] == english[key]]
        if translatable and len(identical) / len(translatable) > _MAX_UNTRANSLATED_SHARE:
            untranslated[entry["code"]] = f"{len(identical)} of {len(translatable)}"
    assert not untranslated, f"Mostly untranslated: {untranslated}"


def test_shipped_locale_files_have_no_damaged_text():
    """A '?' inside a word or a run of '??' that English does not have means letters were lost to a wrong file
    encoding; a backslash that English does not have means quotes were escaped twice."""
    english = i18n.dictionary(i18n.SOURCE_LANGUAGE)
    damaged = []
    for entry in i18n.languages():
        if entry["code"] == i18n.SOURCE_LANGUAGE:
            continue
        for key, message in i18n.dictionary(entry["code"]).items():
            counterpart = _english_counterpart(key, english, entry.get("plurals", [])) or ""
            lost_letters = entry["script"] not in _UNSPACED_SCRIPTS and (
                len(_DAMAGED_TEXT.findall(message)) > len(_DAMAGED_TEXT.findall(counterpart))
                or (" " not in message.strip() and message.count("?") > counterpart.count("?"))
            )
            doubled_escape = "\\" in message and "\\" not in counterpart
            if lost_letters or doubled_escape:
                damaged.append(f"{entry['code']}: {key}")
    assert not damaged, damaged[:20]


def test_no_language_is_a_copy_of_another_language():
    """Related languages may share many messages, but a file that is mostly identical to another language's file was
    copied instead of translated."""
    english = i18n.dictionary(i18n.SOURCE_LANGUAGE)
    messages = {
        entry["code"]: i18n.dictionary(entry["code"]) for entry in i18n.languages() if entry["code"] != i18n.SOURCE_LANGUAGE
    }
    copies = []
    for first, second in itertools.combinations(messages, 2):
        shared = [
            key for key, text in messages[first].items() if key in messages[second] and len(text) > 8 and text != english.get(key)
        ]
        identical = [key for key in shared if messages[first][key] == messages[second][key]]
        if shared and len(identical) / len(shared) > _MAX_COPIED_SHARE:
            copies.append(f"{first} / {second}")
    assert not copies, copies
