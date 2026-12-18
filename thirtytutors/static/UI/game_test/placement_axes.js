// The direction the arrow keys move a selected item in placement mode. Up moves the item away from the camera and
// right moves it to the camera's right, along one straight line, in one of two ways (the "Arrows" button of the
// panel):
//   - world axes: the horizontal world axis (+X, -X, +Z or -Z) that the camera looks along most closely, so a
//     movement stays on a world axis however the item is rotated;
//   - the item's own axes: of the four horizontal directions along the item's own sides (its length, width and
//     their opposites) the one the camera looks along most closely, so an item turned at an angle slides along
//     its own edges.

/**
 * Writes the snapped forward direction into `target` and returns it.
 * @param {import('three').Camera} camera
 * @param {import('three').Vector3} target
 * @param {number|null} [yaw] The item's rotation about the vertical axis; given: snap to the item's own axes,
 *   null: snap to the world axes.
 */
export function snappedForward(camera, target, yaw = null) {
  camera.getWorldDirection(target);
  target.y = 0;
  if (target.lengthSq() < 1e-6) return target.set(0, 0, -1);
  if (yaw === null) {
    if (Math.abs(target.x) > Math.abs(target.z)) return target.set(Math.sign(target.x), 0, 0);
    return target.set(0, 0, Math.sign(target.z));
  }
  let best = yaw;
  let bestDot = -Infinity;
  for (let side = 0; side < 4; side++) {
    const angle = yaw + side * Math.PI / 2;
    const dot = target.x * Math.sin(angle) + target.z * Math.cos(angle);
    if (dot > bestDot) {
      bestDot = dot;
      best = angle;
    }
  }
  return target.set(Math.sin(best), 0, Math.cos(best));
}
