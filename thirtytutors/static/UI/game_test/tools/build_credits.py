"""Builds the credits of the house release and the folder that is zipped for GitHub releases.

Run it without arguments. It does this:
  1. Reads the piece names inside every item file of House_appliances/modified_glb and keeps the items whose
     pieces are in the baked house (Home_House_structure.json).
  2. Finds each used item's license (the license file of its source folder, found by the folder name or by the
     slug of the license's title, or an entry of credits/credits_manual.json).
  3. Writes credits.json (read by the game's Credits page), CREDITS.md and a licenses/ folder with the original
     license files, next to Home_House.glb and items.json (the item names the game reads), in
     release_assets/house/. Optionally zips that folder.
  4. Writes credits_report.txt: items or sources without a license, license files in an unknown layout, licenses
     with extra conditions (grouped by the condition), and items that were not found in the house.

Settings are in credits/item_sources.json (which source an item came from when its folder has another name, and
section overrides), credits/credits_manual.json (sources without a readable license file) and
credits/credits_extra.json (animations, avatars and software).
"""

import json
import re
import shutil
import struct
import zipfile
from datetime import datetime, timezone
from pathlib import Path

GAME_DIR = Path(__file__).resolve().parents[1]
MODELS_DIR = GAME_DIR / "rooms_scenes_models"
APPLIANCES_DIR = MODELS_DIR / "House_appliances"
ITEM_GLB_DIR = APPLIANCES_DIR / "modified_glb"
ITEMS_JSON = ITEM_GLB_DIR / "items.json"
LICENSE_FOLDER_PARENTS = [APPLIANCES_DIR, MODELS_DIR / "House_fence_gate_garden"]
HOUSE_DIR = MODELS_DIR / "Current_Modified_Home_house"
HOUSE_GLB = HOUSE_DIR / "Home_House.glb"
HOUSE_STRUCTURE = HOUSE_DIR / "Home_House_structure.json"
CONFIG_DIR = Path(__file__).resolve().parent / "credits"
OUTPUT_DIR = GAME_DIR / "release_assets" / "house"
ZIP_PATH = GAME_DIR / "release_assets" / "house_assets.zip"

COPY_HOUSE_GLB = True
MAKE_ZIP = True # Set True to compress the house for real release.

NOTICE = (
    "The following assets are based on models created by their respective authors. Assets may have been "
    "modified for integration into this project, including texture optimization, mesh simplification, "
    "geometry removal, material adjustments, and other modifications."
)

PERMISSIVE_LICENSES = {"CC BY 4.0", "CC BY", "CC0 1.0", "CC0"}

# Sections of the Credits page, in display order.
SECTION_ORDER = [
    "Buildings and outdoors", "Vehicles", "Nature", "Furniture", "Appliances", "Electronics", "Kitchenware",
    "Food", "Clothing and accessories", "Lighting", "Decor and household",
]
OTHER_SECTION = "Other"

# A model goes into the first section (in this order) with a word that is also one of the words of its source
# name, title or item names. A trailing "s" or "es" on a word is ignored.
SECTION_WORDS = [
    ("Vehicles", ["car", "bike", "eagle", "suzuki", "pram"]),
    ("Lighting", ["lamp", "light"]),
    ("Electronics", ["tv", "computer", "laptop", "phone", "telephone", "station", "ps5", "controller", "remote",
                     "outlet", "switch"]),
    ("Appliances", ["fridge", "freezer", "oven", "microwave", "dishwasher", "washer", "dryer", "stove", "hood",
                    "coffee", "espresso", "toaster", "kettle", "blender", "mixer", "condition", "radiator",
                    "vacuum", "treadmill"]),
    ("Kitchenware", ["cutlery", "silverware", "pots", "pans", "dish", "tea", "knife", "board", "utensil", "spice",
                     "shaker", "bread", "basket", "milk", "wine", "glass", "bin"]),
    ("Furniture", ["sofa", "bed", "table", "chair", "cabinet", "wardrobe", "closet", "shelf", "bookshelf", "desk",
                   "crib", "rack", "dresser", "study", "bench", "carpet", "fireplace", "piano", "shower", "bath",
                   "bathroom", "toilet", "sink"]),
    ("Clothing and accessories", ["cloth", "sock", "shoe", "bag", "backpack", "boxer", "panties", "bra", "shirt",
                                  "hanger", "pants", "suitcase", "mannequin"]),
    ("Decor and household", ["clock", "calendar", "deskcalendar", "book", "broom", "mop", "towel", "paper", "handle",
                             "lock"]),
    ("Nature", ["tree", "bush", "grass", "plant", "rose"]),
    ("Buildings and outdoors", ["house", "shed", "gate", "wall", "brick", "fence", "pool", "asphalt", "garden",
                                "tile", "market", "grill", "gazebo"]),
    ("Food", ["sausage", "meat", "beef", "steak", "chicken", "lamb", "chop", "fillet", "thigh", "yogurt", "yoghurt",
              "butter", "egg", "vegetable", "fruit"]),
]


def read_glb_json(path):
    """The JSON part of a .glb file (its first chunk), without loading the binary data."""
    with open(path, "rb") as handle:
        magic, _version, _length = struct.unpack("<4sII", handle.read(12))
        if magic != b"glTF":
            raise ValueError("not a .glb file")
        chunk_length, chunk_type = struct.unpack("<II", handle.read(8))
        if chunk_type != 0x4E4F534A:
            raise ValueError("first chunk is not JSON")
        return json.loads(handle.read(chunk_length).decode("utf-8"))


def base_name(name):
    """A Blender duplicate name without its .001 style suffix."""
    return re.sub(r"\.\d{3}$", "", name)


def slug(text):
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")


def clean_title(title):
    """A model title without a dangling dash at its end."""
    return re.sub(r"\s*[-\u2013\u2014]\s*$", "", title.strip())


def normalise_license(name):
    """'CC-BY-SA-4.0' -> 'CC BY-SA 4.0', 'CC-BY' -> 'CC BY'; other names are kept as they are."""
    match = re.fullmatch(r"CC-(BY(?:-(?:NC|SA|ND))*)(?:-(\d\.\d))?", name.strip(), re.IGNORECASE)
    if match:
        return f"CC {match.group(1).upper()}" + (f" {match.group(2)}" if match.group(2) else "")
    return name.strip()


def parse_license_text(text, fallback_title=""):
    """
    The fields of a license file in the Sketchfab layout ('* title:', '* license type:') or in the short Fab
    layout ('Licence:', 'Creator:', 'Link:'), or None when no license can be read from it. The Fab layout has no
    title, so the fallback title is used.
    """
    def field(*labels):
        for label in labels:
            found = re.search(rf"^\*?[ \t]*{label}[ \t]*:[ \t]*(.+?)[ \t]*$", text, re.MULTILINE | re.IGNORECASE)
            if found:
                return found.group(1)
        return ""

    title = field("title") or fallback_title
    source = field("source", "link")
    author_line = field("author", "creator")
    license_line = field("license type", "licence", "license")
    if not title or not license_line:
        return None
    author_match = re.fullmatch(r"(.*?)\s*\((https?://\S+)\)", author_line)
    author, author_url = (author_match.group(1), author_match.group(2)) if author_match else (author_line, "")
    license_match = re.fullmatch(r"(\S+)\s*(?:\((https?://\S+)\))?", license_line)
    license_name = normalise_license(license_match.group(1) if license_match else license_line)
    license_url = license_match.group(2) if license_match and license_match.group(2) else ""
    return {
        "title": title,
        "source": source,
        "author": author,
        "author_url": author_url,
        "license": license_name,
        "license_url": license_url,
    }


def read_license_file(path, problems, fallback_title=""):
    try:
        parsed = parse_license_text(path.read_text(encoding="utf-8", errors="replace"), fallback_title)
    except OSError as error:
        problems.append(f"{path}: cannot be read ({error})")
        return None
    if parsed is None:
        problems.append(str(path))
        return None
    parsed["file"] = path
    return parsed


def find_license_file(folder):
    for path in sorted(folder.iterdir()):
        if path.is_file() and path.name.lower().startswith("license") and path.suffix.lower() == ".txt":
            return path
    return None


def collect_sources(problems):
    """Every readable license: by source folder name, and by the slug of its title."""
    sources = {}
    for parent in LICENSE_FOLDER_PARENTS:
        if not parent.is_dir():
            continue
        for folder in sorted(parent.iterdir()):
            license_path = find_license_file(folder) if folder.is_dir() else None
            if license_path is None:
                continue
            parsed = read_license_file(license_path, problems, folder.name.replace("_", " ").capitalize())
            if parsed is None:
                continue
            sources.setdefault(folder.name.lower(), parsed)
            sources.setdefault(slug(parsed["title"]), parsed)
    return sources


def read_json(path, default):
    if not path.is_file():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def house_object_names():
    structure = json.loads(HOUSE_STRUCTURE.read_text(encoding="utf-8"))
    return {base_name(node.get("name", "")) for node in structure["nodes"]}


def find_items_in_house(house_names):
    """(items found in the house, items not in it, items whose pieces have no distinctive name)."""
    used, unused, undetectable = [], [], []
    for path in sorted(ITEM_GLB_DIR.glob("*.glb")):
        item = path.stem
        try:
            nodes = read_glb_json(path).get("nodes", [])
        except (OSError, ValueError) as error:
            undetectable.append(f"{item} ({error})")
            continue
        pieces = {base_name(node.get("name", "")) for node in nodes}
        distinctive = {name for name in pieces if "__" in name or name == item}
        if not distinctive:
            undetectable.append(item)
        elif distinctive & house_names:
            used.append(item)
        else:
            unused.append(item)
    return used, unused, undetectable


def guess_section(*texts):
    words = set()
    for word in re.findall(r"[a-z0-9]+", " ".join(texts).lower()):
        words.add(word)
        if word.endswith("es"):
            words.add(word[:-2])
        if word.endswith("s"):
            words.add(word[:-1])
    for section, section_words in SECTION_WORDS:
        if words & set(section_words):
            return section
    return OTHER_SECTION


def license_note(license_name):
    """The extra condition of a license, or None for plain CC BY and CC0."""
    if license_name in PERMISSIVE_LICENSES:
        return None
    lower = license_name.lower()
    if "no license named" in lower:
        return "No license named by the author"
    reasons = []
    if lower.startswith("cc") and "-sa" in lower:
        reasons.append("ShareAlike (adaptations must be shared under the same license)")
    if lower.startswith("cc") and "-nc" in lower:
        reasons.append("Non-commercial use only")
    if lower.startswith("cc") and "-nd" in lower:
        reasons.append("No derivatives")
    if "standard" in lower or "custom" in lower:
        reasons.append("Must not be offered as a stand-alone file")
    return " + ".join(reasons) if reasons else "Other license, read it"


def entry_note(data):
    """The note shown with a credit: the entry's own note, plus the ShareAlike statement for ShareAlike licenses."""
    notes = [data.get("note", "")] if data.get("note") else []
    lower = data["license"].lower()
    if lower.startswith("cc") and "-sa" in lower:
        notes.append("Modified for this project. The modified model is shared under the same license.")
    return " ".join(notes)


def main():
    problems, warnings, notes = [], [], []
    config = read_json(CONFIG_DIR / "item_sources.json", {})
    manual = read_json(CONFIG_DIR / "credits_manual.json", {})
    extra = read_json(CONFIG_DIR / "credits_extra.json", {"sections": []})
    sources = collect_sources(problems)

    used, unused, undetectable = find_items_in_house(house_object_names())
    item_sources = config.get("items", {})
    section_overrides = config.get("categories", {})

    # source key -> {"data": license fields, "items": [item names]}
    credits = {}

    def add_source(key, user):
        if key.startswith("manual:"):
            data = manual.get(key[len("manual:"):])
            if data is None:
                warnings.append(f"{user}: '{key}' is not in credits_manual.json")
                return
        else:
            data = sources.get(key.lower())
            if data is None:
                warnings.append(f"{user}: no license found for source '{key}'")
                return
        entry = credits.setdefault(key.lower(), {"data": data, "items": []})
        if user not in entry["items"]:
            entry["items"].append(user)

    for item in used:
        for key in item_sources.get(item, [item]):
            add_source(key, item)
    for key in config.get("base_models", []):
        add_source(key, f"base model {key}")

    sections = {}
    for key, entry in credits.items():
        data = entry["data"]
        title = clean_title(data["title"])
        section = (
            section_overrides.get(key)
            or data.get("category")
            or guess_section(key, title, " ".join(entry["items"]))
        )
        note = license_note(data["license"])
        if note:
            notes.append((note, f"{title} by {data['author']} [{data['license']}] used by: {', '.join(entry['items'])}"))
        sections.setdefault(section, []).append({
            "title": title,
            "author": data["author"],
            "author_url": data.get("author_url", ""),
            "source": data.get("source", ""),
            "license": data["license"],
            "license_url": data.get("license_url", ""),
            "note": entry_note(data),
        })

    ordered = [
        {"name": name, "entries": sorted(sections[name], key=lambda entry: entry["title"].lower())}
        for name in SECTION_ORDER + [OTHER_SECTION] if name in sections
    ]
    ordered.extend(extra.get("sections", []))

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    licenses_dir = OUTPUT_DIR / "licenses"
    if licenses_dir.exists():
        shutil.rmtree(licenses_dir)
    licenses_dir.mkdir()
    for entry in credits.values():
        license_file = entry["data"].get("file")
        if license_file:
            shutil.copyfile(license_file, licenses_dir / f"{slug(entry['data']['title'])}.txt")

    generated = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    (OUTPUT_DIR / "credits.json").write_text(
        json.dumps({"notice": NOTICE, "generated": generated, "sections": ordered}, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    (OUTPUT_DIR / "CREDITS.md").write_text(render_markdown(ordered), encoding="utf-8")
    if COPY_HOUSE_GLB and HOUSE_GLB.is_file():
        shutil.copyfile(HOUSE_GLB, OUTPUT_DIR / HOUSE_GLB.name)
    elif COPY_HOUSE_GLB:
        warnings.append(f"{HOUSE_GLB} not found, the house file was not copied")
    if ITEMS_JSON.is_file():
        shutil.copyfile(ITEMS_JSON, OUTPUT_DIR / ITEMS_JSON.name)
    else:
        warnings.append(f"{ITEMS_JSON} not found, the game cannot tell which house objects are items")

    report = render_report(used, unused, undetectable, credits, problems, warnings, notes)
    (OUTPUT_DIR.parent / "credits_report.txt").write_text(report, encoding="utf-8")
    if MAKE_ZIP:
        make_zip()
    print(report)
    print(f"Written to {OUTPUT_DIR}")


def render_markdown(sections):
    lines = ["# Third-Party Asset Credits", "", NOTICE, ""]
    for section in sections:
        lines += [f"## {section['name']}", ""]
        for entry in section["entries"]:
            author = f"{entry['author']} ({entry['author_url']})" if entry.get("author_url") else entry["author"]
            license_text = f"{entry['license']} ({entry['license_url']})" if entry.get("license_url") else entry["license"]
            lines += [f"### {entry['title']}", f"- Creator: {author}"]
            if entry.get("source"):
                lines.append(f"- Source: {entry['source']}")
            lines.append(f"- License: {license_text}")
            if entry.get("note"):
                lines.append(f"- Note: {entry['note']}")
            lines.append("")
    return "\n".join(lines)


def render_report(used, unused, undetectable, credits, problems, warnings, notes):
    def block(title, lines):
        return [f"{title} ({len(lines)})"] + [f"  - {line}" for line in lines] + [""]

    shared = [f"{entry['data']['title']}: {', '.join(entry['items'])}" for entry in credits.values() if len(entry["items"]) > 1]
    out = [f"Credits report, {datetime.now().strftime('%Y-%m-%d %H:%M')}", ""]
    out += block("Missing licenses and sources", warnings)
    out.append(f"Licenses with extra conditions, for information ({len(notes)})")
    for reason in sorted({reason for reason, _text in notes}):
        out.append(f"  {reason}:")
        out += [f"    - {text}" for found, text in sorted(notes) if found == reason]
    out.append("")
    out += block("License files in another layout (only a problem when an item or base model needs one)", problems)
    out += block("Items whose pieces have no distinctive name (cannot be checked against the house)", undetectable)
    out += block("Items in House_appliances/modified_glb that are NOT in the baked house (not credited)", unused)
    out += block("Sources that cover more than one item", shared)
    out += [f"Items found in the house: {len(used)}; credit entries: {len(credits)}"]
    return "\n".join(out) + "\n"


def make_zip():
    ZIP_PATH.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(ZIP_PATH, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(OUTPUT_DIR.rglob("*")):
            if path.is_file():
                archive.write(path, path.relative_to(OUTPUT_DIR).as_posix())


if __name__ == "__main__":
    main()
