import * as THREE from "three";
import { raycastColliders } from "./collision.js";
import { isItemName, isPickable } from "./picking.js";

// Zooming in the head view: the camera moves forward from the character's eyes along the view
// direction and stops short of whatever is in the way. That is the walls and the other colliders
// and the pieces of the furniture items; small things such as a clock or a book have no collider,
// so their own meshes are tested too. Nothing is ever entered, so a closed item is never seen from
// the inside.

export const MAX_HEAD_ZOOM = 6;  // meters the camera may move forward from the eyes
const PROBE_RADIUS = 0.08;       // meters; the rays around the middle one are this far from it
const SURFACE_GAP = 0.12;        // meters kept between the camera and a surface
const COLLIDER_MARGIN = 1.0;     // meters around the path in which colliders are considered
const UP = new THREE.Vector3(0, 1, 0);
const OFFSETS = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];

/**
 * The furniture items among the top-level objects of the loaded rooms.
 *
 * @param {THREE.Object3D[]} roots The loaded rooms
 * @param {Set<string>} itemNames The names of the item files (items.json)
 */
export function itemObjects(roots, itemNames) {
  const items = [];
  for (const root of roots) {
    for (const child of root.children) {
      if (child.visible && isItemName(child.name, itemNames)) items.push(child);
    }
  }
  return items;
}

export function createHeadZoom() {
  const raycaster = new THREE.Raycaster();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const origin = new THREE.Vector3();
  const nearby = [];

  return {
    /**
     * How far the camera can move from `eye` along `direction`, at most `maxDistance`, before it
     * would touch a collider or a furniture piece.
     *
     * @param {THREE.Vector3} eye
     * @param {THREE.Vector3} direction Unit vector
     * @param {number} maxDistance
     * @param {object[]} colliders The colliders of the loaded rooms
     * @param {THREE.Object3D[]} items The furniture items, see itemObjects
     */
    room(eye, direction, maxDistance, colliders, items) {
      right.crossVectors(direction, UP);
      if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
      right.normalize();
      up.crossVectors(right, direction).normalize();

      const range = maxDistance + COLLIDER_MARGIN;
      nearby.length = 0;
      for (const collider of colliders) {
        if (collider.disabled) continue;
        const { min, max } = collider.box;
        if (max.x < eye.x - range || min.x > eye.x + range) continue;
        if (max.z < eye.z - range || min.z > eye.z + range) continue;
        if (max.y < eye.y - range || min.y > eye.y + range) continue;
        nearby.push(collider);
      }

      let nearest = maxDistance;
      for (const [sideways, upwards] of OFFSETS) {
        origin.copy(eye)
          .addScaledVector(right, sideways * PROBE_RADIUS)
          .addScaledVector(up, upwards * PROBE_RADIUS);
        nearest = Math.min(nearest, raycastColliders(origin, direction, nearby, nearest));
        raycaster.set(origin, direction);
        raycaster.far = nearest;
        const hit = raycaster.intersectObjects(items, true).find((h) => isPickable(h.object));
        if (hit) nearest = Math.min(nearest, hit.distance);
      }
      return nearest < maxDistance ? Math.max(0, nearest - SURFACE_GAP) : maxDistance;
    },
  };
}
