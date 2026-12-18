// Ladders: the ladders of a room (a pool ladder) with the geometry the character needs to climb them
// (see character_ladder.js).
import * as THREE from "three";

const END_BAND = 0.1; // meters of the ladder's height at each end from which its end points are taken

function centroid(points) {
  const sum = new THREE.Vector3();
  for (const point of points) sum.add(point);
  return sum.multiplyScalar(1 / points.length);
}

/**
 * @param {THREE.Object3D} root The room's scene, already in its final position.
 * @param {string[]} prefixes Name prefixes of the ladder meshes.
 * @param {{minX: number, maxX: number, minZ: number, maxZ: number, surfaceY: number}[]} waterZones The room's
 *   water zones (see water_zones.js); a ladder faces the nearest one.
 * @returns {{object: THREE.Object3D, bottom: THREE.Vector3, top: THREE.Vector3, normal: {x: number, z: number},
 *   zone: object | null}[]} One entry per ladder mesh: the middle of its feet and of the top of its rails, the
 *   horizontal unit direction from the rails toward the water, and the water zone it stands in.
 */
export function collectLadders(root, prefixes, waterZones) {
  const ladders = [];
  if (prefixes.length === 0) return ladders;
  root.updateMatrixWorld(true);
  root.traverse((object) => {
    if (!object.isMesh || !prefixes.some((prefix) => object.name.startsWith(prefix))) return;
    const position = object.geometry.attributes.position;
    const points = [];
    for (let index = 0; index < position.count; index++) {
      points.push(new THREE.Vector3().fromBufferAttribute(position, index).applyMatrix4(object.matrixWorld));
    }
    if (points.length === 0) return;
    const low = Math.min(...points.map((point) => point.y));
    const high = Math.max(...points.map((point) => point.y));
    const bottom = centroid(points.filter((point) => point.y < low + END_BAND));
    const top = centroid(points.filter((point) => point.y > high - END_BAND));

    // The rails stand apart along the line through the feet; the ladder faces across it.
    let xx = 0, zz = 0, xz = 0;
    for (const point of points.filter((candidate) => candidate.y < low + END_BAND)) {
      const dx = point.x - bottom.x;
      const dz = point.z - bottom.z;
      xx += dx * dx;
      zz += dz * dz;
      xz += dx * dz;
    }
    const railsAngle = 0.5 * Math.atan2(2 * xz, xx - zz);
    const normal = { x: -Math.sin(railsAngle), z: Math.cos(railsAngle) };

    let zone = null;
    let nearest = Infinity;
    for (const candidate of waterZones) {
      const toX = (candidate.minX + candidate.maxX) / 2 - bottom.x;
      const toZ = (candidate.minZ + candidate.maxZ) / 2 - bottom.z;
      if (Math.hypot(toX, toZ) < nearest) {
        nearest = Math.hypot(toX, toZ);
        zone = candidate;
        if (normal.x * toX + normal.z * toZ < 0) {
          normal.x = -normal.x;
          normal.z = -normal.z;
        }
      }
    }
    ladders.push({ object, bottom, top, normal, zone });
  });
  return ladders;
}
