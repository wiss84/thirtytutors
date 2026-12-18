import * as THREE from "three";
import { TalkingHead } from "talkinghead";
import { createCloth } from "./cloth.js";
import { BACK_STEP_SPEED, BODY_FLOOR_CLEARANCE, CLIPS, DRACO_DECODER_PATH, FLOOR_CLAMP_GAP, FLOOR_CLAMP_MATERIAL_NAME, GENDERED_POSTURE_CLIPS, GROUND_REACH_ABOVE_FEET, JUMP_COOLDOWN_SECONDS, JUMP_FADE, JUMP_FOOT_BONES, JUMP_RATES, JUMP_WINDOWS, NO_FLOOR_CLAMP, POSTURE_CLIPS, POSTURE_WINDOWS, RUN_SPEED, STEP_CLIP_WINDOWS, TURN_SMOOTHING, USE_GENDERED_HOLD_POSES, WALK_SPEED, WATER_CLIPS } from "./character_config.js";
export { WALK_SPEED, RUN_SPEED, CHARACTER_RADIUS } from "./character_config.js";
import { installClips } from "./character_clips.js";
import { installLimbs } from "./character_limbs.js";
import { installPosture } from "./character_posture.js";
import { installDriving } from "./character_driving.js";
import { installWater } from "./character_water.js";
import { installLadder } from "./character_ladder.js";
import { installDebug } from "./character_debug.js";
import { hipsHeadAngle } from "./character_posture.js";
import { scaleHipsMotion } from "./character_clips.js";

async function fetchAvailableAvatars() {
  try {
    const res = await fetch('/api/avatars');
    const { available } = await res.json();
    return available || [];
  } catch (e) {
    return [];
  }
}

/**
 * Loads and fully sets up a walking/running/idle character: avatar mesh,
 * face-only animation (see the comment on head.animate() below), and
 * locomotion clips with the tilt/yaw and J_Sec_* secondary-bone fixes
 * this scene already relies on (ported verbatim from character_test.html -
 * see that file's own comments for the full reasoning behind each one,
 * not repeated here).
 *
 * @param {string} avatarName
 * @param {{scene: THREE.Scene, camera: THREE.Camera, statusEl?: HTMLElement, gender?: 'male' | 'female', onProgress?: (step: string, fraction: number, label?: string) => void}} opts
 * @returns {Promise<CharacterController>}
 */
export async function loadCharacter(avatarName, { scene, camera, statusEl, gender = 'female', onProgress = () => {} }) {
  // State and functions of this function that the character_*.js modules reach, and what they provide.
  const shared = {
    get Y_AXIS() { return Y_AXIS; },
    get activeStepAnim() { return activeStepAnim; },
    set activeStepAnim(value) { activeStepAnim = value; },
    get applyFacing() { return applyFacing; },
    get awayStep() { return awayStep; },
    get boneWorld() { return boneWorld; },
    get clipFiles() { return clipFiles; },
    get cloth() { return cloth; },
    get currentAction() { return currentAction; },
    set currentAction(value) { currentAction = value; },
    get currentFacingAngle() { return currentFacingAngle; },
    set currentFacingAngle(value) { currentFacingAngle = value; },
    get currentStateName() { return currentStateName; },
    set currentStateName(value) { currentStateName = value; },
    get currentYawQuat() { return currentYawQuat; },
    get drivingBody() { return drivingBody; },
    get drivingLimbs() { return drivingLimbs; },
    get endAwayStep() { return endAwayStep; },
    get feetOffset() { return feetOffset; },
    get floorBones() { return floorBones; },
    get head() { return head; },
    get highestGroundUnderFeet() { return highestGroundUnderFeet; },
    get hipsBone() { return hipsBone; },
    get hipsVerticalAxis() { return hipsVerticalAxis; },
    set hipsVerticalAxis(value) { hipsVerticalAxis = value; },
    get hipsWorld() { return hipsWorld; },
    get idleHipsHeight() { return idleHipsHeight; },
    get jump() { return jump; },
    set jump(value) { jump = value; },
    get jumpStandingHips() { return jumpStandingHips; },
    set jumpStandingHips(value) { jumpStandingHips = value; },
    get lastGroundHeightAt() { return lastGroundHeightAt; },
    get layHoldYaw() { return layHoldYaw; },
    get locomotionActions() { return locomotionActions; },
    get locomotionMixer() { return locomotionMixer; },
    set locomotionMixer(value) { locomotionMixer = value; },
    get posture() { return posture; },
    set posture(value) { posture = value; },
    get postureFloorY() { return postureFloorY; },
    set postureFloorY(value) { postureFloorY = value; },
    get postureYaw() { return postureYaw; },
    set postureYaw(value) { postureYaw = value; },
    get restCorrectionQuat() { return restCorrectionQuat; },
    get restCorrectionQuats() { return restCorrectionQuats; },
    get seatBox() { return seatBox; },
    set seatBox(value) { seatBox = value; },
    get setLocomotionState() { return setLocomotionState; },
    get setStatus() { return setStatus; },
    get reportProgress() { return onProgress; },
    get stepTransition() { return stepTransition; },
    set stepTransition(value) { stepTransition = value; },
    get targetYawQuat() { return targetYawQuat; },
  };
  Object.assign(shared, installClips(shared), installLimbs(shared), installPosture(shared), installDriving(shared), installWater(shared), installLadder(shared), installDebug(shared));
  const { canClimbOut, climbOut, collectDrivingLimbs, isOnLadder, ladderUse, pinLadder, updateLadder, useLadder, driveTo, enterVehicle, enterWaterIfOver, exitVehicle, faceToward, holdHand, isSwimming, kneel, layDown, legDebugRecord, legDebugSnapshot, loadLocomotionClips, measureDrivingBody, measureHipsWorld, moveHeld, pinPosture, placeAt, placeDrivingLimbs, placeReachHand, placeTransitionFeet, playPostureAction, setWaterZones, sitOn, spikeDebugFrame, standUp, updatePosture, updateSwimming, vehicleApproachPoints } = shared;

  const setStatus = (s) => { if (statusEl) statusEl.textContent = s; };
  const clipFiles = {
    ...CLIPS,
    ...POSTURE_CLIPS,
    ...WATER_CLIPS,
    ...(USE_GENDERED_HOLD_POSES ? (GENDERED_POSTURE_CLIPS[gender] || GENDERED_POSTURE_CLIPS.female) : {}),
  };

  const dummyAvatarNode = document.createElement('div');
  dummyAvatarNode.style.cssText = 'position:fixed; width:1px; height:1px; visibility:hidden;';
  document.body.appendChild(dummyAvatarNode);

  const head = new TalkingHead(dummyAvatarNode, {
    avatarOnly: true,
    avatarOnlyScene: scene,
    avatarOnlyCamera: camera,
    disableHipFeetBalance: true,
    dracoEnabled: true,
    dracoDecoderPath: DRACO_DECODER_PATH,
  });

  let locomotionMixer = null;
  const locomotionActions = {};
  let currentAction = null;

  const Y_AXIS = new THREE.Vector3(0, 1, 0);
  const restCorrectionQuat = new THREE.Quaternion();
  // One correction per clip, not just idle's reused for all of them -
  // each Mixamo download can carry a slightly different baseline root
  // orientation (more likely across separate downloads, like the two
  // stairs clips vs the original walk/run/idle batch), so applying
  // idle's correction to a clip with a different baseline visibly
  // rotates the whole character the instant that clip becomes active.
  const restCorrectionQuats = {};
  let currentStateName = 'idle';
  const currentYawQuat = new THREE.Quaternion();
  const targetYawQuat = new THREE.Quaternion();
  let currentFacingAngle = 0;
  const moveDir = new THREE.Vector3();
  // The character's position with y at the feet (collision decides what is a
  // step and what is a wall from the height of the feet, not of the rig's root).
  const feetPosition = new THREE.Vector3();
  // Set once below, after the avatar's rest pose is measured: the
  // world-space gap between head.armature.position.y (the rig's root,
  // roughly hip height) and the avatar's actual feet. Needed because
  // ground-snapping has to move the FEET to the target surface height,
  // not the root - without subtracting this, the root itself gets set
  // to the surface height and the character sinks in by roughly its own
  // hip-to-feet distance.
  let feetOffset = 0;
  // Non-null while the character is visually rising/falling across a
  // curb-sized step (see updateMovement below) - holds the height it's
  // transitioning from/to and how far through that transition it is.
  let stepTransition = null;
  // True while the character climbs or descends a flight of stairs, and the
  // clock times (performance.now()) of the latest step reached and of the
  // latest time the feet were not at ground height - see STAIR_CHAIN_MS.
  let onStairs = false;
  let stepStartedAt = -Infinity;
  let stepWasRising = false;
  let heightChangedAt = 0;
  // Set alongside stepTransition below - which clip (if any) should have
  // its own playback position driven directly by the transition's
  // progress, instead of advancing at its own natural pace via the
  // mixer. See the scrub in this module's returned update() for why.
  let activeStepAnim = null;
  // Non-null while a jump clip is playing: the action and the clip time
  // (seconds) at which the jump is over.
  let jump = null;
  let jumpEndedAt = 0; // performance.now() when the last jump ended
  // The standing jump clip's own standing hips height in meters (the
  // Mixamo skeleton's), set while the clips load; compared with the
  // avatar's to scale how far the jump clips move the Hips.
  let jumpStandingHips = 0;
  // The most recent ground height under the character (null if unknown),
  // and the foot joints with how high each is above the ground when
  // standing - see keepFeetOnGround.
  let lastGroundY = null;
  let jumpFeet = [];
  // Cloth and hair simulation of the loaded avatar (see cloth.js).
  let cloth = null;
  // Uniforms shared by the garment materials patched in setupFloorClamp:
  // vertices inside the x/z range [areaMin, areaMax] and below floorY are
  // raised onto floorY.
  const floorClamp = {
    floorY: { value: NO_FLOOR_CLAMP },
    areaMin: { value: new THREE.Vector2(-1e5, -1e5) },
    areaMax: { value: new THREE.Vector2(1e5, 1e5) },
  };
  let seatBox = null; // world bounds of the seat being sat on
  let postureFloorY = null; // ground height under the character while lying
  // Height changes smaller than this (meters) are ground noise (tiny
  // seams between adjacent flat tiles), not a real step - snap straight
  // to them instead of starting a transition. Larger ones start a
  // smoothed rise/fall using the ascending/descending stairs clips,
  // over STEP_TRANSITION_DURATION seconds, rather than an instant snap -
  // curbs are small enough (city kit's are 0.15m) that a lag-free snap
  // looked fine with no animation to accompany it, but looks like a pop
  // now that there's a clip meant to visually cover the transition.
  const STEP_HEIGHT_THRESHOLD = 0.03;
  const STEP_TRANSITION_DURATION = 0.45;
  // A flight of stairs is not a series of separate steps: a step reached
  // within STAIR_CHAIN_MS of the previous one, in the same direction, puts
  // the character on stairs. There its feet follow the ground height
  // continuously (STAIR_FOLLOW_RATE per second, fast enough that the next
  // riser never rises above the step-up limit) under the ordinary walk or
  // run animation, until the feet have stayed at ground height for
  // STAIR_EXIT_MS.
  const STAIR_CHAIN_MS = 700;
  const STAIR_FOLLOW_RATE = 30;
  const STAIR_EXIT_MS = 400;
  // How far (meters) the feet reach in front of and behind the character's
  // root along the movement direction; ground height is taken as the
  // highest surface under the root or either foot.
  const FOOT_REACH = 0.2;

  function setLocomotionState(name) {
    const next = locomotionActions[name];
    if (!next || next === currentAction) return;
    if (window.__groundDebug) {
      console.log(`[locomotion] ${currentStateName} -> ${name} at t=${performance.now().toFixed(0)}`);
    }
    next.reset().play();
    if (currentAction) currentAction.crossFadeTo(next, 0.3, true);
    else next.fadeIn(0.3);
    currentAction = next;
    currentStateName = name;
  }

  // Highest ground surface under the character's root and feet: ahead of
  // and behind the root along the movement direction while moving, or on
  // all four sides while standing still. Null if there is none.
  function highestGroundUnderFeet(groundHeightAt, isMoving) {
    const x = head.armature.position.x;
    const z = head.armature.position.z;
    const reach = head.armature.position.y + feetOffset + GROUND_REACH_ABOVE_FEET;
    let highest = groundHeightAt(x, z, reach);
    const consider = (px, pz) => {
      const h = groundHeightAt(px, pz, reach);
      if (h !== null && (highest === null || h > highest)) highest = h;
    };
    if (isMoving) {
      consider(x + moveDir.x * FOOT_REACH, z + moveDir.z * FOOT_REACH);
      consider(x - moveDir.x * FOOT_REACH, z - moveDir.z * FOOT_REACH);
    } else {
      consider(x + FOOT_REACH, z);
      consider(x - FOOT_REACH, z);
      consider(x, z + FOOT_REACH);
      consider(x, z - FOOT_REACH);
    }
    return highest;
  }

  // Moves head.armature based on camera yaw + WASD input, routing the
  // proposed XZ delta through `collide` (if given) before applying it -
  // this is the only change from character_test.html's updateMovement:
  // there, the delta was applied directly; here, `collide` gets a
  // chance to clamp/zero it first (see collision.js's resolveMovement),
  // which is what actually stops the character from walking through
  // room colliders.
  function updateMovement(dt, yaw, keys, collide, groundHeightAt) {
    if (!head.armature) return;

    const forwardX = Math.sin(yaw), forwardZ = Math.cos(yaw);
    const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);

    moveDir.set(0, 0, 0);
    if (keys.forward) { moveDir.x += forwardX; moveDir.z += forwardZ; }
    if (keys.back) { moveDir.x -= forwardX; moveDir.z -= forwardZ; }
    if (keys.right) { moveDir.x -= rightX; moveDir.z -= rightZ; }
    if (keys.left) { moveDir.x += rightX; moveDir.z += rightZ; }

    // A step away (see stepAway) walks the character along a set direction; a movement key takes
    // over from it.
    let stepping = false;
    let stepBackward = false;
    if (awayStep) {
      if (moveDir.lengthSq() > 0.0001) {
        endAwayStep(false);
      } else {
        stepping = true;
        stepBackward = awayStep.backward;
        moveDir.set(awayStep.dirX, 0, awayStep.dirZ);
      }
    }

    const isMoving = moveDir.lengthSq() > 0.0001;
    if (isMoving) {
      moveDir.normalize();
      const speed = stepping ? (stepBackward ? BACK_STEP_SPEED : WALK_SPEED) : (keys.run ? RUN_SPEED : WALK_SPEED);
      let dx = moveDir.x * speed * dt;
      let dz = moveDir.z * speed * dt;
      if (collide) {
        feetPosition.set(head.armature.position.x, head.armature.position.y + feetOffset, head.armature.position.z);
        const allowed = collide(feetPosition, dx, dz);
        dx = allowed.dx;
        dz = allowed.dz;
      }
      head.armature.position.x += dx;
      head.armature.position.z += dz;
      if (stepping) {
        const moved = Math.hypot(dx, dz);
        awayStep.left -= moved;
        if (!stepBackward) currentFacingAngle = Math.atan2(moveDir.x, moveDir.z);
        if (awayStep.left <= 1e-3 || moved < speed * dt * 0.5) endAwayStep(true);
      } else {
        currentFacingAngle = Math.atan2(moveDir.x, moveDir.z);
      }
    }

    // The end of a step away can start a posture transition (sitting down, for example) from its
    // `onEnd` callback; the posture update takes over from the next frame, so no walk clip is
    // chosen over the transition's clip.
    if (posture.state !== 'standing') return;

    // Over a water zone the character swims; swimming takes over from the next frame.
    if (enterWaterIfOver()) return;

    // Ground/step handling happens after movement + facing are settled
    // (groundHeightAt needs the character's NEW xz), but before
    // locomotion state is chosen below - a step transition, once
    // started, overrides the plain walk/run/idle pick for its duration.
    let groundY = groundHeightAt ? highestGroundUnderFeet(groundHeightAt, isMoving) : null;
    lastGroundY = groundY;
    if (window.__groundDebug) {
      console.log(`[ground] pos=(${head.armature.position.x.toFixed(2)}, ${head.armature.position.z.toFixed(2)}) groundY=${groundY} currentFeetY=${(head.armature.position.y + feetOffset).toFixed(3)} rootY=${head.armature.position.y.toFixed(3)} feetOffset=${feetOffset.toFixed(3)}`);
    }
    const now = performance.now();
    if (isMoving && groundY !== null && !window.__disableGroundSnap && onStairs) {
      const feetY = head.armature.position.y + feetOffset;
      if (Math.abs(groundY - feetY) > STEP_HEIGHT_THRESHOLD) heightChangedAt = now;
      else if (now - heightChangedAt > STAIR_EXIT_MS) onStairs = false;
      head.armature.position.y += (groundY - feetOffset - head.armature.position.y) * Math.min(1, STAIR_FOLLOW_RATE * dt);
      stepTransition = null;
    } else if (isMoving && groundY !== null && !window.__disableGroundSnap) {
      // A transition only (re)starts when the TARGET height itself
      // changes (a new step was reached) - not every frame the current
      // position hasn't caught up to the existing target yet. Restarting
      // on every not-there-yet frame - what an earlier version of this
      // did - resets `elapsed` back to 0 continuously, so the lerp below
      // never gets more than one frame's progress before being zeroed
      // again: a ~5%-of-remaining-gap-per-frame crawl that never
      // actually finishes while still moving, not the intended smooth
      // rise over STEP_TRANSITION_DURATION.
      const targetChanged = !stepTransition || Math.abs(stepTransition.toY - groundY) > 0.001;
      if (targetChanged) {
        const currentFeetY = head.armature.position.y + feetOffset;
        if (Math.abs(groundY - currentFeetY) > STEP_HEIGHT_THRESHOLD) {
          // A curb/trim edge's surface can slope continuously across its
          // own footprint (confirmed directly on Street_4Lane's trim
          // strip) rather than jumping once between two flat levels -
          // walking ALONG such a slope can shift groundY by a
          // meaningful amount almost every frame, not just at one clean
          // boundary. If an already-running transition's direction
          // (up vs down) doesn't match where the ground now points,
          // that's this case, not a new step - let the current one
          // finish rather than flipping mid-flight. Flipping repeatedly
          // mid-flight is what was rapidly crossfading the animation
          // mixer back and forth between the ascending and descending
          // clips, which is the actual mechanism behind the reported
          // glitch - not the clips' own data or the camera.
          const risingNow = groundY > currentFeetY;
          const activeDirectionMatches = stepTransition && (stepTransition.toY > stepTransition.fromY) === risingNow;
          if (!stepTransition || activeDirectionMatches) {
            if (now - stepStartedAt < STAIR_CHAIN_MS && risingNow === stepWasRising) {
              onStairs = true;
              heightChangedAt = now;
              stepTransition = null;
            } else {
              stepTransition = { fromY: currentFeetY, toY: groundY, elapsed: 0 };
            }
            stepStartedAt = now;
            stepWasRising = risingNow;
          }
        } else {
          stepTransition = null;
          head.armature.position.y = groundY - feetOffset; // flat ground - keep the instant, lag-free snap
        }
      }
    }

    // Standing still: ease the feet onto the ground directly. Step
    // transitions (and their stairs clips) are only for walking over a
    // step, so a character that is standing - including right after
    // getting up from sitting or lying - settles on the surface under it
    // within a fraction of a second whatever height it starts at.
    if (!isMoving && groundY !== null && !window.__disableGroundSnap) {
      const rootY = groundY - feetOffset;
      head.armature.position.y += (rootY - head.armature.position.y) * Math.min(1, 15 * dt);
      stepTransition = null;
      onStairs = false;
    }

    let locomotionOverride = null;
    if (stepTransition) {
      stepTransition.elapsed += dt;
      const t = Math.min(1, stepTransition.elapsed / STEP_TRANSITION_DURATION);
      const easedT = 1 - (1 - t) * (1 - t);
      const feetY = THREE.MathUtils.lerp(stepTransition.fromY, stepTransition.toY, easedT);
      head.armature.position.y = feetY - feetOffset;
      locomotionOverride = stepTransition.toY > stepTransition.fromY ? 'stairsUp' : 'stairsDown';
      activeStepAnim = { name: locomotionOverride, t };
      if (t >= 1) stepTransition = null;
    } else {
      activeStepAnim = null;
    }

    if (jump && jump.action.time >= jump.end) {
      if (window.__jumpDebug) console.log(`[jump] end ${jump.name} at clip time ${jump.action.time.toFixed(2)}`);
      jump = null;
      jumpEndedAt = performance.now();
    }
    if (jump) {
      // The jump clip drives the pose; walking, running and stepping
      // animations resume when it ends.
      activeStepAnim = null;
    } else if (isMoving) {
      setLocomotionState(stepping ? (stepBackward ? 'walkBack' : 'walk') : (locomotionOverride || (keys.run ? 'run' : 'walk')));
    } else {
      setLocomotionState('idle');
      stepTransition = null; // don't resume a stale transition if the player stops, then later starts moving again from a settled position
    }

    targetYawQuat.setFromAxisAngle(Y_AXIS, currentFacingAngle);
    currentYawQuat.slerp(targetYawQuat, Math.min(1, TURN_SMOOTHING * dt));
    const activeCorrection = restCorrectionQuats[currentStateName] || restCorrectionQuat;
    head.armature.quaternion.copy(currentYawQuat).multiply(activeCorrection);
  }

  // Walks the character along the unit direction (dirX, dirZ) for `distance` meters. With
  // `backward` it keeps facing `faceAngle` (radians, 0 = +Z) and walks backward (the walk clip played
  // in reverse); otherwise it walks forward and turns to `faceAngle` at the end. `onEnd(finished)`
  // is called when the walk stops: finished is true when it ended by itself (the distance was
  // walked or something blocked the way), false when a movement key or a posture change took over.
  // Returns false if the character cannot walk now.
  let awayStep = null;

  function stepAway(dirX, dirZ, distance, { backward = false, faceAngle = 0, onEnd = null } = {}) {
    if (posture.state !== 'standing' || jump || awayStep || !(distance > 0)) return false;
    awayStep = { dirX, dirZ, left: distance, backward, faceAngle, onEnd };
    currentFacingAngle = backward ? faceAngle : Math.atan2(dirX, dirZ);
    return true;
  }

  function endAwayStep(finished) {
    const { onEnd, backward, faceAngle } = awayStep;
    awayStep = null;
    if (finished && !backward) currentFacingAngle = faceAngle;
    if (onEnd) onEnd(finished);
  }

  // While a jump clip plays, raises the character just enough that no foot
  // joint is lower above the ground than it is when standing. The clip's
  // crouches move the Hips down by the Mixamo skeleton's leg proportions,
  // which would push this avatar's feet into the floor; a foot that is
  // higher than standing (in the air) is left alone.
  function keepFeetOnGround() {
    if (jumpFeet.length === 0) return;
    const ground = lastGroundY !== null ? lastGroundY : jump.groundY;
    head.armature.updateMatrixWorld(true);
    let shortfall = 0;
    for (const { bone, standingHeight } of jumpFeet) {
      bone.getWorldPosition(boneWorld);
      shortfall = Math.max(shortfall, ground + standingHeight - boneWorld.y);
    }
    head.armature.position.y += shortfall;
  }

  // Starts a jump: the running jump while a movement key is held, the
  // standing jump otherwise. Movement keeps working during the jump.
  // Returns false if the character is not standing, already jumping, or
  // the clip is missing.
  function startJump(keys) {
    if (!head.armature || posture.state !== 'standing' || isSwimming() || isOnLadder()) return false;
    if (jump || performance.now() - jumpEndedAt < JUMP_COOLDOWN_SECONDS * 1000) {
      if (window.__jumpDebug) console.log('[jump] request ignored (still jumping or just landed)');
      return false;
    }
    const moving = keys.forward || keys.back || keys.left || keys.right;
    const name = moving && locomotionActions.runJump ? 'runJump' : 'jump';
    const action = locomotionActions[name];
    if (!action) return false;
    const [start, end] = JUMP_WINDOWS[name];
    playPostureAction(name, { time: start, timeScale: JUMP_RATES[name], loopOnce: true, fade: JUMP_FADE });
    jump = { name, action, end, groundY: head.armature.position.y + feetOffset };
    if (window.__jumpDebug) console.log(`[jump] start ${name}`);
    return true;
  }

  // --- Sitting and lying down
  //
  // A posture transition plays a clip's span of movement while the
  // character's Hips are carried along a path from where they are to
  // where they should end up: after each mixer update the Hips' world
  // position is measured and the whole character is shifted by the
  // difference to the path's current point, so the pose comes from the
  // clip and the placement from the path. How far along the path the
  // Hips are follows the clip's own Hips motion (see buildHipsProgress).
  // A held pose (sitting, lying) pins the Hips to a fixed point.
  let posture = { state: 'standing' };
  let hipsBone = null;
  let idleHipsHeight = 0; // hips height above the feet when standing, meters
  let hipsVerticalAxis = 2; // which axis of a clip's Hips position is up
  let lastGroundHeightAt = null;
  // Extra turn (radians) added to the character's facing so that a held
  // lying pose points the same way as the pose the lie-down clip ends on.
  let postureYaw = 0;
  let layHoldYaw = 0;
  const hipsWorld = new THREE.Vector3();
  const boneWorld = new THREE.Vector3();
  let floorBones = [];
  // Bone chains {leftLeg, rightLeg, leftArm, rightArm}, each [root, middle,
  // end] (hip/knee/ankle or shoulder/elbow/wrist); null if the rig lacks any.
  let drivingLimbs = null;
  // Body measurements used to fit the character to a driver's seat; see
  // measureDrivingBody.
  let drivingBody = null;

  function applyFacing(dt) {
    targetYawQuat.setFromAxisAngle(Y_AXIS, currentFacingAngle + postureYaw);
    currentYawQuat.slerp(targetYawQuat, Math.min(1, TURN_SMOOTHING * dt));
    const activeCorrection = restCorrectionQuats[currentStateName] || restCorrectionQuat;
    head.armature.quaternion.copy(currentYawQuat).multiply(activeCorrection);
  }

  // Patches the garment materials so that, after skinning, a vertex inside
  // the clamp area and below the clamp height is moved up onto it. Returns
  // the number of materials patched.
  function setupFloorClamp() {
    const patched = new Set();
    head.armature.traverse((object) => {
      if (!object.isSkinnedMesh) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (patched.has(material) || !FLOOR_CLAMP_MATERIAL_NAME.test(material.name)) continue;
        patched.add(material);
        const previousCompile = material.onBeforeCompile;
        material.onBeforeCompile = (shader, renderer) => {
          if (previousCompile) previousCompile.call(material, shader, renderer);
          Object.assign(shader.uniforms, floorClamp);
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', [
              '#include <common>',
              'uniform float floorY;',
              'uniform vec2 areaMin;',
              'uniform vec2 areaMax;',
            ].join('\n'))
            .replace('#include <skinning_vertex>', [
              '#include <skinning_vertex>',
              '{',
              '  vec4 clampedWorld = modelMatrix * vec4(transformed, 1.0);',
              '  if (clampedWorld.y < floorY && clampedWorld.x > areaMin.x && clampedWorld.x < areaMax.x',
              '      && clampedWorld.z > areaMin.y && clampedWorld.z < areaMax.y) {',
              '    clampedWorld.y = floorY;',
              '    transformed = (inverse(modelMatrix) * clampedWorld).xyz;',
              '  }',
              '}',
            ].join('\n'));
        };
        const previousKey = material.customProgramCacheKey;
        material.customProgramCacheKey = () => 'floorClamp' + (previousKey ? previousKey.call(material) : '');
        material.needsUpdate = true;
      }
    });
    return patched.size;
  }

  // Sets the clamp for this frame: the seat's top surface within the seat's
  // footprint while sitting, the ground while lying or kneeling, nothing otherwise.
  function updateFloorClamp() {
    const { state } = posture;
    const sitting = state === 'sitDown' || state === 'sitting' || state === 'standUpFromSit';
    const lying = state === 'lieDown' || state === 'lying' || state === 'standUpFromLay' ||
      state === 'kneelDown' || state === 'kneeling' || state === 'standUpFromKneel';
    let floorY = NO_FLOOR_CLAMP;
    floorClamp.areaMin.value.set(-1e5, -1e5);
    floorClamp.areaMax.value.set(1e5, 1e5);
    if (sitting && posture.seat && seatBox) {
      floorY = posture.seat.seatTopY + FLOOR_CLAMP_GAP;
      floorClamp.areaMin.value.set(seatBox.min.x, seatBox.min.z);
      floorClamp.areaMax.value.set(seatBox.max.x, seatBox.max.z);
    } else if (lying && postureFloorY !== null) {
      floorY = postureFloorY + FLOOR_CLAMP_GAP;
    }
    floorClamp.floorY.value = floorY;
  }

  setStatus('Loading avatar...');
  await head.showAvatar({ url: `/avatar/${avatarName}_th.glb` });
  onProgress('avatar', 1, 'Loading animations...');
  head.armature.position.set(0, 0, 0);
  head.start();

  // showAvatar() already called setMood() internally, queuing this
  // mood's full animation set into head.animQueue - including templates
  // that are body/torso, not face. See character_test.html's render-loop
  // comment for the full reasoning (in short: locomotionMixer overwrites
  // every bone-quaternion write animate() makes, EXCEPT 'breathing',
  // which pulses bone SCALE - Mixamo clips carry no scale tracks, so
  // that one has to be filtered out here instead of relying on the
  // overwrite).
  head.animQueue = head.animQueue.filter(x => !['breathing', 'pose', 'head'].includes(x.template.name));

  await loadLocomotionClips();

  // One-time grounding offset - see character_test.html's init() comment
  // for why this has to be a one-time settle-and-measure rather than a
  // per-frame correction.
  if (locomotionMixer) locomotionMixer.update(0.001);
  head.armature.updateMatrixWorld(true);
  const restingBox = new THREE.Box3().setFromObject(head.armature);
  feetOffset = restingBox.min.y;
  head.armature.position.y -= restingBox.min.y;
  console.log(
    `[character.js] ${avatarName} height: ${(restingBox.max.y - restingBox.min.y).toFixed(3)}m, ` +
    `width (x): ${(restingBox.max.x - restingBox.min.x).toFixed(3)}m, ` +
    `depth (z): ${(restingBox.max.z - restingBox.min.z).toFixed(3)}m`
  );

  hipsBone = head.armature.getObjectByName('Hips');
  floorBones = Object.entries(BODY_FLOOR_CLEARANCE)
    .map(([n, clearance]) => ({ bone: head.armature.getObjectByName(n), clearance }))
    .filter((entry) => entry.bone);
  if (hipsBone) idleHipsHeight = measureHipsWorld(new THREE.Vector3()).y - (head.armature.position.y + feetOffset);
  drivingLimbs = collectDrivingLimbs();
  drivingBody = measureDrivingBody();
  if (jumpStandingHips > 0 && idleHipsHeight > 0) {
    for (const name of Object.keys(JUMP_WINDOWS)) {
      const action = locomotionActions[name];
      if (action) scaleHipsMotion(action.getClip(), hipsVerticalAxis, idleHipsHeight / jumpStandingHips);
    }
  }
  const standingGround = head.armature.position.y + feetOffset;
  jumpFeet = JUMP_FOOT_BONES
    .map((n) => head.armature.getObjectByName(n))
    .filter(Boolean)
    .map((bone) => ({ bone, standingHeight: bone.getWorldPosition(new THREE.Vector3()).y - standingGround }));
  if (hipsBone) {
    cloth = createCloth(head.armature, { scale: (hipsBone.getWorldPosition(new THREE.Vector3()).y - standingGround) / 0.95 });
    console.log(`[character.js] ${avatarName}: ${cloth ? `${cloth.chainCount} cloth and hair chains simulated` : 'no cloth chains found'}`);
  }
  console.log(`[character.js] ${avatarName}: floor clamp on ${setupFloorClamp()} garment materials`);
  if (locomotionActions.layIdle && locomotionActions.standFromLay) {
    const held = hipsHeadAngle(locomotionActions.layIdle.getClip(), 0);
    const lieEnd = hipsHeadAngle(locomotionActions.standFromLay.getClip(), POSTURE_WINDOWS.standFromLay[0]);
    if (held !== null && lieEnd !== null) layHoldYaw = Math.atan2(Math.sin(lieEnd - held), Math.cos(lieEnd - held));
  }

  setStatus('');

  return {
    head,
    /**
     * Advances the character one frame: movement (with collision),
     * face animation, and locomotion blending. Call once per render
     * frame after computing `yaw` (camera look direction) and `keys`
     * (current WASD/run input state).
     * @param {number} dt Seconds since last frame (clamped by caller)
     * @param {number} dtMs Milliseconds since last frame (clamped by caller)
     * @param {number} yaw Camera yaw in radians
     * @param {object} keys { forward, back, left, right, run }
     * @param {(pos: THREE.Vector3, dx: number, dz: number) => {dx: number, dz: number}} [collide]
     * @param {(x: number, z: number) => number | null} [groundHeightAt]
     */
    update(dt, dtMs, yaw, keys, collide, groundHeightAt) {
      lastGroundHeightAt = groundHeightAt;
      if (isOnLadder()) updateLadder(dt);
      else if (isSwimming()) updateSwimming(dt, yaw, keys, collide);
      else if (posture.state === 'standing') updateMovement(dt, yaw, keys, collide, groundHeightAt);
      else updatePosture(dt, keys);
      // head.animate() drives face-only animation here (blink, eye
      // look/eye-contact, idle mouth/brow micro-expressions) - see
      // character_test.html's render-loop comment for why calling the
      // full animate() is safe despite it also touching body-pose bones
      // internally.
      head.animate(Math.min(100, dtMs));
      const legsAfterHead = window.__legDebug ? legDebugSnapshot() : null;
      if (locomotionMixer) locomotionMixer.update(dt);
      if (legsAfterHead) legDebugRecord(legsAfterHead, dt);
      if (jump) keepFeetOnGround();
      // Drives the active stairs clip's playback position from how far
      // the character has risen/fallen this transition (activeStepAnim.t,
      // 0 to 1), mapped across the clip's STEP_CLIP_WINDOWS span, so the
      // pose stays in step with the body's actual movement.
      if (activeStepAnim) {
        const action = locomotionActions[activeStepAnim.name];
        const [start, end] = STEP_CLIP_WINDOWS[activeStepAnim.name];
        if (action) action.time = start + activeStepAnim.t * (end - start);
      }
      pinPosture();
      pinLadder();
      placeReachHand(dt);
      if (posture.state === 'driving') placeDrivingLimbs(dt);
      else if (posture.pose && posture.transition) placeTransitionFeet();
      updateFloorClamp();
      // Last, once the body's pose for this frame is final.
      if (cloth) {
        if (window.__noCloth) cloth.reset();
        else cloth.update(dt);
      }
      if (window.__spikeDebug) spikeDebugFrame();
    },
    /**
     * Sits the character on the seat found by interactions.js's
     * findSeatFor. Returns false if it can't (already sitting, clips missing).
     */
    sitOn,
    /** Lies the character down where they stand. Returns false if it can't. */
    layDown,
    /** Kneels the character down where they stand. Returns false if it can't. */
    kneel,
    /**
     * Walks the character along the unit direction (dirX, dirZ) for `distance` meters: backward,
     * still facing `faceAngle`, with `backward`; otherwise forward, turning to `faceAngle` at the
     * end. `onEnd(finished)` is called when the walk stops (finished: it ended by itself, not
     * because a movement key or a posture change took over). Returns false if the character
     * cannot walk now.
     */
    stepAway,
    /** Whether a step away is under way. */
    get steppingAway() { return awayStep !== null; },
    /**
     * Holds a hand out to the world point `point` (a Vector3) with one arm, blended in over a
     * moment; call again to move the point, with null to let the arm drop. Returns false if the
     * avatar has no arm bones.
     */
    holdHand,
    /** Moves a seated character by (dx, dz) meters; returns false if the character is not seated. */
    moveHeld,
    /**
     * Starts a jump (running jump while a movement key in `keys` is held).
     * Returns false if the character is not standing or is already jumping.
     */
    jump: startJump,
    /** Stands the character up from sitting, lying or kneeling. Returns false if it can't. */
    standUp,
    /**
     * Gets the character into a vehicle. `pose` is what Vehicle.seatPose
     * returns: the seat surface, the vehicle's heading and axes, and where
     * the feet and hands rest; `door` is the vehicle's {open, close}. The
     * entering clip walks the character to the seat and sits it down (the
     * door opens and closes along the way); it is then slid along the seat
     * to suit its leg and arm lengths, and its legs and arms are placed on
     * the pedals and the steering wheel. Returns false if it can't.
     */
    enterVehicle,
    /** Keeps a driving character on the seat as the vehicle moves; call every frame with Vehicle.seatPose(). */
    driveTo,
    /**
     * The two spots to stand at before enterVehicle, as {rear, start}
     * (Vector3s; only x and z matter): `rear` is behind the door's rear edge,
     * where the opening door cannot touch the character, and `start` is
     * where the entering clip begins, straight out from the seat through the
     * door. Null if the character has no entering clip.
     */
    vehicleApproachPoints,
    /** Puts the character's feet at world position (x, floorY, z). */
    placeAt,
    /** Turns a standing character to face (x, z). */
    faceToward,
    /** Turns a standing character at once to the compass angle `angle` (radians, 0 = +Z). */
    setFacing: shared.setFacing,
    /** The compass angle (radians, 0 = +Z) the character is turned to. */
    get facing() { return shared.currentFacingAngle; },
    /**
     * Gets a driving character out through the door onto the ground near
     * (x, z), a spot beside the door; `door` is the vehicle's {open, close}.
     * Returns false if the character is not driving.
     */
    exitVehicle,
    /** 'standing', 'sitDown', 'sitting', 'standUpFromSit', 'lieDown', 'lying', 'standUpFromLay', 'kneelDown', 'kneeling', 'standUpFromKneel' or 'driving' */
    get posture() { return posture.state; },
    /** Sets the water zones (water_zones.js) where the character swims instead of walking. */
    setWaterZones,
    /** Whether the character is in the water. */
    get swimming() { return isSwimming(); },
    /** Whether a swimmer has a bank ahead to climb out onto. */
    canClimbOut,
    /** Climbs a swimmer out onto the bank ahead, with the wall-climb clip. Returns false if it can't. */
    climbOut,
    /** Whether the character is on a ladder. */
    get onLadder() { return isOnLadder(); },
    /** Whether the character can use a ladder (ladder_zones.js) now, and the prompt for it: { ok, prompt }. */
    ladderUse,
    /** Starts climbing a ladder (see ladderUse): a swimmer goes up it, a character on the deck goes down. False if it can't. */
    useLadder,
    /** World height of the character's feet. */
    get feetY() { return head.armature.position.y + feetOffset; },
  };
}

export { fetchAvailableAvatars };
