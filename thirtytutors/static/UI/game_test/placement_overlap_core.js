// Segment tests against a triangle mesh for the overlap warning (placement_overlap.js): a uniform grid over
// the triangles of one mesh, built once, answers "where does this short segment first cross the mesh?"
// without testing every triangle. Pure functions on typed arrays; no three.js.

const MAX_CELLS_PER_AXIS = 96;
const MIN_EXTENT = 1e-3;

/**
 * @param {ArrayLike<number>} position x, y, z of every vertex, one after the other
 * @param {ArrayLike<number> | null} index three vertex numbers per triangle; null when the vertices are already in triangle order
 * @returns {object | null} the grid; null for a mesh without triangles
 */
export function buildGrid(position, index) {
  const vertexCount = Math.floor(position.length / 3);
  const triCount = index ? Math.floor(index.length / 3) : Math.floor(vertexCount / 3);
  if (!triCount) return null;
  const corner = (tri, k) => (index ? index[tri * 3 + k] : tri * 3 + k);

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < vertexCount; v++) {
    for (let a = 0; a < 3; a++) {
      const value = position[v * 3 + a];
      if (value < min[a]) min[a] = value;
      if (value > max[a]) max[a] = value;
    }
  }
  const size = [0, 1, 2].map((a) => Math.max(max[a] - min[a], MIN_EXTENT));
  const longest = Math.max(size[0], size[1], size[2]);
  const ideal = Math.cbrt((size[0] * size[1] * size[2]) / Math.max(triCount / 2, 1));
  const cell = Math.max(ideal, longest / MAX_CELLS_PER_AXIS);
  const dims = size.map((s) => Math.min(MAX_CELLS_PER_AXIS, Math.max(1, Math.ceil(s / cell))));
  const inv = [0, 1, 2].map((a) => dims[a] / size[a]);
  const cellCount = dims[0] * dims[1] * dims[2];

  const range = (tri, out) => {
    for (let a = 0; a < 3; a++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let k = 0; k < 3; k++) {
        const value = position[corner(tri, k) * 3 + a];
        if (value < lo) lo = value;
        if (value > hi) hi = value;
      }
      out[a] = Math.min(dims[a] - 1, Math.max(0, Math.floor((lo - min[a]) * inv[a])));
      out[3 + a] = Math.min(dims[a] - 1, Math.max(0, Math.floor((hi - min[a]) * inv[a])));
    }
  };

  const bounds = new Int32Array(6);
  const start = new Int32Array(cellCount + 1);
  for (let tri = 0; tri < triCount; tri++) {
    range(tri, bounds);
    for (let z = bounds[2]; z <= bounds[5]; z++) {
      for (let y = bounds[1]; y <= bounds[4]; y++) {
        const row = dims[0] * (y + dims[1] * z);
        for (let x = bounds[0]; x <= bounds[3]; x++) start[row + x + 1] += 1;
      }
    }
  }
  for (let i = 0; i < cellCount; i++) start[i + 1] += start[i];
  const fill = start.slice(0, cellCount);
  const entries = new Int32Array(start[cellCount]);
  for (let tri = 0; tri < triCount; tri++) {
    range(tri, bounds);
    for (let z = bounds[2]; z <= bounds[5]; z++) {
      for (let y = bounds[1]; y <= bounds[4]; y++) {
        const row = dims[0] * (y + dims[1] * z);
        for (let x = bounds[0]; x <= bounds[3]; x++) entries[fill[row + x]++] = tri;
      }
    }
  }
  return { position, index, triCount, min, max, size, dims, inv, start, entries, stamp: new Int32Array(triCount), counter: 0 };
}

// Where the segment from a to b crosses triangle (v0, v1, v2), as a fraction of the segment (0 to 1); -1 when it does not.
// The triangle counts from both sides.
function crossing(ax, ay, az, dx, dy, dz, p, i0, i1, i2) {
  const e1x = p[i1] - p[i0], e1y = p[i1 + 1] - p[i0 + 1], e1z = p[i1 + 2] - p[i0 + 2];
  const e2x = p[i2] - p[i0], e2y = p[i2 + 1] - p[i0 + 1], e2z = p[i2 + 2] - p[i0 + 2];
  const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-14) return -1;
  const invDet = 1 / det;
  const tx = ax - p[i0], ty = ay - p[i0 + 1], tz = az - p[i0 + 2];
  const u = (tx * px + ty * py + tz * pz) * invDet;
  if (u < 0 || u > 1) return -1;
  const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * invDet;
  if (v < 0 || u + v > 1) return -1;
  const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
  return t < 0 || t > 1 ? -1 : t;
}

/**
 * The first triangle the segment from `a` to `b` crosses, nearest to `a`.
 * @param {object} grid from buildGrid
 * @param {ArrayLike<number>} a start, in the mesh's own coordinates
 * @param {ArrayLike<number>} b end
 * @returns {{t: number, tri: number} | null} t is the fraction of the way from a to b
 */
export function firstCrossing(grid, a, b) {
  const { min, max, dims, inv, start, entries, position, index } = grid;
  const lo = [0, 0, 0];
  const hi = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const low = Math.min(a[k], b[k]);
    const high = Math.max(a[k], b[k]);
    if (high < min[k] || low > max[k]) return null;
    lo[k] = Math.min(dims[k] - 1, Math.max(0, Math.floor((low - min[k]) * inv[k])));
    hi[k] = Math.min(dims[k] - 1, Math.max(0, Math.floor((high - min[k]) * inv[k])));
  }
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  grid.counter += 1;
  const stamp = grid.stamp;
  const mark = grid.counter;
  let bestT = Infinity;
  let bestTri = -1;
  for (let z = lo[2]; z <= hi[2]; z++) {
    for (let y = lo[1]; y <= hi[1]; y++) {
      const row = dims[0] * (y + dims[1] * z);
      for (let x = lo[0]; x <= hi[0]; x++) {
        for (let e = start[row + x]; e < start[row + x + 1]; e++) {
          const tri = entries[e];
          if (stamp[tri] === mark) continue;
          stamp[tri] = mark;
          const i0 = (index ? index[tri * 3] : tri * 3) * 3;
          const i1 = (index ? index[tri * 3 + 1] : tri * 3 + 1) * 3;
          const i2 = (index ? index[tri * 3 + 2] : tri * 3 + 2) * 3;
          const t = crossing(a[0], a[1], a[2], dx, dy, dz, position, i0, i1, i2);
          if (t >= 0 && t < bestT) {
            bestT = t;
            bestTri = tri;
          }
        }
      }
    }
  }
  return bestTri < 0 ? null : { t: bestT, tri: bestTri };
}

/** The unit normal of triangle `tri` in the mesh's own coordinates, written into `out`. */
export function triangleNormal(grid, tri, out) {
  const { position, index } = grid;
  const i0 = (index ? index[tri * 3] : tri * 3) * 3;
  const i1 = (index ? index[tri * 3 + 1] : tri * 3 + 1) * 3;
  const i2 = (index ? index[tri * 3 + 2] : tri * 3 + 2) * 3;
  const e1x = position[i1] - position[i0], e1y = position[i1 + 1] - position[i0 + 1], e1z = position[i1 + 2] - position[i0 + 2];
  const e2x = position[i2] - position[i0], e2y = position[i2 + 1] - position[i0 + 1], e2z = position[i2 + 2] - position[i0 + 2];
  const x = e1y * e2z - e1z * e2y, y = e1z * e2x - e1x * e2z, z = e1x * e2y - e1y * e2x;
  const length = Math.hypot(x, y, z) || 1;
  out[0] = x / length;
  out[1] = y / length;
  out[2] = z / length;
  return out;
}

/** 0..5 for +x, -x, +y, -y, +z, -z: the side of a box that a direction points to most. */
export function faceOfDirection(x, y, z) {
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
  if (ax >= ay && ax >= az) return x >= 0 ? 0 : 1;
  if (ay >= az) return y >= 0 ? 2 : 3;
  return z >= 0 ? 4 : 5;
}
