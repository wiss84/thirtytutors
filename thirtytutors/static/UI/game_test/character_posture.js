// The character's postures: sitting, lying down, kneeling and getting up, the transitions between them,
// and holding the hips in place while a posture lasts.
import * as THREE from "three";
import { boxesFromObject } from "./cloth.js";
import { GROUND_REACH_ABOVE_FEET, HELD_POSE_GROUND_GAP, HELD_POSE_GROUND_PERCENTILE, HELD_POSE_SETTLE_SECONDS, LIMB_BONE_NAME, LIMB_CONTACT_RANGE, MAX_LIMB_TURN_ANGLE, MIN_LIMB_REACH, POSTURE_FADE, POSTURE_FLOOR_MARGIN, POSTURE_RATES, POSTURE_WINDOWS, RIG_ARMATURE_ROTATION, SIT_HIPS_ABOVE_SEAT } from "./character_config.js";

// Compass direction (radians, 0 = +Z) the Hips' up axis points in at
// `time` in `clip`, in the character's world frame; null if the body is
// upright there (no horizontal direction) or the clip has no Hips rotation.
export function hipsHeadAngle(clip, time) {
  const track = clip.tracks.find(t => t.name === 'Hips.quaternion');
  if (!track) return null;
  const [x, y, z, w] = track.createInterpolant().evaluate(time);
  const up = new THREE.Vector3(0, 1, 0)
    .applyQuaternion(new THREE.Quaternion(x, y, z, w))
    .applyQuaternion(RIG_ARMATURE_ROTATION);
  return Math.hypot(up.x, up.z) < 0.5 ? null : Math.atan2(up.x, up.z);
}

// `shared` holds the state and functions of loadCharacter that this module reaches (see character.js);
// the functions returned are added to it.
export function installPosture(shared) {
  const pinTarget = new THREE.Vector3();

  function measureHipsWorld(target) {
    shared.head.armature.updateMatrixWorld(true);
    return shared.hipsBone.getWorldPosition(target);
  }

  // Ground height at (x, z) among the surfaces no higher than a step above
  // the character's feet (a building's floor, not its roof), or null.
  function groundNearFeet(x, z) {
    if (!shared.lastGroundHeightAt) return null;
    return shared.lastGroundHeightAt(x, z, shared.head.armature.position.y + shared.feetOffset + GROUND_REACH_ABOVE_FEET);
  }

  // Ground height at (x, z). Without `reachY` the search ceiling is a step
  // above the character's feet, which only makes sense while standing; a
  // caller whose pose has the root near hip height passes the ceiling itself.
  function groundAt(x, z, reachY) {
    const height = reachY === undefined
      ? groundNearFeet(x, z)
      : (shared.lastGroundHeightAt ? shared.lastGroundHeightAt(x, z, reachY) : null);
    return height !== null ? height : shared.head.armature.position.y + shared.feetOffset;
  }

  // Builds functions mapping a time in `clip` to how far (0 to 1) the Hips
  // have travelled, vertically (v) and horizontally (h), from their
  // position at `tStart` to their position at `tEnd`. Also returns the
  // horizontal axis used and a lookup of the Hips position on any axis.
  function buildHipsProgress(clip, tStart, tEnd) {
    const track = clip.tracks.find(t => t.name === 'Hips.position');
    if (!track) return { v: () => 1, h: () => 1, hAxis: 1, valueAt: () => 0 };
    const { times, values } = track;
    const last = times.length - 1;
    const valueAt = (axis, time) => {
      if (time <= times[0]) return values[axis];
      if (time >= times[last]) return values[last * 3 + axis];
      let i = 1;
      while (times[i] < time) i++;
      const fraction = (time - times[i - 1]) / (times[i] - times[i - 1]);
      return THREE.MathUtils.lerp(values[(i - 1) * 3 + axis], values[i * 3 + axis], fraction);
    };
    const travel = (axis) => valueAt(axis, tEnd) - valueAt(axis, tStart);
    const [axisA, axisB] = [0, 1, 2].filter(a => a !== shared.hipsVerticalAxis);
    const hAxis = Math.abs(travel(axisA)) >= Math.abs(travel(axisB)) ? axisA : axisB;
    const progressOn = (axis) => {
      const start = valueAt(axis, tStart);
      const span = travel(axis);
      if (Math.abs(span) < 1e-6) return () => 1;
      return (time) => THREE.MathUtils.clamp((valueAt(axis, time) - start) / span, 0, 1);
    };
    return { v: progressOn(shared.hipsVerticalAxis), h: progressOn(hAxis), hAxis, valueAt };
  }

  // Meters per unit of the stand-up-from-laying clip's Hips position
  // values, from the avatar's standing hips height; null if unavailable.
  function lieMetersPerUnit() {
    const action = shared.locomotionActions.standFromLay;
    if (!action) return null;
    const [from, to] = POSTURE_WINDOWS.standFromLay;
    const standingHeight = buildHipsProgress(action.getClip(), to, from).valueAt(shared.hipsVerticalAxis, to);
    return Math.abs(standingHeight) < 1e-6 ? null : shared.idleHipsHeight / standingHeight;
  }

  // Height of the Hips above the ground in the held lying pose, in meters,
  // as the lying clip itself has them; null without a lying clip.
  function heldLieHeight() {
    const track = shared.locomotionActions.layIdle?.getClip().tracks.find(t => t.name === 'Hips.position');
    const metersPerUnit = lieMetersPerUnit();
    return track && metersPerUnit !== null ? track.values[shared.hipsVerticalAxis] * metersPerUnit : null;
  }

  // Where the Hips lie relative to where they stand, when lying down
  // (from the stand-up-from-laying clip's own Hips motion, converted to
  // meters using the avatar's standing hips height): `height` above the
  // ground, and `backward` meters behind the standing position.
  function lieGeometry() {
    const action = shared.locomotionActions.standFromLay;
    if (!action) return null;
    const [from, to] = POSTURE_WINDOWS.standFromLay;
    const progress = buildHipsProgress(action.getClip(), to, from);
    const metersPerUnit = lieMetersPerUnit();
    if (metersPerUnit === null) return null;
    return {
      height: progress.valueAt(shared.hipsVerticalAxis, from) * metersPerUnit,
      backward: (progress.valueAt(progress.hAxis, from) - progress.valueAt(progress.hAxis, to)) * metersPerUnit,
    };
  }

  function playPostureAction(name, { time = 0, timeScale = 1, loopOnce = false, fade = 0.3 }) {
    const next = shared.locomotionActions[name];
    if (!next) return false;
    next.reset();
    next.time = time;
    next.timeScale = timeScale;
    next.setLoop(loopOnce ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    next.clampWhenFinished = loopOnce;
    next.play();
    if (shared.currentAction && shared.currentAction !== next) shared.currentAction.crossFadeTo(next, fade, false);
    else next.fadeIn(fade);
    shared.currentAction = next;
    shared.currentStateName = name;
    return true;
  }

  // Starts a transition between standing and a held pose. `startTime`
  // (default: the start of the clip's window) lets a forward clip begin
  // part-way through; `events` ({time, run}) are run once as the clip passes
  // each time; `finalFacing` (radians) is the direction the character is
  // turned to once the transition ends.
  function startTransition(state, clipName, { reverse = false, fromHips, toHips, next, startTime, finalFacing, rate: rateOverride, events = [] }) {
    if (shared.awayStep) shared.endAwayStep(false);
    const action = shared.locomotionActions[clipName];
    if (!action) return false;
    const [windowFrom, to] = POSTURE_WINDOWS[clipName];
    const from = startTime === undefined ? windowFrom : startTime;
    const rate = rateOverride ?? POSTURE_RATES[clipName];
    playPostureAction(clipName, { time: reverse ? to : from, timeScale: reverse ? -rate : rate, loopOnce: true });
    shared.posture = {
      ...shared.posture,
      state,
      transition: {
        action, reverse, from, to, fromHips, toHips, next, finalFacing,
        events: events.map((event) => ({ ...event, done: false })),
        progress: buildHipsProgress(action.getClip(), reverse ? to : from, reverse ? from : to),
      },
    };
    return true;
  }

  function finishTransition() {
    const { next, toHips, finalFacing, events } = shared.posture.transition;
    for (const event of events) {
      if (!event.done) {
        event.done = true;
        event.run();
      }
    }
    if (next === 'driving') {
      const { pose, shift, door } = shared.posture;
      const facingFrom = shared.currentFacingAngle;
      shared.currentFacingAngle = pose.yaw;
      shared.postureYaw = 0;
      shared.stepTransition = null;
      shared.posture = {
        state: 'driving', hips: toHips.clone(), pose, shift, door,
        limbBlend: 0, facingFrom, facingBlend: 0,
        restsOnPose: true, fitted: true,
      };
      playPostureAction('drive', { fade: POSTURE_FADE });
      return;
    }
    if (next === 'sitting' || next === 'lying' || next === 'kneeling') {
      const holdName = { sitting: 'sitIdle', lying: 'layIdle', kneeling: 'kneelIdle' }[next];
      // The transition clip stops on its last pose; a hold clip, when
      // there is one, is blended in over it.
      const { action, reverse, from, to } = shared.posture.transition;
      action.time = reverse ? from : to;
      action.timeScale = 0;
      const hold = shared.locomotionActions[holdName];
      shared.postureYaw = hold && next === 'lying' ? shared.layHoldYaw : 0;
      if (hold) playPostureAction(holdName, { fade: POSTURE_FADE });
      if (window.__postureDebug) {
        console.log(`[posture] hold=${holdName} present=${!!hold} duration=${hold ? hold.getClip().duration.toFixed(2) : '-'} yaw=${(shared.postureYaw * 180 / Math.PI).toFixed(1)}deg`);
      }
      // A held lying pose is first placed at the height its own clip has
      // the Hips (the joint-by-joint floor clearance in pinPosture is not
      // applied to it), then, once it has settled, rested on the ground by
      // its lowest point (fitHeldPoseToGround).
      const hips = toHips.clone();
      const heldHeight = hold && next === 'lying' ? heldLieHeight() : null;
      if (heldHeight !== null) hips.y = groundAt(hips.x, hips.z, toHips.y + POSTURE_FLOOR_MARGIN) + heldHeight;
      shared.posture = {
        ...shared.posture, state: next, transition: null, hips,
        restsOnPose: heldHeight !== null, fitted: false, holdStart: performance.now(),
      };
      return;
    }
    shared.posture = { state: 'standing' };
    shared.postureYaw = 0;
    shared.stepTransition = null;
    if (shared.cloth) shared.cloth.setObstacles([]);
    if (finalFacing !== undefined) shared.currentFacingAngle = finalFacing;
    const ground = shared.lastGroundHeightAt ? shared.highestGroundUnderFeet(shared.lastGroundHeightAt, false) : null;
    if (ground !== null) shared.head.armature.position.y = ground - shared.feetOffset;
    shared.setLocomotionState('idle');
  }

  function sitOn(seat) {
    if (shared.posture.state !== 'standing' || !shared.hipsBone || !shared.locomotionActions.sitDown) return false;
    const toHips = new THREE.Vector3(seat.hipsX, seat.seatTopY + SIT_HIPS_ABOVE_SEAT, seat.hipsZ);
    const fromHips = measureHipsWorld(new THREE.Vector3());
    shared.currentFacingAngle = seat.faceAngle;
    shared.seatBox = seat.object ? new THREE.Box3().setFromObject(seat.object) : null;
    shared.posture = { state: 'standing', seat };
    const started = startTransition('sitDown', 'sitDown', { fromHips, toHips, next: 'sitting' });
    // The bench is solid down to the ground as far as the cloth is concerned.
    if (started && shared.cloth && seat.object) shared.cloth.setObstacles(boxesFromObject(seat.object, { solidBelow: true }));
    return started;
  }

  function layDown() {
    if (shared.posture.state !== 'standing' || !shared.hipsBone || !shared.locomotionActions.standFromLay) return false;
    const geometry = lieGeometry();
    if (!geometry) return false;
    const fromHips = measureHipsWorld(new THREE.Vector3());
    const facing = new THREE.Vector3(Math.sin(shared.currentFacingAngle), 0, Math.cos(shared.currentFacingAngle));
    const toHips = fromHips.clone().addScaledVector(facing, -geometry.backward);
    toHips.y = groundAt(toHips.x, toHips.z) + geometry.height;
    if (window.__postureDebug) {
      console.log(`[lie] feetY=${(shared.head.armature.position.y + shared.feetOffset).toFixed(3)} fromHipsY=${fromHips.y.toFixed(3)} groundNearFeet=${groundNearFeet(toHips.x, toHips.z)} height=${geometry.height.toFixed(3)} toHipsY=${toHips.y.toFixed(3)}`);
    }
    shared.posture = { state: 'standing' };
    return startTransition('lieDown', 'standFromLay', { reverse: true, fromHips, toHips, next: 'lying' });
  }

  // Height of the Hips above the ground when kneeling, in meters: the kneel-down clip's Hips
  // height at the end of its span, scaled by the avatar's standing hips height; null without the clip.
  function kneelHipsHeight() {
    const action = shared.locomotionActions.kneelDown;
    if (!action) return null;
    const [from, to] = POSTURE_WINDOWS.kneelDown;
    const { valueAt } = buildHipsProgress(action.getClip(), from, to);
    const standing = valueAt(shared.hipsVerticalAxis, from);
    return Math.abs(standing) < 1e-6 ? null : valueAt(shared.hipsVerticalAxis, to) * shared.idleHipsHeight / standing;
  }

  // Kneels the character down where they stand: the Hips go straight down.
  function kneel() {
    if (shared.posture.state !== 'standing' || !shared.hipsBone || !shared.locomotionActions.kneelDown) return false;
    const height = kneelHipsHeight();
    if (height === null) return false;
    const fromHips = measureHipsWorld(new THREE.Vector3());
    const toHips = fromHips.clone();
    toHips.y = groundAt(toHips.x, toHips.z) + height;
    shared.posture = { state: 'standing' };
    return startTransition('kneelDown', 'kneelDown', { fromHips, toHips, next: 'kneeling' });
  }

  function standUp() {
    if (shared.posture.transition || (shared.posture.state !== 'sitting' && shared.posture.state !== 'lying' && shared.posture.state !== 'kneeling')) return false;
    const fromHips = shared.posture.hips.clone();
    shared.postureYaw = 0;
    if (shared.posture.state === 'sitting') {
      const { standX, standZ } = shared.posture.seat;
      const toHips = new THREE.Vector3(standX, groundAt(standX, standZ, fromHips.y + POSTURE_FLOOR_MARGIN) + shared.idleHipsHeight, standZ);
      return startTransition('standUpFromSit', 'standFromSit', { fromHips, toHips, next: 'standing' });
    }
    if (shared.posture.state === 'kneeling') {
      const toHips = fromHips.clone();
      toHips.y = groundAt(toHips.x, toHips.z, fromHips.y + POSTURE_FLOOR_MARGIN) + shared.idleHipsHeight;
      return startTransition('standUpFromKneel', 'kneelDown', { reverse: true, fromHips, toHips, next: 'standing' });
    }
    const geometry = lieGeometry();
    const facing = new THREE.Vector3(Math.sin(shared.currentFacingAngle), 0, Math.cos(shared.currentFacingAngle));
    const toHips = fromHips.clone().addScaledVector(facing, geometry ? geometry.backward : 0);
    toHips.y = groundAt(toHips.x, toHips.z, fromHips.y + POSTURE_FLOOR_MARGIN) + shared.idleHipsHeight;
    return startTransition('standUpFromLay', 'standFromLay', { fromHips, toHips, next: 'standing' });
  }

  // Runs instead of updateMovement while the character is sitting, lying
  // or moving between those and standing: no walking, and any movement
  // key while a pose is held stands the character up.
  function updatePosture(dt, keys) {
    shared.activeStepAnim = null;
    shared.stepTransition = null;
    if (shared.posture.state === 'driving') {
      // The character turns with the vehicle exactly, without smoothing,
      // except just after getting in, when the turn the entering clip had
      // applied is eased out.
      let facing = shared.currentFacingAngle;
      if (shared.posture.facingBlend < 1) {
        shared.posture.facingBlend = Math.min(1, shared.posture.facingBlend + dt / POSTURE_FADE);
        const turn = Math.atan2(Math.sin(shared.posture.facingFrom - facing), Math.cos(shared.posture.facingFrom - facing));
        facing += turn * (1 - shared.posture.facingBlend);
      }
      shared.targetYawQuat.setFromAxisAngle(shared.Y_AXIS, facing);
      shared.currentYawQuat.copy(shared.targetYawQuat);
      shared.head.armature.quaternion.copy(shared.currentYawQuat).multiply(shared.restCorrectionQuats[shared.currentStateName] || shared.restCorrectionQuat);
      return;
    }
    shared.applyFacing(dt);
    const { transition } = shared.posture;
    if (transition) {
      const time = transition.action.time;
      for (const event of transition.events) {
        if (!event.done && time >= event.time) {
          event.done = true;
          event.run();
        }
      }
      const finished = transition.reverse ? time <= transition.from : time >= transition.to;
      if (finished) finishTransition();
    } else if (keys.forward || keys.back || keys.left || keys.right) {
      standUp();
    }
  }

  // Rests a held pose on the ground, done once after the pose has
  // settled (posing every skinned vertex is comparatively slow). The
  // pinned Hips, and the character with them, are moved so that the body
  // (every vertex not mainly weighted to an arm or lower leg) just touches
  // the ground at its lowest point. Each arm and lower leg is then turned
  // about its top joint (shoulder, knee) just enough to touch the ground
  // if it would sink, or if it floats within LIMB_CONTACT_RANGE of it, and
  // held at that rotation (limbFixes): a different avatar's limbs are
  // proportioned differently from the skeleton the pose was made on, so
  // no single height fits both the body and every limb.
  function fitHeldPoseToGround(x, z, maxY) {
    shared.posture.fitted = true;
    const ground = shared.lastGroundHeightAt ? shared.lastGroundHeightAt(x, z, maxY) : null;
    if (window.__postureDebug) console.log(`[fit] searchTop=${maxY.toFixed(3)} ground=${ground} hipsY=${shared.posture.hips.y.toFixed(3)} rootY=${shared.head.armature.position.y.toFixed(3)}`);
    if (ground === null) return;
    const measured = measureHeldPose();
    if (measured.body.length === 0) return;
    measured.body.sort((a, b) => a - b);
    const delta = ground + HELD_POSE_GROUND_GAP - measured.body[Math.floor((measured.body.length - 1) * HELD_POSE_GROUND_PERCENTILE)];
    shared.posture.hips.y += delta;
    shared.head.armature.position.y += delta;
    shared.posture.limbFixes = new Map();
    turnLimbsToGround(measured.limbs, ground, delta);
    turnLimbsToGround(measureHeldPose().limbs, ground, 0);
  }

  // Heights of every vertex of the posed avatar: `body` is a list of
  // heights of the vertices not mainly weighted to an arm or lower leg,
  // `limbs` the lowest vertex (a position) of each of LeftArm, RightArm,
  // LeftLeg and RightLeg.
  function measureHeldPose() {
    shared.head.armature.updateMatrixWorld(true);
    const body = [];
    const limbs = {};
    const vertex = new THREE.Vector3();
    shared.head.armature.traverse((object) => {
      const positions = object.isMesh && object.geometry.getAttribute('position');
      if (!positions) return;
      const skinIndex = object.isSkinnedMesh ? object.geometry.getAttribute('skinIndex') : null;
      const skinWeight = skinIndex && object.geometry.getAttribute('skinWeight');
      for (let i = 0; i < positions.count; i++) {
        object.getVertexPosition(i, vertex).applyMatrix4(object.matrixWorld);
        let limb = null;
        if (skinWeight) {
          let strongest = 0;
          for (let k = 1; k < 4; k++) {
            if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, strongest)) strongest = k;
          }
          const match = LIMB_BONE_NAME.exec(object.skeleton.bones[skinIndex.getComponent(i, strongest)].name);
          if (match) limb = match[1] + (/^(Arm|ForeArm|Hand)/.test(match[2]) ? 'Arm' : 'Leg');
        }
        if (!limb) body.push(vertex.y);
        else if (!limbs[limb] || vertex.y < limbs[limb].y) limbs[limb] = vertex.clone();
      }
    });
    return { body, limbs };
  }

  // Turns each limb in `limbs` (see measureHeldPose) about its top joint
  // so that its lowest point, currently `shift` meters below where it was
  // measured, ends up on the ground.
  function turnLimbsToGround(limbs, ground, shift) {
    const joint = new THREE.Vector3();
    const reach = new THREE.Vector3();
    const axis = new THREE.Vector3();
    const parentWorld = new THREE.Quaternion();
    for (const [limb, lowest] of Object.entries(limbs)) {
      const bone = shared.head.armature.getObjectByName(limb);
      if (!bone || !bone.parent) continue;
      const deficit = ground + HELD_POSE_GROUND_GAP - (lowest.y + shift);
      if (deficit < -LIMB_CONTACT_RANGE || Math.abs(deficit) < 0.002) continue;
      bone.getWorldPosition(joint);
      reach.set(lowest.x - joint.x, 0, lowest.z - joint.z);
      const horizontalReach = reach.length();
      if (horizontalReach < MIN_LIMB_REACH) continue;
      // Turning a limb about the horizontal axis perpendicular to its reach
      // lifts a point at that horizontal distance by angle * distance (a
      // negative angle lowers it).
      axis.set(-reach.z, 0, reach.x).divideScalar(horizontalReach);
      const angle = THREE.MathUtils.clamp(deficit / horizontalReach, -MAX_LIMB_TURN_ANGLE, MAX_LIMB_TURN_ANGLE);
      bone.parent.getWorldQuaternion(parentWorld);
      const turned = parentWorld.clone().invert()
        .multiply(new THREE.Quaternion().setFromAxisAngle(axis, angle))
        .multiply(parentWorld)
        .multiply(bone.quaternion);
      shared.posture.limbFixes.set(bone, turned);
      bone.quaternion.copy(turned);
    }
  }

  function pinPosture() {
    if (!shared.hipsBone || shared.posture.state === 'standing') return;
    const { transition } = shared.posture;
    if (!transition && shared.posture.limbFixes) {
      for (const [bone, quaternion] of shared.posture.limbFixes) bone.quaternion.copy(quaternion);
    }
    if (transition) {
      const time = transition.action.time;
      const progressH = transition.progress.h(time);
      const progressV = transition.progress.v(time);
      pinTarget.set(
        THREE.MathUtils.lerp(transition.fromHips.x, transition.toHips.x, progressH),
        THREE.MathUtils.lerp(transition.fromHips.y, transition.toHips.y, progressV),
        THREE.MathUtils.lerp(transition.fromHips.z, transition.toHips.z, progressH)
      );
    } else {
      pinTarget.copy(shared.posture.hips);
    }
    measureHipsWorld(shared.hipsWorld);
    const targetX = pinTarget.x;
    const targetZ = pinTarget.z;
    // The floor looked for is under the hips (not a ceiling above them).
    const floorSearchTop = pinTarget.y + POSTURE_FLOOR_MARGIN;
    const targetY = pinTarget.y;
    const shift = pinTarget.sub(shared.hipsWorld);
    // Keep the body above the ground: find how far the most-sunken joint
    // would end up below its own clearance after the shift, and lift the
    // whole character by that much.
    const ground = shared.lastGroundHeightAt ? shared.lastGroundHeightAt(targetX, targetZ, floorSearchTop) : null;
    if (ground !== null) shared.postureFloorY = ground;
    let lift = 0;
    if (ground !== null && !(shared.posture.restsOnPose && !transition) && !shared.posture.pose) {
      for (const { bone, clearance } of shared.floorBones) {
        bone.getWorldPosition(shared.boneWorld);
        lift = Math.max(lift, ground + clearance - (shared.boneWorld.y + shift.y));
      }
    }
    shared.head.armature.position.add(shift);
    shared.head.armature.position.y += lift;
    if (
      shared.posture.restsOnPose && !shared.posture.fitted && !transition &&
      performance.now() - shared.posture.holdStart > HELD_POSE_SETTLE_SECONDS * 1000
    ) {
      fitHeldPoseToGround(targetX, targetZ, floorSearchTop);
    }
    if (window.__postureDebug) shared.recordPostureStats(shift, lift, { ground, floorSearchTop, targetY });
  }

  return { measureHipsWorld, groundNearFeet, groundAt, buildHipsProgress, lieMetersPerUnit, heldLieHeight, lieGeometry, playPostureAction, startTransition, finishTransition, sitOn, layDown, kneelHipsHeight, kneel, standUp, updatePosture, fitHeldPoseToGround, measureHeldPose, turnLimbsToGround, pinPosture };
}
