// Finding where a character who stands in the way of a swinging door or a sliding drawer can
// step to.

const DIRECTIONS = 24;   // directions tried around the character
const SAMPLE = 0.1;      // meters between the spots checked along a direction

/**
 * The nearest spot where the character is out of the way, reached by a straight walk that is free
 * all along. Walking straight away from the door is preferred: a direction that turns away from
 * `away` costs up to `turnCost` extra meters (the full amount for a half turn), so a spot to the
 * side wins only when it is clearly nearer, and one on the far side of the door only when nothing
 * else is near.
 *
 * @param {object} options
 * @param {number} options.x Character position
 * @param {number} options.z
 * @param {{x: number, z: number}} options.away Unit direction straight away from the door
 * @param {(x: number, z: number) => boolean} options.isClear Whether a spot is out of the way
 * @param {(x: number, z: number) => boolean} options.isFree Whether the character can stand on a spot (nothing in the way, level ground)
 * @param {number} [options.maxDistance] Longest walk, in meters
 * @param {number} [options.turnCost]
 * @returns {{dx: number, dz: number, distance: number, turn: number} | null} The unit direction of the walk, its length and how far it turns away from `away` (radians, 0 to pi); null if there is no such spot
 */
export function findStepAway({ x, z, away, isClear, isFree, maxDistance = 2, turnCost = 0.6 }) {
  const baseAngle = Math.atan2(away.x, away.z);
  const half = DIRECTIONS / 2;
  let best = null;
  for (let i = 0; i <= half; i++) {
    const turn = (i / half) * Math.PI;
    for (const sign of i === 0 || i === half ? [1] : [1, -1]) {
      const angle = baseAngle + sign * turn;
      const dx = Math.sin(angle);
      const dz = Math.cos(angle);
      for (let distance = SAMPLE; distance <= maxDistance + 1e-6; distance += SAMPLE) {
        const px = x + dx * distance;
        const pz = z + dz * distance;
        if (!isFree(px, pz)) break;
        if (!isClear(px, pz)) continue;
        const cost = distance + (turnCost * turn) / Math.PI;
        if (!best || cost < best.cost) best = { dx, dz, distance, turn, cost };
        break;
      }
    }
  }
  return best && { dx: best.dx, dz: best.dz, distance: best.distance, turn: best.turn };
}
