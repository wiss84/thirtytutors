// Preparing the character's animation clips (hips height, sway, reversed clips) and loading its locomotion clips.
import * as THREE from "three";
import { BACK_STEP_SPEED, CLIP_PACK_URL, CM_TO_M, JUMP_WINDOWS, RAW_ROOT_ROTATION, RIG_ARMATURE_ROTATION, STILL_POSE_DRIFT, STILL_POSE_LENGTH, STILL_POSE_MAX_DURATION, TURNED_AROUND_CLIPS, WALK_SPEED, WATER_CLIPS } from "./character_config.js";
import { unpackClip } from "./clip_pack.js";

// A half turn about the vertical axis of a plain Mixamo clip (before it is converted to the avatar's frame).
const TURN_AROUND = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

// Prepares a loaded Mixamo clip for the avatar: drops the J_Sec_*
// secondary-bone tracks, the Armature root node's tracks (its rotation
// is returned as armatureQuaternion so the caller can apply it to the
// avatar's own armature), all scale tracks, and every position track
// except the Hips' (the avatar's bones keep their own fixed offsets;
// only the Hips move). Also removes the 'mixamorig' prefix from track
// names and scales position values by `scale`.
//
// A clip with no Armature node is a plain Mixamo download (Y-up,
// centimeters): its Hips track is converted to the same convention as
// the clips that have one, and the matching Armature rotation is
// returned for it.
//
// With `absoluteHips`, a plain Mixamo clip's Hips positions end up in
// true meters. Without it they are scaled down much further, which is
// enough for clips whose Hips are placed by pinning them to a point (only
// the proportions of the motion matter there) but not for clips that
// play the Hips position as it is. With `turnAround`, a plain Mixamo clip
// is turned half a turn about the vertical axis (for clips authored facing
// the other way).
export function prepareMixamoClip(fbxAnimation, armatureName, scale = 0.01, { absoluteHips = false, turnAround = false } = {}) {
  const isPlainMixamo = !fbxAnimation.tracks.some(
    t => t.name.split('.')[0].replace('mixamorig', '') === armatureName
  );
  let armatureQuaternion = isPlainMixamo ? RIG_ARMATURE_ROTATION.clone() : null;
  fbxAnimation.tracks = fbxAnimation.tracks.filter(t => {
    const boneName = t.name.split('.')[0].replace('mixamorig', '');
    if (boneName.startsWith('J_Sec_')) return false;
    if (t.name.endsWith('.scale')) return false;
    if (t.name.endsWith('.position') && boneName !== 'Hips' && boneName !== armatureName) return false;
    if (boneName !== armatureName) return true;
    if (t.name.endsWith('.quaternion') && t.values.length >= 4) {
      armatureQuaternion = new THREE.Quaternion(t.values[0], t.values[1], t.values[2], t.values[3]);
    }
    return false;
  });
  if (isPlainMixamo) {
    const q = new THREE.Quaternion();
    for (const t of fbxAnimation.tracks) {
      if (t.name === 'mixamorigHips.quaternion') {
        for (let i = 0; i < t.values.length; i += 4) {
          q.set(t.values[i], t.values[i + 1], t.values[i + 2], t.values[i + 3]);
          if (turnAround) q.premultiply(TURN_AROUND);
          q.premultiply(RAW_ROOT_ROTATION);
          t.values[i] = q.x; t.values[i + 1] = q.y; t.values[i + 2] = q.z; t.values[i + 3] = q.w;
        }
      } else if (t.name === 'mixamorigHips.position') {
        for (let i = 0; i < t.values.length; i += 3) {
          const x = t.values[i], y = t.values[i + 1], z = t.values[i + 2];
          const unit = absoluteHips ? 1 : CM_TO_M;
          t.values[i] = x * unit;
          t.values[i + 1] = -z * unit;
          t.values[i + 2] = y * unit;
        }
      }
    }
  }
  fbxAnimation.tracks.forEach(t => {
    t.name = t.name.replaceAll('mixamorig', '');
    const ids = t.name.split('.');
    if (ids[1] === 'position') {
      for (let i = 0; i < t.values.length; i++) t.values[i] *= scale;
    }
  });
  return { clip: fbxAnimation, armatureQuaternion };
}

// Mean Hips position of a clip and which axis of it is vertical (the
// one with the largest mean magnitude). Returns null if the clip has
// no Hips position track.
export function measureHipsHeight(clip) {
  const track = clip.tracks.find(t => t.name === 'Hips.position');
  if (!track) return null;
  const count = track.values.length / 3;
  const means = [0, 0, 0];
  for (let i = 0; i < track.values.length; i++) means[i % 3] += track.values[i] / count;
  let axis = 0;
  for (let i = 1; i < 3; i++) if (Math.abs(means[i]) > Math.abs(means[axis])) axis = i;
  return { axis, height: means[axis], means };
}

// Removes the net rise or fall of the Hips over a clip (a stairs clip
// climbs or descends several steps, but the character's own height is
// driven by the ground) and re-centers what remains - the stride bob -
// on `reference.height`, so the hips sit at the same height as the
// reference clip's.
export function levelHipsHeight(clip, reference) {
  const track = clip.tracks.find(t => t.name === 'Hips.position');
  if (!track || !reference) return;
  const { axis, height } = reference;
  const n = track.times.length;
  if (n < 2) return;
  const t0 = track.times[0];
  const span = track.times[n - 1] - t0;
  const first = track.values[axis];
  const last = track.values[(n - 1) * 3 + axis];
  for (let i = 0; i < n; i++) {
    const fraction = span > 0 ? (track.times[i] - t0) / span : 0;
    track.values[i * 3 + axis] += height - first - (last - first) * fraction;
  }
}

// Shifts a clip's Hips position, on all three axes, so that its first
// frame sits at the mean Hips position of `reference` (a
// measureHipsHeight result): the clip then starts where the clip it
// follows leaves the Hips. Returns the first frame's position on the
// reference's vertical axis as it was before shifting.
export function alignHipsStart(clip, reference) {
  const track = clip.tracks.find(t => t.name === 'Hips.position');
  if (!track || !reference) return 0;
  const start = track.values[reference.axis];
  for (let axis = 0; axis < 3; axis++) {
    const offset = reference.means[axis] - track.values[axis];
    for (let i = axis; i < track.values.length; i += 3) track.values[i] += offset;
  }
  return start;
}

// Scales how far every bone of a clip turns away from the clip's first frame, so slow
// body-wide sways shrink while the first frame's pose stays as it is. All bones are scaled
// by the same amount, so what one bone does to counter another's turn still balances.
export function scaleBoneMotion(clip, factor) {
  const first = new THREE.Quaternion();
  const current = new THREE.Quaternion();
  for (const track of clip.tracks) {
    if (!track.name.endsWith('.quaternion')) continue;
    first.fromArray(track.values, 0);
    for (let i = 0; i < track.values.length; i += 4) {
      current.fromArray(track.values, i);
      first.clone().slerp(current, factor).toArray(track.values, i);
    }
  }
}

// A copy of `clip` that plays backward and at `speed` times the pace of the original (its
// length is the original's divided by `speed`).
export function reversedClip(clip, name, speed) {
  const tracks = clip.tracks.map((track) => {
    const count = track.times.length;
    const size = track.values.length / count;
    const times = new Float32Array(count);
    const values = new Float32Array(track.values.length);
    for (let i = 0; i < count; i++) {
      const source = count - 1 - i;
      times[i] = (clip.duration - track.times[source]) / speed;
      for (let k = 0; k < size; k++) values[i * size + k] = track.values[source * size + k];
    }
    const reversed = track.clone();
    reversed.times = times;
    reversed.values = values;
    return reversed;
  });
  return new THREE.AnimationClip(name, -1, tracks);
}

// Scales how far a clip's Hips move on `axis` away from where the clip
// starts them, leaving the starting position itself alone. Used to fit a
// clip's crouch and rise to the avatar's leg length: scaling the position
// values themselves would instead shrink the Hips' offset from the
// rig's origin, which is near zero when standing.
export function scaleHipsMotion(clip, axis, factor) {
  const track = clip.tracks.find(t => t.name === 'Hips.position');
  if (!track) return;
  const first = track.values[axis];
  for (let i = axis; i < track.values.length; i += 3) track.values[i] = first + (track.values[i] - first) * factor;
}

// Rewrites a clip that is a single still pose (a fraction of a second
// long) as a STILL_POSE_LENGTH loop that drifts imperceptibly away from
// the pose and back, so it plays and loops like any other clip.
export function lengthenStillPose(clip) {
  clip.tracks = clip.tracks.map((track) => {
    const size = track.getValueSize();
    const first = Array.from(track.values.slice(0, size));
    const drifted = first.slice();
    drifted[0] += STILL_POSE_DRIFT;
    if (size === 4) {
      const length = Math.hypot(...drifted);
      for (let i = 0; i < 4; i++) drifted[i] /= length;
    }
    return new track.constructor(
      track.name,
      [0, STILL_POSE_LENGTH / 2, STILL_POSE_LENGTH],
      [...first, ...drifted, ...first]
    );
  });
  clip.resetDuration();
}

// The packed clips file is fetched once and shared by every character that is loaded.
let clipPack = null;

async function loadPackedClip(filename) {
  if (!clipPack) {
    clipPack = fetch(CLIP_PACK_URL).then((response) => {
      if (!response.ok) throw new Error(`${CLIP_PACK_URL} answered ${response.status}`);
      return response.json();
    });
    clipPack.catch(() => { clipPack = null; });
  }
  const packed = (await clipPack).clips[filename];
  if (!packed) throw new Error(`${filename} is not in the clip pack`);
  return unpackClip(packed);
}

// `shared` holds the state and functions of loadCharacter that this module reaches (see character.js);
// the functions returned are added to it.
export function installClips(shared) {
  // How much of the idle clip's own sway is kept, 0 to 1. The clip tilts the hips and legs
  // and holds that stance for several seconds before swinging back, which slides the feet
  // sideways because they are not pinned to the floor. Lower (0.1): almost motionless.
  // Higher (0.4): more visible weight shifting.   [tune]
  const IDLE_SWAY_SCALE = 0.2;

  // TalkingHead copies its own pose into the bones every frame, while the mixer only writes a
  // bone when its animated value differs from the previous frame's. On a frame where a clip's
  // value repeats, TalkingHead's pose would therefore show instead of the clip's. The bones the
  // clips animate get detached copies of TalkingHead's pose, so only the clips pose them.
  function detachAnimatedBonesFromTalkingHead() {
    const props = shared.head.poseAvatar?.props;
    if (!props) return;
    const names = new Set();
    for (const action of Object.values(shared.locomotionActions)) {
      for (const track of action.getClip().tracks) names.add(track.name);
    }
    for (const name of names) {
      if (props[name]) props[name] = props[name].clone();
    }
  }

  async function loadLocomotionClips() {
    shared.locomotionMixer = new THREE.AnimationMixer(shared.head.armature);
    let walkHipsHeight = null;
    let idleHips = null;
    let runHips = null;
    const clipEntries = Object.entries(shared.clipFiles);
    let clipsLoaded = 0;
    for (const [name, filename] of clipEntries) {
      try {
        const { clip, armatureQuaternion } = prepareMixamoClip(
          await loadPackedClip(filename), shared.head.armature.name, 0.01, { absoluteHips: name in JUMP_WINDOWS || name in WATER_CLIPS, turnAround: TURNED_AROUND_CLIPS.has(name) }
        );
        if ((name === 'sitIdle' || name === 'layIdle') && clip.duration < STILL_POSE_MAX_DURATION) lengthenStillPose(clip);
        if (name === 'idle') scaleBoneMotion(clip, IDLE_SWAY_SCALE);
        if (name === 'idle') idleHips = measureHipsHeight(clip);
        if (name === 'run') runHips = measureHipsHeight(clip);
        if (name === 'jump') shared.jumpStandingHips = alignHipsStart(clip, idleHips);
        if (name === 'runJump') alignHipsStart(clip, runHips);
        if (name === 'walk') {
          walkHipsHeight = measureHipsHeight(clip);
          if (walkHipsHeight) shared.hipsVerticalAxis = walkHipsHeight.axis;
        }
        if (name === 'stairsUp' || name === 'stairsDown') levelHipsHeight(clip, walkHipsHeight);
        if (armatureQuaternion) {
          const restEuler = new THREE.Euler().setFromQuaternion(armatureQuaternion, 'YXZ');
          if (name === 'idle') {
            // Only idle sets the movement-yaw baseline (currentFacingAngle)
            // - that's "what yaw does the rig consider forward", a single
            // global reference every clip's tilt correction is layered on
            // top of via currentYawQuat below, not a per-clip value.
            shared.currentFacingAngle = restEuler.y;
            shared.currentYawQuat.setFromAxisAngle(shared.Y_AXIS, shared.currentFacingAngle);
          }
          restEuler.y = 0;
          const correctionQuat = new THREE.Quaternion().setFromEuler(restEuler);
          shared.restCorrectionQuats[name] = correctionQuat;
          if (name === 'idle') {
            shared.restCorrectionQuat.copy(correctionQuat);
            shared.head.armature.quaternion.copy(shared.currentYawQuat).multiply(shared.restCorrectionQuat);
          }
        }
        const action = shared.locomotionMixer.clipAction(clip);
        action.setLoop(THREE.LoopRepeat);
        shared.locomotionActions[name] = action;
        if (name === 'walk') {
          // The walk played backward, at the pace of a step away.
          const back = shared.locomotionMixer.clipAction(reversedClip(clip, 'walkBack', BACK_STEP_SPEED / WALK_SPEED));
          back.setLoop(THREE.LoopRepeat);
          shared.locomotionActions.walkBack = back;
          if (shared.restCorrectionQuats.walk) shared.restCorrectionQuats.walkBack = shared.restCorrectionQuats.walk;
        }
      } catch (e) {
        shared.setStatus(`Could not load the animation ${filename}: ${e.message}`);
      } finally {
        clipsLoaded += 1;
        shared.reportProgress('clips', clipsLoaded / clipEntries.length);
      }
    }
    detachAnimatedBonesFromTalkingHead();
    if (shared.locomotionActions.idle) {
      shared.currentAction = shared.locomotionActions.idle;
      shared.currentAction.play();
    }
  }

  return { detachAnimatedBonesFromTalkingHead, loadLocomotionClips };
}
