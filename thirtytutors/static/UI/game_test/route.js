// A short walk made of straight legs: direct when the way is free, otherwise around an obstacle by
// one waypoint on a ring around it.

const SAMPLE = 0.1; // meters between the spots checked along a leg

/**
 * @param {object} options
 * @param {{x: number, z: number}} options.from
 * @param {{x: number, z: number}} options.to
 * @param {{x: number, z: number}} options.around Centre of the obstacle the waypoint ring surrounds
 * @param {(x: number, z: number) => boolean} options.isFree Whether the character can stand on a spot
 * @param {number[]} [options.radii] Ring radii to try, in meters
 * @param {number} [options.points] Waypoints per ring
 * @returns {{x: number, z: number}[] | null} The points to walk to, in order (the last is `to`); null if there is no free route
 */
export function findRoute({ from, to, around, isFree, radii = [0.9, 1.3], points = 16 }) {
  const legFree = (a, b) => {
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(1, Math.ceil(length / SAMPLE));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      if (!isFree(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return false;
    }
    return true;
  };
  if (legFree(from, to)) return [{ x: to.x, z: to.z }];
  let best = null;
  for (const radius of radii) {
    for (let i = 0; i < points; i++) {
      const angle = (i / points) * 2 * Math.PI;
      const waypoint = { x: around.x + Math.sin(angle) * radius, z: around.z + Math.cos(angle) * radius };
      if (!isFree(waypoint.x, waypoint.z) || !legFree(from, waypoint) || !legFree(waypoint, to)) continue;
      const cost = Math.hypot(waypoint.x - from.x, waypoint.z - from.z) + Math.hypot(to.x - waypoint.x, to.z - waypoint.z);
      if (!best || cost < best.cost) best = { waypoint, cost };
    }
  }
  return best ? [best.waypoint, { x: to.x, z: to.z }] : null;
}
