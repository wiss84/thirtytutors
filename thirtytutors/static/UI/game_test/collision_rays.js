// Rays against colliders, for the camera.

/**
 * Ray-vs-AABB intersection distance using the standard slab method,
 * against the same box a mesh already carries (padding included, if
 * any was applied when the collider was built). Returns null if the
 * ray never enters the box, or if the box is entirely behind the ray's
 * origin.
 */
function raySpan(origin, direction, box) {
  let tmin = -Infinity, tmax = Infinity;
  for (const axis of ['x', 'y', 'z']) {
    const o = origin[axis], d = direction[axis];
    const min = box.min[axis], max = box.max[axis];
    if (Math.abs(d) < 1e-9) {
      if (o < min || o > max) return null; // ray parallel to this slab and outside it - never enters the box
      continue;
    }
    let t1 = (min - o) / d;
    let t2 = (max - o) / d;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  if (tmax < 0) return null; // whole box is behind the ray's origin
  return { near: tmin, far: tmax };
}

function rayBoxDistance(origin, direction, box) {
  const span = raySpan(origin, direction, box);
  if (!span) return null;
  const tmin = span.near;
  // tmin < 0 means the origin itself is already inside this box (the
  // "entry" point is behind us). Deliberately ignored rather than
  // reporting a 0 (or clamped-to-0) hit distance here: origin is the
  // camera's LOOK TARGET, which should never legitimately be inside a
  // collider - if it ever ends up there anyway (a spawn-placement bug,
  // stale/incorrect collider data, floating-point overlap right at a
  // wall), reporting "0" would collapse the camera to point-blank range
  // in literally EVERY direction regardless of what's actually ahead of
  // it. Skipping the box entirely instead means one bad overlap can't
  // take down camera collision as a whole - worst case that one box is
  // ignored and a real, farther wall still gets caught normally.
  if (tmin < 0) return null;
  return tmin;
}

/**
 * Distance along a ray to the first occupied cell of a collider's footprint
 * grid (its `cameraGrid` if it has one), or null if the ray meets none before
 * `maxDistance`. Only the part of
 * the ray inside the collider's box is tested. Occupied cells the ray starts
 * inside are skipped, so a ray that begins right at a wall is not reported as
 * blocked at distance 0.
 */
export function rayGridDistance(origin, direction, collider, maxDistance) {
  const span = raySpan(origin, direction, collider.box);
  if (!span) return null;
  const grid = collider.cameraGrid || collider.grid;
  const { x0, z0, cell, nx, nz, stack } = grid;
  const inv = 1 / cell;
  const end = Math.min(span.far, maxDistance);
  let insideStartCells = true;
  for (let t = Math.max(span.near, 0); t <= end; t += cell * 0.5) {
    const ix = Math.floor((origin.x + direction.x * t - x0) * inv);
    const iz = Math.floor((origin.z + direction.z * t - z0) * inv);
    let occupied = false;
    if (ix >= 0 && iz >= 0 && ix < nx && iz < nz) {
      if (stack) {
        const k = Math.floor((origin.y + direction.y * t - stack.base) / stack.band);
        const band = k >= 0 && k < stack.bands.length ? stack.bands[k] : null;
        occupied = band !== null && band[iz * nx + ix] !== 0;
      } else {
        occupied = grid.data[iz * nx + ix] !== 0;
      }
    }
    if (!occupied) {
      insideStartCells = false;
    } else if (!insideStartCells) {
      return t;
    }
  }
  return null;
}

/**
 * Casts a ray from `origin` toward `direction` (must be normalized)
 * against a set of AABB colliders, returning the distance to the
 * nearest one hit (or `maxDistance` if none are hit within that range).
 * Built for camera collision - keeping the orbit camera from rendering
 * from outside a wall it should be behind, by pulling its distance in
 * to whatever this returns instead of the freely-chosen zoom distance.
 *
 * @param {THREE.Vector3} origin
 * @param {THREE.Vector3} direction Normalized
 * @param {{box: THREE.Box3, grid?: object | null, walkIn?: boolean, disabled?: boolean}[]} colliders
 * @param {number} [maxDistance]
 * @returns {number}
 */
export function raycastColliders(origin, direction, colliders, maxDistance = Infinity) {
  let nearest = maxDistance;
  for (const collider of colliders) {
    if (collider.disabled) continue;
    const dist = collider.walkIn && collider.grid
      ? rayGridDistance(origin, direction, collider, nearest)
      : rayBoxDistance(origin, direction, collider.box);
    if (dist !== null && dist < nearest) nearest = dist;
  }
  return nearest;
}
