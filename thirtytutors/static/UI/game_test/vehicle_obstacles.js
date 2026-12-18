// What stops a driven vehicle besides the colliders of the house: the other vehicles and the water of a pool.

// Vehicles whose heights differ by more than this (meters) are on different floors and do not touch.
const SAME_LEVEL = 1;

/**
 * The movement (x, z) that takes the footprint circle of `self` at (x, z) with `radius` clear of the other vehicles
 * (their footprint circles) and of the water zones (rectangles, see water_zones.js); the largest one if several
 * are in the way. Null when nothing is in the way.
 *
 * @param {number} x
 * @param {number} z
 * @param {number} radius
 * @param {object} self The vehicle the circle belongs to (it does not block itself)
 * @param {{vehicles?: object[], water?: {minX: number, maxX: number, minZ: number, maxZ: number}[]}} obstacles
 * @returns {{x: number, z: number} | null}
 */
export function obstaclePush(x, z, radius, self, { vehicles = [], water = [] }) {
  let bestX = 0;
  let bestZ = 0;
  let bestLength = 0;
  const consider = (pushX, pushZ) => {
    const length = Math.hypot(pushX, pushZ);
    if (length > bestLength) {
      bestX = pushX;
      bestZ = pushZ;
      bestLength = length;
    }
  };

  for (const other of vehicles) {
    if (other === self || Math.abs(other.y - self.y) > SAME_LEVEL) continue;
    const sin = Math.sin(other.yaw);
    const cos = Math.cos(other.yaw);
    const minimum = radius + other.footprintRadius;
    for (const offset of other.footprintOffsets) {
      const dx = x - (other.x + sin * offset);
      const dz = z - (other.z + cos * offset);
      const distance = Math.hypot(dx, dz);
      if (distance >= minimum) continue;
      if (distance > 1e-6) consider((dx / distance) * (minimum - distance), (dz / distance) * (minimum - distance));
      else consider(minimum, 0);
    }
  }

  for (const zone of water) {
    const nearestX = Math.min(Math.max(x, zone.minX), zone.maxX);
    const nearestZ = Math.min(Math.max(z, zone.minZ), zone.maxZ);
    const dx = x - nearestX;
    const dz = z - nearestZ;
    const squared = dx * dx + dz * dz;
    if (squared >= radius * radius) continue;
    if (squared > 1e-12) {
      const distance = Math.sqrt(squared);
      consider((dx / distance) * (radius - distance), (dz / distance) * (radius - distance));
      continue;
    }
    // The center is over the water: leave through the nearest side.
    const toMinX = x - zone.minX;
    const toMaxX = zone.maxX - x;
    const toMinZ = z - zone.minZ;
    const toMaxZ = zone.maxZ - z;
    const least = Math.min(toMinX, toMaxX, toMinZ, toMaxZ);
    if (least === toMinX) consider(-(least + radius), 0);
    else if (least === toMaxX) consider(least + radius, 0);
    else if (least === toMinZ) consider(0, -(least + radius));
    else consider(0, least + radius);
  }

  return bestLength > 0 ? { x: bestX, z: bestZ } : null;
}
