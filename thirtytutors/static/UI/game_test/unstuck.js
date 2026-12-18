// Finding where a character who is stuck inside something can be put: the nearest spot that is free to stand on.

const DIRECTIONS = 16;   // directions tried around the character on each ring
const RING_STEP = 0.25;  // meters between the rings searched
const NEIGHBOR_DISTANCE = 0.3; // meters from a candidate spot to the points that judge how open it is
const NEIGHBOR_COUNT = 8;

// How many of the points around (x, z) are free: a spot in the middle of a room scores higher than one in a slot.
function openness(x, z, isFree) {
  let free = 0;
  for (let i = 0; i < NEIGHBOR_COUNT; i++) {
    const angle = (i / NEIGHBOR_COUNT) * Math.PI * 2;
    if (isFree(x + Math.cos(angle) * NEIGHBOR_DISTANCE, z + Math.sin(angle) * NEIGHBOR_DISTANCE)) free++;
  }
  return free;
}

/**
 * The nearest free spot for a character who stands inside an obstacle, searched in rings around the character; of the
 * free spots on the nearest ring, the most open one. A character who is not inside anything is not stuck: null.
 *
 * @param {object} options
 * @param {number} options.x Character position
 * @param {number} options.z
 * @param {(x: number, z: number) => boolean} options.isInside Whether the character at a spot overlaps an obstacle
 * @param {(x: number, z: number) => boolean} options.isFree Whether the character can stand on a spot (nothing in the way, level ground)
 * @param {number} [options.maxDistance] Furthest spot looked at, in meters
 * @returns {{x: number, z: number} | null} The spot; null if the character is not stuck or no free spot is near
 */
export function findUnstuckSpot({ x, z, isInside, isFree, maxDistance = 3 }) {
  if (!isInside(x, z)) return null;
  for (let distance = RING_STEP; distance <= maxDistance + 1e-6; distance += RING_STEP) {
    let best = null;
    for (let i = 0; i < DIRECTIONS; i++) {
      const angle = (i / DIRECTIONS) * Math.PI * 2;
      const px = x + Math.cos(angle) * distance;
      const pz = z + Math.sin(angle) * distance;
      if (!isFree(px, pz)) continue;
      const score = openness(px, pz, isFree);
      if (!best || score > best.score) best = { x: px, z: pz, score };
    }
    if (best) return { x: best.x, z: best.z };
  }
  return null;
}
