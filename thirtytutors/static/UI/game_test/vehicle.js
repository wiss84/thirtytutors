import * as THREE from "three";
import { resolveMovement } from "./collision.js";
import { obstaclePush } from "./vehicle_obstacles.js";

// Drivable cars. A car is a top-level object of the room whose name starts
// with a prefix (see createVehicles). It is wrapped in a rig whose origin is
// on the ground midway between the axles, with +Z pointing forward, +Y up
// and +X to the car's left. The wheels are lifted out of the car and
// re-parented onto groups placed at their hubs, so that each can spin (and
// the front ones steer) about its own center.

// Names of a wheel's parts as the car model exports them: tyre, rim, rotor
// and brake caliper, each tagged with its corner. LF and RF are the front
// left and right wheels, LR and RR the rear ones.
const WHEEL_PART_NAME = /^(?:EAG_)?(tyre|rim|rotor|caliper)_?(LF|RF|LR|RR)(?![A-Za-z])/;
// Parts that turn with the wheel; the others only follow its steering.
const SPINNING_PARTS = new Set(['tyre', 'rim', 'rotor']);
// Parts whose bounds give the wheel's center and radius.
const WHEEL_SIZE_PARTS = new Set(['tyre', 'rim']);
// Marker at the driver's seat surface, and the bones of the steering wheel
// and of the far end of its column.
const SEAT_MARKER_NAME = /^anchor_butt/;
const STEERING_WHEEL_BONE_NAME = /^boneSteeringWheel_\d+$/;
const STEERING_COLUMN_BONE_NAME = /^boneSteeringWheel_002_\d+$/;
// Markers where the driver's feet rest (gas pedal for the right foot, clutch
// pedal for the left) and where the hands grip the steering wheel.
const RIGHT_FOOT_MARKER_NAME = /^anchor_gas/;
const LEFT_FOOT_MARKER_NAME = /^anchor_clutch/;
const LEFT_HAND_MARKER_NAME = /^anchor_lefthand/;
const RIGHT_HAND_MARKER_NAME = /^anchor_righthand/;

// Every car is enlarged by this factor about its ground contact point.
const VEHICLE_SCALE = 1.12;
// A character whose feet are above a vehicle's top, or whose head is below its base (another floor), cannot touch it.
const PERSON_HEIGHT = 2;

// --- Driving model
const MAX_FORWARD_SPEED = 16;        // meters/second
const MAX_REVERSE_SPEED = 5;
const ACCELERATION = 5.5;            // meters/second^2 from standstill, tapering toward top speed
const BRAKE_DECELERATION = 11;       // braking, and reversing direction
const COAST_DECELERATION = 1.8;      // slowing down with no key held
const STEER_LOCK = 0.55;             // radians of front wheel angle at a standstill
const STEER_LOCK_AT_TOP_SPEED = 0.14;
const STEER_RESPONSE = 7;            // per second; how fast the wheels reach the steering target
const STEERING_WHEEL_RATIO = 8;      // steering wheel angle per radian of front wheel angle

// --- Collision and ground following (before VEHICLE_SCALE)
// The car's footprint is three circles along its length.
const FOOTPRINT_RADIUS = 0.92;       // meters
const FOOTPRINT_OFFSETS = [-1.28, 0, 1.28]; // meters ahead of the rig origin
const GROUND_REACH = 0.45;           // meters above the car that ground is looked for
const GROUND_FOLLOW_RATE = 14;       // per second; how fast the body follows ground height
const POSE_FOLLOW_RATE = 10;         // per second; how fast it follows ground slope

// --- Getting in and out (before VEHICLE_SCALE)
// The entry spot is beside the driver's seat, this far out from it and this
// far ahead of it.
const ENTRY_SIDE_DISTANCE = 1.05;    // meters
const ENTRY_FORWARD_OFFSET = -0.1;
const ENTRY_RADIUS = 1.3;            // how close to the entry spot the player must stand
const BOARD_MAX_SPEED = 0.5;         // meters/second; a car moving faster can't be boarded
// The driver's door swings about a hinge at its front edge; an open door is
// closed only once nobody is within this distance of the hinge.
const DOOR_HINGE_X = 0.93;           // meters out from the middle of the car (before VEHICLE_SCALE)
const DOOR_HINGE_Z = 0.7;            // meters ahead of the middle
const DOOR_CLEAR_DISTANCE = 1.45;
const DOOR_LENGTH = 1.1;             // meters from the hinge to the door's rear edge
const DOOR_REAR_MARGIN = 0.5;        // meters behind the door's closed rear edge that are clear of its swing

// --- The floor under a character's feet while getting in or out (before VEHICLE_SCALE)
const CABIN_HALF_LENGTH = 1.1;       // meters ahead of and behind the middle that have a cabin floor
const CABIN_FLOOR_HALF_WIDTH = 0.8;  // within this across the car: the cabin floor
const SILL_HALF_WIDTH = 1.0;         // out to this across the car: the door sill
const CABIN_FLOOR_HEIGHT = 0.2;
const SILL_HEIGHT = 0.3;

const _vector = new THREE.Vector3();
const _quaternion = new THREE.Quaternion();
const _feet = new THREE.Vector3();

const TWO_PI = Math.PI * 2;

// --- Doors and lights
// The driver's door clips, named for the car's left front (LF) or right front
// (RF) door and for opening or closing.
const doorClipName = (side, kind) => new RegExp(`^door${side}_${kind}`);
// The lamp lenses (glass parts) are picked out by material name and by where
// they sit, in meters in the car's own frame before scaling: the headlights
// at the front, the tail lights at the back.
const LAMP_LENS_MATERIAL_NAME = /glass|rad_glm/;
const HEADLIGHT_ZONE = { minZ: 1.45, minY: 0.4, maxY: 0.85 };
const TAILLIGHT_ZONE = { maxZ: -1.4, minY: 0.6, maxY: 1.1 };
const HEADLIGHT_COLOR = 0xfff0cc;
const TAILLIGHT_COLOR = 0xff2a10;
// Glow strength (emissive intensity) of the lights in each state.
const HEADLIGHT_GLOW = 3;
const TAILLIGHT_GLOW = 1.8;
const BRAKE_LIGHT_GLOW = 6;
const BRAKING_SPEED = 0.1;          // meters/second; below this a held reverse key is not braking

/**
 * Sets up every top-level object of `root` whose name starts with `prefix`
 * as a drivable vehicle. A car whose wheels can't be found is left alone.
 *
 * @param {THREE.Scene} scene
 * @param {THREE.Object3D} root The loaded room
 * @param {string} [prefix]
 * @param {THREE.AnimationClip[]} [animations] The room's animations, where each car's door clips are looked up
 * @returns {Vehicle[]}
 */
export function createVehicles(scene, root, prefix = 'Drivable_', animations = []) {
  const vehicles = [];
  for (const object of [...root.children]) {
    if (!object.name.startsWith(prefix)) continue;
    const vehicle = buildVehicle(scene, object, animations);
    if (vehicle) vehicles.push(vehicle);
  }
  return vehicles;
}

/**
 * The vehicle the player can get into from where they stand, or null.
 *
 * @param {Vehicle[]} vehicles
 * @param {number} x Player world X
 * @param {number} z Player world Z
 * @returns {Vehicle | null}
 */
export function findVehicleFor(vehicles, x, z) {
  let best = null;
  let bestDistance = Infinity;
  for (const vehicle of vehicles) {
    const distance = vehicle.distanceToEntry(x, z);
    if (distance < bestDistance) {
      best = vehicle;
      bestDistance = distance;
    }
  }
  return best;
}

// Gives a lamp lens its own copy of the material with its glow color set,
// so that raising the copy's emissive intensity makes the lens glow.
function makeGlowing(material, color) {
  const own = material.clone();
  if (own.emissive) {
    own.emissive.set(color);
    own.emissiveIntensity = 0;
    own.needsUpdate = true;
  }
  return own;
}

function inZone(point, zone) {
  return point.y >= zone.minY && point.y <= zone.maxY
    && (zone.minZ === undefined || point.z >= zone.minZ)
    && (zone.maxZ === undefined || point.z <= zone.maxZ);
}

const _lensBox = new THREE.Box3();
const _lensCenter = new THREE.Vector3();

// The lamp lenses of a car, found by material name and by their place on the
// car (the zones above), as lists of materials that belong to those lenses
// alone.
function collectLights(car, rig) {
  const lights = { head: [], tail: [] };
  car.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (!materials.some((material) => LAMP_LENS_MATERIAL_NAME.test(material.name))) return;
    _lensBox.setFromObject(mesh).getCenter(_lensCenter);
    rig.worldToLocal(_lensCenter);
    const family = inZone(_lensCenter, HEADLIGHT_ZONE) ? 'head' : inZone(_lensCenter, TAILLIGHT_ZONE) ? 'tail' : null;
    if (!family) return;
    const color = family === 'head' ? HEADLIGHT_COLOR : TAILLIGHT_COLOR;
    const own = materials.map((material) => (
      LAMP_LENS_MATERIAL_NAME.test(material.name) ? makeGlowing(material, color) : material
    ));
    mesh.material = Array.isArray(mesh.material) ? own : own[0];
    lights[family].push(...own.filter((material, index) => material !== materials[index]));
  });
  return lights;
}

// A mixer and the open/close actions of the driver's door, or null if the
// room has no such clips.
function buildDoors(car, animations, side) {
  const open = animations.find((clip) => doorClipName(side, 'open').test(clip.name));
  const close = animations.find((clip) => doorClipName(side, 'close').test(clip.name));
  if (!open || !close) return null;
  const mixer = new THREE.AnimationMixer(car);
  const action = (clip) => {
    const result = mixer.clipAction(clip);
    result.setLoop(THREE.LoopOnce, 1);
    result.clampWhenFinished = true;
    return result;
  };
  return { mixer, open: action(open), close: action(close) };
}

function buildVehicle(scene, car, animations) {
  car.updateWorldMatrix(true, true);

  let seatMarker = null;
  let steeringWheelBone = null;
  let steeringColumnBone = null;
  const markers = { leftFoot: null, rightFoot: null, leftHand: null, rightHand: null };
  const matched = [];
  car.traverse((object) => {
    if (!seatMarker && SEAT_MARKER_NAME.test(object.name)) seatMarker = object;
    if (!steeringWheelBone && STEERING_WHEEL_BONE_NAME.test(object.name)) steeringWheelBone = object;
    if (!steeringColumnBone && STEERING_COLUMN_BONE_NAME.test(object.name)) steeringColumnBone = object;
    if (!markers.rightFoot && RIGHT_FOOT_MARKER_NAME.test(object.name)) markers.rightFoot = object;
    if (!markers.leftFoot && LEFT_FOOT_MARKER_NAME.test(object.name)) markers.leftFoot = object;
    if (!markers.leftHand && LEFT_HAND_MARKER_NAME.test(object.name)) markers.leftHand = object;
    if (!markers.rightHand && RIGHT_HAND_MARKER_NAME.test(object.name)) markers.rightHand = object;
    const match = WHEEL_PART_NAME.exec(object.name);
    if (match) matched.push({ object, kind: match[1], corner: match[2] });
  });

  // A part nested inside another matched part moves with it.
  const matchedObjects = new Set(matched.map((entry) => entry.object));
  const parts = matched.filter(({ object }) => {
    for (let ancestor = object.parent; ancestor && ancestor !== car; ancestor = ancestor.parent) {
      if (matchedObjects.has(ancestor)) return false;
    }
    return true;
  });

  const corners = ['LF', 'RF', 'LR', 'RR'];
  const sizeBox = {};
  const tyreBox = {};
  for (const corner of corners) {
    sizeBox[corner] = new THREE.Box3();
    tyreBox[corner] = new THREE.Box3();
  }
  for (const { object, kind, corner } of parts) {
    if (WHEEL_SIZE_PARTS.has(kind)) sizeBox[corner].expandByObject(object);
    if (kind === 'tyre') tyreBox[corner].expandByObject(object);
  }
  const missing = corners.filter((corner) => sizeBox[corner].isEmpty());
  if (missing.length > 0) {
    console.warn(`[vehicle] ${car.name}: no tyre or rim found for wheel(s) ${missing.join(', ')}; the car cannot be driven.`);
    return null;
  }

  const hub = {};
  const radius = {};
  let groundY = Infinity;
  for (const corner of corners) {
    hub[corner] = sizeBox[corner].getCenter(new THREE.Vector3());
    radius[corner] = (sizeBox[corner].max.y - sizeBox[corner].min.y) / 2;
    const bottom = tyreBox[corner].isEmpty() ? sizeBox[corner].min.y : tyreBox[corner].min.y;
    groundY = Math.min(groundY, bottom);
  }

  const front = hub.LF.clone().add(hub.RF).multiplyScalar(0.5);
  const rear = hub.LR.clone().add(hub.RR).multiplyScalar(0.5);
  const yaw = Math.atan2(front.x - rear.x, front.z - rear.z);
  const center = front.clone().add(rear).multiplyScalar(0.5);

  const rig = new THREE.Group();
  rig.name = `${car.name}_Rig`;
  rig.position.set(center.x, groundY, center.z);
  rig.rotation.set(0, yaw, 0, 'YXZ');
  scene.add(rig);
  rig.updateMatrixWorld(true);
  rig.attach(car);

  const wheels = [];
  for (const corner of corners) {
    const steer = new THREE.Group();
    steer.name = `Steer_${corner}`;
    steer.position.copy(rig.worldToLocal(hub[corner].clone()));
    rig.add(steer);
    const spin = new THREE.Group();
    spin.name = `Spin_${corner}`;
    steer.add(spin);
    wheels.push({ corner, front: corner[1] === 'F', steer, spin, local: steer.position });
  }
  rig.updateMatrixWorld(true);
  for (const { object, kind, corner } of parts) {
    const wheel = wheels.find((entry) => entry.corner === corner);
    (SPINNING_PARTS.has(kind) ? wheel.spin : wheel.steer).attach(object);
  }

  const localOf = (corner) => wheels.find((entry) => entry.corner === corner).local;
  const wheelbase = (localOf('LF').z + localOf('RF').z - localOf('LR').z - localOf('RR').z) / 2;
  const trackWidth = Math.abs(localOf('LF').x - localOf('RF').x);
  const wheelRadius = corners.reduce((sum, corner) => sum + radius[corner], 0) / corners.length;

  const seatLocal = seatMarker
    ? rig.worldToLocal(seatMarker.getWorldPosition(new THREE.Vector3()))
    : new THREE.Vector3(trackWidth * 0.25, wheelRadius + 0.25, -0.2);
  if (!seatMarker) console.warn(`[vehicle] ${car.name}: no seat marker found; using a guessed seat position.`);

  let steeringWheel = null;
  if (steeringWheelBone && steeringColumnBone) {
    const axis = steeringWheelBone.getWorldPosition(new THREE.Vector3())
      .sub(steeringColumnBone.getWorldPosition(new THREE.Vector3()))
      .normalize()
      .applyQuaternion(steeringWheelBone.getWorldQuaternion(new THREE.Quaternion()).invert());
    steeringWheel = { bone: steeringWheelBone, rest: steeringWheelBone.quaternion.clone(), axis };
  }

  const doors = buildDoors(car, animations, seatLocal.x < 0 ? 'RF' : 'LF');
  if (!doors) console.warn(`[vehicle] ${car.name}: no door open/close clips found; the door will not move.`);
  const lights = collectLights(car, rig);

  rig.scale.setScalar(VEHICLE_SCALE);
  rig.updateMatrixWorld(true);
  const height = new THREE.Box3().setFromObject(rig).getSize(new THREE.Vector3()).y;

  const found = Object.entries(markers).filter(([, marker]) => marker).map(([key]) => key);
  console.log(
    `[vehicle] ${car.name}: scale ${VEHICLE_SCALE}, wheelbase ${(wheelbase * VEHICLE_SCALE).toFixed(2)} m, ` +
    `track ${(trackWidth * VEHICLE_SCALE).toFixed(2)} m, wheel radius ${(wheelRadius * VEHICLE_SCALE).toFixed(3)} m, ` +
    `heading ${(yaw * 180 / Math.PI).toFixed(1)} deg, steering wheel ${steeringWheel ? 'found' : 'not found'}, ` +
    `driver markers: ${found.length > 0 ? found.join(', ') : 'none'}, door clips ${doors ? 'found' : 'not found'}, ` +
    `light materials: ${lights.head.length} head, ${lights.tail.length} tail`
  );
  return new Vehicle({
    name: car.name, rig, wheels, wheelbase, trackWidth, wheelRadius, seatLocal, steeringWheel, markers, yaw,
    scale: VEHICLE_SCALE, doors, lights, height,
  });
}

export class Vehicle {
  constructor({ name, rig, wheels, wheelbase, trackWidth, wheelRadius, seatLocal, steeringWheel, markers, yaw, scale, doors, lights, height }) {
    this.name = name;
    this.rig = rig;
    this.wheels = wheels;
    this.scale = scale;
    /** Height of the vehicle in meters, from its wheels to its highest point. */
    this.height = height;
    // Sizes in world meters.
    this.wheelbase = wheelbase * scale;
    this.trackWidth = trackWidth * scale;
    this.wheelRadius = wheelRadius * scale;
    this.footprintRadius = FOOTPRINT_RADIUS * scale;
    this.footprintOffsets = FOOTPRINT_OFFSETS.map((offset) => offset * scale);
    this.seatLocal = seatLocal;
    this.steeringWheel = steeringWheel;
    this.markers = markers;
    this.doors = doors;
    this.lights = lights;
    /** Open and close the driver's door (each plays its clip once). */
    this.door = {
      open: () => this.playDoor('open'),
      close: () => this.playDoor('close'),
      // How long the opening clip takes, in seconds.
      openTime: doors ? doors.open.getClip().duration : 0,
      // Closes the door once nobody stands in its swing.
      closeWhenClear: () => { this.closeDoorWhenClear = true; },
    };
    this.doorOpen = false;
    /** What the pick prompt says when this vehicle can be boarded from where the player stands, and when it cannot: message ids (hud.prompt). */
    this.prompts = { board: { id: 'hud.prompt.drive' }, far: { id: 'hud.prompt.drive_far' } };
    this.closeDoorWhenClear = false;
    /** Whether the headlights are on (toggled by the player). */
    this.headlightsOn = false;
    this.headlightGlow = 0;
    this.taillightGlow = 0;
    /** Set by the caller while a character is driving. */
    this.driven = false;
    /** Forward speed in meters/second (negative when reversing). */
    this.speed = 0;
    /** Front wheel angle in radians, positive to the left. */
    this.steerAngle = 0;
    /** Heading in radians: the car's forward direction is (sin yaw, cos yaw) in X/Z. */
    this.yaw = yaw;
    this.x = rig.position.x;
    this.y = rig.position.y;
    this.z = rig.position.z;
    this.pitch = 0;
    this.roll = 0;
    this.grounded = false;
    this.spinAngle = 0;
    this.driverSide = seatLocal.x < 0 ? -1 : 1;
    this.entryLocal = new THREE.Vector3(
      seatLocal.x + this.driverSide * ENTRY_SIDE_DISTANCE,
      0,
      seatLocal.z + ENTRY_FORWARD_OFFSET
    ).multiplyScalar(scale);
    this.pose = {
      x: 0, y: 0, z: 0, yaw,
      forward: new THREE.Vector3(),
      up: new THREE.Vector3(),
      left: new THREE.Vector3(),
      leftFoot: markers.leftFoot ? new THREE.Vector3() : null,
      rightFoot: markers.rightFoot ? new THREE.Vector3() : null,
      leftHand: markers.leftHand ? new THREE.Vector3() : null,
      rightHand: markers.rightHand ? new THREE.Vector3() : null,
      floorAt: (x, z) => this.floorHeightAt(x, z),
      doorSide: this.driverSide,
      // Meters back from the seat, along the car, to a spot behind the rear
      // edge of the door, which the opening door never reaches.
      doorRearClearance: Math.max(0, (seatLocal.z - (DOOR_HINGE_Z - DOOR_LENGTH - DOOR_REAR_MARGIN)) * scale),
    };
    this.doorHingeLocal = new THREE.Vector3(this.driverSide * DOOR_HINGE_X, 0, DOOR_HINGE_Z).multiplyScalar(scale);
  }

  /**
   * Advances the car one frame. `input` is the pressed keys
   * ({forward, back, left, right}) while a character drives, or null for a
   * car nobody is driving (it brakes to a stop and holds still).
   *
   * @param {number} dt Seconds since the last frame
   * @param {{forward: boolean, back: boolean, left: boolean, right: boolean, brake?: boolean} | null} input
   * @param {(x: number, z: number, maxY?: number) => number | null} groundHeightAt
   * @param {{box: THREE.Box3, grid?: object | null, padding?: number}[]} colliders
   * @param {{x: number, z: number}} [playerPosition] Where the player stands (an open door closes when it is clear)
   * @param {{vehicles?: object[], water?: object[]}} [obstacles] What else stops the vehicle: the other vehicles and the
   *   water zones (see vehicle_obstacles.js)
   */
  update(dt, input, groundHeightAt, colliders, playerPosition, obstacles = null) {
    this.updateSpeed(dt, input);
    this.updateSteering(dt, input);
    const parked = !input && this.speed === 0 && this.grounded;
    if (!parked) {
      this.move(dt, colliders, obstacles);
      this.followGround(dt, groundHeightAt);
    }
    if (this.doors) this.doors.mixer.update(dt);
    if (this.closeDoorWhenClear && this.doorOpen && playerPosition) this.closeDoorIfClear(playerPosition);
    this.animate(dt);
    this.animateLights(input);
  }

  /** Plays the driver's door clip: 'open' or 'close' (nothing if it is already so). */
  playDoor(kind) {
    if (!this.doors) return;
    const opening = kind === 'open';
    if (opening) this.closeDoorWhenClear = false;
    if (opening === this.doorOpen) return;
    this.doorOpen = opening;
    const other = this.doors[opening ? 'close' : 'open'];
    other.stop();
    this.doors[kind].reset().play();
  }

  // Closes the open door if `position` is farther from its hinge than the
  // door's swing reaches.
  closeDoorIfClear(position) {
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const hingeX = this.x + cos * this.doorHingeLocal.x + sin * this.doorHingeLocal.z;
    const hingeZ = this.z - sin * this.doorHingeLocal.x + cos * this.doorHingeLocal.z;
    if (Math.hypot(position.x - hingeX, position.z - hingeZ) > DOOR_CLEAR_DISTANCE * this.scale) {
      this.closeDoorWhenClear = false;
      this.playDoor('close');
    }
  }

  /** Where the vehicle stands and whether its headlights are on: what a saved game keeps of it. */
  savedPose() {
    return { x: this.x, z: this.z, yaw: this.yaw, headlights: this.headlightsOn };
  }

  /**
   * Parks the vehicle at a pose of savedPose(): standing still with its wheels straight. Its height and tilt
   * are taken from the ground on the next update.
   */
  restorePose({ x, z, yaw, headlights }) {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.speed = 0;
    this.steerAngle = 0;
    this.pitch = 0;
    this.roll = 0;
    this.grounded = false;
    this.headlightsOn = headlights === true;
    this.applyPose();
  }

  toggleHeadlights() {
    this.headlightsOn = !this.headlightsOn;
  }

  // Sets how strongly the lights glow: tail lights while the car is driven
  // or has its headlights on, brighter while braking (the brake key held, or
  // the back key held while still rolling forward); headlights when switched on.
  animateLights(input) {
    const braking = !!input && (input.brake || (input.back && this.speed > BRAKING_SPEED));
    const tail = braking ? BRAKE_LIGHT_GLOW : input || this.headlightsOn ? TAILLIGHT_GLOW : 0;
    const head = this.headlightsOn ? HEADLIGHT_GLOW : 0;
    if (tail !== this.taillightGlow) {
      this.taillightGlow = tail;
      for (const material of this.lights.tail) material.emissiveIntensity = tail;
    }
    if (head !== this.headlightGlow) {
      this.headlightGlow = head;
      for (const material of this.lights.head) material.emissiveIntensity = head;
    }
  }

  updateSpeed(dt, input) {
    if (input && input.brake) {
      const slowing = BRAKE_DECELERATION * dt;
      if (Math.abs(this.speed) <= slowing) this.speed = 0;
      else this.speed -= Math.sign(this.speed) * slowing;
      return;
    }
    const throttle = input ? (input.forward ? 1 : 0) - (input.back ? 1 : 0) : 0;
    if (throttle > 0) {
      const taper = Math.max(0.15, 1 - Math.max(0, this.speed) / MAX_FORWARD_SPEED);
      this.speed += (this.speed < 0 ? BRAKE_DECELERATION : ACCELERATION * taper) * dt;
    } else if (throttle < 0) {
      const taper = Math.max(0.15, 1 - Math.max(0, -this.speed) / MAX_REVERSE_SPEED);
      this.speed -= (this.speed > 0 ? BRAKE_DECELERATION : ACCELERATION * 0.7 * taper) * dt;
    } else {
      const slowing = (input ? COAST_DECELERATION : BRAKE_DECELERATION) * dt;
      if (Math.abs(this.speed) <= slowing) this.speed = 0;
      else this.speed -= Math.sign(this.speed) * slowing;
    }
    this.speed = THREE.MathUtils.clamp(this.speed, -MAX_REVERSE_SPEED, MAX_FORWARD_SPEED);
  }

  updateSteering(dt, input) {
    const direction = input ? (input.left ? 1 : 0) - (input.right ? 1 : 0) : 0;
    const fraction = Math.min(1, Math.abs(this.speed) / MAX_FORWARD_SPEED);
    const lock = THREE.MathUtils.lerp(STEER_LOCK, STEER_LOCK_AT_TOP_SPEED, fraction);
    this.steerAngle += (direction * lock - this.steerAngle) * (1 - Math.exp(-STEER_RESPONSE * dt));
  }

  move(dt, colliders, obstacles) {
    if (this.speed === 0) return;
    const yawRate = (this.speed * Math.tan(this.steerAngle)) / this.wheelbase;
    const newYaw = this.yaw + yawRate * dt;
    const heading = this.yaw + yawRate * dt * 0.5;
    let dx = Math.sin(heading) * this.speed * dt;
    let dz = Math.cos(heading) * this.speed * dt;
    if ((colliders && colliders.length > 0) || obstacles) {
      const travel = Math.hypot(dx, dz);
      const result = this.collide(dx, dz, newYaw, colliders, obstacles);
      dx = result.dx;
      dz = result.dz;
      // Hitting something takes speed off in proportion to how much of the
      // movement was undone: a head-on hit stops the car, a graze slows it.
      if (result.undone > 1e-4) this.speed *= Math.max(0, 1 - (1.5 * result.undone) / Math.max(travel, 1e-4));
    }
    this.x += dx;
    this.z += dz;
    this.yaw = newYaw;
  }

  // Moves the footprint circles from the car's current pose to the proposed
  // one (translated by dx, dz and turned to newYaw) against the colliders and the obstacles.
  // The largest push-back of any circle is applied to the whole car, twice
  // over, so the other circles are checked against the corrected position.
  // Returns the corrected movement and how far it was pulled back in total.
  collide(dx, dz, newYaw, colliders, obstacles) {
    let moveX = dx;
    let moveZ = dz;
    let undone = 0;
    for (let pass = 0; pass < 2; pass++) {
      let worstX = 0;
      let worstZ = 0;
      let worstLength = 1e-4;
      for (const offset of this.footprintOffsets) {
        const fromX = this.x + Math.sin(this.yaw) * offset;
        const fromZ = this.z + Math.cos(this.yaw) * offset;
        const toX = this.x + moveX + Math.sin(newYaw) * offset;
        const toZ = this.z + moveZ + Math.cos(newYaw) * offset;
        _feet.set(fromX, this.y, fromZ);
        const allowed = resolveMovement(_feet, toX - fromX, toZ - fromZ, this.footprintRadius, colliders || []);
        let pushX = allowed.dx - (toX - fromX);
        let pushZ = allowed.dz - (toZ - fromZ);
        const blocked = obstacles ? obstaclePush(toX, toZ, this.footprintRadius, this, obstacles) : null;
        if (blocked && Math.hypot(blocked.x, blocked.z) > Math.hypot(pushX, pushZ)) {
          pushX = blocked.x;
          pushZ = blocked.z;
        }
        const length = Math.hypot(pushX, pushZ);
        if (length > worstLength) {
          worstLength = length;
          worstX = pushX;
          worstZ = pushZ;
        }
      }
      if (worstLength <= 1e-4) break;
      moveX += worstX;
      moveZ += worstZ;
      undone += worstLength;
    }
    return { dx: moveX, dz: moveZ, undone };
  }

  // Rests the car on the ground under its four wheels: its height is their
  // average, its pitch and roll follow how much higher one end or side is.
  followGround(dt, groundHeightAt) {
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const ceiling = this.y + GROUND_REACH;
    let sum = 0;
    let found = 0;
    let frontSum = 0;
    let rearSum = 0;
    let leftSum = 0;
    let rightSum = 0;
    for (const { local } of this.wheels) {
      const localX = local.x * this.scale;
      const localZ = local.z * this.scale;
      const x = this.x + cos * localX + sin * localZ;
      const z = this.z - sin * localX + cos * localZ;
      let height = groundHeightAt ? groundHeightAt(x, z, ceiling) : null;
      if (height !== null) found++;
      else height = this.y;
      sum += height;
      if (local.z > 0) frontSum += height;
      else rearSum += height;
      if (local.x > 0) leftSum += height;
      else rightSum += height;
    }
    if (found === 0) {
      this.applyPose();
      return;
    }
    const count = this.wheels.length;
    const targetY = sum / count;
    const targetPitch = Math.atan2((frontSum - rearSum) / (count / 2), this.wheelbase);
    const targetRoll = Math.atan2((leftSum - rightSum) / (count / 2), this.trackWidth);
    if (!this.grounded) {
      this.y = targetY;
      this.pitch = targetPitch;
      this.roll = targetRoll;
      this.grounded = true;
    } else {
      const heightBlend = 1 - Math.exp(-GROUND_FOLLOW_RATE * dt);
      const poseBlend = 1 - Math.exp(-POSE_FOLLOW_RATE * dt);
      this.y += (targetY - this.y) * heightBlend;
      this.pitch += (targetPitch - this.pitch) * poseBlend;
      this.roll += (targetRoll - this.roll) * poseBlend;
    }
    this.applyPose();
  }

  applyPose() {
    this.rig.position.set(this.x, this.y, this.z);
    // A positive turn about X lowers the front, so a nose-up pitch is negative.
    this.rig.rotation.set(-this.pitch, this.yaw, this.roll, 'YXZ');
  }

  // Turns the front wheels to the steering angle, spins every wheel by the
  // distance travelled, and turns the steering wheel.
  animate(dt) {
    this.spinAngle = (this.spinAngle + (this.speed * dt) / this.wheelRadius) % TWO_PI;
    for (const wheel of this.wheels) {
      wheel.steer.rotation.y = wheel.front ? this.steerAngle : 0;
      wheel.spin.rotation.x = this.spinAngle;
    }
    if (this.steeringWheel) {
      const { bone, rest, axis } = this.steeringWheel;
      bone.quaternion.copy(rest).multiply(_quaternion.setFromAxisAngle(axis, this.steerAngle * STEERING_WHEEL_RATIO));
    }
  }

  /**
   * Where a driver sits and what the driver touches, in world space. The
   * returned object is reused and rewritten on every call:
   *   x, y, z      the driver's seat surface
   *   yaw          the car's heading
   *   forward, up, left   the car's axes as unit vectors (they follow its
   *                pitch and roll)
   *   leftFoot, rightFoot, leftHand, rightHand   where the feet rest on the
   *                pedals and the hands grip the steering wheel (null when
   *                the car has no such marker)
   *   floorAt(x, z)   the height (world Y) a foot at that spot must stay above:
   *                the ground, or the cabin floor or door sill if it is over them
   */
  seatPose() {
    this.rig.updateWorldMatrix(true, false);
    const pose = this.pose;
    const seat = this.rig.localToWorld(_vector.copy(this.seatLocal));
    pose.x = seat.x;
    pose.y = seat.y;
    pose.z = seat.z;
    pose.yaw = this.yaw;
    const e = this.rig.matrixWorld.elements;
    pose.left.set(e[0], e[1], e[2]).normalize();
    pose.up.set(e[4], e[5], e[6]).normalize();
    pose.forward.set(e[8], e[9], e[10]).normalize();
    for (const key of ['leftFoot', 'rightFoot', 'leftHand', 'rightHand']) {
      if (pose[key]) this.markers[key].getWorldPosition(pose[key]);
    }
    return pose;
  }

  /**
   * Height (world Y) a foot at (x, z) must stay above: the ground, or the
   * cabin floor or door sill when the spot is over them.
   */
  floorHeightAt(x, z) {
    this.rig.updateWorldMatrix(true, false);
    const local = this.rig.worldToLocal(_vector.set(x, this.y, z));
    let height = 0;
    if (Math.abs(local.z) <= CABIN_HALF_LENGTH) {
      const across = Math.abs(local.x);
      if (across < CABIN_FLOOR_HALF_WIDTH) height = CABIN_FLOOR_HEIGHT;
      else if (across < SILL_HALF_WIDTH) height = SILL_HEIGHT;
    }
    return this.y + height * this.scale;
  }

  /** Writes the world position of the spot beside the driver's door into `target`. */
  entryPoint(target = new THREE.Vector3()) {
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    return target.set(
      this.x + cos * this.entryLocal.x + sin * this.entryLocal.z,
      this.y,
      this.z - sin * this.entryLocal.x + cos * this.entryLocal.z
    );
  }

  /** Direction (radians) a character faces after stepping out of the driver's door. */
  exitFacing() {
    return this.yaw + (this.driverSide * Math.PI) / 2;
  }

  /**
   * Distance from (x, z) to the entry spot if the car can be boarded from
   * there (nobody driving it, nearly stopped, player within reach of the
   * door), otherwise Infinity.
   */
  distanceToEntry(x, z) {
    if (this.driven || Math.abs(this.speed) > BOARD_MAX_SPEED) return Infinity;
    this.entryPoint(_vector);
    const distance = Math.hypot(x - _vector.x, z - _vector.z);
    return distance <= ENTRY_RADIUS ? distance : Infinity;
  }

  /**
   * Pushes a circle out of the car's footprint. Returns the new position, or
   * null if the circle does not touch the car. With `feetY` (the height of a
   * character's feet) a character on another floor, above or below the car, is
   * not touched.
   */
  pushOutCircle(x, z, radius, feetY = this.y) {
    if (feetY >= this.y + this.height || feetY + PERSON_HEIGHT <= this.y) return null;
    const minimum = this.footprintRadius + radius;
    let moved = false;
    for (const offset of this.footprintOffsets) {
      const centerX = this.x + Math.sin(this.yaw) * offset;
      const centerZ = this.z + Math.cos(this.yaw) * offset;
      const dx = x - centerX;
      const dz = z - centerZ;
      const distance = Math.hypot(dx, dz);
      if (distance >= minimum) continue;
      const nx = distance > 1e-6 ? dx / distance : 1;
      const nz = distance > 1e-6 ? dz / distance : 0;
      x = centerX + nx * minimum;
      z = centerZ + nz * minimum;
      moved = true;
    }
    return moved ? { x, z } : null;
  }
}
