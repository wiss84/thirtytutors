// Swimming: while the character is over a water zone (a pool) it floats with its head and neck above the surface,
// treads water when still and swims while a movement key is held. A swimmer is kept off the zone's banks (ground
// that reaches up to the surface: the rim and the marble) by a clearance map of the zone and the body's joints.
import * as THREE from "three";
import {
  CLIMB_OUT_LAND_DISTANCE, CLIMB_OUT_REACH, CLIMB_OUT_STEP, SWIM_BANK_BELOW_SURFACE, SWIM_BANK_MARGIN, SWIM_BANK_REACH,
  SWIM_ENTRY_DRIFT_SECONDS, SWIM_ENTRY_DRIFT_SPEED, SWIM_FAST_CLIP_RATE, SWIM_FAST_SPEED, SWIM_FIELD_CELL,
  SWIM_FLOAT_RATE, SWIM_NECK_ABOVE_WATER, SWIM_PUSH_SPEED, SWIM_SPEED, WATER_ENTRY_DEPTH,
} from "./character_config.js";

const FIELD_PAD = 1; // meters of bank around a zone's footprint in its clearance map

// Distance, in cells, from every cell of a nx by nz grid to the nearest cell of `mask` (two chamfer passes).
function distanceToMask(mask, nx, nz) {
  const dist = new Float32Array(nx * nz);
  for (let k = 0; k < dist.length; k++) dist[k] = mask[k] ? 0 : nx + nz;
  const at = (i, j) => dist[j * nx + i];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      let best = at(i, j);
      if (i > 0) best = Math.min(best, at(i - 1, j) + 1);
      if (j > 0) {
        best = Math.min(best, at(i, j - 1) + 1);
        if (i > 0) best = Math.min(best, at(i - 1, j - 1) + Math.SQRT2);
        if (i < nx - 1) best = Math.min(best, at(i + 1, j - 1) + Math.SQRT2);
      }
      dist[j * nx + i] = best;
    }
  }
  for (let j = nz - 1; j >= 0; j--) {
    for (let i = nx - 1; i >= 0; i--) {
      let best = at(i, j);
      if (i < nx - 1) best = Math.min(best, at(i + 1, j) + 1);
      if (j < nz - 1) {
        best = Math.min(best, at(i, j + 1) + 1);
        if (i < nx - 1) best = Math.min(best, at(i + 1, j + 1) + Math.SQRT2);
        if (i > 0) best = Math.min(best, at(i - 1, j + 1) + Math.SQRT2);
      }
      dist[j * nx + i] = best;
    }
  }
  return dist;
}

// A grid over a zone and FIELD_PAD meters around it holding the signed clearance (meters) of each cell: the
// distance to the nearest bank for water, minus the distance to the nearest water for bank. Everything outside the
// zone's footprint is bank. `isBankAt(x, z)` says whether the ground at a point is bank.
function buildField(zone, isBankAt) {
  const x0 = zone.minX - FIELD_PAD;
  const z0 = zone.minZ - FIELD_PAD;
  const nx = Math.ceil((zone.maxX - zone.minX + 2 * FIELD_PAD) / SWIM_FIELD_CELL);
  const nz = Math.ceil((zone.maxZ - zone.minZ + 2 * FIELD_PAD) / SWIM_FIELD_CELL);
  const bank = new Uint8Array(nx * nz);
  const water = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = x0 + (i + 0.5) * SWIM_FIELD_CELL;
      const z = z0 + (j + 0.5) * SWIM_FIELD_CELL;
      const inside = x >= zone.minX && x <= zone.maxX && z >= zone.minZ && z <= zone.maxZ;
      const isBank = !inside || isBankAt(x, z);
      bank[j * nx + i] = isBank ? 1 : 0;
      water[j * nx + i] = isBank ? 0 : 1;
    }
  }
  const toBank = distanceToMask(bank, nx, nz);
  const toWater = distanceToMask(water, nx, nz);
  const signed = new Float32Array(nx * nz);
  for (let k = 0; k < signed.length; k++) {
    signed[k] = bank[k] ? -(toWater[k] - 0.5) * SWIM_FIELD_CELL : (toBank[k] - 0.5) * SWIM_FIELD_CELL;
  }
  return { x0, z0, nx, nz, signed };
}

// Clearance at (x, z) by bilinear interpolation; -1 outside the grid.
function clearanceAt(field, x, z) {
  const fx = (x - field.x0) / SWIM_FIELD_CELL - 0.5;
  const fz = (z - field.z0) / SWIM_FIELD_CELL - 0.5;
  if (fx < 0 || fz < 0 || fx > field.nx - 1 || fz > field.nz - 1) return -1;
  const i = Math.min(Math.floor(fx), field.nx - 2);
  const j = Math.min(Math.floor(fz), field.nz - 2);
  const tx = fx - i;
  const tz = fz - j;
  const { signed, nx } = field;
  const near = signed[j * nx + i] * (1 - tx) + signed[j * nx + i + 1] * tx;
  const far = signed[(j + 1) * nx + i] * (1 - tx) + signed[(j + 1) * nx + i + 1] * tx;
  return near * (1 - tz) + far * tz;
}

// Unit direction (x, z) in which the clearance grows fastest at (x, z), written to `out`.
function awayFromBank(field, x, z, out) {
  out.x = clearanceAt(field, x + SWIM_FIELD_CELL, z) - clearanceAt(field, x - SWIM_FIELD_CELL, z);
  out.z = clearanceAt(field, x, z + SWIM_FIELD_CELL) - clearanceAt(field, x, z - SWIM_FIELD_CELL);
  const length = Math.hypot(out.x, out.z);
  out.x = length > 1e-6 ? out.x / length : 0;
  out.z = length > 1e-6 ? out.z / length : 0;
}

// `shared` holds the state and functions of loadCharacter that this module reaches (see character.js);
// the functions returned are added to it.
export function installWater(shared) {
  let zones = [];
  let swimming = null; // { zone, drift } while the character is in the water
  let neckBone = null;
  const fields = new Map(); // zone -> clearance grid, built when the zone is first swum in
  const neckWorld = new THREE.Vector3();
  const boneWorld = new THREE.Vector3();
  const moveDir = new THREE.Vector3();
  const feetProbe = new THREE.Vector3();
  const worst = { depth: 0, x: 0, z: 0 };
  const away = { x: 0, z: 0 };

  // Sets the water zones (see water_zones.js); a swimmer whose zone is gone stops swimming. The clearance map
  // of each zone is built here as soon as the ground can be asked, not when the character first swims.
  function setWaterZones(list) {
    zones = list;
    if (swimming && !zones.includes(swimming.zone)) swimming = null;
    for (const zone of zones) fieldFor(zone);
  }

  function isSwimming() {
    return swimming !== null;
  }

  // Puts the character in the water of `zone` as a swimmer at rest, or takes it out of the water again.
  function startSwimming(zone) {
    swimming = { zone, drift: null };
    shared.setLocomotionState('swimIdle');
  }

  function stopSwimming() {
    swimming = null;
    if (shared.locomotionActions.swim) shared.locomotionActions.swim.timeScale = 1;
  }

  // Whether the ground at (x, z) is bank of `zone`: it reaches up to the water surface (the pool's rim and
  // marble), as opposed to the bowl, whose floor lies far below it. Nothing known about the ground counts as water.
  function isBankAt(zone, x, z) {
    const height = shared.lastGroundHeightAt(x, z, zone.surfaceY + SWIM_BANK_REACH);
    return height !== null && height > zone.surfaceY - SWIM_BANK_BELOW_SURFACE;
  }

  // The clearance grid of a zone, or null while the ground can't be asked yet.
  function fieldFor(zone) {
    if (!shared.lastGroundHeightAt) return null;
    let field = fields.get(zone);
    if (!field) {
      const started = performance.now();
      field = buildField(zone, (x, z) => isBankAt(zone, x, z));
      fields.set(zone, field);
      console.log(`[water] clearance map of a pool: ${field.nx} x ${field.nz} cells, built in ${Math.round(performance.now() - started)} ms`);
    }
    return field;
  }

  // Starts swimming if the character's root is over a water zone but not over its bank, and its feet are not far
  // below the surface; true if it did. A jump or a walk away in progress ends. The character drifts on in the
  // direction it faces for a moment, so it falls clear of the edge it came over.
  function enterWaterIfOver() {
    const { x, y, z } = shared.head.armature.position;
    const feetY = y + shared.feetOffset;
    const zone = zones.find((candidate) => (
      x >= candidate.minX && x <= candidate.maxX && z >= candidate.minZ && z <= candidate.maxZ &&
      feetY >= candidate.surfaceY - WATER_ENTRY_DEPTH
    ));
    if (!zone) return false;
    const field = fieldFor(zone);
    if (!field || clearanceAt(field, x, z) <= 0) return false;
    if (shared.awayStep) shared.endAwayStep(false);
    shared.jump = null;
    shared.stepTransition = null;
    shared.activeStepAnim = null;
    const facing = shared.currentFacingAngle;
    swimming = { zone, drift: { x: Math.sin(facing), z: Math.cos(facing), left: SWIM_ENTRY_DRIFT_SECONDS } };
    shared.setLocomotionState('swimIdle');
    return true;
  }

  // The joint that cuts deepest into the bank if the character moved by (dx, dz) from where its joints are now:
  // `worst.depth` is how far inside its clearance (the joint's thickness plus SWIM_BANK_MARGIN) it would be, at
  // ground point (worst.x, worst.z); negative while all joints are clear.
  function worstViolation(field, dx, dz) {
    worst.depth = -Infinity;
    for (const { bone, clearance } of shared.floorBones) {
      bone.getWorldPosition(boneWorld);
      const x = boneWorld.x + dx;
      const z = boneWorld.z + dz;
      const depth = clearance + SWIM_BANK_MARGIN - clearanceAt(field, x, z);
      if (depth > worst.depth) {
        worst.depth = depth;
        worst.x = x;
        worst.z = z;
      }
    }
    return worst;
  }

  // Distance from the character's root to the first bank point straight ahead (along its facing) within
  // CLIMB_OUT_REACH, or null.
  function bankAhead(zone) {
    const field = fieldFor(zone);
    if (!field) return null;
    const { x, z } = shared.head.armature.position;
    const dirX = Math.sin(shared.currentFacingAngle);
    const dirZ = Math.cos(shared.currentFacingAngle);
    for (let distance = CLIMB_OUT_STEP; distance <= CLIMB_OUT_REACH; distance += CLIMB_OUT_STEP) {
      if (clearanceAt(field, x + dirX * distance, z + dirZ * distance) <= 0) return distance;
    }
    return null;
  }

  // Whether a swimmer has a bank ahead to climb onto.
  function canClimbOut() {
    return swimming !== null && !!shared.locomotionActions.climbOut && bankAhead(swimming.zone) !== null;
  }

  // Climbs the swimmer out onto the bank ahead: the wall-climb clip plays while the hips travel from where they
  // are up onto the ground just beyond the edge, and the character then stands there. Returns false if it can't.
  function climbOut() {
    if (!swimming || !shared.hipsBone) return false;
    const { zone } = swimming;
    const distance = bankAhead(zone);
    if (distance === null) return false;
    const { x, z } = shared.head.armature.position;
    const facing = shared.currentFacingAngle;
    const landX = x + Math.sin(facing) * (distance + CLIMB_OUT_LAND_DISTANCE);
    const landZ = z + Math.cos(facing) * (distance + CLIMB_OUT_LAND_DISTANCE);
    const groundY = shared.lastGroundHeightAt(landX, landZ, zone.surfaceY + SWIM_BANK_REACH);
    if (groundY === null) return false;
    const fromHips = shared.measureHipsWorld(new THREE.Vector3());
    const toHips = new THREE.Vector3(landX, groundY + shared.idleHipsHeight, landZ);
    if (!shared.startTransition('climbOut', 'climbOut', { fromHips, toHips, next: 'standing', finalFacing: facing })) return false;
    swimming = null;
    if (shared.locomotionActions.swim) shared.locomotionActions.swim.timeScale = 1;
    return true;
  }

  // Runs instead of updateMovement while swimming: moves the character over the water (through `collide`, and
  // never so that a joint would go into a bank; a joint already in one is pushed out), picks the swimming or
  // treading clip (the swimming clip runs faster with the run key) and sinks or lifts the character until its
  // neck bone is just above the surface.
  function updateSwimming(dt, yaw, keys, collide) {
    const { head } = shared;
    const { zone } = swimming;
    const position = head.armature.position;
    const forwardX = Math.sin(yaw), forwardZ = Math.cos(yaw);
    const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
    moveDir.set(0, 0, 0);
    if (keys.forward) { moveDir.x += forwardX; moveDir.z += forwardZ; }
    if (keys.back) { moveDir.x -= forwardX; moveDir.z -= forwardZ; }
    if (keys.right) { moveDir.x -= rightX; moveDir.z -= rightZ; }
    if (keys.left) { moveDir.x += rightX; moveDir.z += rightZ; }

    const moving = moveDir.lengthSq() > 0.0001;
    let dx = 0;
    let dz = 0;
    if (moving) {
      moveDir.normalize();
      dx = moveDir.x * (keys.run ? SWIM_FAST_SPEED : SWIM_SPEED) * dt;
      dz = moveDir.z * (keys.run ? SWIM_FAST_SPEED : SWIM_SPEED) * dt;
      shared.currentFacingAngle = Math.atan2(moveDir.x, moveDir.z);
    }
    const { drift } = swimming;
    if (drift) {
      drift.left -= dt;
      if (drift.left <= 0) {
        swimming.drift = null;
      } else {
        const speed = SWIM_ENTRY_DRIFT_SPEED * (drift.left / SWIM_ENTRY_DRIFT_SECONDS);
        dx += drift.x * speed * dt;
        dz += drift.z * speed * dt;
      }
    }
    if ((dx !== 0 || dz !== 0) && collide) {
      feetProbe.set(position.x, zone.surfaceY, position.z);
      const allowed = collide(feetProbe, dx, dz);
      dx = allowed.dx;
      dz = allowed.dz;
    }

    const field = fieldFor(zone);
    if (field) {
      // A move that would put a joint deeper into a bank than any joint is now is refused, axis by axis.
      const limit = Math.max(0, worstViolation(field, 0, 0).depth) + 1e-3;
      if (dx !== 0 && worstViolation(field, dx, 0).depth > limit) dx = 0;
      if (dz !== 0 && worstViolation(field, dx, dz).depth > limit) dz = 0;
    }
    position.x += dx;
    position.z += dz;
    if (field) {
      const { depth, x, z } = worstViolation(field, 0, 0);
      if (depth > 0) {
        awayFromBank(field, x, z, away);
        const push = Math.min(depth, SWIM_PUSH_SPEED * dt);
        position.x += away.x * push;
        position.z += away.z * push;
      }
    }

    shared.setLocomotionState(moving ? 'swim' : 'swimIdle');
    const swimAction = shared.locomotionActions.swim;
    if (swimAction) swimAction.timeScale = moving && keys.run ? SWIM_FAST_CLIP_RATE : 1;

    if (!neckBone) neckBone = head.armature.getObjectByName('Neck') || head.armature.getObjectByName('Head');
    if (neckBone) {
      neckBone.getWorldPosition(neckWorld);
      position.y += (zone.surfaceY + SWIM_NECK_ABOVE_WATER - neckWorld.y) * Math.min(1, SWIM_FLOAT_RATE * dt);
    }
    shared.applyFacing(dt);
  }

  return { canClimbOut, climbOut, enterWaterIfOver, isBankAt, isSwimming, setWaterZones, startSwimming, stopSwimming, updateSwimming };
}
