"""Writes a copy of a .glb that keeps the scene and its geometry but no pictures.

A finished scene such as the house is mostly texture data, which makes the file
too large to copy around for inspection. The geometry (positions, triangles,
skins, animations) is a small part of it. This tool keeps the whole scene
description and every buffer that geometry or animation needs, and removes the
images, textures and samplers together with every reference to them, so the
result still opens in a glTF viewer or loader, with flat material colours.

Usage:
    python tools/glb_geometry_only.py path/to/model.glb

The result is written beside the input as <name>_geometry.glb.
"""
import json
import struct
import sys
from pathlib import Path

GLB_MAGIC = b"glTF"
JSON_CHUNK = 0x4E4F534A
BIN_CHUNK = 0x004E4942


def read_glb(path: Path):
    data = path.read_bytes()
    magic, _version, _length = struct.unpack_from("<4sII", data, 0)
    if magic != GLB_MAGIC:
        raise SystemExit(f"{path} is not a .glb file.")
    offset = 12
    structure = None
    binary = b""
    while offset < len(data):
        length, kind = struct.unpack_from("<II", data, offset)
        chunk = data[offset + 8 : offset + 8 + length]
        if kind == JSON_CHUNK:
            structure = json.loads(chunk)
        elif kind == BIN_CHUNK:
            binary = chunk
        offset += 8 + length
    if structure is None:
        raise SystemExit(f"{path}: no JSON chunk.")
    return structure, binary


def strip_texture_references(value):
    """Removes every *Texture entry (baseColorTexture, normalTexture, ...) from a material."""
    if isinstance(value, dict):
        for key in [k for k in value if k.lower().endswith("texture")]:
            del value[key]
        for item in value.values():
            strip_texture_references(item)
    elif isinstance(value, list):
        for item in value:
            strip_texture_references(item)


def used_buffer_views(structure):
    used = set()
    for accessor in structure.get("accessors", []):
        if "bufferView" in accessor:
            used.add(accessor["bufferView"])
        sparse = accessor.get("sparse")
        if sparse:
            used.add(sparse["indices"]["bufferView"])
            used.add(sparse["values"]["bufferView"])
    for mesh in structure.get("meshes", []):
        for primitive in mesh.get("primitives", []):
            draco = primitive.get("extensions", {}).get("KHR_draco_mesh_compression")
            if draco:
                used.add(draco["bufferView"])
    return used


def make_geometry_only(structure, binary):
    for key in ("images", "textures", "samplers"):
        structure.pop(key, None)
    for material in structure.get("materials", []):
        strip_texture_references(material)
    for key in ("extensionsUsed", "extensionsRequired"):
        if key in structure:
            structure[key] = [n for n in structure[key] if "texture" not in n.lower()]
            if not structure[key]:
                del structure[key]

    keep = sorted(used_buffer_views(structure))
    new_index = {old: new for new, old in enumerate(keep)}
    out = bytearray()
    views = []
    for old in keep:
        view = dict(structure["bufferViews"][old])
        start = view.get("byteOffset", 0)
        chunk = binary[start : start + view["byteLength"]]
        while len(out) % 4:
            out.append(0)
        view["buffer"] = 0
        view["byteOffset"] = len(out)
        out += chunk
        views.append(view)
    while len(out) % 4:
        out.append(0)

    for accessor in structure.get("accessors", []):
        if "bufferView" in accessor:
            accessor["bufferView"] = new_index[accessor["bufferView"]]
        sparse = accessor.get("sparse")
        if sparse:
            sparse["indices"]["bufferView"] = new_index[sparse["indices"]["bufferView"]]
            sparse["values"]["bufferView"] = new_index[sparse["values"]["bufferView"]]
    for mesh in structure.get("meshes", []):
        for primitive in mesh.get("primitives", []):
            draco = primitive.get("extensions", {}).get("KHR_draco_mesh_compression")
            if draco:
                draco["bufferView"] = new_index[draco["bufferView"]]

    structure["bufferViews"] = views
    structure["buffers"] = [{"byteLength": len(out)}]
    return bytes(out)


def write_glb(path: Path, structure, binary):
    text = json.dumps(structure, separators=(",", ":")).encode("utf-8")
    text += b" " * (-len(text) % 4)
    chunks = struct.pack("<II", len(text), JSON_CHUNK) + text
    if binary:
        chunks += struct.pack("<II", len(binary), BIN_CHUNK) + binary
    path.write_bytes(struct.pack("<4sII", GLB_MAGIC, 2, 12 + len(chunks)) + chunks)


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit("Usage: python tools/glb_geometry_only.py path/to/model.glb")
    source = Path(sys.argv[1])
    structure, binary = read_glb(source)
    geometry = make_geometry_only(structure, binary)
    target = source.with_name(source.stem + "_geometry.glb")
    write_glb(target, structure, geometry)
    print(
        f"{source.name}: {source.stat().st_size / 1e6:.1f} MB -> "
        f"{target.name}: {target.stat().st_size / 1e6:.1f} MB"
    )


if __name__ == "__main__":
    main()
