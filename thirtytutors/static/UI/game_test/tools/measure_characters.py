"""Measures every character model and writes the numbers to a JSON file.

Reads the scene description inside each character's .glb (no 3D engine and
no Blender needed), computes world positions of the rig's joints in the
model's rest pose, and records the sizes that matter for fitting a character
to a vehicle seat or any other furniture:

  height_m                  total height, hair included
  hips_height_m             hips joint above the floor
  head_top_above_hips_m     how far the top of the head is above the hips
                            (the headroom a seated character needs)
  thigh_m / shin_m          hip-to-knee and knee-to-ankle lengths
  leg_reach_m               hip-to-ankle straight-line length (thigh + shin)
  ankle_height_m            ankle joint above the floor
  upper_arm_m / forearm_m   shoulder-to-elbow and elbow-to-wrist lengths
  arm_reach_m               shoulder-to-wrist straight-line length
  shoulder_width_m          distance between the two shoulder joints
  hip_width_m               distance between the two hip joints
  bounds_x_m / bounds_z_m   width and depth of the whole model in its rest pose

Usage:
    python tools/measure_characters.py
    python tools/measure_characters.py path/to/characters_folder output.json

Run it from the game_test folder.

By default it scans the `charachters` folder in game_test (every
.glb below it) and writes character_measurements.json there.
"""
import json
import math
import re
import struct
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
DEFAULT_CHARACTERS = HERE / "charachters"
DEFAULT_OUTPUT = HERE / "character_measurements.json"
GLB_MAGIC = b"glTF"
JSON_CHUNK_TYPE = 0x4E4F534A
RIG_PREFIX = re.compile(r"^mixamorig[:_]?", re.IGNORECASE)


def read_glb_structure(path):
    with open(path, "rb") as f:
        magic, _version, _length = struct.unpack("<4sII", f.read(12))
        if magic != GLB_MAGIC:
            raise ValueError("not a .glb file")
        chunk_length, chunk_type = struct.unpack("<II", f.read(8))
        if chunk_type != JSON_CHUNK_TYPE:
            raise ValueError("the first chunk is not the JSON description")
        return json.loads(f.read(chunk_length))


def identity():
    return [[1.0 if r == c else 0.0 for c in range(4)] for r in range(4)]


def multiply(a, b):
    return [[sum(a[r][k] * b[k][c] for k in range(4)) for c in range(4)] for r in range(4)]


def local_matrix(node):
    if "matrix" in node:
        m = node["matrix"]
        return [[m[c * 4 + r] for c in range(4)] for r in range(4)]
    tx, ty, tz = node.get("translation", (0.0, 0.0, 0.0))
    x, y, z, w = node.get("rotation", (0.0, 0.0, 0.0, 1.0))
    sx, sy, sz = node.get("scale", (1.0, 1.0, 1.0))
    rotation = [
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ]
    scales = (sx, sy, sz)
    m = identity()
    for r in range(3):
        for c in range(3):
            m[r][c] = rotation[r][c] * scales[c]
    m[0][3], m[1][3], m[2][3] = tx, ty, tz
    return m


def transform(m, p):
    return tuple(m[r][0] * p[0] + m[r][1] * p[1] + m[r][2] * p[2] + m[r][3] for r in range(3))


def distance(a, b):
    return math.dist(a, b)


def measure(structure):
    nodes = structure["nodes"]
    parent = {}
    for index, node in enumerate(nodes):
        for child in node.get("children", []):
            parent[child] = index

    world = {}

    def world_matrix(index):
        if index not in world:
            local = local_matrix(nodes[index])
            world[index] = multiply(world_matrix(parent[index]), local) if index in parent else local
        return world[index]

    joints = {}
    for index, node in enumerate(nodes):
        name = RIG_PREFIX.sub("", node.get("name", ""))
        if name and name not in joints:
            joints[name] = transform(world_matrix(index), (0.0, 0.0, 0.0))

    low = [math.inf] * 3
    high = [-math.inf] * 3
    accessors = structure.get("accessors", [])
    meshes = structure.get("meshes", [])
    for index, node in enumerate(nodes):
        if "mesh" not in node:
            continue
        matrix = world_matrix(index)
        for primitive in meshes[node["mesh"]]["primitives"]:
            accessor = accessors[primitive["attributes"]["POSITION"]]
            if "min" not in accessor or "max" not in accessor:
                continue
            for cx in (accessor["min"][0], accessor["max"][0]):
                for cy in (accessor["min"][1], accessor["max"][1]):
                    for cz in (accessor["min"][2], accessor["max"][2]):
                        point = transform(matrix, (cx, cy, cz))
                        for axis in range(3):
                            low[axis] = min(low[axis], point[axis])
                            high[axis] = max(high[axis], point[axis])
    if low[0] == math.inf:
        raise ValueError("no mesh geometry found")

    floor = low[1]
    result = {
        "height_m": high[1] - low[1],
        "bounds_x_m": high[0] - low[0],
        "bounds_z_m": high[2] - low[2],
    }

    def joint(name):
        return joints.get(name)

    hips = joint("Hips")
    if hips:
        result["hips_height_m"] = hips[1] - floor
        result["head_top_above_hips_m"] = high[1] - hips[1]
    segments = {
        "thigh_m": ("LeftUpLeg", "LeftLeg"),
        "shin_m": ("LeftLeg", "LeftFoot"),
        "leg_reach_m": ("LeftUpLeg", "LeftFoot"),
        "upper_arm_m": ("LeftArm", "LeftForeArm"),
        "forearm_m": ("LeftForeArm", "LeftHand"),
        "arm_reach_m": ("LeftArm", "LeftHand"),
        "shoulder_width_m": ("LeftArm", "RightArm"),
        "hip_width_m": ("LeftUpLeg", "RightUpLeg"),
    }
    for key, (a, b) in segments.items():
        if joint(a) and joint(b):
            result[key] = distance(joint(a), joint(b))
    if joint("LeftFoot"):
        result["ankle_height_m"] = joint("LeftFoot")[1] - floor
    return {key: round(value, 4) for key, value in result.items()}


def main():
    characters_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_CHARACTERS
    output = Path(sys.argv[2]) if len(sys.argv) > 2 else DEFAULT_OUTPUT
    files = sorted(characters_dir.rglob("*.glb"))
    if not files:
        raise SystemExit(f"No .glb files found under {characters_dir}")

    measurements = {}
    for path in files:
        name = path.parent.name if path.parent != characters_dir else path.stem
        try:
            measurements[name] = measure(read_glb_structure(path))
        except Exception as error:
            print(f"  skipped {path.name}: {error}")

    summary = {}
    if measurements:
        by_height = sorted(measurements, key=lambda n: measurements[n]["height_m"])
        summary["shortest"] = by_height[0]
        summary["tallest"] = by_height[-1]
        for key in ("height_m", "hips_height_m", "head_top_above_hips_m", "leg_reach_m", "arm_reach_m"):
            values = [m[key] for m in measurements.values() if key in m]
            if values:
                summary[key] = {"min": min(values), "max": max(values)}

    output.write_text(json.dumps({"summary": summary, "characters": measurements}, indent=2), encoding="utf-8")

    print(f"{'character':<22}{'height':>8}{'hips':>8}{'head-hips':>11}{'leg':>8}{'arm':>8}")
    for name in sorted(measurements, key=lambda n: measurements[n]["height_m"]):
        m = measurements[name]
        print(
            f"{name:<22}{m['height_m']:>8.3f}{m.get('hips_height_m', 0):>8.3f}"
            f"{m.get('head_top_above_hips_m', 0):>11.3f}{m.get('leg_reach_m', 0):>8.3f}{m.get('arm_reach_m', 0):>8.3f}"
        )
    print(f"\n{len(measurements)} characters measured; wrote {output}")


if __name__ == "__main__":
    main()
