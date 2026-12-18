import * as THREE from "three";
import { Vehicle } from "./vehicle.js";

// Drivable two-wheelers (a motorcycle and a bicycle). Each is three top-level pieces of the room named
// <prefix>__body, <prefix>__tire_front and <prefix>__tire_rear (see blender_prepare_house_items.py).
// They are gathered into one rig the way vehicle.js gathers a car: the rig's origin is on the ground
// midway between the wheel hubs, +Z points forward (from the rear hub to the front hub), +Y up and
// +X to the rider's left. Each wheel hangs on a group at its hub so that it can spin, and the front
// one can steer.
//
// Where the rider sits and what the rider touches is given in a profile below, in meters in the
// rig's frame, measured on the model at its prepared size. The seat is where the rider's hips rest.
// The rider's back is bent forward and the rider is slid along the seat to suit each avatar's own
// proportions (see fitRider in character_driving.js) within `leanRange` (radians) and `shiftRange`
// (meters, forward positive); `handOffset` is the wrist's offset from a grip's middle that the fit assumes
// (while riding, the real palm of the avatar's hand is put on the grip). Tune the grips with window.__bikeMarker.
// The positions are scaled with the bike:
// if the bike was resized in the placement mode, its wheelbase against the profile's gives the factor.
// Adjusting them live: window.__bikeMarkers = true shows them as small spheres; window.__bikeMarker(name,
// x, y, z) moves one of 'seat', 'handLeft', 'handRight', 'footLeft', 'footRight' (the value is not
// saved); window.__bikeMarker() prints them all.

// Which way a rider's elbows point, as weights along the vehicle's forward, up and outward directions:
// mostly down and only slightly out, so the arms do not bow sideways.
const RIDER_ELBOW_BEND = { forward: 0, up: -1, outward: 0.25 };

export const BIKE_PROFILES = {
  // A Suzuki GSX 750 sports bike: the rider leans far forward onto clip-on handlebars, the feet on
  // pegs under the seat.
  suzuki: {
    wheelbase: 1.468,
    seat: [0, 0.87, -0.37],
    hands: { left: [0.325, 0.872, 0.34], right: [-0.325, 0.872, 0.34] },
    feet: { left: [0.265, 0.4, -0.27], right: [-0.265, 0.4, -0.27] },
    leanRange: [0.4, 1.5],
    shiftRange: [-0.1, 0.14],
    handOffset: { forward: -0.07, up: 0.03 },
    kneeBend: { forward: 1, up: 0.1, outward: 0.15 },
    maxSpeed: 22, maxReverse: 1.5, acceleration: 7, brake: 14, coast: 2.2,
    steerLock: 0.45, steerLockAtTop: 0.07, steerResponse: 8,
    maxLean: 0.45,              // radians the bike leans in the sharpest turn
    footprintRadius: 0.38, footprintOffsets: [-0.65, 0, 0.65],
    entrySide: 0.85,            // meters out from the seat, to its left, where the rider gets on
  },
  // A bicycle: upright, the hands on high handlebars and the feet on the pedals.
  bicycle: {
    wheelbase: 1.048,
    seat: [0, 0.957, -0.26],
    hands: { left: [0.275, 1.058, 0.222], right: [-0.275, 1.058, 0.222] },
    feet: { left: [0.125, 0.234, -0.24], right: [-0.121, 0.424, 0.073] },
    leanRange: [0.25, 1.15],
    shiftRange: [-0.06, 0.05],
    handOffset: { forward: -0.07, up: 0.03 },
    maxSpeed: 8, maxReverse: 1.2, acceleration: 2.5, brake: 6, coast: 1,
    steerLock: 0.5, steerLockAtTop: 0.12, steerResponse: 8,
    maxLean: 0.25,
    footprintRadius: 0.3, footprintOffsets: [-0.45, 0, 0.45],
    entrySide: 0.8,
  },
};

const GROUND_REACH = 0.45;           // meters above the bike that ground is looked for
const GROUND_FOLLOW_RATE = 14;       // per second; how fast the bike follows ground height
const POSE_FOLLOW_RATE = 10;         // per second; how fast it follows ground slope
const LEAN_RESPONSE = 5;             // per second; how fast the bike leans into a turn
const GRAVITY = 9.81;
const TWO_PI = Math.PI * 2;
const MAX_PIECE_DISTANCE = 3;        // meters between a body and the tyres that belong to it
const MARKER_NAMES = ['seat', 'handLeft', 'handRight', 'footLeft', 'footRight'];

const _box = new THREE.Box3();

function centerOf(object, target = new THREE.Vector3()) {
  return _box.setFromObject(object).getCenter(target);
}

/**
 * Sets up the bikes of a room. `configs` is a list of {profile, prefix, name}: every top-level
 * object named `<prefix>__body` is joined with the nearest `<prefix>__tire_front` and
 * `<prefix>__tire_rear` into one bike. Pieces without a full set are left alone.
 *
 * @param {THREE.Scene} scene
 * @param {THREE.Object3D} root The loaded room
 * @param {{profile: string, prefix: string, name?: string}[]} configs
 * @returns {Bike[]}
 */
export function createBikes(scene, root, configs = []) {
  const bikes = [];
  root.updateMatrixWorld(true);
  for (const config of configs) {
    const profile = BIKE_PROFILES[config.profile];
    if (!profile) {
      console.warn(`[bike] unknown profile "${config.profile}"`);
      continue;
    }
    const pieces = (suffix) => root.children.filter((object) => object.name.startsWith(`${config.prefix}__${suffix}`));
    const bodies = pieces('body');
    const fronts = pieces('tire_front');
    const rears = pieces('tire_rear');
    for (const body of bodies) {
      const bodyCenter = centerOf(body);
      const nearest = (list) => {
        let best = null;
        let bestDistance = MAX_PIECE_DISTANCE;
        for (const object of list) {
          const distance = centerOf(object).distanceTo(bodyCenter);
          if (distance < bestDistance) {
            best = object;
            bestDistance = distance;
          }
        }
        return best;
      };
      const front = nearest(fronts);
      const rear = nearest(rears);
      if (!front || !rear) {
        console.warn(`[bike] ${body.name}: no ${!front ? 'front' : 'rear'} tyre within ${MAX_PIECE_DISTANCE} m; the bike cannot be driven.`);
        continue;
      }
      fronts.splice(fronts.indexOf(front), 1);
      rears.splice(rears.indexOf(rear), 1);
      bikes.push(buildBike(scene, config, profile, body, front, rear));
    }
  }
  return bikes;
}

function buildBike(scene, config, profile, body, frontPiece, rearPiece) {
  const frontBox = new THREE.Box3().setFromObject(frontPiece);
  const rearBox = new THREE.Box3().setFromObject(rearPiece);
  const hub = { front: frontBox.getCenter(new THREE.Vector3()), rear: rearBox.getCenter(new THREE.Vector3()) };
  const radius = ((frontBox.max.y - frontBox.min.y) + (rearBox.max.y - rearBox.min.y)) / 4;
  const groundY = Math.min(frontBox.min.y, rearBox.min.y);
  const wheelbase = Math.hypot(hub.front.x - hub.rear.x, hub.front.z - hub.rear.z);
  const yaw = Math.atan2(hub.front.x - hub.rear.x, hub.front.z - hub.rear.z);
  const center = hub.front.clone().add(hub.rear).multiplyScalar(0.5);
  const factor = wheelbase / profile.wheelbase;

  const rig = new THREE.Group();
  rig.name = `${config.prefix}_Rig`;
  rig.position.set(center.x, groundY, center.z);
  rig.rotation.set(0, yaw, 0, 'YXZ');
  scene.add(rig);
  rig.updateMatrixWorld(true);
  rig.attach(body);

  const wheels = [];
  for (const [corner, piece] of [['front', frontPiece], ['rear', rearPiece]]) {
    const steer = new THREE.Group();
    steer.name = `Steer_${corner}`;
    steer.position.copy(rig.worldToLocal(hub[corner].clone()));
    rig.add(steer);
    const spin = new THREE.Group();
    spin.name = `Spin_${corner}`;
    steer.add(spin);
    wheels.push({ corner, front: corner === 'front', steer, spin, local: steer.position });
  }
  rig.updateMatrixWorld(true);
  wheels[0].spin.attach(frontPiece);
  wheels[1].spin.attach(rearPiece);

  // The places the rider sits and touches, as objects of the rig (the car code reads them the same way).
  const markers = {};
  const marker = (name, position) => {
    const object = new THREE.Object3D();
    object.name = `anchor_${name}`;
    object.position.fromArray(position).multiplyScalar(factor);
    rig.add(object);
    return object;
  };
  markers.leftHand = marker('handLeft', profile.hands.left);
  markers.rightHand = marker('handRight', profile.hands.right);
  markers.leftFoot = marker('footLeft', profile.feet.left);
  markers.rightFoot = marker('footRight', profile.feet.right);
  const seatLocal = new THREE.Vector3().fromArray(profile.seat).multiplyScalar(factor);
  rig.updateMatrixWorld(true);
  const height = new THREE.Box3().setFromObject(rig).getSize(new THREE.Vector3()).y;

  console.log(
    `[bike] ${config.name || config.prefix}: wheelbase ${wheelbase.toFixed(3)} m (profile ${profile.wheelbase}, size factor ${factor.toFixed(3)}), ` +
    `wheel radius ${radius.toFixed(3)} m, heading ${(yaw * 180 / Math.PI).toFixed(1)} deg`
  );
  return new Bike({
    name: config.name || config.prefix, rig, wheels, wheelbase, trackWidth: 0.5 * factor, wheelRadius: radius,
    seatLocal, steeringWheel: null, markers, yaw, scale: 1, doors: null, lights: { head: [], tail: [] }, height,
  }, profile, factor);
}

// A debug sphere at a marker, shown while window.__bikeMarkers is true.
function addMarkerSphere(object, color) {
  const sphere = new THREE.Mesh(
    new THREE.SphereGeometry(0.035, 12, 8),
    new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.9 }),
  );
  sphere.renderOrder = 999;
  sphere.visible = false;
  object.add(sphere);
  return sphere;
}

export class Bike extends Vehicle {
  constructor(params, profile, factor) {
    super(params);
    this.profile = profile;
    this.factor = factor;
    this.footprintRadius = profile.footprintRadius * factor;
    this.footprintOffsets = profile.footprintOffsets.map((offset) => offset * factor);
    this.entryLocal.set(profile.entrySide * factor, 0, params.seatLocal.z);
    this.leanAngle = 0;
    // The character code treats a pose with `rider` as a sit-astride pose (no car door or entering clip). The
    // rider's slide and back bend are chosen for each avatar inside these ranges, and the wrist rests on a
    // grip at `handOffset` from its middle.
    this.pose.rider = true;
    this.pose.lean = profile.leanRange[0];
    this.pose.leanRange = profile.leanRange;
    this.pose.shiftRange = profile.shiftRange;
    this.pose.handOffset = profile.handOffset;
    this.pose.kneeBend = profile.kneeBend || null;
    this.pose.elbowBend = RIDER_ELBOW_BEND;
    this.mountSide = 1;
    this.prompts = { board: { id: 'hud.prompt.ride' }, far: { id: 'hud.prompt.ride_far' } };
    this.pose.doorSide = 1;
    this.pose.doorRearClearance = 0;
    this.debugSpheres = [
      addMarkerSphere(params.markers.leftHand, 0xff4040),
      addMarkerSphere(params.markers.rightHand, 0xff4040),
      addMarkerSphere(params.markers.leftFoot, 0x40a0ff),
      addMarkerSphere(params.markers.rightFoot, 0x40a0ff),
    ];
    const seatMarker = new THREE.Object3D();
    seatMarker.position.copy(params.seatLocal);
    params.rig.add(seatMarker);
    this.seatMarker = seatMarker;
    this.debugSpheres.push(addMarkerSphere(seatMarker, 0x40ff60));
    if (!window.__bikeMarker) {
      window.__bikeMarker = (name, x, y, z) => {
        const bikes = window.__bikes || [];
        if (name === undefined) {
          for (const bike of bikes) console.log(bike.markerReport());
          return;
        }
        for (const bike of bikes) bike.setMarker(name, x, y, z);
      };
    }
    window.__bikes = [...(window.__bikes || []), this];
  }

  restorePose(pose) {
    this.leanAngle = 0;
    super.restorePose(pose);
  }

  // The marker called `name` (one of MARKER_NAMES) moves to x, y, z in the rig's frame (before the size factor).
  setMarker(name, x, y, z) {
    const target = {
      seat: this.seatMarker, handLeft: this.markers.leftHand, handRight: this.markers.rightHand,
      footLeft: this.markers.leftFoot, footRight: this.markers.rightFoot,
    }[name];
    if (!target) {
      console.warn(`[bike] unknown marker "${name}"; use ${MARKER_NAMES.join(', ')}`);
      return;
    }
    target.position.set(x, y, z).multiplyScalar(this.factor);
    if (name === 'seat') this.seatLocal.copy(target.position);
  }

  markerReport() {
    const f = (object) => object.position.toArray().map((v) => (v / this.factor).toFixed(3)).join(', ');
    return `[bike] ${this.name}: seat ${f(this.seatMarker)} | handLeft ${f(this.markers.leftHand)} | handRight ${f(this.markers.rightHand)} | ` +
      `footLeft ${f(this.markers.leftFoot)} | footRight ${f(this.markers.rightFoot)}`;
  }

  // A bike is boarded from either side: the entry spot is on the left or the right of the seat, whichever
  // is nearer to the player, and the rider gets off on the side they got on.
  entryPoint(target = new THREE.Vector3()) {
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const x = this.entryLocal.x * this.mountSide;
    const z = this.entryLocal.z;
    return target.set(this.x + cos * x + sin * z, this.y, this.z - sin * x + cos * z);
  }

  distanceToEntry(x, z) {
    if (this.driven) return Infinity;
    let best = Infinity;
    let bestSide = this.mountSide;
    for (const side of [1, -1]) {
      this.mountSide = side;
      const distance = super.distanceToEntry(x, z);
      if (distance < best) {
        best = distance;
        bestSide = side;
      }
    }
    this.mountSide = bestSide;
    return best;
  }

  updateSpeed(dt, input) {
    const p = this.profile;
    if (input && input.brake) {
      const slowing = p.brake * dt;
      if (Math.abs(this.speed) <= slowing) this.speed = 0;
      else this.speed -= Math.sign(this.speed) * slowing;
      return;
    }
    const throttle = input ? (input.forward ? 1 : 0) - (input.back ? 1 : 0) : 0;
    if (throttle > 0) {
      const taper = Math.max(0.15, 1 - Math.max(0, this.speed) / p.maxSpeed);
      this.speed += (this.speed < 0 ? p.brake : p.acceleration * taper) * dt;
    } else if (throttle < 0) {
      const taper = Math.max(0.15, 1 - Math.max(0, -this.speed) / p.maxReverse);
      this.speed -= (this.speed > 0 ? p.brake : p.acceleration * 0.4 * taper) * dt;
    } else {
      const slowing = (input ? p.coast : p.brake) * dt;
      if (Math.abs(this.speed) <= slowing) this.speed = 0;
      else this.speed -= Math.sign(this.speed) * slowing;
    }
    this.speed = THREE.MathUtils.clamp(this.speed, -p.maxReverse, p.maxSpeed);
  }

  updateSteering(dt, input) {
    const p = this.profile;
    const direction = input ? (input.left ? 1 : 0) - (input.right ? 1 : 0) : 0;
    const fraction = Math.min(1, Math.abs(this.speed) / p.maxSpeed);
    const lock = THREE.MathUtils.lerp(p.steerLock, p.steerLockAtTop, fraction);
    this.steerAngle += (direction * lock - this.steerAngle) * (1 - Math.exp(-p.steerResponse * dt));
    // A bike leans into a turn: the angle at which gravity balances the turn's sideways pull.
    const yawRate = (this.speed * Math.tan(this.steerAngle)) / this.wheelbase;
    const target = THREE.MathUtils.clamp(-Math.atan((this.speed * yawRate) / GRAVITY), -p.maxLean, p.maxLean);
    this.leanAngle += (target - this.leanAngle) * (1 - Math.exp(-LEAN_RESPONSE * dt));
    if (Math.abs(this.leanAngle) < 1e-4 && target === 0) this.leanAngle = 0;
  }

  // Rests the bike on the ground under its two wheels: its height is their average and its pitch follows
  // how much higher the front one is.
  followGround(dt, groundHeightAt) {
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const ceiling = this.y + GROUND_REACH;
    const heights = this.wheels.map(({ local }) => (groundHeightAt ? groundHeightAt(this.x + sin * local.z, this.z + cos * local.z, ceiling) : null));
    if (heights.every((height) => height === null)) {
      this.applyPose();
      return;
    }
    const front = heights[0] === null ? this.y : heights[0];
    const rear = heights[1] === null ? this.y : heights[1];
    const targetY = (front + rear) / 2;
    const targetPitch = Math.atan2(front - rear, this.wheelbase);
    if (!this.grounded) {
      this.y = targetY;
      this.pitch = targetPitch;
      this.grounded = true;
    } else {
      this.y += (targetY - this.y) * (1 - Math.exp(-GROUND_FOLLOW_RATE * dt));
      this.pitch += (targetPitch - this.pitch) * (1 - Math.exp(-POSE_FOLLOW_RATE * dt));
    }
    this.applyPose();
  }

  applyPose() {
    this.roll = this.leanAngle;
    super.applyPose();
  }

  // Spins both wheels by the distance travelled and turns the front one; the lean is applied to the rig.
  animate(dt) {
    this.spinAngle = (this.spinAngle + (this.speed * dt) / this.wheelRadius) % TWO_PI;
    for (const wheel of this.wheels) {
      wheel.steer.rotation.y = wheel.front ? this.steerAngle : 0;
      wheel.spin.rotation.x = this.spinAngle;
    }
    this.applyPose();
    const shown = !!window.__bikeMarkers;
    for (const sphere of this.debugSpheres) sphere.visible = shown;
  }

  /** The ground a rider's foot steps on is the ground itself: a bike has no floor. */
  floorHeightAt() {
    return this.y;
  }
}
