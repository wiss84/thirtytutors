// Moves a circle through colliders: resolving a movement, blocked positions, clear lines and
// the nearest clear point.
import { FOOTPRINT_DEFAULT_HEIGHT } from "./collision_grids.js";

/**
 * How much higher than a character's feet something below its rule's
 * `ignoreBelow` height may rise and still be stepped onto (a curb, a stair,
 * a porch step). Anything taller blocks like a wall. Also how far above its
 * feet the ground lookup should search, so the floor of a building is found
 * but its roof is not.
 */
export const STEP_UP_MAX = 0.3;
/**
 * Furniture is never stepped onto: it blocks from this height above a
 * character's feet (a rug or a door sill is lower than that and does not).
 */
const FURNITURE_STEP_UP = 0.08;

// The range of bands of a stacked grid that a character whose feet are at
// `feetY` can bump into: from a step above the feet up to head height. For a
// grid that is not stacked, bandFrom > bandTo and no band is used.
function bandFrom(grid, feetY) {
  const { stack } = grid;
  return stack ? Math.max(0, Math.ceil((feetY + STEP_UP_MAX - stack.base) / stack.band - 1e-4)) : 0;
}
function bandTo(grid, feetY) {
  const { stack } = grid;
  return stack ? Math.min(stack.bands.length - 1, Math.floor((feetY + FOOTPRINT_DEFAULT_HEIGHT - stack.base) / stack.band)) : -1;
}

// True if cell `at` of `grid` blocks a character whose feet are at the height
// that gave `stepLimit` (feet + STEP_UP_MAX) and the band range from..to.
function isCellBlocked(grid, at, stepLimit, from, to) {
  if (grid.stack) {
    const { bands, lowBands, base, band: height } = grid.stack;
    for (let k = from; k <= to; k++) {
      const band = bands[k];
      if (band !== null && band[at] !== 0) return true;
    }
    if (lowBands) {
      const lowFrom = Math.max(0, Math.ceil((stepLimit - STEP_UP_MAX + FURNITURE_STEP_UP - base) / height - 1e-4));
      for (let k = lowFrom; k <= to; k++) {
        const band = lowBands[k];
        if (band !== null && band[at] !== 0) return true;
      }
    }
    return false;
  }
  return grid.data[at] !== 0 || (grid.lowTop !== null && grid.lowTop[at] > stepLimit);
}

// Pushes the circle at (x, z) with radius r out of the axis-aligned
// rectangle: returns how far it must move (0 if they don't overlap) and
// sets `out` to the direction.
const _direction = { x: 0, z: 0 };
function pushOutOfRect(minX, maxX, minZ, maxZ, x, z, r, out) {
  const nearestX = x < minX ? minX : x > maxX ? maxX : x;
  const nearestZ = z < minZ ? minZ : z > maxZ ? maxZ : z;
  const dx = x - nearestX;
  const dz = z - nearestZ;
  const squared = dx * dx + dz * dz;
  if (squared >= r * r) return 0;
  if (squared > 1e-12) {
    const distance = Math.sqrt(squared);
    out.x = dx / distance;
    out.z = dz / distance;
    return r - distance;
  }
  // The center is inside the rectangle: leave through the nearest side.
  const toMinX = x - minX;
  const toMaxX = maxX - x;
  const toMinZ = z - minZ;
  const toMaxZ = maxZ - z;
  const least = Math.min(toMinX, toMaxX, toMinZ, toMaxZ);
  out.x = 0;
  out.z = 0;
  if (least === toMinX) out.x = -1;
  else if (least === toMaxX) out.x = 1;
  else if (least === toMinZ) out.z = -1;
  else out.z = 1;
  return least + r;
}

// True if the circle at (x, z) with radius r overlaps any blocking cell of
// `grid`: an occupied one, or one whose low geometry rises more than
// STEP_UP_MAX above `feetY`.
function overlapsGrid(grid, x, z, r, feetY) {
  const { x0, z0, cell, nx, nz } = grid;
  const stepLimit = feetY + STEP_UP_MAX;
  const from = bandFrom(grid, feetY);
  const to = bandTo(grid, feetY);
  const inv = 1 / cell;
  const ixFrom = Math.max(0, Math.floor((x - r - x0) * inv));
  const ixTo = Math.min(nx - 1, Math.floor((x + r - x0) * inv));
  const izFrom = Math.max(0, Math.floor((z - r - z0) * inv));
  const izTo = Math.min(nz - 1, Math.floor((z + r - z0) * inv));
  for (let iz = izFrom; iz <= izTo; iz++) {
    for (let ix = ixFrom; ix <= ixTo; ix++) {
      if (!isCellBlocked(grid, iz * nx + ix, stepLimit, from, to)) continue;
      const minX = x0 + ix * cell;
      const minZ = z0 + iz * cell;
      if (pushOutOfRect(minX, minX + cell, minZ, minZ + cell, x, z, r, _direction) > 0) return true;
    }
  }
  return false;
}

// Pushes the circle at (x, z) out of the occupied cells of `grid` it
// overlaps: sets `out` to the movement that takes it clear and returns
// true, or returns false if it overlaps none. The direction is the
// average of the directions away from every overlapped cell (weighted by
// how deep it overlaps), which follows a curved or diagonal edge smoothly
// instead of snapping between the sides of individual cells; the distance
// is the shortest one along that direction that leaves no overlap. If that
// is more than the circle's own depth of overlap plus a little (it is wedged
// between obstacles, as in a gap too narrow for it), `out.wedged` is set and
// `out` is a zero movement, so the caller keeps the character where it was
// instead of moving it through the obstacle.
function pushOutOfGrid(grid, x, z, r, feetY, out) {
  const { x0, z0, cell, nx, nz } = grid;
  const stepLimit = feetY + STEP_UP_MAX;
  const from = bandFrom(grid, feetY);
  const to = bandTo(grid, feetY);
  const inv = 1 / cell;
  const ixFrom = Math.max(0, Math.floor((x - r - x0) * inv));
  const ixTo = Math.min(nx - 1, Math.floor((x + r - x0) * inv));
  const izFrom = Math.max(0, Math.floor((z - r - z0) * inv));
  const izTo = Math.min(nz - 1, Math.floor((z + r - z0) * inv));
  let deepest = 0;
  let deepestX = 0;
  let deepestZ = 0;
  let sumX = 0;
  let sumZ = 0;
  for (let iz = izFrom; iz <= izTo; iz++) {
    for (let ix = ixFrom; ix <= ixTo; ix++) {
      if (!isCellBlocked(grid, iz * nx + ix, stepLimit, from, to)) continue;
      const minX = x0 + ix * cell;
      const minZ = z0 + iz * cell;
      const depth = pushOutOfRect(minX, minX + cell, minZ, minZ + cell, x, z, r, _direction);
      if (depth <= 0) continue;
      sumX += _direction.x * depth;
      sumZ += _direction.z * depth;
      if (depth > deepest) {
        deepest = depth;
        deepestX = _direction.x;
        deepestZ = _direction.z;
      }
    }
  }
  if (deepest === 0) return false;
  let directionX = sumX;
  let directionZ = sumZ;
  const length = Math.hypot(directionX, directionZ);
  // Cells on opposite sides cancel out: fall back to the deepest one.
  if (length < 1e-6 || (directionX * deepestX + directionZ * deepestZ) / length < 0.5) {
    directionX = deepestX;
    directionZ = deepestZ;
  } else {
    directionX /= length;
    directionZ /= length;
  }
  const maxPush = r + 4 * cell;
  let near = deepest;
  let far = deepest + 2 * cell;
  while (overlapsGrid(grid, x + directionX * far, z + directionZ * far, r, feetY)) {
    near = far;
    far += 2 * cell;
    if (far > maxPush) {
      out.x = 0;
      out.z = 0;
      out.wedged = true;
      return true;
    }
  }
  for (let i = 0; i < 12; i++) {
    const middle = (near + far) / 2;
    if (overlapsGrid(grid, x + directionX * middle, z + directionZ * middle, r, feetY)) near = middle;
    else far = middle;
  }
  // A tenth of a millimeter extra keeps rounding from leaving the circle
  // overlapping by a hair afterwards.
  out.wedged = false;
  out.x = directionX * (far + 1e-4);
  out.z = directionZ * (far + 1e-4);
  return true;
}

const _push = { x: 0, z: 0, wedged: false };

// Debug aid (window.__collisionDebug = true): logs which bands of a stacked
// collider block the circle at (x, z), each time the set of blocking bands
// changes. Nothing is logged while the collider does not block there.
let lastBlockerKey = '';
function logBlockers(collider, x, z, r, feetY) {
  const grid = collider.grid;
  if (!grid.stack) return;
  const { x0, z0, cell, nx, nz, stack } = grid;
  const from = bandFrom(grid, feetY);
  const to = bandTo(grid, feetY);
  const lowFrom = Math.max(0, Math.ceil((feetY + FURNITURE_STEP_UP - stack.base) / stack.band - 1e-4));
  const found = new Set();
  const foundLow = new Set();
  const ixFrom = Math.max(0, Math.floor((x - r - x0) / cell));
  const ixTo = Math.min(nx - 1, Math.floor((x + r - x0) / cell));
  const izFrom = Math.max(0, Math.floor((z - r - z0) / cell));
  const izTo = Math.min(nz - 1, Math.floor((z + r - z0) / cell));
  for (let iz = izFrom; iz <= izTo; iz++) {
    for (let ix = ixFrom; ix <= ixTo; ix++) {
      const minX = x0 + ix * cell;
      const minZ = z0 + iz * cell;
      if (pushOutOfRect(minX, minX + cell, minZ, minZ + cell, x, z, r, _direction) <= 0) continue;
      for (let k = from; k <= to; k++) {
        const band = stack.bands[k];
        if (band !== null && band[iz * nx + ix] !== 0) found.add(k);
      }
      if (!stack.lowBands) continue;
      for (let k = lowFrom; k <= to; k++) {
        const band = stack.lowBands[k];
        if (band !== null && band[iz * nx + ix] !== 0) foundLow.add(k);
      }
    }
  }
  const blocking = [...found].sort((a, b) => a - b);
  const blockingLow = [...foundLow].sort((a, b) => a - b);
  const key = `${collider.name}:${blocking.join(',')}:${blockingLow.join(',')}`;
  if (blocking.length === 0 && blockingLow.length === 0) {
    lastBlockerKey = '';
    return;
  }
  if (key === lastBlockerKey) return;
  lastBlockerKey = key;
  const heights = (list) => list.map((k) => (k * stack.band).toFixed(1)).join(', ');
  console.log(`[collision] ${collider.name} blocks at (${x.toFixed(2)}, ${z.toFixed(2)}): feetY=${feetY.toFixed(3)} base=${stack.base.toFixed(3)} structure bands ${blocking.join(',') || 'none'} (${heights(blocking)} m above the base), furniture bands ${blockingLow.join(',') || 'none'} (${heights(blockingLow)} m above the base)`);
}

// Pushes the circle at (x, z), whose feet are at height `feetY`, out of
// every collider it overlaps once, returning the new position, or null if
// it overlapped nothing.
function pushOutOfColliders(x, z, radius, colliders, feetY) {
  let moved = false;
  for (const collider of colliders) {
    if (collider.disabled) continue;
    const { box } = collider;
    // A collider that lies entirely above the character's head (a door of the
    // floor above) or entirely below its feet (a door of the floor below)
    // cannot touch it.
    if (Number.isFinite(feetY) && (feetY >= box.max.y || feetY + FOOTPRINT_DEFAULT_HEIGHT <= box.min.y)) continue;
    if (x <= box.min.x - radius || x >= box.max.x + radius || z <= box.min.z - radius || z >= box.max.z + radius) continue;
    if (collider.grid) {
      if (typeof window !== 'undefined' && window.__collisionDebug) logBlockers(collider, x, z, radius + collider.padding, feetY);
      if (pushOutOfGrid(collider.grid, x, z, radius + collider.padding, feetY, _push)) {
        if (_push.wedged) return { x, z, wedged: true };
        x += _push.x;
        z += _push.z;
        moved = true;
      }
    } else {
      const depth = pushOutOfRect(box.min.x, box.max.x, box.min.z, box.max.z, x, z, radius, _direction);
      if (depth > 0) {
        x += _direction.x * (depth + 1e-4);
        z += _direction.z * (depth + 1e-4);
        moved = true;
      }
    }
  }
  return moved ? { x, z } : null;
}

// Most times the circle is pushed out of colliders per movement before
// the character is considered wedged in and stays put.
const PUSH_PASSES = 4;
// Longest single movement, as a share of the character's radius.
const MAX_STEP_OF_RADIUS = 0.5;

/**
 * Resolves a proposed XZ movement against a set of colliders. The
 * character is a circle of `radius`. A collider with a footprint `grid`
 * blocks exactly its occupied cells (plus its `padding`); any other
 * collider blocks its bounding box. There is no vertical check - the
 * colliders passed in should already be pre-filtered to floor-level
 * obstacles only.
 *
 * The circle is moved to where the character wants to go and then pushed
 * out of whatever it overlaps, along the direction from the obstacle's
 * nearest edge to the circle's center. Walking into a wall at an angle
 * therefore slides along it - straight or diagonal alike - and a character
 * that starts out overlapping something is moved clear of it. A long
 * movement (a run on a slow frame) is applied in steps of at most half the
 * radius, so a thin wall or fence cannot be jumped over.
 *
 * @param {THREE.Vector3} position Character's current position (its y is the height of the feet, which decides whether a low obstacle is a step or a wall)
 * @param {number} dx Proposed movement this frame, world X
 * @param {number} dz Proposed movement this frame, world Z
 * @param {number} radius Character's own collision radius (meters)
 * @param {{box: THREE.Box3, grid?: object | null, padding?: number}[]} colliders
 * @returns {{dx: number, dz: number}} The movement actually allowed
 */
export function resolveMovement(position, dx, dz, radius, colliders) {
  if (dx === 0 && dz === 0) return { dx: 0, dz: 0 };
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (radius * MAX_STEP_OF_RADIUS)));
  let x = position.x;
  let z = position.z;
  for (let i = 0; i < steps; i++) {
    const moved = resolveStep(x, z, position.y, dx / steps, dz / steps, radius, colliders);
    x += moved.dx;
    z += moved.dz;
  }
  return { dx: x - position.x, dz: z - position.z };
}

// One step of resolveMovement: the circle moves by (dx, dz) from (fromX, fromZ)
// and is pushed out of what it overlaps; a character that ends up wedged
// between obstacles stays where it was.
function resolveStep(fromX, fromZ, feetY, dx, dz, radius, colliders) {
  let x = fromX + dx;
  let z = fromZ + dz;
  for (let pass = 0; pass < PUSH_PASSES; pass++) {
    const pushed = pushOutOfColliders(x, z, radius, colliders, feetY);
    if (!pushed) return { dx: x - fromX, dz: z - fromZ };
    if (pushed.wedged) return { dx: 0, dz: 0 };
    x = pushed.x;
    z = pushed.z;
  }
  // Still overlapping after the last push: wedged between obstacles.
  return pushOutOfColliders(x, z, radius, colliders, feetY) ? { dx: 0, dz: 0 } : { dx: x - fromX, dz: z - fromZ };
}

/**
 * True if `x, z` (inflated by `radius`) currently overlaps any collider -
 * a diagnostic, not used by movement/camera logic itself. Useful for
 * catching "character/camera spawned inside a collider" bugs, where
 * every direction looks blocked and it's not obvious why. `feetY` is the
 * height of the feet; left out, low obstacles (see `ignoreBelow`) do not count.
 */
export function isPositionBlocked(x, z, radius, colliders, feetY = Infinity) {
  return pushOutOfColliders(x, z, radius, colliders, feetY) !== null;
}

/**
 * True if no stacked collider (a furnished building seen floor by floor)
 * stands between (fromX, fromZ) and (toX, toZ) at the height of `feetY`: a
 * wall between two rooms makes it false, a doorway does not. The last
 * `stopShort` meters of the line are not checked, so a target in a wall
 * opening is not hidden by the opening's own edges.
 */
export function isLineClear(fromX, fromZ, toX, toZ, feetY, colliders, { radius = 0.05, step = 0.1, stopShort = 0.15 } = {}) {
  const stacked = colliders.filter((collider) => !collider.disabled && collider.grid && collider.grid.stack);
  const length = Math.hypot(toX - fromX, toZ - fromZ) - stopShort;
  if (length <= 0 || stacked.length === 0) return true;
  const stepsCount = Math.ceil(length / step);
  for (let i = 0; i <= stepsCount; i++) {
    const along = Math.min(i * step, length) / (length + stopShort);
    if (isPositionBlocked(fromX + (toX - fromX) * along, fromZ + (toZ - fromZ) * along, radius, stacked, feetY)) return false;
  }
  return true;
}

/**
 * Finds the nearest unblocked XZ point to (startX, startZ), searching
 * outward in expanding rings (`directions` points tested per ring, ring
 * spacing `step`, up to `maxRadius`). Meant as a spawn-point fallback:
 * a room's floor-center (the usual naive spawn choice) can easily
 * coincide with wherever a table/rug/central piece of furniture sits -
 * rather than hand-picking a safe spawn offset per room, this finds one
 * automatically. Returns the original point if it wasn't blocked to
 * begin with, or if no clear point was found within maxRadius (spawning
 * overlapping something is still better than not spawning at all). With `feetY`
 * (the height of the feet) the stacked colliders of a building count, floor by floor.
 */
export function findNearestClearPoint(startX, startZ, radius, colliders, { maxRadius = 5, step = 0.3, directions = 8, feetY = Infinity } = {}) {
  if (!isPositionBlocked(startX, startZ, radius, colliders, feetY)) return { x: startX, z: startZ };
  for (let r = step; r <= maxRadius; r += step) {
    for (let i = 0; i < directions; i++) {
      const angle = (i / directions) * Math.PI * 2;
      const x = startX + Math.cos(angle) * r;
      const z = startZ + Math.sin(angle) * r;
      if (!isPositionBlocked(x, z, radius, colliders, feetY)) return { x, z };
    }
  }
  return { x: startX, z: startZ };
}
