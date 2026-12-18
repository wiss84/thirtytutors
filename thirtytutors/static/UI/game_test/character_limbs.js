// Placing the character's hands and limbs: holding a hand on something and two-bone limb placement.
import * as THREE from "three";

// `shared` holds the state and functions of loadCharacter that this module reaches (see character.js);
// the functions returned are added to it.
export function installLimbs(shared) {
  // A hand held out to a point, for example on the back of a chair: `reachHand` is
  // {arm, point, blend, releasing}; once the animation has played, the arm is bent to the point.
  let reachHand = null;

  const REACH_FADE = 0.35; // seconds the arm takes to reach out or to drop again

  const reachShoulder = new THREE.Vector3();

  const reachOther = new THREE.Vector3();

  const reachBend = new THREE.Vector3();

  function holdHand(point) {
    if (!shared.drivingLimbs) return false;
    if (!point) {
      if (reachHand) reachHand.releasing = true;
      return true;
    }
    if (!reachHand) {
      shared.head.armature.updateMatrixWorld(true);
      shared.drivingLimbs.leftArm[0].getWorldPosition(reachShoulder);
      shared.drivingLimbs.rightArm[0].getWorldPosition(reachOther);
      const left = reachShoulder.distanceTo(point) < reachOther.distanceTo(point);
      reachHand = { arm: left ? 'left' : 'right', point: new THREE.Vector3(), blend: 0, releasing: false };
    }
    reachHand.releasing = false;
    reachHand.point.copy(point);
    return true;
  }

  function placeReachHand(dt) {
    if (!reachHand || !shared.drivingLimbs) return;
    reachHand.blend = Math.min(1, Math.max(0, reachHand.blend + (reachHand.releasing ? -dt : dt) / REACH_FADE));
    if (reachHand.releasing && reachHand.blend <= 0) {
      reachHand = null;
      return;
    }
    shared.head.armature.updateMatrixWorld(true);
    const left = reachHand.arm === 'left';
    const arm = left ? shared.drivingLimbs.leftArm : shared.drivingLimbs.rightArm;
    const other = left ? shared.drivingLimbs.rightArm : shared.drivingLimbs.leftArm;
    arm[0].getWorldPosition(reachShoulder);
    other[0].getWorldPosition(reachOther);
    // The elbow bends down and away from the body.
    reachBend.copy(reachShoulder).sub(reachOther);
    reachBend.y = 0;
    reachBend.normalize().multiplyScalar(0.5);
    reachBend.y = -1;
    const weight = reachHand.blend * reachHand.blend * (3 - 2 * reachHand.blend);
    placeLimb(arm, reachHand.point, reachBend, weight);
    shared.head.armature.updateMatrixWorld(true);
  }

  // Moves a seated character, and the seat's footprint, by (dx, dz): used while a chair slides.
  function moveHeld(dx, dz) {
    if (shared.posture.state !== 'sitting' || shared.posture.transition) return false;
    shared.posture.hips.x += dx;
    shared.posture.hips.z += dz;
    if (shared.seatBox) shared.seatBox.translate(new THREE.Vector3(dx, 0, dz));
    return true;
  }

  // --- Driving
  //
  // While driving, the Hips are pinned to the vehicle's seat every frame (the
  // same pinning a held sitting pose uses), the character faces the vehicle's
  // heading, and the seated driving clip loops. Walking input does nothing.
  // After the clip's pose is applied, each leg is bent to put the foot on
  // its pedal and each arm to put the hand on the steering wheel.

  const limbRoot = new THREE.Vector3();

  const limbMiddle = new THREE.Vector3();

  const limbEnd = new THREE.Vector3();

  const limbReach = new THREE.Vector3();

  const limbBendSide = new THREE.Vector3();

  const limbMiddleTarget = new THREE.Vector3();

  const limbEndTarget = new THREE.Vector3();

  const turnPivot = new THREE.Vector3();

  const turnChild = new THREE.Vector3();

  const turnFrom = new THREE.Vector3();

  const turnTo = new THREE.Vector3();

  const turnDelta = new THREE.Quaternion();

  const turnBone = new THREE.Quaternion();

  const turnParent = new THREE.Quaternion();

  const limbEndRotation = new THREE.Quaternion();

  const limbSolved = new THREE.Quaternion();

  const limbOriginal = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()];

  const bendDirection = new THREE.Vector3();

  // Turns `bone` about its own joint so that the line from it to `child`
  // points at `targetPoint`.
  function turnBoneToward(bone, child, targetPoint) {
    bone.getWorldPosition(turnPivot);
    child.getWorldPosition(turnChild);
    turnFrom.copy(turnChild).sub(turnPivot).normalize();
    turnTo.copy(targetPoint).sub(turnPivot).normalize();
    turnDelta.setFromUnitVectors(turnFrom, turnTo);
    bone.getWorldQuaternion(turnBone).premultiply(turnDelta);
    bone.parent.getWorldQuaternion(turnParent);
    bone.quaternion.copy(turnParent.invert().multiply(turnBone));
  }

  // Bends a two-bone limb (root, middle, end) so its end reaches `target`
  // (or as near as the limb's length allows), with the middle joint pushed
  // toward `bend`. The end bone keeps its orientation in the world. `weight`
  // (0 to 1) blends from the limb's current pose to the solved one.
  function placeLimb(bones, target, bend, weight) {
    const [root, middle, end] = bones;
    for (let i = 0; i < 3; i++) limbOriginal[i].copy(bones[i].quaternion);
    root.getWorldPosition(limbRoot);
    middle.getWorldPosition(limbMiddle);
    end.getWorldPosition(limbEnd);
    end.getWorldQuaternion(limbEndRotation);
    const upper = limbRoot.distanceTo(limbMiddle);
    const lower = limbMiddle.distanceTo(limbEnd);
    limbReach.copy(target).sub(limbRoot);
    const distance = THREE.MathUtils.clamp(limbReach.length(), Math.abs(upper - lower) + 1e-3, upper + lower - 1e-3);
    limbReach.normalize();
    limbBendSide.copy(bend).addScaledVector(limbReach, -bend.dot(limbReach));
    if (limbBendSide.lengthSq() < 1e-8) return;
    limbBendSide.normalize();
    const along = (distance * distance + upper * upper - lower * lower) / (2 * distance);
    const out = Math.sqrt(Math.max(0, upper * upper - along * along));
    limbMiddleTarget.copy(limbRoot).addScaledVector(limbReach, along).addScaledVector(limbBendSide, out);
    limbEndTarget.copy(limbRoot).addScaledVector(limbReach, distance);
    turnBoneToward(root, middle, limbMiddleTarget);
    turnBoneToward(middle, end, limbEndTarget);
    end.parent.getWorldQuaternion(turnParent);
    end.quaternion.copy(turnParent.invert().multiply(limbEndRotation));
    if (weight < 1) {
      for (let i = 0; i < 3; i++) {
        limbSolved.copy(bones[i].quaternion);
        bones[i].quaternion.copy(limbOriginal[i]).slerp(limbSolved, weight);
      }
    }
  }

  function bendToward(pose, weights, side) {
    return bendDirection.set(0, 0, 0)
      .addScaledVector(pose.forward, weights.forward)
      .addScaledVector(pose.up, weights.up)
      .addScaledVector(pose.left, weights.outward * side);
  }

  return { holdHand, placeReachHand, moveHeld, turnBoneToward, placeLimb, bendToward };
}
