"""Audits every shipped interface language in static/UI/locales against English and the manifest.

Run it with the VS Code Run button (no arguments). It prints one line per language and a list of findings, and
exits with status 1 when a language has a structural error or looks untranslated or damaged.

Per language it checks:
  - keys: same keys as English (plural keys: exactly the categories of the manifest), no duplicates, same order
  - placeholders and HTML tags match the English message it answers
  - values identical to English (untranslated) - share of the translatable values
  - a '?' inside a word or a run of '??' that English does not have (letters damaged by a wrong file encoding)
  - a literal backslash in a value (quotes escaped twice)
  - a file that is mostly identical to the file of another language (copied instead of translated)
  - Latin words inside a non-Latin script (English words left in a sentence), brand names and key names excepted
"""

import json
import re
import sys
from collections import Counter
from itertools import combinations
from pathlib import Path

LOCALES = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[2] / "locales"
SOURCE = "en"
MAX_IDENTICAL_SHARE = 0.15
MAX_LATIN_VALUES = 12
MAX_COPIED_SHARE = 0.75

PLACEHOLDER = re.compile(r"\{(\w+)\}")
TAG = re.compile(r"</?\w+>")
DAMAGE = re.compile(r"\?\?|(?<=\w)\?(?=\w)|(?<!\w)\?(?=\w)")
BRANDS = {
    "ThirtyTutors", "Gemini", "Langfuse", "LinkedIn", "GitHub", "Microsoft", "Store", "Word", "API", "ESC",
    "Esc", "Enter", "Shift", "Ctrl", "Tab", "Space", "WASD", "VRoid", "Blender", "Wi", "Fi", "OK", "PDF", "JSON",
    "CC", "BY", "Sketchfab", "CGTrader", "URL", "HTTP", "ID", "key", "Academy",
}
TECHNICAL_KEYS = {
    "game_credits.line", "game_saves.row_title", "quiz.score", "settings.contact_linkedin", "update.step_percent",
}
UNSPACED = {"khmer", "lao", "myanmar", "thai", "cjk"}
KEPT_IN_LATIN = {"el": {"tutor", "Tutor", "avatar", "Avatar", "hands", "free"}}
NON_LATIN = {"cyrillic", "greek", "arabic", "hebrew", "cjk", "devanagari", "thai", "bengali", "tamil", "telugu",
             "gujarati", "kannada", "malayalam", "gurmukhi", "sinhala", "khmer", "lao", "myanmar", "georgian",
             "armenian", "ethiopic"}


def load_pairs(path):
    with open(path, encoding="utf-8") as handle:
        return json.load(handle, object_pairs_hook=lambda pairs: pairs)


def main():
    manifest = {entry["code"]: entry for entry in json.loads((LOCALES / "languages.json").read_text("utf-8"))}
    english_pairs = load_pairs(LOCALES / f"{SOURCE}.json")
    english = dict(english_pairs)
    counted = {k[:-4] for k in english if k.endswith(".one") and f"{k[:-4]}.other" in english}
    plain = [k for k in english if k.rpartition(".")[0] not in counted]

    def english_for(key):
        if key in english:
            return english[key]
        return english.get(f"{key.rpartition('.')[0]}.other")

    def base_of(key):
        base, _, category = key.rpartition(".")
        return f"{base}.*" if base in counted and category in ("zero", "one", "two", "few", "many", "other") else key

    english_order = list(dict.fromkeys(base_of(k) for k, _ in english_pairs))
    failures = {}
    loaded = {}
    print(f"{'code':8}{'keys':>6}{'same-as-EN':>12}{'latin-words':>13}  status")
    for code, entry in manifest.items():
        if code == SOURCE:
            continue
        path = LOCALES / f"{code}.json"
        problems = []
        if not path.exists():
            failures[code] = ["file missing"]
            print(f"{code:8}  file missing")
            continue
        pairs = load_pairs(path)
        messages = dict(pairs)
        loaded[code] = messages
        keys = [k for k, _ in pairs]
        categories = entry.get("plurals") or ["one", "other"]
        required = plain + [f"{b}.{c}" for b in sorted(counted) for c in categories]
        missing = [k for k in required if k not in messages]
        extra = [k for k in keys if k not in required]
        duplicates = [k for k, n in Counter(keys).items() if n > 1]
        if missing:
            problems.append(f"missing keys ({len(missing)}): {missing[:4]}")
        if extra:
            problems.append(f"extra keys ({len(extra)}): {extra[:4]}")
        if duplicates:
            problems.append(f"duplicate keys: {duplicates[:4]}")
        if list(dict.fromkeys(base_of(k) for k in keys)) != english_order:
            problems.append("key order differs from en.json")

        identical, damaged, latin, backslashes = [], [], [], []
        translatable = 0
        for key, value in messages.items():
            counterpart = english_for(key)
            if counterpart is None or not isinstance(value, str):
                continue
            base, _, category = key.rpartition(".")
            is_plural = base in counted
            placeholders, wanted = set(PLACEHOLDER.findall(value)), set(PLACEHOLDER.findall(counterpart))
            if (is_plural and not placeholders <= wanted) or (not is_plural and placeholders != wanted):
                problems.append(f"placeholders differ: {key}")
            if TAG.findall(value) != TAG.findall(counterpart):
                problems.append(f"HTML tags differ: {key}")
            words = [w for w in re.findall(r"[A-Za-z]{3,}", PLACEHOLDER.sub("", TAG.sub("", counterpart)))
                     if w not in BRANDS]
            if key not in TECHNICAL_KEYS and words:
                translatable += 1
                if value == counterpart:
                    identical.append(key)
            if "\\" in value and "\\" not in counterpart:
                backslashes.append(key)
            if entry["script"] not in UNSPACED and (
                len(DAMAGE.findall(value)) > len(DAMAGE.findall(counterpart))
                or (" " not in value.strip() and value.count("?") > counterpart.count("?"))
            ):
                damaged.append(key)
            if entry["script"] in NON_LATIN:
                left = [w for w in re.findall(r"[A-Za-z]{3,}", PLACEHOLDER.sub("", TAG.sub("", value)))
                        if w not in BRANDS and w not in KEPT_IN_LATIN.get(code, ())]
                if left:
                    latin.append((key, left))

        share = len(identical) / translatable if translatable else 0
        if share > MAX_IDENTICAL_SHARE:
            problems.append(f"{len(identical)} of {translatable} values are identical to English ({share:.0%})")
        if damaged:
            problems.append(f"damaged characters (extra '?'): {damaged[:4]}")
        if backslashes:
            problems.append(f"{len(backslashes)} values contain a literal backslash (double-escaped quotes), e.g. {backslashes[:3]}")
        if len(latin) > MAX_LATIN_VALUES:
            problems.append(f"{len(latin)} values contain English words, e.g. {latin[:3]}")
        status = "OK" if not problems else "CHECK"
        print(f"{code:8}{len(keys):>6}{len(identical):>12}{len(latin):>13}  {status}")
        if problems:
            failures[code] = problems

    for first, second in combinations(loaded, 2):
        shared = [
            k for k in loaded[first]
            if k in loaded[second] and len(loaded[first][k]) > 8 and loaded[first][k] != english.get(k)
        ]
        share = sum(loaded[first][k] == loaded[second][k] for k in shared) / len(shared) if shared else 0
        if share > MAX_COPIED_SHARE:
            for code, other in ((first, second), (second, first)):
                failures.setdefault(code, []).append(f"{share:.0%} of the values are identical to {other}: copied?")

    print()
    for code, problems in failures.items():
        print(f"{code}:")
        for problem in problems[:8]:
            print(f"  - {problem}")
    print(f"\n{len(manifest) - 1 - len(failures)} languages OK, {len(failures)} need a look.")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
