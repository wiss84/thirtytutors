// Decides which triangles of the house belong to the old items that new pieces
// replace. Works on plain arrays in game-world coordinates (y up); the rules are the
// same as in blender_scripts/blender_place_house_items.py, which cuts the same
// triangles out of the Blender file.
//
// A group is the set of meshes that make up one Blender object: its triangles are
// connected by shared (welded) vertices into loose parts ("islands").
//
// Region kinds:
//   aabb      { kind: 'aabb', lo: [x, y, z], hi: [x, y, z] }
//             - an island completely inside the box (plus the margins below) is removed whole;
//             - other triangles completely inside the box are removed, except those within
//               FUSED_BOTTOM_SKIP of the bottom of the box (the floor).
//   oriented  { kind: 'oriented', inverse: [16 numbers], lo, hi }
//             - triangles whose centre is inside the unit box (x, z in -0.5..0.5, y in 0..1)
//               after `inverse` (world -> box-local, column-major 4x4) are removed; lo/hi is
//               the world-space bounding box of the oriented box.

export const RULES = {
  WELD: 1e-4,
  SIDE_MARGIN: 0.06,
  TOP_MARGIN: 0.05,
  BOTTOM_TOLERANCE: 0.03,
  FUSED_BOTTOM_SKIP: 0.02,
};

// parts: [{ world: Float64Array (x, y, z per vertex), index: Uint32Array (3 per triangle) }]
export function prepareGroup(parts) {
  const weldIds = new Map();
  let nextWeld = 0;
  let triangleTotal = 0;
  for (const part of parts) triangleTotal += part.index.length / 3;

  const offsets = [];
  const corners = new Int32Array(triangleTotal * 3);
  const tmin = new Float64Array(triangleTotal * 3);
  const tmax = new Float64Array(triangleTotal * 3);
  const tcen = new Float64Array(triangleTotal * 3);
  const groupMin = [Infinity, Infinity, Infinity];
  const groupMax = [-Infinity, -Infinity, -Infinity];
  let tri = 0;
  for (const part of parts) {
    offsets.push(tri);
    const { world, index } = part;
    const vertexCount = world.length / 3;
    const weld = new Int32Array(vertexCount);
    for (let v = 0; v < vertexCount; v++) {
      const key = `${Math.round(world[v * 3] / RULES.WELD)},${Math.round(world[v * 3 + 1] / RULES.WELD)},${Math.round(world[v * 3 + 2] / RULES.WELD)}`;
      let id = weldIds.get(key);
      if (id === undefined) {
        id = nextWeld++;
        weldIds.set(key, id);
      }
      weld[v] = id;
    }
    for (let t = 0; t < index.length / 3; t++, tri++) {
      for (let axis = 0; axis < 3; axis++) {
        let lo = Infinity;
        let hi = -Infinity;
        let sum = 0;
        for (let k = 0; k < 3; k++) {
          const value = world[index[t * 3 + k] * 3 + axis];
          if (value < lo) lo = value;
          if (value > hi) hi = value;
          sum += value;
        }
        tmin[tri * 3 + axis] = lo;
        tmax[tri * 3 + axis] = hi;
        tcen[tri * 3 + axis] = sum / 3;
        if (lo < groupMin[axis]) groupMin[axis] = lo;
        if (hi > groupMax[axis]) groupMax[axis] = hi;
      }
      for (let k = 0; k < 3; k++) corners[tri * 3 + k] = weld[index[t * 3 + k]];
    }
  }
  offsets.push(tri);

  const parent = new Int32Array(nextWeld);
  for (let i = 0; i < nextWeld; i++) parent[i] = i;
  const find = (a) => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }
    return a;
  };
  for (let t = 0; t < triangleTotal; t++) {
    const root = find(corners[t * 3]);
    for (let k = 1; k < 3; k++) {
      const other = find(corners[t * 3 + k]);
      if (other !== root) parent[other] = root;
    }
  }
  const labelOfRoot = new Map();
  const labels = new Int32Array(triangleTotal);
  for (let t = 0; t < triangleTotal; t++) {
    const root = find(corners[t * 3]);
    let label = labelOfRoot.get(root);
    if (label === undefined) {
      label = labelOfRoot.size;
      labelOfRoot.set(root, label);
    }
    labels[t] = label;
  }
  const islands = labelOfRoot.size;
  const islandMin = new Float64Array(islands * 3).fill(Infinity);
  const islandMax = new Float64Array(islands * 3).fill(-Infinity);
  for (let t = 0; t < triangleTotal; t++) {
    const l = labels[t] * 3;
    for (let axis = 0; axis < 3; axis++) {
      if (tmin[t * 3 + axis] < islandMin[l + axis]) islandMin[l + axis] = tmin[t * 3 + axis];
      if (tmax[t * 3 + axis] > islandMax[l + axis]) islandMax[l + axis] = tmax[t * 3 + axis];
    }
  }
  return { offsets, triangleTotal, tmin, tmax, tcen, labels, islands, islandMin, islandMax, groupMin, groupMax };
}

function regionTouchesGroup(group, region) {
  for (let axis = 0; axis < 3; axis++) {
    if (group.groupMax[axis] < region.lo[axis] - 0.2 || group.groupMin[axis] > region.hi[axis] + 0.2) return false;
  }
  return true;
}

// Returns a Uint8Array with 1 for every triangle of the group to remove.
export function computeRemoval(group, regions) {
  const removed = new Uint8Array(group.triangleTotal);
  const { tmin, tmax, tcen, labels, islandMin, islandMax } = group;
  for (const region of regions) {
    if (!regionTouchesGroup(group, region)) continue;
    if (region.kind === 'oriented') {
      const m = region.inverse;
      for (let t = 0; t < group.triangleTotal; t++) {
        const x = tcen[t * 3];
        const y = tcen[t * 3 + 1];
        const z = tcen[t * 3 + 2];
        const lx = m[0] * x + m[4] * y + m[8] * z + m[12];
        const ly = m[1] * x + m[5] * y + m[9] * z + m[13];
        const lz = m[2] * x + m[6] * y + m[10] * z + m[14];
        if (Math.abs(lx) <= 0.5 && ly >= 0 && ly <= 1 && Math.abs(lz) <= 0.5) removed[t] = 1;
      }
      continue;
    }
    const { lo, hi } = region;
    const elo = [lo[0] - RULES.SIDE_MARGIN, lo[1] - RULES.BOTTOM_TOLERANCE, lo[2] - RULES.SIDE_MARGIN];
    const ehi = [hi[0] + RULES.SIDE_MARGIN, hi[1] + RULES.TOP_MARGIN, hi[2] + RULES.SIDE_MARGIN];
    const whole = new Uint8Array(group.islands);
    for (let i = 0; i < group.islands; i++) {
      whole[i] = islandMin[i * 3] >= elo[0] && islandMin[i * 3 + 1] >= elo[1] && islandMin[i * 3 + 2] >= elo[2]
        && islandMax[i * 3] <= ehi[0] && islandMax[i * 3 + 1] <= ehi[1] && islandMax[i * 3 + 2] <= ehi[2] ? 1 : 0;
    }
    const floorY = lo[1] + RULES.FUSED_BOTTOM_SKIP;
    for (let t = 0; t < group.triangleTotal; t++) {
      if (whole[labels[t]]) {
        removed[t] = 1;
        continue;
      }
      if (tmin[t * 3] >= lo[0] && tmax[t * 3] <= hi[0] && tmin[t * 3 + 1] >= floorY && tmax[t * 3 + 1] <= hi[1]
        && tmin[t * 3 + 2] >= lo[2] && tmax[t * 3 + 2] <= hi[2]) removed[t] = 1;
    }
  }
  return removed;
}

// The new index of one part of a group: its triangles without the removed ones.
export function filteredIndex(group, partNumber, index, removed) {
  const start = group.offsets[partNumber];
  const count = group.offsets[partNumber + 1] - start;
  let kept = 0;
  for (let t = 0; t < count; t++) if (!removed[start + t]) kept++;
  if (kept === count) return null;
  const out = new Uint32Array(kept * 3);
  let o = 0;
  for (let t = 0; t < count; t++) {
    if (removed[start + t]) continue;
    out[o++] = index[t * 3];
    out[o++] = index[t * 3 + 1];
    out[o++] = index[t * 3 + 2];
  }
  return out;
}
