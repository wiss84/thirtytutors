// Getting into a vehicle, driving it and getting out again.
import * as THREE from "three";
import { CAR_DOOR_EVENTS, DRIVER_ARM_STRETCH_MAX, DRIVER_ELBOW_BEND, DRIVER_KNEE_BEND, DRIVER_LEG_STRETCH_MAX, DRIVER_SEAT_SHIFT_MAX, DRIVER_SEAT_SHIFT_MIN, DRIVER_SEAT_SHIFT_STEP, POSTURE_FADE, POSTURE_WINDOWS, SIT_HIPS_ABOVE_SEAT } from "./character_config.js";

// The door actions of a car clip as transition events; `door` is the
// vehicle's {open, close}.
export function doorEvents(clipName, door) {
  if (!door) return [];
  return CAR_DOOR_EVENTS[clipName].map(({ time, door: action }) => ({ time, run: () => door[action]() }));
}

// `shared` holds the state and functions of loadCharacter that this module reaches (see character.js);
// the functions returned are added to it.
export function installDriving(shared) {
  const footTarget = new THREE.Vector3();

  const handTarget = new THREE.Vector3();

  const seatCenter = new THREE.Vector3();

  const seatAnchor = new THREE.Vector3();

  function collectDrivingLimbs() {
    const chain = (names) => {
      const bones = names.map((name) => shared.head.armature.getObjectByName(name));
      return bones.every(Boolean) ? bones : null;
    };
    const limbs = {
      leftLeg: chain(['LeftUpLeg', 'LeftLeg', 'LeftFoot']),
      rightLeg: chain(['RightUpLeg', 'RightLeg', 'RightFoot']),
      leftArm: chain(['LeftArm', 'LeftForeArm', 'LeftHand']),
      rightArm: chain(['RightArm', 'RightForeArm', 'RightHand']),
    };
    return Object.values(limbs).every(Boolean) ? limbs : null;
  }

  // Measures the standing avatar: leg and arm lengths, half the distance
  // between the hip joints and between the shoulders, the shoulders' height
  // above the hips, the ankle's height above the sole, and the horizontal
  // distance from the ankle to the ball of the foot.
  function measureDrivingBody() {
    if (!shared.drivingLimbs || !shared.hipsBone) return null;
    shared.head.armature.updateMatrixWorld(true);
    const at = (bone) => bone.getWorldPosition(new THREE.Vector3());
    const { leftLeg, rightLeg, leftArm, rightArm } = shared.drivingLimbs;
    const hips = at(shared.hipsBone);
    const ankle = at(leftLeg[2]);
    const toe = shared.head.armature.getObjectByName('LeftToeBase');
    const ball = toe ? at(toe) : null;
    return {
      legLength: at(leftLeg[0]).distanceTo(at(leftLeg[1])) + at(leftLeg[1]).distanceTo(ankle),
      armLength: at(leftArm[0]).distanceTo(at(leftArm[1])) + at(leftArm[1]).distanceTo(at(leftArm[2])),
      hipHalfWidth: at(leftLeg[0]).distanceTo(at(rightLeg[0])) / 2,
      shoulderHalfWidth: at(leftArm[0]).distanceTo(at(rightArm[0])) / 2,
      shoulderAboveHips: at(leftArm[0]).y - hips.y,
      ankleHeight: ankle.y - (shared.head.armature.position.y + shared.feetOffset),
      toeDistance: ball ? Math.hypot(ball.x - ankle.x, ball.z - ankle.z) : 0.11,
    };
  }

  // Where the ankle goes for a foot resting on a pedal marker: the ball of
  // the foot on the marker, so the ankle is above it and behind it.
  function ankleTargetFor(marker, pose, target) {
    return target.copy(marker)
      .addScaledVector(pose.up, shared.drivingBody.ankleHeight)
      .addScaledVector(pose.forward, -shared.drivingBody.toeDistance);
  }

  // How far to slide the seated character along the car, forward positive:
  // the smallest shift (within the allowed range) at which every foot and
  // hand target is within reach of its leg or arm, or the largest shift if
  // none is. A rider whose back is bent forward (pose.lean, radians) has its
  // shoulders forward of the hips by that much.
  function chooseDriverSeatShift(pose, hips) {
    if (!shared.drivingBody) return 0;
    const body = shared.drivingBody;
    const lean = pose.lean || 0;
    for (let shift = DRIVER_SEAT_SHIFT_MIN; shift <= DRIVER_SEAT_SHIFT_MAX + 1e-9; shift += DRIVER_SEAT_SHIFT_STEP) {
      seatCenter.copy(hips).addScaledVector(pose.forward, shift);
      let fits = true;
      for (const [side, foot] of [[1, pose.leftFoot], [-1, pose.rightFoot]]) {
        if (!foot) continue;
        seatAnchor.copy(seatCenter).addScaledVector(pose.left, side * body.hipHalfWidth);
        if (seatAnchor.distanceTo(ankleTargetFor(foot, pose, footTarget)) > body.legLength * DRIVER_LEG_STRETCH_MAX) fits = false;
      }
      for (const [side, hand] of [[1, pose.leftHand], [-1, pose.rightHand]]) {
        if (!hand) continue;
        seatAnchor.copy(seatCenter)
          .addScaledVector(pose.up, body.shoulderAboveHips * Math.cos(lean))
          .addScaledVector(pose.forward, body.shoulderAboveHips * Math.sin(lean))
          .addScaledVector(pose.left, side * body.shoulderHalfWidth);
        if (seatAnchor.distanceTo(hand) > body.armLength * DRIVER_ARM_STRETCH_MAX) fits = false;
      }
      if (fits) return shift;
    }
    return DRIVER_SEAT_SHIFT_MAX;
  }

  const wristTarget = new THREE.Vector3();

  // Where the middle of a hand's palm is, in the hand bone's own frame: the average position of the avatar's
  // vertices that belong mainly to that bone (the palm and back of the hand; the fingers belong to the finger
  // bones). Null if the avatar has no such vertices.
  const palmCentres = new Map();
  const skinBone = new THREE.Matrix4();
  const skinVertex = new THREE.Vector3();
  const skinPart = new THREE.Vector3();
  const skinSum = new THREE.Vector3();
  const palmInverse = new THREE.Matrix4();
  function palmCentreInHand(handBone) {
    if (palmCentres.has(handBone)) return palmCentres.get(handBone);
    let root = shared.head.armature;
    while (root.parent) root = root.parent;
    root.updateMatrixWorld(true);
    const sum = new THREE.Vector3();
    let count = 0;
    root.traverse((object) => {
      if (!object.isSkinnedMesh) return;
      const { bones, boneInverses } = object.skeleton;
      const index = bones.indexOf(handBone);
      const { position, skinIndex, skinWeight } = object.geometry.attributes;
      if (index < 0 || !skinIndex || !skinWeight) return;
      for (let i = 0; i < position.count; i++) {
        let handWeight = 0;
        for (let k = 0; k < 4; k++) if (skinIndex.getComponent(i, k) === index) handWeight += skinWeight.getComponent(i, k);
        if (handWeight <= 0.5) continue;
        // Where the vertex is in the world now, as the renderer skins it.
        skinVertex.fromBufferAttribute(position, i).applyMatrix4(object.bindMatrix);
        skinSum.set(0, 0, 0);
        for (let k = 0; k < 4; k++) {
          const weight = skinWeight.getComponent(i, k);
          if (!weight) continue;
          const bone = skinIndex.getComponent(i, k);
          skinBone.multiplyMatrices(bones[bone].matrixWorld, boneInverses[bone]);
          skinSum.addScaledVector(skinPart.copy(skinVertex).applyMatrix4(skinBone), weight);
        }
        sum.add(skinSum.applyMatrix4(object.bindMatrixInverse).applyMatrix4(object.matrixWorld));
        count++;
      }
    });
    let centre = null;
    if (count >= 20) centre = sum.divideScalar(count).applyMatrix4(palmInverse.copy(handBone.matrixWorld).invert());
    palmCentres.set(handBone, centre);
    return centre;
  }

  // The vector from a hand's wrist to the middle of its palm in the hand's current pose: a palm rests on the
  // grip or the steering wheel's rim, so the wrist goes that far short of the marker. If the avatar's palm
  // cannot be found, the middle finger's knuckle, PALM_SHARE of the way, stands in for it.
  const PALM_SHARE = 0.6;
  const palmVector = new THREE.Vector3();
  const wristWorld = new THREE.Vector3();
  const knuckleWorld = new THREE.Vector3();
  const knuckleBones = {};
  function palmOffsetOf(handBone, side, pose) {
    handBone.getWorldPosition(wristWorld);
    const centre = palmCentreInHand(handBone);
    if (centre) {
      knuckleWorld.copy(centre).applyMatrix4(handBone.matrixWorld);
      return palmVector.copy(knuckleWorld).sub(wristWorld);
    }
    const name = `${side}HandMiddle1`;
    if (knuckleBones[name] === undefined) knuckleBones[name] = shared.head.armature.getObjectByName(name) || null;
    const knuckle = knuckleBones[name];
    if (!knuckle) return null;
    knuckle.getWorldPosition(knuckleWorld);
    return palmVector.copy(knuckleWorld).sub(wristWorld).multiplyScalar(PALM_SHARE);
  }

  // Where the wrist goes for a hand gripping a marker: short of the marker by `palm` when it is given,
  // otherwise behind and above it by pose.handOffset (meters, along the vehicle's forward and up axes);
  // without either the wrist is on the marker itself.
  function wristTargetFor(marker, pose, target, palm) {
    target.copy(marker);
    if (palm) return target.sub(palm);
    const offset = pose.handOffset;
    if (offset) target.addScaledVector(pose.forward, offset.forward).addScaledVector(pose.up, offset.up);
    return target;
  }

  // How far the worst leg of a rider seated `shift` meters forward of `hips` is from reaching its foot
  // target, as a share of what it can reach: 1 or less means every foot is within reach.
  function legReachRatio(pose, hips, shift) {
    const body = shared.drivingBody;
    seatCenter.copy(hips).addScaledVector(pose.forward, shift);
    let worst = 0;
    for (const [side, foot] of [[1, pose.leftFoot], [-1, pose.rightFoot]]) {
      if (!foot) continue;
      seatAnchor.copy(seatCenter).addScaledVector(pose.left, side * body.hipHalfWidth);
      worst = Math.max(worst, seatAnchor.distanceTo(ankleTargetFor(foot, pose, footTarget)) / (body.legLength * DRIVER_LEG_STRETCH_MAX));
    }
    return worst;
  }

  // The same for the arms of a rider whose back is bent forward by `lean` radians: the shoulders are
  // above and ahead of the hips by the avatar's own shoulder height.
  function armReachRatio(pose, hips, shift, lean) {
    const body = shared.drivingBody;
    seatCenter.copy(hips).addScaledVector(pose.forward, shift);
    let worst = 0;
    for (const [side, hand] of [[1, pose.leftHand], [-1, pose.rightHand]]) {
      if (!hand) continue;
      seatAnchor.copy(seatCenter)
        .addScaledVector(pose.up, body.shoulderAboveHips * Math.cos(lean))
        .addScaledVector(pose.forward, body.shoulderAboveHips * Math.sin(lean))
        .addScaledVector(pose.left, side * body.shoulderHalfWidth);
      worst = Math.max(worst, seatAnchor.distanceTo(wristTargetFor(hand, pose, wristTarget)) / (body.armLength * DRIVER_ARM_STRETCH_MAX));
    }
    return worst;
  }

  const RIDER_SHIFT_STEP = 0.01;
  const RIDER_LEAN_STEP = 0.02;

  // Fits the avatar to a vehicle that is sat astride (pose.rider): how far to slide it along the seat
  // (pose.shiftRange, meters, forward positive) and how far to bend its back forward (pose.leanRange,
  // radians). The slide is the smallest one at which both feet reach their pegs or pedals, then the
  // lean is the smallest one at which both hands reach the grips; if the hands cannot reach even with
  // the largest lean, the slide that brings them nearest is used as long as the feet still reach.
  function fitRider(pose, hips) {
    const [leanMin, leanMax] = pose.leanRange || [pose.lean || 0, pose.lean || 0];
    const [shiftMin, shiftMax] = pose.shiftRange || [0, 0];
    if (!shared.drivingBody) return { shift: 0, lean: leanMin, legs: 0, arms: 0 };
    const shifts = [];
    for (let shift = shiftMin; shift <= shiftMax + 1e-9; shift += RIDER_SHIFT_STEP) shifts.push(shift);
    shifts.sort((a, b) => Math.abs(a) - Math.abs(b));
    let shift = shifts[0];
    let legs = Infinity;
    for (const candidate of shifts) {
      const ratio = legReachRatio(pose, hips, candidate);
      if (ratio <= 1) {
        shift = candidate;
        legs = ratio;
        break;
      }
      if (ratio < legs) {
        shift = candidate;
        legs = ratio;
      }
    }
    const leanFor = (at) => {
      for (let lean = leanMin; lean <= leanMax + 1e-9; lean += RIDER_LEAN_STEP) {
        if (armReachRatio(pose, hips, at, lean) <= 1) return lean;
      }
      return leanMax;
    };
    let lean = leanFor(shift);
    let arms = armReachRatio(pose, hips, shift, lean);
    if (arms > 1) {
      const legsAllowed = Math.max(1, legs);
      for (const candidate of shifts) {
        if (legReachRatio(pose, hips, candidate) > legsAllowed) continue;
        const ratio = armReachRatio(pose, hips, candidate, leanMax);
        if (ratio < arms) {
          shift = candidate;
          lean = leanMax;
          arms = ratio;
        }
      }
    }
    return { shift, lean, legs, arms };
  }

  // The spine and neck bones that bend a rider forward, or null if the avatar lacks them.
  let leanBones;
  const _parentQuat = new THREE.Quaternion();
  const _turnQuat = new THREE.Quaternion();
  const NECK_COUNTERLEAN = 0.25;     // the neck and the head bend back by these fractions of the lean,
  const HEAD_COUNTERLEAN = 0.35;     // so that the rider keeps looking ahead

  const _torsoDirection = new THREE.Vector3();
  const _boneStart = new THREE.Vector3();
  const _boneEnd = new THREE.Vector3();
  const _alignQuat = new THREE.Quaternion();
  const _identityQuat = new THREE.Quaternion();

  function turnBoneByWorldQuaternion(bone, quaternion) {
    bone.parent.getWorldQuaternion(_parentQuat);
    bone.quaternion.premultiply(_parentQuat).premultiply(quaternion).premultiply(_parentQuat.invert());
    shared.head.armature.updateMatrixWorld(true);
  }

  function turnBoneAboutWorldAxis(bone, axis, angle) {
    turnBoneByWorldQuaternion(bone, _turnQuat.setFromAxisAngle(axis, angle));
  }

  // Tilts the back of a rider forward by pose.lean radians from vertical as one straight line (every spine
  // bone is turned to point along it, so the back does not curve), easing in with `weight`, and holds the
  // head up. Done every frame after the clip has written the pose.
  function leanTorso(pose, weight) {
    const lean = (shared.posture.lean ?? pose.lean) || 0;
    if (!lean) return;
    if (leanBones === undefined) {
      const get = (name) => shared.head.armature.getObjectByName(name);
      const spine = ['Spine', 'Spine1', 'Spine2'].map(get);
      leanBones = spine.every(Boolean) ? { spine, neck: ['Neck', 'Head'].map(get) } : null;
    }
    if (!leanBones) return;
    _torsoDirection.copy(pose.up).multiplyScalar(Math.cos(lean)).addScaledVector(pose.forward, Math.sin(lean));
    const chain = leanBones.neck[0] ? [...leanBones.spine, leanBones.neck[0]] : leanBones.spine;
    for (let i = 0; i < leanBones.spine.length; i++) {
      const bone = leanBones.spine[i];
      const next = chain[i + 1] || bone.children.find((child) => child.isBone);
      if (!next) continue;
      bone.getWorldPosition(_boneStart);
      next.getWorldPosition(_boneEnd);
      _boneEnd.sub(_boneStart).normalize();
      _alignQuat.setFromUnitVectors(_boneEnd, _torsoDirection);
      _alignQuat.slerp(_identityQuat, 1 - weight);
      turnBoneByWorldQuaternion(bone, _alignQuat);
    }
    if (leanBones.neck[0]) turnBoneAboutWorldAxis(leanBones.neck[0], pose.left, -lean * weight * NECK_COUNTERLEAN);
    if (leanBones.neck[1]) turnBoneAboutWorldAxis(leanBones.neck[1], pose.left, -lean * weight * HEAD_COUNTERLEAN);
  }

  // A rider's hand is turned so the palm points forward and a little down, as a hand does on a grip, rather
  // than keeping the angle the car-steering clip gave it (a palm pointing back or up puts the wrist out of
  // reach of the grip).
  const HAND_DROOP = 0.45;  // radians the palm points below the vehicle's forward direction
  const _handDirection = new THREE.Vector3();
  const _palmDirection = new THREE.Vector3();
  const _palmFrom = new THREE.Vector3();
  function aimHand(handBone, pose) {
    const centre = palmCentreInHand(handBone);
    if (!centre) return;
    _handDirection.copy(pose.forward).multiplyScalar(Math.cos(HAND_DROOP)).addScaledVector(pose.up, -Math.sin(HAND_DROOP));
    handBone.getWorldPosition(_palmFrom);
    _palmDirection.copy(centre).applyMatrix4(handBone.matrixWorld).sub(_palmFrom).normalize();
    turnBoneByWorldQuaternion(handBone, _alignQuat.setFromUnitVectors(_palmDirection, _handDirection));
  }

  // How far a hand's palm is from its marker, in meters (0 when the avatar's palm cannot be found).
  const palmWorld = new THREE.Vector3();
  function palmGap(marker, handBone) {
    const centre = palmCentreInHand(handBone);
    if (!marker || !centre) return 0;
    return palmWorld.copy(centre).applyMatrix4(handBone.matrixWorld).distanceTo(marker);
  }

  const RIDER_REACH_TOLERANCE = 0.005;  // meters the palm may be off its marker
  const REACH_LEAN_STEP = 0.03;         // radians the back is bent further each frame while a hand falls short
  const REACH_SLIDE_STEP = 0.006;       // meters the rider is slid forward each frame once the back is bent as far as allowed

  // The fit made at boarding (fitRider) works from estimates of the avatar's body, so a hand can still fall
  // short of its grip. While a palm is off its marker, the back is bent further and then the rider is slid
  // forward, each as far as the vehicle's ranges allow, until the palm is on the marker.
  function correctRiderReach(pose, leftHand, rightHand) {
    const posture = shared.posture;
    if (posture.reachSettled || !pose.leanRange || !pose.shiftRange) return;
    const left = palmGap(pose.leftHand, leftHand);
    const right = palmGap(pose.rightHand, rightHand);
    if (Math.max(left, right) > RIDER_REACH_TOLERANCE) {
      if (posture.lean < pose.leanRange[1] - 1e-6) {
        posture.lean = Math.min(pose.leanRange[1], posture.lean + REACH_LEAN_STEP);
        return;
      }
      if (posture.shift < pose.shiftRange[1] - 1e-6) {
        posture.shift = Math.min(pose.shiftRange[1], posture.shift + REACH_SLIDE_STEP);
        return;
      }
    }
    posture.reachSettled = true;
    if (window.__bikeMarkers) {
      console.log(`[rider] settled: slide ${posture.shift.toFixed(2)} m, back bent ${posture.lean.toFixed(2)} rad; palm to red sphere: left ${(left * 100).toFixed(1)} cm, right ${(right * 100).toFixed(1)} cm (0 means the palm is on the sphere; more means the arm cannot reach it)`);
    }
  }

  // Puts the driving character's feet on the pedals and hands on the wheel
  // for this frame, easing in over the first moments of driving.
  function placeDrivingLimbs(dt) {
    const pose = shared.posture.pose;
    if (!shared.drivingLimbs || !shared.drivingBody || !pose) return;
    shared.posture.limbBlend = Math.min(1, shared.posture.limbBlend + dt / POSTURE_FADE);
    const weight = shared.posture.limbBlend;
    shared.head.armature.updateMatrixWorld(true);
    leanTorso(pose, weight);
    const { leftLeg, rightLeg, leftArm, rightArm } = shared.drivingLimbs;
    const kneeBend = pose.kneeBend || DRIVER_KNEE_BEND;
    const elbowBend = pose.elbowBend || DRIVER_ELBOW_BEND;
    if (pose.leftFoot) shared.placeLimb(leftLeg, ankleTargetFor(pose.leftFoot, pose, footTarget), shared.bendToward(pose, kneeBend, 1), weight);
    if (pose.rightFoot) shared.placeLimb(rightLeg, ankleTargetFor(pose.rightFoot, pose, footTarget), shared.bendToward(pose, kneeBend, -1), weight);
    if (pose.rider) {
      aimHand(leftArm[2], pose);
      aimHand(rightArm[2], pose);
    }
    if (pose.leftHand) shared.placeLimb(leftArm, wristTargetFor(pose.leftHand, pose, handTarget, palmOffsetOf(leftArm[2], 'Left', pose)), shared.bendToward(pose, elbowBend, 1), weight);
    if (pose.rightHand) shared.placeLimb(rightArm, wristTargetFor(pose.rightHand, pose, handTarget, palmOffsetOf(rightArm[2], 'Right', pose)), shared.bendToward(pose, elbowBend, -1), weight);
    if (!pose.rider && weight >= 1 && !shared.posture.palmLogged && window.__bikeMarkers) {
      shared.posture.palmLogged = true;
      shared.head.armature.updateMatrixWorld(true);
      const describe = (marker, arm, side) => {
        const centre = palmCentreInHand(arm[2]);
        if (!marker || !centre) return 'no palm found';
        const off = centre.clone().applyMatrix4(arm[2].matrixWorld).sub(marker);
        const wanted = wristTargetFor(marker, pose, new THREE.Vector3(), palmOffsetOf(arm[2], side, pose));
        const miss = arm[2].getWorldPosition(new THREE.Vector3()).distanceTo(wanted);
        return `palm ${(off.dot(pose.forward) * 100).toFixed(1)} cm ahead, ${(off.dot(pose.up) * 100).toFixed(1)} cm up, ${(off.dot(pose.left) * 100).toFixed(1)} cm to the car's left of the marker (${(off.length() * 100).toFixed(1)} cm in all); wrist ${(miss * 100).toFixed(1)} cm from where it was sent (0 = the arm reached)`;
      };
      console.log(`[driver] left: ${describe(pose.leftHand, leftArm, 'Left')}\n[driver] right: ${describe(pose.rightHand, rightArm, 'Right')}`);
    }
    if (pose.rider && weight >= 1 && !shared.posture.reachSettled) {
      shared.head.armature.updateMatrixWorld(true);
      correctRiderReach(pose, leftArm[2], rightArm[2]);
    }
    shared.head.armature.updateMatrixWorld(true);
  }

  // While getting into or out of a vehicle the clip's feet can pass through
  // the car's floor or door sill; each foot that does is lifted onto the
  // floor under it (pose.floorAt).
  function placeTransitionFeet() {
    const pose = shared.posture.pose;
    if (!shared.drivingLimbs || !shared.drivingBody || !pose || !pose.floorAt) return;
    shared.head.armature.updateMatrixWorld(true);
    for (const [leg, side] of [[shared.drivingLimbs.leftLeg, 1], [shared.drivingLimbs.rightLeg, -1]]) {
      leg[2].getWorldPosition(footTarget);
      const lowest = pose.floorAt(footTarget.x, footTarget.z) + shared.drivingBody.ankleHeight;
      if (footTarget.y >= lowest) continue;
      footTarget.y = lowest;
      shared.placeLimb(leg, footTarget, shared.bendToward(pose, DRIVER_KNEE_BEND, side), 1);
    }
    shared.head.armature.updateMatrixWorld(true);
  }

  // The two spots a character stands at before getting into a vehicle, as
  // Vector3s (only x and z matter): `rear`, out from the door and behind the
  // door's rear edge, where the opening door cannot touch the character; and
  // `start`, where the entering clip begins, straight out from the seat
  // through the door. `pose` is the vehicle's seatPose. Returns null if the
  // character has no entering clip, or the vehicle is one that is sat astride
  // (pose.rider), which has no door and no entering clip.
  function vehicleApproachPoints(pose) {
    if (!shared.locomotionActions.enterCar || pose.rider) return null;
    const [from, to] = POSTURE_WINDOWS.enterCar;
    const travel = carClipTravel('enterCar', from, to);
    const outward = new THREE.Vector3(pose.left.x, 0, pose.left.z).normalize().multiplyScalar(pose.doorSide || 1);
    const forward = new THREE.Vector3(pose.forward.x, 0, pose.forward.z).normalize();
    const start = new THREE.Vector3(pose.x, 0, pose.z).addScaledVector(outward, travel);
    const rear = start.clone().addScaledVector(forward, -(pose.doorRearClearance || 0));
    return { rear, start };
  }

  // Puts the character's feet at (x, floorY, z): the rig's root sits
  // feetOffset above the feet, so the root is set from the floor height.
  function placeAt(x, floorY, z) {
    shared.head.armature.position.set(x, floorY - shared.feetOffset, z);
    shared.stepTransition = null;
  }

  // Turns a standing character to face (x, z).
  function faceToward(x, z) {
    if (shared.posture.state !== 'standing') return;
    const position = shared.head.armature.position;
    shared.currentFacingAngle = Math.atan2(x - position.x, z - position.z);
  }

  // Turns a standing character at once to the compass angle `angle` (radians, 0 = +Z), without the
  // smoothing that follows a turn while walking.
  function setFacing(angle) {
    if (shared.posture.state !== 'standing') return;
    shared.currentFacingAngle = angle;
    shared.currentYawQuat.setFromAxisAngle(shared.Y_AXIS, angle);
    shared.head.armature.quaternion.copy(shared.currentYawQuat).multiply(shared.restCorrectionQuats[shared.currentStateName] || shared.restCorrectionQuat);
  }

  // The direction (radians) the body faces at `time` in the named clip,
  // measured from the direction the character is turned to: the Hips'
  // rotation in the clip compared with how they are turned in the idle pose.
  let idleForward = null;

  function clipBodyFacing(clipName, time) {
    const idleTrack = shared.locomotionActions.idle?.getClip().tracks.find((track) => track.name === 'Hips.quaternion');
    const track = shared.locomotionActions[clipName]?.getClip().tracks.find((candidate) => candidate.name === 'Hips.quaternion');
    if (!idleTrack || !track) return 0;
    if (!idleForward) {
      const [x, y, z, w] = idleTrack.createInterpolant().evaluate(0);
      idleForward = new THREE.Vector3(0, 0, 1)
        .applyQuaternion(shared.restCorrectionQuat.clone().invert())
        .applyQuaternion(new THREE.Quaternion(x, y, z, w).invert());
    }
    const [x, y, z, w] = track.createInterpolant().evaluate(time);
    const direction = idleForward.clone()
      .applyQuaternion(new THREE.Quaternion(x, y, z, w))
      .applyQuaternion(shared.restCorrectionQuats[clipName] || shared.restCorrectionQuat);
    return Math.atan2(direction.x, direction.z);
  }

  // Meters the Hips travel over the ground between two times of a car clip,
  // for this avatar: the clip's travel scaled by the avatar's standing hips
  // height against the clip's.
  function carClipTravel(clipName, from, to) {
    const progress = shared.buildHipsProgress(shared.locomotionActions[clipName].getClip(), from, to);
    const standing = Math.max(
      Math.abs(progress.valueAt(shared.hipsVerticalAxis, from)),
      Math.abs(progress.valueAt(shared.hipsVerticalAxis, to))
    );
    if (standing < 1e-6) return 0;
    const [axisA, axisB] = [0, 1, 2].filter((axis) => axis !== shared.hipsVerticalAxis);
    const travel = Math.hypot(
      progress.valueAt(axisA, to) - progress.valueAt(axisA, from),
      progress.valueAt(axisB, to) - progress.valueAt(axisB, from)
    );
    return (travel * shared.idleHipsHeight) / standing;
  }

  // The time to start a car clip at so that, from there to the end of its
  // window, the Hips travel `distance` meters; the start of the window if
  // the distance is longer than the clip's whole travel.
  function carWindowStart(clipName, distance) {
    const [from, to] = POSTURE_WINDOWS[clipName];
    if (carClipTravel(clipName, from, to) <= distance) return from;
    for (let time = to; time > from; time -= 0.02) {
      if (carClipTravel(clipName, time, to) >= distance) return time;
    }
    return from;
  }

  // Gets the character into a vehicle. `pose` is the vehicle's seatPose: the
  // seat surface's world position, the vehicle's heading and axes, and where
  // the feet and hands rest; `door` is the vehicle's {open, close}. The
  // entering clip carries the character from where it stands to the seat,
  // turning it so that it ends up facing the way the car does, then the
  // driving loop takes over. Returns false if the character is not standing
  // or the driving clip is missing.
  function enterVehicle(pose, door) {
    if (shared.posture.state !== 'standing' || !shared.hipsBone || !shared.locomotionActions.drive) return false;
    shared.jump = null;
    shared.stepTransition = null;
    shared.activeStepAnim = null;
    const seatHips = new THREE.Vector3(pose.x, pose.y + SIT_HIPS_ABOVE_SEAT, pose.z);
    let shift;
    let lean;
    if (pose.rider) {
      const fit = fitRider(pose, seatHips);
      ({ shift, lean } = fit);
      if (window.__bikeMarkers) {
        console.log(`[rider] slide ${shift.toFixed(2)} m, back bent ${lean.toFixed(2)} rad; reach used: legs ${fit.legs.toFixed(2)}, arms ${fit.arms.toFixed(2)} (over 1 means the foot or hand falls short)`);
      }
    } else {
      shift = chooseDriverSeatShift(pose, seatHips);
    }
    seatHips.addScaledVector(pose.forward, shift);
    if (!shared.locomotionActions.enterCar || pose.rider) {
      shared.currentFacingAngle = pose.yaw;
      shared.postureYaw = 0;
      shared.posture = {
        state: 'driving', hips: seatHips, pose, shift, lean, door,
        limbBlend: 0, facingBlend: 1,
        restsOnPose: true, fitted: true,
      };
      shared.playPostureAction('drive', { fade: POSTURE_FADE });
      return true;
    }
    const fromHips = shared.measureHipsWorld(new THREE.Vector3());
    const distance = Math.hypot(seatHips.x - fromHips.x, seatHips.z - fromHips.z);
    const [, endTime] = POSTURE_WINDOWS.enterCar;
    shared.currentFacingAngle = pose.yaw - clipBodyFacing('enterCar', endTime);
    shared.postureYaw = 0;
    shared.posture = { state: 'standing', pose, shift, door };
    // Far from the seat the clip is played faster, so that the feet keep up
    // with the Hips moving the whole way.
    const startTime = carWindowStart('enterCar', distance);
    const clipTravel = carClipTravel('enterCar', startTime, endTime);
    const rate = clipTravel > 1e-6 ? Math.min(1.5, Math.max(1, distance / clipTravel)) : 1;
    return shared.startTransition('enterCar', 'enterCar', {
      fromHips, toHips: seatHips, next: 'driving', startTime, rate,
      events: doorEvents('enterCar', door),
    });
  }

  // Moves a driving character along with its vehicle: `pose` is the same as
  // for enterVehicle, given again every frame.
  function driveTo(pose) {
    if (shared.posture.state !== 'driving') return;
    shared.posture.pose = pose;
    shared.posture.hips
      .set(pose.x, pose.y + SIT_HIPS_ABOVE_SEAT, pose.z)
      .addScaledVector(pose.forward, shared.posture.shift);
    shared.currentFacingAngle = pose.yaw;
  }

  // Gets a driving character out of the vehicle. (x, z) is a spot beside
  // the door; `door` is the vehicle's {open, close}. The exiting clip carries
  // the character from the seat toward that spot, and on past it as far as
  // the clip travels, then it stands. Returns false if the character is not
  // driving.
  function exitVehicle(x, z, door) {
    if (shared.posture.state !== 'driving') return false;
    const pose = shared.posture.pose;
    const fromHips = shared.posture.hips.clone();
    const toward = new THREE.Vector3(x - fromHips.x, 0, z - fromHips.z);
    if (!shared.locomotionActions.exitCar || pose.rider) {
      const ground = shared.lastGroundHeightAt ? shared.lastGroundHeightAt(x, z, fromHips.y) : null;
      const feetY = ground !== null ? ground : fromHips.y - shared.idleHipsHeight;
      shared.posture = { state: 'standing' };
      shared.postureYaw = 0;
      shared.stepTransition = null;
      shared.currentFacingAngle = Math.atan2(toward.x, toward.z);
      shared.head.armature.position.set(x, feetY - shared.feetOffset, z);
      if (shared.cloth) shared.cloth.setObstacles([]);
      shared.setLocomotionState('idle');
      return true;
    }
    if (toward.lengthSq() < 1e-6) toward.copy(pose.left).setY(0);
    toward.normalize();
    const [startTime, endTime] = POSTURE_WINDOWS.exitCar;
    const travel = carClipTravel('exitCar', startTime, endTime);
    const endX = fromHips.x + toward.x * travel;
    const endZ = fromHips.z + toward.z * travel;
    const ground = shared.lastGroundHeightAt ? shared.lastGroundHeightAt(endX, endZ, fromHips.y) : null;
    const toHips = new THREE.Vector3(endX, (ground !== null ? ground : (shared.postureFloorY ?? 0)) + shared.idleHipsHeight, endZ);
    const facingStart = pose.yaw - clipBodyFacing('exitCar', startTime);
    const finalFacing = facingStart + clipBodyFacing('exitCar', endTime);
    shared.currentFacingAngle = facingStart;
    shared.postureYaw = 0;
    shared.posture = { state: 'standing', pose, door };
    return shared.startTransition('exitCar', 'exitCar', {
      fromHips, toHips, next: 'standing', finalFacing,
      events: doorEvents('exitCar', door),
    });
  }

  return { collectDrivingLimbs, measureDrivingBody, ankleTargetFor, chooseDriverSeatShift, placeDrivingLimbs, placeTransitionFeet, vehicleApproachPoints, placeAt, faceToward, setFacing, clipBodyFacing, carClipTravel, carWindowStart, enterVehicle, driveTo, exitVehicle };
}
