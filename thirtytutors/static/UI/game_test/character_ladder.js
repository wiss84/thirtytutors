// Climbing a pool ladder: from the water the character goes up the rails and steps onto the deck beyond them;
// from the deck it goes down the rails into the water. The climbing clip plays in place (reversed going down)
// while the code carries the hips up or down along the rails (see ladder_zones.js for the ladder geometry).
import * as THREE from "three";
import {
  LADDER_CLIMB_SPEED, LADDER_DECK_SEARCH, LADDER_DECK_STEP, LADDER_DISMOUNT_SECONDS, LADDER_EXIT_DISTANCE, LADDER_FADE,
  LADDER_HIPS_BELOW_SURFACE, LADDER_HIPS_BELOW_TOP, LADDER_MOUNT_SECONDS, LADDER_REACH, LADDER_STANCE,
} from "./character_config.js";

const ease = (t) => t * t * (3 - 2 * t);

// `shared` holds the state and functions of loadCharacter that this module reaches (see character.js);
// the functions returned are added to it.
export function installLadder(shared) {
  let sequence = null; // the climb in progress
  const hips = new THREE.Vector3();
  const target = new THREE.Vector3();
  const goal = new THREE.Vector3();
  const spot = new THREE.Vector3();
  const decks = new Map(); // ladder -> where a climb up ends on the deck: { x, z, groundY }

  function isOnLadder() {
    return sequence !== null;
  }

  // Where the hips are on the rails at height y: LADDER_STANCE in front of them, on the water side.
  function hipsAt(ladder, y, out) {
    const t = THREE.MathUtils.clamp((y - ladder.bottom.y) / (ladder.top.y - ladder.bottom.y), 0, 1);
    return out.set(
      THREE.MathUtils.lerp(ladder.bottom.x, ladder.top.x, t) + ladder.normal.x * LADDER_STANCE,
      y,
      THREE.MathUtils.lerp(ladder.bottom.z, ladder.top.z, t) + ladder.normal.z * LADDER_STANCE,
    );
  }

  // Where a climb up ends on the deck: from the top of the rails straight away from the water to the first bank
  // point, then LADDER_EXIT_DISTANCE beyond it. Null while the ground can't be asked or no bank is found.
  function deckOf(ladder) {
    if (decks.has(ladder)) return decks.get(ladder);
    if (!ladder.zone || !shared.lastGroundHeightAt) return null;
    let deck = null;
    for (let distance = 0; distance <= LADDER_DECK_SEARCH; distance += LADDER_DECK_STEP) {
      if (!shared.isBankAt(ladder.zone, ladder.top.x - ladder.normal.x * distance, ladder.top.z - ladder.normal.z * distance)) continue;
      const x = ladder.top.x - ladder.normal.x * (distance + LADDER_EXIT_DISTANCE);
      const z = ladder.top.z - ladder.normal.z * (distance + LADDER_EXIT_DISTANCE);
      const groundY = shared.lastGroundHeightAt(x, z, ladder.top.y);
      if (groundY !== null) deck = { x, z, groundY };
      break;
    }
    decks.set(ladder, deck);
    return deck;
  }

  function distanceTo(point) {
    const root = shared.head.armature.position;
    return Math.hypot(root.x - point.x, root.z - point.z);
  }

  // Whether a swimmer is at the foot of the ladder (within LADDER_REACH).
  function nearLadder(ladder) {
    if (!ladder.zone || !shared.isSwimming()) return false;
    return distanceTo(hipsAt(ladder, ladder.zone.surfaceY, spot)) <= LADDER_REACH;
  }

  // Whether the character can use the ladder now, and the prompt for it ({id} of a hud.prompt message, or null): a
  // swimmer at its foot climbs up, a character standing on the deck at its top climbs down.
  function ladderUse(ladder) {
    if (!ladder.zone || !shared.locomotionActions.ladder || isOnLadder()) return { ok: false, prompt: null };
    if (shared.isSwimming()) {
      const ok = nearLadder(ladder);
      return { ok, prompt: { id: ok ? 'hud.prompt.ladder_up' : 'hud.prompt.ladder_far' } };
    }
    const deck = deckOf(ladder);
    const ok = !!deck && shared.posture.state === 'standing' && !shared.jump && !shared.awayStep &&
      distanceTo(deck) <= LADDER_REACH;
    return { ok, prompt: { id: ok ? 'hud.prompt.ladder_down' : 'hud.prompt.ladder_far' } };
  }

  // Starts the climb if the character can use the ladder (see ladderUse); false if it can't.
  function useLadder(ladder) {
    if (!ladderUse(ladder).ok) return false;
    const up = shared.isSwimming();
    const lowY = ladder.zone.surfaceY - LADDER_HIPS_BELOW_SURFACE;
    const highY = ladder.top.y - LADDER_HIPS_BELOW_TOP;
    const duration = shared.locomotionActions.ladder.getClip().duration;
    if (up) shared.stopSwimming();
    shared.currentFacingAngle = Math.atan2(-ladder.normal.x, -ladder.normal.z);
    shared.playPostureAction('ladder', { time: up ? 0 : duration, timeScale: up ? 1 : -1, fade: LADDER_FADE });
    const from = shared.measureHipsWorld(new THREE.Vector3());
    sequence = {
      ladder, up, phase: 'mount', time: 0, from, pin: from.clone(),
      y: up ? lowY : highY, endY: up ? highY : lowY, landing: null, groundY: 0,
    };
    return true;
  }

  // Up the rails is done: the character steps onto the deck in the standing pose.
  function beginDismount(s) {
    s.phase = 'dismount';
    s.time = 0;
    s.from = target.clone();
    const deck = deckOf(s.ladder);
    s.groundY = deck ? deck.groundY : s.ladder.zone.surfaceY + 0.3;
    s.landing = new THREE.Vector3(
      deck ? deck.x : s.ladder.top.x - s.ladder.normal.x * LADDER_EXIT_DISTANCE,
      s.groundY + shared.idleHipsHeight,
      deck ? deck.z : s.ladder.top.z - s.ladder.normal.z * LADDER_EXIT_DISTANCE,
    );
    shared.setLocomotionState('idle');
  }

  // Runs instead of the movement code while the character is on the ladder: moves the hips target along the
  // climb; pinLadder puts the hips there once the pose for the frame is known.
  function updateLadder(dt) {
    const s = sequence;
    const { ladder } = s;
    s.time += dt;
    if (s.phase === 'mount') {
      hipsAt(ladder, s.y, goal);
      target.lerpVectors(s.from, goal, ease(Math.min(1, s.time / LADDER_MOUNT_SECONDS)));
      if (s.time >= LADDER_MOUNT_SECONDS) {
        s.phase = 'climb';
        s.time = 0;
      }
    } else if (s.phase === 'climb') {
      const step = LADDER_CLIMB_SPEED * dt;
      s.y = s.up ? Math.min(s.endY, s.y + step) : Math.max(s.endY, s.y - step);
      hipsAt(ladder, s.y, target);
      if (s.y === s.endY) {
        if (s.up) {
          beginDismount(s);
        } else {
          shared.startSwimming(ladder.zone);
          sequence = null;
          return;
        }
      }
    } else {
      target.lerpVectors(s.from, s.landing, ease(Math.min(1, s.time / LADDER_DISMOUNT_SECONDS)));
      if (s.time >= LADDER_DISMOUNT_SECONDS) {
        const position = shared.head.armature.position;
        position.set(s.landing.x, s.groundY - shared.feetOffset, s.landing.z);
        sequence = null;
        return;
      }
    }
    s.pin.copy(target);
    shared.applyFacing(dt);
  }

  // Puts the hips at the climb's target, after the mixer has posed the body for the frame.
  function pinLadder() {
    if (!sequence) return;
    shared.measureHipsWorld(hips);
    shared.head.armature.position.add(hips.subVectors(sequence.pin, hips));
  }

  return { isOnLadder, ladderUse, pinLadder, updateLadder, useLadder };
}
