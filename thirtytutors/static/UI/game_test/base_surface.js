// Base surfaces: ground pieces that lie under everything else in a room, such as the dark ground under a
// building and its garden tiles. A base surface is drawn like any other piece, but pushed slightly away from
// the camera by a depth offset, and room.js's separateCoplanarSurfaces leaves it alone (it never gets an offset
// toward the camera). Every surface above it (a garden tile, a room floor) therefore wins the depth comparison
// whatever the camera distance, and the base surface still shows wherever nothing covers it.

const PUSH_FACTOR = 2;  // polygonOffsetFactor: grows with how steeply the surface is seen
const PUSH_UNITS = 8;   // polygonOffsetUnits: smallest depth steps; the push grows with the camera distance

/**
 * @param {THREE.Object3D} root The room's scene.
 * @param {string[]} prefixes Name prefixes of the base surfaces. A mesh is one when its own name or the name of
 *   any group it sits in (below `root`) starts with one of them.
 * @returns {number} How many meshes were marked.
 */
export function markBaseSurfaces(root, prefixes) {
  if (prefixes.length === 0) return 0;
  const isBaseSurface = (object) => {
    for (let node = object; node && node !== root; node = node.parent) {
      if (prefixes.some((prefix) => node.name.startsWith(prefix))) return true;
    }
    return false;
  };
  const pushedAway = (material) => {
    const copy = material.clone();
    copy.polygonOffset = true;
    copy.polygonOffsetFactor = PUSH_FACTOR;
    copy.polygonOffsetUnits = PUSH_UNITS;
    return copy;
  };
  let marked = 0;
  root.traverse((object) => {
    if (!object.isMesh || !isBaseSurface(object)) return;
    object.userData.baseSurface = true;
    object.material = Array.isArray(object.material)
      ? object.material.map(pushedAway)
      : pushedAway(object.material);
    marked++;
  });
  return marked;
}
