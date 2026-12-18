"""Extracts the scene description (the JSON chunk) from .glb files.

A .glb packs the scene structure (nodes, meshes, materials, animations,
skins, accessors) together with all geometry and texture data. The structure
alone is a few megabytes, so writing it out next to the .glb makes the scene
inspectable without opening the large binary file.

Run without arguments (for example with the Run button in VS Code) to process
every scene in SCENES: the structure of each is written beside it as
<name>_structure.json, and for the scenes marked with geometry a
<name>_geometry.glb is written as well (the same scene without pictures, see
glb_geometry_only.py).

Usage:
    python tools/glb_to_json.py                      # every scene in SCENES
    python tools/glb_to_json.py path/to/model.glb    # only this .glb (structure only)
"""
import json
import struct
import sys
from pathlib import Path

from glb_geometry_only import make_geometry_only, read_glb, write_glb

GAME_TEST = Path(__file__).resolve().parent.parent
MODELS = GAME_TEST / "rooms_scenes_models"

# (path of the .glb, whether to also write the geometry-only copy)
SCENES = [
    (MODELS / "glb" / "My_City.glb", False),
    (MODELS / "Current_Modified_Home_house" / "Home_House.glb", True),
]
GLB_MAGIC = b"glTF"
JSON_CHUNK_TYPE = 0x4E4F534A


def extract_structure(glb_path: Path) -> dict:
    with open(glb_path, "rb") as f:
        magic, _version, _length = struct.unpack("<4sII", f.read(12))
        if magic != GLB_MAGIC:
            raise SystemExit(f"{glb_path} is not a .glb file.")
        chunk_length, chunk_type = struct.unpack("<II", f.read(8))
        if chunk_type != JSON_CHUNK_TYPE:
            raise SystemExit(f"{glb_path}: the first chunk is not the JSON description.")
        return json.loads(f.read(chunk_length))


def write_structure(glb_path: Path) -> None:
    structure = extract_structure(glb_path)
    out_path = glb_path.with_name(glb_path.stem + "_structure.json")
    out_path.write_text(json.dumps(structure, separators=(",", ":")), encoding="utf-8")
    print(
        f"{glb_path.name}: {len(structure.get('nodes', []))} nodes, "
        f"{len(structure.get('meshes', []))} meshes, "
        f"{len(structure.get('materials', []))} materials, "
        f"{len(structure.get('animations', []))} animations"
    )
    print(f"Wrote {out_path} ({out_path.stat().st_size / 1e6:.1f} MB)")


def write_geometry(glb_path: Path) -> None:
    structure, binary = read_glb(glb_path)
    geometry = make_geometry_only(structure, binary)
    out_path = glb_path.with_name(glb_path.stem + "_geometry.glb")
    write_glb(out_path, structure, geometry)
    print(f"Wrote {out_path} ({glb_path.stat().st_size / 1e6:.1f} MB -> {out_path.stat().st_size / 1e6:.1f} MB)")


def main() -> None:
    if len(sys.argv) > 1:
        write_structure(Path(sys.argv[1]))
        return
    for glb_path, with_geometry in SCENES:
        if not glb_path.exists():
            print(f"Skipped {glb_path}: file not found.")
            continue
        write_structure(glb_path)
        if with_geometry:
            write_geometry(glb_path)


if __name__ == "__main__":
    main()
