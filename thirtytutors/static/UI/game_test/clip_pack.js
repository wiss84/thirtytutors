// Packing the character's animation clips into one JSON file and reading them back.
import * as THREE from "three";

// Decimals kept for keyframe times and values. Five decimals is far below anything visible on a bone's rotation
// or a hip's position in meters or centimeters, and it makes the file several times smaller.
const DECIMALS = 5;
const SCALE = 10 ** DECIMALS;

const rounded = (numbers) => Array.from(numbers, (value) => Math.round(value * SCALE) / SCALE);

// The JSON form of a loaded clip, with its keyframes rounded.
export function packClip(clip) {
  const json = THREE.AnimationClip.toJSON(clip);
  delete json.uuid;
  for (const track of json.tracks) {
    track.times = rounded(track.times);
    track.values = rounded(track.values);
  }
  return json;
}

// A clip from its packed JSON form. It gets a uuid of its own: the animation mixer tells clips apart by it.
export function unpackClip(json) {
  return THREE.AnimationClip.parse({ ...json, uuid: THREE.MathUtils.generateUUID() });
}
