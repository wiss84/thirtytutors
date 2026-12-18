// Flat ground pieces in the placement mode. The asphalt and garden tiles (and their curves) are laid side by side
// and over each other to shape paths, drives and lawns. Two pieces in the same plane flicker against each other
// when the camera moves, and a tilted piece leaves cracks through which the scene behind shows, so:
//   - a ground piece is never tilted (placement.js keeps its pitch and roll at 0);
//   - Enter lands it on the real ground (never on another ground piece) and puts it on the lowest layer that
//     none of the ground pieces it overlaps uses: a layer is LAYER_STEP above the ground, so overlapping pieces
//     are always at different heights and the height does not keep growing along a chain of tiles;
//   - a piece that lands on a base floor (the floor plane under the house, a garden base piece) starts one layer
//     above it, because it would otherwise lie in the plane of the base.

const LAYERED = /^(asphalt|garden_tile)/i;
const BASE = /^(garden_ground|House_floor)/i;

export const LAYER_STEP = 0.002;     // meters between two layers
const EDGE = 0.01;                   // meters: pieces that only touch along an edge do not overlap

export const isLayeredName = (name) => LAYERED.test(name || '');
export const isBaseName = (name) => BASE.test(name || '');

/** Whether a placed piece is a flat ground piece (a copy of a baked object counts by the name of that object). */
export function isGroundPiece(object) {
  const { file, piece } = object.userData;
  return isLayeredName(file) || (file === '__copy' && isLayeredName(piece));
}

/** Whether the object, or one of its ancestors, is a base floor. */
export function onBase(object) {
  for (let node = object; node; node = node.parent) {
    if (isBaseName(node.userData.file) || isBaseName(node.name)) return true;
  }
  return false;
}

/**
 * The height at which the bottom of a ground piece rests.
 * @param {{min: {x: number, y: number, z: number}, max: {x: number, y: number, z: number}}} box the piece's box
 * @param {number} landingY the height of the ground or base floor it lands on
 * @param {boolean} onBaseFloor whether that is a base floor
 * @param {{min: object, max: object}[]} others the boxes of the other ground pieces
 */
export function layerHeight(box, landingY, onBaseFloor, others) {
  const taken = new Set();
  for (const other of others) {
    const overlaps = other.min.x < box.max.x - EDGE && other.max.x > box.min.x + EDGE
      && other.min.z < box.max.z - EDGE && other.max.z > box.min.z + EDGE;
    if (overlaps) taken.add(Math.round((other.min.y - landingY) / LAYER_STEP));
  }
  let layer = onBaseFloor ? 1 : 0;
  while (taken.has(layer)) layer += 1;
  return landingY + layer * LAYER_STEP;
}
