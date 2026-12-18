// Occupancy grids and height lookups behind the colliders: the XZ footprint of an object, the
// triangles of a building's structure, the surface-height grid of a building and the ground index.
import * as THREE from "three";

// --- Footprints --------------------------------------------------------
//
// A collider's `box` (an axis-aligned rectangle around the whole object)
// is used to rule out far-away colliders quickly and for camera rays.
// What blocks the character is `grid`: the object's real outline in X/Z
// as a small occupancy grid. It is taken from the object's geometry
// between its base and the height a person occupies, in world space, so
// rotated, tilted and differently oriented meshes all give their true
// outline. Each grid is one byte per cell, and its cell size grows
// for very large objects, so memory per object is bounded.

// Geometry lower than this above an object's base is where it meets the
// ground, not an obstacle.
export const FOOTPRINT_MIN_HEIGHT = 0.05;
// Height above an object's base up to which its geometry blocks walking
// when its rule gives no colliderHeight (about a person's height).
export const FOOTPRINT_DEFAULT_HEIGHT = 2;
const FOOTPRINT_CELL = 0.05;         // meters; grid cell size
const FOOTPRINT_MAX_CELLS = 640000;  // cells per object; larger objects get a coarser grid
const SURFACE_CELL = 0.1;            // meters; cell size of a surface-height grid
const STACK_CELL = 0.1;              // meters; cell size of a stacked footprint
const STACK_BAND = 0.1;              // meters; height of one band of a stacked footprint

// Scratch buffers shared by all footprints being built.
let worldVertices = new Float64Array(3 * 4096);
let fillQueue = new Int32Array(4096);
const polygonA = new Float64Array(3 * 8);
const polygonB = new Float64Array(3 * 8);
const corner = [new Float64Array(3), new Float64Array(3), new Float64Array(3)];

// Clips the polygon `src` (n points of x, y, z) to the half-space above
// (or below) height `level`, writing the result to `dst`; returns the new
// point count.
function clipAtHeight(src, n, dst, level, keepAbove) {
  let count = 0;
  for (let i = 0; i < n; i++) {
    const j = i + 1 === n ? 0 : i + 1;
    const hi = src[3 * i + 1] - level;
    const hj = src[3 * j + 1] - level;
    const insideI = keepAbove ? hi >= 0 : hi <= 0;
    const insideJ = keepAbove ? hj >= 0 : hj <= 0;
    if (insideI) {
      dst[3 * count] = src[3 * i];
      dst[3 * count + 1] = src[3 * i + 1];
      dst[3 * count + 2] = src[3 * i + 2];
      count++;
    }
    if (insideI !== insideJ) {
      const f = hi / (hi - hj);
      dst[3 * count] = src[3 * i] + (src[3 * j] - src[3 * i]) * f;
      dst[3 * count + 1] = level;
      dst[3 * count + 2] = src[3 * i + 2] + (src[3 * j + 2] - src[3 * i + 2]) * f;
      count++;
    }
  }
  return count;
}

/**
 * The occupancy grid of the X/Z area `obj`'s geometry covers between
 * heights `lo` and `hi`. `bounds` is a world-space Box3 around that
 * geometry. With `fill`, empty cells fully enclosed by occupied ones
 * (the inside of a building or a car) become occupied too. With `withLow`,
 * the grid also records `lowTop`: per cell, the height of the highest
 * geometry below `lo`. `cellSize` overrides the default cell size. Returns
 * null if no geometry reaches into the slice
 * (and, with `withLow`, nothing lies below it either). With `keep` (a map
 * from mesh to one 0/1 flag per triangle), only flagged triangles count.
 */
export function buildFootprintGrid(obj, bounds, lo, hi, fill, withLow, cellSize = 0, keep = null) {
  const width = bounds.max.x - bounds.min.x;
  const depth = bounds.max.z - bounds.min.z;
  if (!(width >= 0) || !(depth >= 0)) return null;
  const cell = Math.max(cellSize || FOOTPRINT_CELL, Math.sqrt(((width + 0.2) * (depth + 0.2)) / FOOTPRINT_MAX_CELLS));
  const inv = 1 / cell;
  const x0 = bounds.min.x - 0.1;
  const z0 = bounds.min.z - 0.1;
  const nx = Math.ceil((width + 0.2) * inv) + 1;
  const nz = Math.ceil((depth + 0.2) * inv) + 1;
  const data = new Uint8Array(nx * nz);
  const lowTop = withLow ? new Float32Array(nx * nz).fill(-1e9) : null;
  let layerHeight = null;  // while set, marking records this height in lowTop instead of occupying cells
  let occupied = 0;

  const mark = (x, z) => {
    let ix = Math.floor((x - x0) * inv);
    let iz = Math.floor((z - z0) * inv);
    ix = ix < 0 ? 0 : ix >= nx ? nx - 1 : ix;
    iz = iz < 0 ? 0 : iz >= nz ? nz - 1 : iz;
    const at = iz * nx + ix;
    if (layerHeight !== null) {
      if (layerHeight > lowTop[at]) lowTop[at] = layerHeight;
      return;
    }
    if (data[at] === 0) {
      data[at] = 1;
      occupied++;
    }
  };
  const markSegment = (ax, az, bx, bz) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) * inv * 2));
    for (let s = 0; s <= steps; s++) mark(ax + ((bx - ax) * s) / steps, az + ((bz - az) * s) / steps);
  };
  // Marks the cells whose centers lie inside the convex polygon `poly`
  // (n points of x, y, z; only x and z are used).
  const fillPolygon = (poly, n) => {
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < n; i++) {
      const z = poly[3 * i + 2];
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const rowFrom = Math.max(0, Math.ceil((minZ - z0) * inv - 0.5));
    const rowTo = Math.min(nz - 1, Math.floor((maxZ - z0) * inv - 0.5));
    for (let iz = rowFrom; iz <= rowTo; iz++) {
      const z = z0 + (iz + 0.5) * cell;
      let left = Infinity;
      let right = -Infinity;
      for (let i = 0; i < n; i++) {
        const j = i + 1 === n ? 0 : i + 1;
        const za = poly[3 * i + 2];
        const zb = poly[3 * j + 2];
        if ((za <= z) === (zb <= z)) continue;
        const x = poly[3 * i] + ((z - za) / (zb - za)) * (poly[3 * j] - poly[3 * i]);
        if (x < left) left = x;
        if (x > right) right = x;
      }
      if (left > right) continue;
      const from = Math.max(0, Math.ceil((left - x0) * inv - 0.5));
      const to = Math.min(nx - 1, Math.floor((right - x0) * inv - 0.5));
      for (let ix = from; ix <= to; ix++) mark(x0 + (ix + 0.5) * cell, z);
    }
  };

  // Marks the edges of the polygon `poly` (n points) and, if it has any
  // area seen from above, its inside.
  const rasterize = (poly, n) => {
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      markSegment(poly[3 * i], poly[3 * i + 2], poly[3 * j], poly[3 * j + 2]);
    }
    if (n < 3) return;
    let doubleArea = 0;
    for (let i = 0; i < n; i++) {
      const j = i + 1 === n ? 0 : i + 1;
      doubleArea += poly[3 * i] * poly[3 * j + 2] - poly[3 * j] * poly[3 * i + 2];
    }
    // Slices of walls (almost no area seen from above) are fully
    // covered by their edges.
    if (Math.abs(doubleArea) > cell * cell) fillPolygon(poly, n);
  };

  obj.updateWorldMatrix(true, true);
  obj.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const position = mesh.geometry.attributes.position;
    if (!position) return;
    const m = mesh.matrixWorld.elements;
    if (worldVertices.length < 3 * position.count) worldVertices = new Float64Array(3 * position.count);
    const source = position.array;
    const stride = position.data ? position.data.stride : 3;
    const offset = position.offset || 0;
    let low = Infinity;
    let high = -Infinity;
    for (let i = 0; i < position.count; i++) {
      const x = source[i * stride + offset];
      const y = source[i * stride + offset + 1];
      const z = source[i * stride + offset + 2];
      const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
      worldVertices[3 * i] = m[0] * x + m[4] * y + m[8] * z + m[12];
      worldVertices[3 * i + 1] = wy;
      worldVertices[3 * i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
      if (wy < low) low = wy;
      if (wy > high) high = wy;
    }
    if (low > hi || (high < lo && !withLow)) return;
    const flags = keep ? keep.get(mesh) : null;
    if (keep && !flags) return;
    const index = mesh.geometry.index;
    const count = index ? index.count : position.count;
    for (let t = 0; t + 2 < count; t += 3) {
      if (flags && flags[t / 3] === 0) continue;
      let below = 0;
      let above = 0;
      for (let k = 0; k < 3; k++) {
        const v = index ? index.getX(t + k) : t + k;
        const c = corner[k];
        c[0] = worldVertices[3 * v];
        c[1] = worldVertices[3 * v + 1];
        c[2] = worldVertices[3 * v + 2];
        if (c[1] < lo) below++;
        else if (c[1] > hi) above++;
        polygonA[3 * k] = c[0];
        polygonA[3 * k + 1] = c[1];
        polygonA[3 * k + 2] = c[2];
      }
      if (withLow && below > 0) {
        // The part below the slice: record how high it reaches in each cell.
        const m = clipAtHeight(polygonA, 3, polygonB, lo, false);
        if (m > 0) {
          let top = -Infinity;
          for (let i = 0; i < m; i++) top = Math.max(top, polygonB[3 * i + 1]);
          layerHeight = top;
          rasterize(polygonB, m);
          layerHeight = null;
        }
      }
      if (below === 3 || above === 3) continue;
      let n = clipAtHeight(polygonA, 3, polygonB, lo, true);
      if (n === 0) continue;
      n = clipAtHeight(polygonB, n, polygonA, hi, false);
      if (n === 0) continue;
      rasterize(polygonA, n);
    }
  });
  if (occupied === 0 && !withLow) return null;

  if (fill) {
    // Cells reachable from the grid's border without crossing an occupied
    // cell are outside (2); whatever stays empty is enclosed.
    if (fillQueue.length < nx * nz) fillQueue = new Int32Array(nx * nz);
    let head = 0;
    let tail = 0;
    const seed = (ix, iz) => {
      const at = iz * nx + ix;
      if (data[at] === 0) {
        data[at] = 2;
        fillQueue[tail++] = at;
      }
    };
    for (let ix = 0; ix < nx; ix++) {
      seed(ix, 0);
      seed(ix, nz - 1);
    }
    for (let iz = 0; iz < nz; iz++) {
      seed(0, iz);
      seed(nx - 1, iz);
    }
    while (head < tail) {
      const at = fillQueue[head++];
      const ix = at % nx;
      const iz = (at - ix) / nx;
      if (ix > 0) seed(ix - 1, iz);
      if (ix < nx - 1) seed(ix + 1, iz);
      if (iz > 0) seed(ix, iz - 1);
      if (iz < nz - 1) seed(ix, iz + 1);
    }
    for (let at = 0; at < data.length; at++) data[at] = data[at] === 2 ? 0 : 1;
  }
  return { x0, z0, cell, nx, nz, data, lowTop };
}

// --- Camera-blocking structure ------------------------------------------
//
// A furnished building's mesh holds its walls, floors and roof together with
// its furniture. The camera should be stopped by the first only: a sofa or a
// lamp between the character and the camera is no reason to pull the camera
// into the character. Triangles that share points (within a millimeter) form
// pieces; a piece that spans CAMERA_STRUCTURE_SPAN meters or more in X or Z
// belongs to the building's structure, anything smaller is furniture.
const CAMERA_STRUCTURE_SPAN = 5;
// A triangle whose normal points this much up or down (cosine of the angle
// to vertical) is a flat floor or ceiling slab.
const FLAT_SLAB_NORMAL = 0.9;
// A triangle whose normal has a cosine to straight up below this faces down:
// the underside of a ceiling, a roof or a flight of stairs. Such a surface
// does not stop a character walking beneath it.
const DOWNWARD_NORMAL = -0.3;

/**
 * Sorts the triangles of `obj` for a building the player walks into; the
 * result is computed once per object. Returns maps from each mesh to one 0/1
 * flag per triangle: `camera` flags the structural triangles, `movement` the
 * structural ones that are neither flat floor and ceiling slabs nor facing
 * down, and `furniture` all the others.
 */
const triangleSorts = new WeakMap();
export function findStructuralTriangles(obj) {
  if (!triangleSorts.has(obj)) triangleSorts.set(obj, sortTriangles(obj));
  return triangleSorts.get(obj);
}

function sortTriangles(obj) {
  obj.updateWorldMatrix(true, true);
  const meshes = [];
  obj.traverse((mesh) => {
    if (mesh.isMesh && mesh.geometry.attributes.position) meshes.push(mesh);
  });
  let total = 0;
  for (const mesh of meshes) total += mesh.geometry.attributes.position.count;

  // Weld the vertices that share a position into points, and join the points
  // of every triangle into one piece (union-find).
  const parent = new Int32Array(total);
  const find = (i) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const pointIdOf = new Map();
  const pointX = new Float64Array(total);
  const pointY = new Float64Array(total);
  const pointZ = new Float64Array(total);
  const pointIds = [];
  const vertex = new THREE.Vector3();
  let points = 0;
  for (const mesh of meshes) {
    const position = mesh.geometry.attributes.position;
    const ids = new Int32Array(position.count);
    for (let i = 0; i < position.count; i++) {
      vertex.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      const key = `${Math.round(vertex.x * 1000)},${Math.round(vertex.y * 1000)},${Math.round(vertex.z * 1000)}`;
      let id = pointIdOf.get(key);
      if (id === undefined) {
        id = points++;
        parent[id] = id;
        pointX[id] = vertex.x;
        pointY[id] = vertex.y;
        pointZ[id] = vertex.z;
        pointIdOf.set(key, id);
      }
      ids[i] = id;
    }
    pointIds.push(ids);
  }
  const corner = (index, t, k) => (index ? index.getX(t + k) : t + k);
  meshes.forEach((mesh, m) => {
    const ids = pointIds[m];
    const index = mesh.geometry.index;
    const count = index ? index.count : mesh.geometry.attributes.position.count;
    for (let t = 0; t + 2 < count; t += 3) {
      const a = find(ids[corner(index, t, 0)]);
      parent[find(ids[corner(index, t, 1)])] = a;
      parent[find(ids[corner(index, t, 2)])] = a;
    }
  });

  const minX = new Float64Array(points).fill(Infinity);
  const maxX = new Float64Array(points).fill(-Infinity);
  const minZ = new Float64Array(points).fill(Infinity);
  const maxZ = new Float64Array(points).fill(-Infinity);
  for (let id = 0; id < points; id++) {
    const root = find(id);
    if (pointX[id] < minX[root]) minX[root] = pointX[id];
    if (pointX[id] > maxX[root]) maxX[root] = pointX[id];
    if (pointZ[id] < minZ[root]) minZ[root] = pointZ[id];
    if (pointZ[id] > maxZ[root]) maxZ[root] = pointZ[id];
  }

  // Cosine of the angle between a triangle's normal and straight up.
  const upness = (a, b, c) => {
    const ux = pointX[b] - pointX[a];
    const uy = pointY[b] - pointY[a];
    const uz = pointZ[b] - pointZ[a];
    const vx = pointX[c] - pointX[a];
    const vy = pointY[c] - pointY[a];
    const vz = pointZ[c] - pointZ[a];
    const normalX = uy * vz - uz * vy;
    const normalY = uz * vx - ux * vz;
    const normalZ = ux * vy - uy * vx;
    const length = Math.hypot(normalX, normalY, normalZ);
    return length > 0 ? normalY / length : 0;
  };

  const isStructure = (root) => maxX[root] - minX[root] >= CAMERA_STRUCTURE_SPAN
    || maxZ[root] - minZ[root] >= CAMERA_STRUCTURE_SPAN;

  const camera = new Map();
  const movement = new Map();
  const furniture = new Map();
  meshes.forEach((mesh, m) => {
    const ids = pointIds[m];
    const index = mesh.geometry.index;
    const count = index ? index.count : mesh.geometry.attributes.position.count;
    const triangles = Math.floor(count / 3);
    const cameraFlags = new Uint8Array(triangles);
    const movementFlags = new Uint8Array(triangles);
    const furnitureFlags = new Uint8Array(triangles);
    for (let t = 0; t + 2 < count; t += 3) {
      const a = ids[corner(index, t, 0)];
      if (!isStructure(find(a))) {
        furnitureFlags[t / 3] = 1;
        continue;
      }
      cameraFlags[t / 3] = 1;
      const facing = upness(a, ids[corner(index, t, 1)], ids[corner(index, t, 2)]);
      if (Math.abs(facing) <= FLAT_SLAB_NORMAL && facing >= DOWNWARD_NORMAL) movementFlags[t / 3] = 1;
    }
    camera.set(mesh, cameraFlags);
    movement.set(mesh, movementFlags);
    furniture.set(mesh, furnitureFlags);
  });
  return { camera, movement, furniture };
}

/**
 * A footprint made of thin horizontal bands, from `base` up to `top`: band k
 * holds the cells covered by geometry between base + k * STACK_BAND and the
 * next band. What blocks a character is decided from its feet: only the bands
 * between a step above its feet and its head height count (see
 * isCellBlocked). This lets one object hold several floors and a staircase:
 * the walls of another floor, and the steps below the next one, do not
 * block. Returns a grid object with a `stack` in place of `data` / `lowTop`,
 * or null if the object has no geometry in that range. With `keep` (see
 * buildFootprintGrid) only the flagged triangles count. `lowKeep` flags
 * triangles that go into a second set of bands, `lowBands`, which block from
 * just above the feet (see isCellBlocked) instead of a step above them.
 */
export function buildStackedFootprint(obj, bounds, base, top, keep = null, lowKeep = null) {
  const count = Math.max(1, Math.ceil((top - base) / STACK_BAND));
  const bands = [];
  const lowBands = lowKeep ? [] : null;
  let shape = null;
  for (let k = 0; k < count; k++) {
    const lo = base + k * STACK_BAND;
    const grid = buildFootprintGrid(obj, bounds, lo, lo + STACK_BAND, false, false, STACK_CELL, keep);
    bands.push(grid ? grid.data : null);
    if (grid && !shape) shape = grid;
    if (lowBands) {
      const low = buildFootprintGrid(obj, bounds, lo, lo + STACK_BAND, false, false, STACK_CELL, lowKeep);
      lowBands.push(low ? low.data : null);
      if (low && !shape) shape = low;
    }
  }
  if (!shape) return null;
  return { x0: shape.x0, z0: shape.z0, cell: shape.cell, nx: shape.nx, nz: shape.nz, data: null, lowTop: null, stack: { base, band: STACK_BAND, bands, lowBands } };
}

/**
 * The walkable surfaces of `obj` as a grid of heights, for an object too
 * heavy to ray-cast on every ground query (a furnished house of about a
 * hundred thousand triangles). Every upward-facing triangle is rasterized into
 * the cells whose centers lie under it, and each cell keeps the heights of
 * all the surfaces over it (floors, stair treads, table tops, the roof), so a
 * query returns the highest one at or below the character's reach.
 *
 * @param {THREE.Object3D} obj
 * @returns {{heightAt: (x: number, z: number, maxY?: number) => number | null}}
 */
function buildSurfaceGrid(obj) {
  const started = performance.now();
  obj.updateWorldMatrix(true, true);
  // Furniture is not ground: only the structure (floors, stairs, roof) is
  // indexed. An object with no structure is indexed whole.
  const structure = findStructuralTriangles(obj).camera;
  let hasStructure = false;
  for (const flags of structure.values()) {
    if (flags.includes(1)) {
      hasStructure = true;
      break;
    }
  }
  const bounds = new THREE.Box3().setFromObject(obj, true);
  const x0 = bounds.min.x;
  const z0 = bounds.min.z;
  const cell = SURFACE_CELL;
  const inv = 1 / cell;
  const nx = Math.ceil((bounds.max.x - x0) * inv) + 1;
  const nz = Math.ceil((bounds.max.z - z0) * inv) + 1;

  // One entry per (cell, surface height) pair, grouped by cell afterwards.
  let capacity = 1 << 16;
  let entryCell = new Int32Array(capacity);
  let entryHeight = new Float32Array(capacity);
  let entries = 0;
  const addEntry = (at, y) => {
    if (entries === capacity) {
      capacity *= 2;
      const grownCells = new Int32Array(capacity);
      grownCells.set(entryCell);
      entryCell = grownCells;
      const grownHeights = new Float32Array(capacity);
      grownHeights.set(entryHeight);
      entryHeight = grownHeights;
    }
    entryCell[entries] = at;
    entryHeight[entries] = y;
    entries++;
  };

  obj.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const position = mesh.geometry.attributes.position;
    if (!position) return;
    const m = mesh.matrixWorld.elements;
    if (worldVertices.length < 3 * position.count) worldVertices = new Float64Array(3 * position.count);
    const source = position.array;
    const stride = position.data ? position.data.stride : 3;
    const offset = position.offset || 0;
    for (let i = 0; i < position.count; i++) {
      const x = source[i * stride + offset];
      const y = source[i * stride + offset + 1];
      const z = source[i * stride + offset + 2];
      worldVertices[3 * i] = m[0] * x + m[4] * y + m[8] * z + m[12];
      worldVertices[3 * i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
      worldVertices[3 * i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    }
    const index = mesh.geometry.index;
    const count = index ? index.count : position.count;
    const flags = hasStructure ? structure.get(mesh) : null;
    for (let t = 0; t + 2 < count; t += 3) {
      if (flags && flags[t / 3] === 0) continue;
      const a = index ? index.getX(t) : t;
      const b = index ? index.getX(t + 1) : t + 1;
      const c = index ? index.getX(t + 2) : t + 2;
      const ax = worldVertices[3 * a], ay = worldVertices[3 * a + 1], az = worldVertices[3 * a + 2];
      const bx = worldVertices[3 * b], by = worldVertices[3 * b + 1], bz = worldVertices[3 * b + 2];
      const cx = worldVertices[3 * c], cy = worldVertices[3 * c + 1], cz = worldVertices[3 * c + 2];
      // The triangle's normal; only triangles facing upward are walkable.
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      const normalX = uy * vz - uz * vy;
      const normalY = uz * vx - ux * vz;
      const normalZ = ux * vy - uy * vx;
      if (!(normalY > 0.05 * Math.hypot(normalX, normalY, normalZ))) continue;
      const denominator = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(denominator) < 1e-12) continue;
      const ixFrom = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - x0) * inv - 0.5));
      const ixTo = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - x0) * inv - 0.5));
      const izFrom = Math.max(0, Math.ceil((Math.min(az, bz, cz) - z0) * inv - 0.5));
      const izTo = Math.min(nz - 1, Math.floor((Math.max(az, bz, cz) - z0) * inv - 0.5));
      for (let iz = izFrom; iz <= izTo; iz++) {
        const pz = z0 + (iz + 0.5) * cell;
        for (let ix = ixFrom; ix <= ixTo; ix++) {
          const px = x0 + (ix + 0.5) * cell;
          const weightA = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / denominator;
          const weightB = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / denominator;
          const weightC = 1 - weightA - weightB;
          if (weightA < -1e-6 || weightB < -1e-6 || weightC < -1e-6) continue;
          addEntry(iz * nx + ix, weightA * ay + weightB * by + weightC * cy);
        }
      }
    }
  });

  // Group the entries by cell, each cell's heights in ascending order.
  const cellCount = nx * nz;
  const starts = new Uint32Array(cellCount + 1);
  for (let i = 0; i < entries; i++) starts[entryCell[i] + 1]++;
  for (let c = 0; c < cellCount; c++) starts[c + 1] += starts[c];
  const heights = new Float32Array(entries);
  const filled = starts.slice(0, cellCount);
  for (let i = 0; i < entries; i++) heights[filled[entryCell[i]]++] = entryHeight[i];
  for (let c = 0; c < cellCount; c++) {
    if (starts[c + 1] - starts[c] > 1) heights.subarray(starts[c], starts[c + 1]).sort();
  }
  console.log(`[collision] surface grid of "${obj.name}": ${entries} surface samples in ${(performance.now() - started).toFixed(0)} ms`);

  return {
    heightAt(x, z, maxY = Infinity) {
      const ix = Math.floor((x - x0) * inv);
      const iz = Math.floor((z - z0) * inv);
      if (ix < 0 || iz < 0 || ix >= nx || iz >= nz) return null;
      const c = iz * nx + ix;
      for (let i = starts[c + 1] - 1; i >= starts[c]; i--) {
        if (heights[i] <= maxY) return heights[i];
      }
      return null;
    },
  };
}

/**
 * Indexes the walkable surfaces of a room (pieces whose base name starts
 * with one of `prefixes`) so the height of the ground under any XZ
 * point can be looked up. Rather than trusting one averaged "top" value
 * per named piece (which breaks for a piece like a street segment that
 * combines a flat road AND a raised curb strip built into the same
 * object, at genuinely different heights within its own footprint - no
 * single number is correct for both), this raycasts straight down onto
 * the piece's actual geometry at the exact queried point, the same way
 * a real ground-height check would. A per-cell spatial hash still
 * narrows which pieces are even worth raycasting against, so a query
 * doesn't have to test geometry from the entire city - just whatever's
 * in the same ~cellSize-meter area.
 *
 * @param {THREE.Object3D} root
 * @param {string[]} prefixes
 * @param {number} [cellSize] Spatial hash cell size in meters
 * @param {string[]} [surfaceGridPrefixes] Pieces whose base name starts with one of these are indexed as a grid of surface heights (see buildSurfaceGrid) instead of being ray-cast; for pieces with a very large number of triangles.
 * @returns {{heightAt: (x: number, z: number) => number | null}}
 */
export function buildGroundIndex(root, prefixes, cellSize = 6, surfaceGridPrefixes = []) {
  const cells = new Map();
  const cellKey = (cx, cz) => `${cx},${cz}`;
  for (const obj of root.children) {
    const baseName = obj.name.replace(/\.\d+$/, '');
    if (!prefixes.some((p) => baseName.startsWith(p))) continue;
    const box = new THREE.Box3().setFromObject(obj);
    const surfaces = surfaceGridPrefixes.some((p) => baseName.startsWith(p)) ? buildSurfaceGrid(obj) : null;
    const cx0 = Math.floor(box.min.x / cellSize), cx1 = Math.floor(box.max.x / cellSize);
    const cz0 = Math.floor(box.min.z / cellSize), cz1 = Math.floor(box.max.z / cellSize);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const key = cellKey(cx, cz);
        if (!cells.has(key)) cells.set(key, { objects: [], grids: [] });
        if (surfaces) cells.get(key).grids.push(surfaces);
        else cells.get(key).objects.push(obj);
      }
    }
  }

  const raycaster = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  // Higher than anything in this city (tallest building measured at 12m)
  // - the ray needs to start above every candidate's geometry or it can
  // miss a hit entirely.
  const RAY_START_HEIGHT = 50;
  raycaster.far = RAY_START_HEIGHT + 5;

  return {
    /**
     * Height of the highest walkable surface at (x, z) that is not above
     * `maxY` (default: any), or null. Passing a bit above the character's
     * feet is what finds the floor of a building instead of its roof.
     */
    heightAt(x, z, maxY = Infinity) {
      const candidates = cells.get(cellKey(Math.floor(x / cellSize), Math.floor(z / cellSize)));
      if (!candidates) return null;
      let highest = null;
      if (candidates.objects.length > 0) {
        raycaster.set(new THREE.Vector3(x, Math.min(RAY_START_HEIGHT, maxY), z), down);
        // recursive:true - a candidate matched by name can itself be a
        // Group wrapping several Mesh children (see buildCollidersByRule's
        // comment on multi-material pieces), so the actual triangles to
        // test are usually its descendants, not the matched object itself.
        const hits = raycaster.intersectObjects(candidates.objects, true);
        if (hits.length > 0) highest = hits[0].point.y;
      }
      for (const surfaces of candidates.grids) {
        const height = surfaces.heightAt(x, z, maxY);
        if (height !== null && (highest === null || height > highest)) highest = height;
      }
      return highest;
    },
  };
}
