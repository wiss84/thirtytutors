import * as THREE from "three";

// Bench geometry in the bench model's own local space (meters). The
// backrest is on the +Z side, so the open front of the bench faces -Z.
// Set to 1 if the "Press E" prompt appears behind the bench instead of in
// front of it.
const BENCH_FRONT_LOCAL_Z = -1;
// Height of the seat surface above the bench model's origin.
const BENCH_SEAT_TOP = 0.03;
// How far from the bench's center, toward the backrest, a seated
// character's hips sit. Negative values move them toward the open front:
// the character sits near the front edge so their lower legs hang past the
// seat instead of going through it.
const SEAT_BACK_OFFSET = -0.1;
// A seated character can sit anywhere along the bench within this
// distance of its center (half the bench length minus room for hips).
const SEAT_X_LIMIT = 0.8;
// The prompt shows when the player stands within this lateral distance of
// the bench's center and between these distances in front of its seat.
const PROMPT_HALF_WIDTH = 1.3;
const PROMPT_FRONT_MIN = 0.5;
const PROMPT_FRONT_MAX = 1.5;
// How far in front of the seat the character ends up after standing up.
const STAND_DISTANCE = 1.15;

const _offset = new THREE.Vector3();
const _inverse = new THREE.Quaternion();

/**
 * Collects a sitting spot for every top-level object in `root` whose name
 * starts with `prefix`, using that object's world position and rotation.
 *
 * @param {THREE.Object3D} root
 * @param {string} [prefix]
 * @returns {{position: THREE.Vector3, quaternion: THREE.Quaternion, object: THREE.Object3D}[]}
 */
export function collectBenchSeats(root, prefix = 'Bench') {
  root.updateMatrixWorld(true);
  const seats = [];
  for (const object of root.children) {
    if (!object.name.startsWith(prefix)) continue;
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    object.matrixWorld.decompose(position, quaternion, new THREE.Vector3());
    seats.push({ position, quaternion, object });
  }
  return seats;
}

/**
 * Finds the bench the player can sit on from where they are standing, or
 * null if they aren't in front of one.
 *
 * @param {{position: THREE.Vector3, quaternion: THREE.Quaternion, object: THREE.Object3D}[]} seats
 * @param {number} x Player world X
 * @param {number} z Player world Z
 * @returns {{hipsX: number, hipsZ: number, seatTopY: number, standX: number, standZ: number, faceAngle: number, object: THREE.Object3D} | null}
 */
export function findSeatFor(seats, x, z) {
  let best = null;
  let bestDistance = Infinity;
  let bestLocalX = 0;
  for (const seat of seats) {
    _inverse.copy(seat.quaternion).invert();
    _offset.set(x - seat.position.x, 0, z - seat.position.z).applyQuaternion(_inverse);
    const front = _offset.z * BENCH_FRONT_LOCAL_Z;
    if (Math.abs(_offset.x) > PROMPT_HALF_WIDTH || front < PROMPT_FRONT_MIN || front > PROMPT_FRONT_MAX) continue;
    const distance = Math.hypot(_offset.x, front);
    if (distance < bestDistance) {
      best = seat;
      bestDistance = distance;
      bestLocalX = _offset.x;
    }
  }
  if (!best) return null;

  const localX = THREE.MathUtils.clamp(bestLocalX, -SEAT_X_LIMIT, SEAT_X_LIMIT);
  const toWorld = (lx, lz) => new THREE.Vector3(lx, 0, lz).applyQuaternion(best.quaternion).add(best.position);
  const hips = toWorld(localX, -BENCH_FRONT_LOCAL_Z * SEAT_BACK_OFFSET);
  const stand = toWorld(localX, BENCH_FRONT_LOCAL_Z * STAND_DISTANCE);
  const facing = new THREE.Vector3(0, 0, BENCH_FRONT_LOCAL_Z).applyQuaternion(best.quaternion);
  return {
    hipsX: hips.x,
    hipsZ: hips.z,
    seatTopY: best.position.y + BENCH_SEAT_TOP,
    standX: stand.x,
    standZ: stand.z,
    faceAngle: Math.atan2(facing.x, facing.z),
    object: best.object,
  };
}
