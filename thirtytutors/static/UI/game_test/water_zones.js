// Water zones: the flat water surfaces of a room (a pool) as rectangles in world coordinates, where the
// character swims (see character_water.js).
import * as THREE from "three";

/**
 * @param {THREE.Object3D} root The room's scene, already in its final position.
 * @param {string[]} prefixes Name prefixes of the water meshes.
 * @returns {{minX: number, maxX: number, minZ: number, maxZ: number, surfaceY: number}[]} One zone per water
 *   mesh: its footprint and the height of its surface (the top of the mesh).
 */
export function collectWaterZones(root, prefixes) {
  const zones = [];
  if (prefixes.length === 0) return zones;
  const box = new THREE.Box3();
  root.traverse((object) => {
    if (!object.isMesh || !prefixes.some((prefix) => object.name.startsWith(prefix))) return;
    box.setFromObject(object);
    zones.push({ minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z, surfaceY: box.max.y });
  });
  return zones;
}
