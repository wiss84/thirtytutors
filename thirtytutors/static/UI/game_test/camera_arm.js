import * as THREE from "three";
import { raycastColliders } from "./collision.js";

// The third-person camera arm: the line from the character's head out to the
// camera.
//   - The arm is probed with a sphere (several parallel rays around it), not a
//     single ray, so the camera and its near clip plane stay clear of walls
//     even when looking along them.
//   - When walls leave too little room to see the character from behind, the
//     camera moves into the character's head and looks out through its eyes
//     (see placeFirstPersonCamera); the head is hidden while it does.
//   - The view from above looks steeply down at the character at ABOVE_PITCH (the
//     mouse only turns it left and right). Its arm stays at least ABOVE_MIN_ARM
//     long and goes as high as the ceiling above the character lets it, so the
//     camera sees the character from inside the room; with a ceiling closer
//     than that it sits just past the ceiling, which cannot be seen from above.
//     It never goes into the character's head.

export const CAMERA_NEAR = 0.1;

export const ABOVE_PITCH = 1.25;  // radians above the horizon; the arm of the view from above points this steeply down
export const ABOVE_MIN_ARM = 1.0; // meters; the arm of the view from above never gets shorter than this

const PROBE_RADIUS = 0.18;      // meters; the swept sphere's radius
const WALL_GAP = 0.03;          // meters kept between the probe and a surface
const MIN_ARM = 0.3;            // meters; the third-person arm never gets shorter than this
const COMFORT_ARM = 0.5;       // meters; with less room than this the camera goes first-person
const COMFORT_RELEASE = 0.3;    // extra room needed before the camera leaves the head again
const ENTER_DELAY = 0.8;        // seconds the room must stay short before the camera goes first-person
const EXIT_DELAY = 0.4;         // seconds the room must stay wide before it comes back out
const NEARBY_EXTRA = 1.5;       // meters around the arm in which colliders are considered

const UP = new THREE.Vector3(0, 1, 0);

// Unit vector from the character toward the camera. yaw and pitch are the
// mouse-look angles of the arm.
function armDirection(yaw, pitch, out) {
  const flat = Math.cos(pitch);
  return out.set(-Math.sin(yaw) * flat, Math.sin(pitch), -Math.cos(yaw) * flat);
}

/**
 * @param {(target: THREE.Vector3, direction: THREE.Vector3, maxDistance: number, groundHeightAt: Function) => number} limitAboveGround
 *   Shortens an arm so that it stays above the ground.
 */
export function createCameraArm(limitAboveGround) {
  const direction = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const origin = new THREE.Vector3();
  const nearby = [];
  let firstPerson = false;
  let manualHeadView = false;
  let shortFor = 0;
  let wideFor = 0;

  const collectNearby = (colliders, target, range) => {
    nearby.length = 0;
    for (const collider of colliders) {
      if (collider.disabled) continue;
      const { min, max } = collider.box;
      if (max.x < target.x - range || min.x > target.x + range) continue;
      if (max.z < target.z - range || min.z > target.z + range) continue;
      if (max.y < target.y - range || min.y > target.y + range) continue;
      nearby.push(collider);
    }
  };

  // How far a sphere can travel from `target` along `direction` (at most
  // `maxDistance`) before it touches a collider.
  const probeDistance = (target, maxDistance) => {
    right.crossVectors(direction, UP);
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
    right.normalize();
    up.crossVectors(right, direction).normalize();
    let nearest = maxDistance;
    // Rays from the character's head and from points around it, all parallel
    // to the arm: the sides and the top and bottom of the arm's cross
    // section, plus straight up so that a steep arm keeps clear of ceilings.
    const cast = (offset, scale) => {
      origin.copy(target).addScaledVector(offset, scale * PROBE_RADIUS);
      nearest = Math.min(nearest, raycastColliders(origin, direction, nearby, nearest));
    };
    cast(direction, 0);
    cast(right, 1);
    cast(right, -1);
    cast(up, 1);
    cast(up, -1);
    cast(UP, 1);
    return nearest < maxDistance ? Math.max(0, nearest - WALL_GAP) : maxDistance;
  };

  return {
    /** Switches the key-controlled head view on or off. */
    setHeadView(on) {
      manualHeadView = on;
      if (!on) {
        firstPerson = false;
        shortFor = 0;
        wideFor = 0;
      }
    },

    /**
     * Finds where the camera goes. With `out.firstPerson` false, `out.direction`
     * is the unit vector from `target` to the camera and `out.distance` the arm
     * length along it; with it true the camera belongs in the character's head.
     * `allowFirstPerson` false keeps the camera behind the character unless
     * the head view was switched on with `setHeadView`. `aboveView` looks
     * down at ABOVE_PITCH whatever `pitch` is, never goes into the head and
     * keeps the arm at least ABOVE_MIN_ARM long; `out.pushed` is then true
     * while the room is shorter than that, i.e. the camera sits past a
     * ceiling or a wall.
     */
    solve(target, yaw, pitch, desiredDistance, colliders, dt, groundHeightAt, allowFirstPerson, out, aboveView = false) {
      if (aboveView) pitch = ABOVE_PITCH;
      const minArm = aboveView ? ABOVE_MIN_ARM : MIN_ARM;

      collectNearby(colliders || [], target, desiredDistance + NEARBY_EXTRA);
      armDirection(yaw, pitch, direction);
      let room = probeDistance(target, desiredDistance);
      if (groundHeightAt) room = limitAboveGround(target, direction, room, groundHeightAt);

      const comfort = Math.min(desiredDistance, COMFORT_ARM);
      if (manualHeadView) {
        firstPerson = true;
        shortFor = 0;
        wideFor = 0;
      } else if (!allowFirstPerson || aboveView) {
        firstPerson = false;
        shortFor = 0;
        wideFor = 0;
      } else if (firstPerson) {
        wideFor = room >= comfort + COMFORT_RELEASE ? wideFor + dt : 0;
        if (wideFor >= EXIT_DELAY) {
          firstPerson = false;
          shortFor = 0;
          logMode(false, room);
        }
      } else {
        shortFor = room < comfort ? shortFor + dt : 0;
        if (shortFor >= ENTER_DELAY) {
          firstPerson = true;
          wideFor = 0;
          logMode(true, room);
        }
      }

      out.firstPerson = firstPerson;
      out.pushed = aboveView && room < ABOVE_MIN_ARM;
      out.distance = Math.max(minArm, room);
      out.direction.copy(direction);
      return out;
    },
  };
}

// Debug aid (window.__cameraDebug = true): logs each switch between the
// third-person and the first-person camera with the room behind the character.
function logMode(firstPerson, room) {
  if (typeof window === 'undefined' || !window.__cameraDebug) return;
  console.log(`[camera] ${firstPerson ? 'first-person' : 'third-person'} (room behind the character ${room.toFixed(2)} m)`);
}

const HEAD_PART = /head|hair|eye|teeth|tongue|glasses|beard|lash|brow|face|mouth/i;

/**
 * Shows or hides the character's head parts (the meshes whose name looks like
 * a head, hair, eyes, teeth, ...), so that the camera inside the head sees
 * the body and not the inside of the face.
 */
export function showHeadParts(root, visible) {
  if (root.userData.headPartsVisible === visible) return;
  root.userData.headPartsVisible = visible;
  root.traverse((object) => {
    if (object.isMesh && HEAD_PART.test(object.name)) object.visible = visible;
  });
}

const EYE_RISE = 0.09;     // meters above the head bone
const EYE_FORWARD = 0.1;   // meters in front of the head bone, along the view direction
const eye = new THREE.Vector3();

/**
 * Puts `camera` at the character's eyes, looking along the mouse-look
 * direction (yaw and pitch as given to `solve`).
 */
export function placeFirstPersonCamera(camera, root, yaw, pitch) {
  if (!root.userData.headBone) root.userData.headBone = root.getObjectByName('Head') || root;
  const head = root.userData.headBone;
  head.updateWorldMatrix(true, false);
  head.getWorldPosition(eye);
  eye.x += Math.sin(yaw) * EYE_FORWARD;
  eye.z += Math.cos(yaw) * EYE_FORWARD;
  eye.y += EYE_RISE;
  camera.position.copy(eye);
  const flat = Math.cos(pitch);
  camera.lookAt(eye.x + Math.sin(yaw) * flat, eye.y - Math.sin(pitch), eye.z + Math.cos(yaw) * flat);
}
