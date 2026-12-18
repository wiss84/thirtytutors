import * as THREE from "three";

// Cloth and hair. Every avatar here is rigged with chains of "secondary"
// bones (names starting with J_Sec_) that hang from the body: skirts and
// coats from the hips and thighs, sleeves from the forearms and hands,
// hair from the head. The garment meshes are skinned to those bones, so
// moving the bones moves the cloth. createCloth finds those chains from
// the skeleton alone (no avatar-specific names or numbers) and simulates
// them:
//
//  - Every bone of a chain is a particle that falls with gravity, is
//    pulled gently back toward where the animated body would carry it,
//    keeps its distance to the particle above it, and stays out of the
//    body (capsules around the limbs, torso and head) and out of whatever
//    obstacles the scene hands it (boxes, e.g. a bench). A chain's first
//    bone is attached to the body but may be moved a few centimeters off
//    it to get out of the way.
//  - The garment's surface hangs off the bone lines, so points taken from
//    the vertices each bone carries are what is kept out of the body and
//    obstacles; a point pushed out moves the particles of its bone.
//  - Skirts and sleeves are made of several chains side by side. Chains
//    side by side are tied to their neighbors at each level by distance
//    limits, so cloth pushed aside by a hand or a knee takes its
//    neighbors with it instead of tearing open, and cannot fold through
//    itself.
//  - After solving, every bone is turned to point at the particle below
//    it, which is what moves the garment.
//  - While the whole body is still (standing, sitting, kneeling or lying), each kind of garment comes to rest on
//    its own, so the body's idle sway does not keep it moving: cloth and hair that hang as they do in the
//    standing pose ease back to where the animation puts them and follow it exactly; cloth that is folded or
//    pushed by an obstacle (a skirt over the legs of a seated avatar) is held where it has come to lie, relative
//    to the body part it hangs from. Any movement of the body starts the simulation again.

// Each setting below is tagged [tune] (safe to adjust: change one at a time
// by about 1.5x up or down and look at the result) or [internal] (leave it).

const GRAVITY = 9.8;            // [internal] m/s^2. Higher: cloth falls faster and hangs heavier. Lower: floaty.
const STEP = 1 / 60;            // [internal] seconds; the simulation always advances in steps of this size.
const MAX_STEPS_PER_FRAME = 3;  // [internal] steps run in one frame at most, so a slow frame does not stall the game.
const ITERATIONS = 4;           // [internal] constraint passes per step. Higher: stiffer, more accurate, slower.
const ROOT_SHIFT_MAX = 0.06;    // [tune] meters the top bone of a skirt, sleeve or hair chain may be pushed off the body to clear a bench or a leg. Higher: cloth escapes deeper obstructions but its top edge can lift off the body. Lower: stays attached but may poke through.
const ROOT_SHIFT_RATE = 0.01;   // [tune] meters per step that top-bone offset may change by. Higher: gets out of the way faster but can pop. Lower: smoother but slower to clear.
const FRAME_LAG = 0;          // [tune] 0 to 1. How much cloth and hair trail behind when the character walks or turns. 0: moves exactly with the body (no swing from turning). 0.3 or more: visibly trails behind.
const MAX_SPEED = 0.7;          // [tune] meters/second; the fastest any piece of cloth or hair may move relative to the character. Lower (1.0, 0.7): everything calmer and slower. Higher: livelier but can whip around.
const TELEPORT_DISTANCE = 0.6;  // [internal] meters; if a chain's top bone jumps farther than this in one frame (the character was placed somewhere), the cloth restarts instead of stretching.
const CALM_SPEED = 0.1;         // [tune] meters/second. The body counts as still when the avatar as a whole moves slower than this (walking is about 1.4), no part of the body moves against the avatar faster than this, and the avatar turns slower than CALM_TURN. Lower: slow movement still counts as moving. Higher: slow movement counts as being still.
const CALM_TURN = 0.2;          // [tune] radians/second (0.2 is about 11 degrees per second). See CALM_SPEED.
const CALM_DELAY = 0.4;         // [tune] seconds the avatar must have stood still before cloth and hair settle back into place; until then they keep swinging out. Lower: settles sooner, cutting the swing short. Higher: swings for longer.
const SETTLE_TIME = 0.3;        // [tune] seconds that cloth and hair hanging as in the standing pose take to ease back into place once CALM_DELAY has passed. Lower: snappier. Higher: slower and softer.
const DRAPE_REST_SPEED = 0.03;  // [tune] meters/second. Folded cloth (a skirt over the legs of a seated avatar) counts as having come to lie when nothing of it moves against the body faster than this. Lower: waits for a more complete stillness. Higher: holds it sooner.
const DRAPE_REST_TIME = 0.3;    // [tune] seconds that folded cloth must have been that still before it is held.
const DRAPE_MAX_WAIT = 2.5;     // [tune] seconds after which folded cloth is held anyway, if it keeps shaking. Lower: holds sooner, possibly while it is still falling. Higher: waits longer.
const REST_CLEARANCE = 0.08;    // [internal] meters; cloth whose animated pose lies this close to an obstacle (a bench) counts as pushed by it and is treated like folded cloth.
const HOLLOW_DEPTH = 0.04;      // [internal] meters; an obstacle box that holds the hips this far inside it is not solid (the hips of a person sitting or lying on furniture are above it, never inside it): it is the bounding box of a hollow structure, such as the frame and roof of a gazebo, and cloth ignores it.

// Per kind of garment. These are the main swing and floppiness settings;
// each kind has its own line:
//  drag      0 to 1. Share of a piece's speed lost every step. Higher: swinging dies out quickly (calm). Lower: keeps swinging.
//  stiffness 0 to 1. How strongly a piece is pulled back to where the animation puts it. Higher: stays in shape, less floppy. Lower: looser, hangs more.
//  bend      0 to 1. How strongly a chain keeps itself straight. Higher: stiff and straight. Lower: folds and curls easily.
//  gravity   Multiple of GRAVITY for this kind. 0: weightless.
//  tie       Whether neighboring chains are linked into one sheet (skirts, sleeves). Hair is left unlinked.
const KINDS = {
  skirt: { drag: 0.5, stiffness: 0.03, bend: 0.12, gravity: 1, tie: true },
  sleeve: { drag: 0.1, stiffness: 0.12, bend: 0.2, gravity: 1, tie: true },
  hair: { drag: 0.1, stiffness: 0.08, bend: 0.15, gravity: 1, tie: false },
};
// [internal] The kind of garment a chain is, from the bone it hangs from.
// Chains hanging from any other bone (the chest) are left as they are.
const KIND_BY_PARENT = [
  [/^(Hips|(Left|Right)(UpLeg|Leg))$/, 'skirt'],
  [/^(Left|Right)(ForeArm|Hand)$/, 'sleeve'],
  [/^Head$/, 'hair'],
];

// Gravity acts on a chain only once the direction it hangs in has turned
// away from straight down by more than it was at rest by GRAVITY_FREE
// radians, reaching full strength GRAVITY_RAMP radians beyond that. A
// garment is modelled in the standing pose, so there it keeps its shape;
// when the body folds (sitting) the chains it carries fall.
const GRAVITY_FREE = 0.45;      // [tune] radians (0.45 is about 26 degrees). How far a chain must be turned away from hanging straight down before gravity starts to take over. Lower (0.3): the skirt starts draping sooner when sitting, but also gets floppier while walking. Higher: stays stiff longer.
const GRAVITY_RAMP = 0.5;       // [tune] radians over which gravity builds from none to full once past GRAVITY_FREE. Lower: abrupt switch to draping. Higher: gradual.
// Once gravity has taken over, a chain's pull back toward the animated pose
// fades to this share of its normal strength, so folded cloth drapes
// instead of being held out.
const DRAPE_STIFFNESS = 0.3;    // [tune] 0 to 1. Lower (0.03): folded cloth drapes more fully over the legs. Higher (0.3): holds its animated shape more, so it can stand out from the legs.
const CONTACT_FADE = 0.92;      // [tune] per step, 0 to 1. After cloth is pushed by the body or a bench it keeps counting as "resting on something" (falls and drapes) and this is how slowly that fades. Higher: stays draped longer after contact. Lower: springs back to its shape sooner.
const MAX_BEND = 1.7;           // [tune] radians (1.7 is about 97 degrees). The sharpest fold allowed between one segment of a chain and the next. Lower (1.3): fewer sharp creases, which helps layers of one garment stop crossing each other, but cloth cannot fold tightly over knees. Higher: allows tighter folds.
const NEIGHBOR_REACH = 2.2;     // [internal] a chain is linked to neighbors up to this many times its nearest neighbor's distance away.
const NEIGHBOR_MAX = 0.35;      // [internal] meters; and never linked farther than this.
const TIE_MIN = 0.8;            // [tune] 0 to 1. Linked chains may not come closer than this share of their resting distance. Higher (0.9): less bunching, so layers overlap less. Lower: cloth can gather up.
const TIE_MAX = 2.2;            // [tune] Linked chains may stretch apart to this multiple of their resting distance. Lower: cloth between chains is held together more tightly, but pulls on the rest of the skirt. Higher: free to spread.
const TIE_STRETCH = 0.25;       // [tune] 0 to 1. How firmly over-stretched links are pulled back each pass. Higher: pulls hem and lap cloth together (it can lift the skirt). Lower: lets it spread.
const THICKNESS = 0.012;        // [tune] meters of clearance each cloth particle keeps from a surface. Higher: cloth floats slightly further off legs and the bench. Lower: lies closer, with more risk of poking through.
const REST_SLACK = 0.01;        // [internal] meters; a body capsule is made this much smaller than the gap cloth has to it in the standing pose, so cloth that already touches the body is never pushed.
const SURFACE_MARGIN = 0.02;    // [tune] meters of clearance the visible cloth surface keeps from the bench and body. Lower (0.01): the seated skirt lies closer to the thighs, with more risk of small pokes through. Higher: lifts it off more.
const SURFACE_POINTS = 8;       // [internal] points tracked on the garment's surface per chain bone. Higher: more accurate collision, slower.
const WEIGHT_MIN = 0.5;         // [internal] a vertex follows the chain bone that carries at least this share of it.

// The invisible body shapes cloth is kept out of: [bone, bone it extends to
// (a sphere around the first if null), radius in meters for an avatar whose
// hips are 0.95 m high]. [tune] Raise a radius to keep cloth further from that
// body part (for example the two UpLeg thighs at 0.08: use 0.09 if legs poke
// through a dress); lower it to let cloth lie closer.
const BODY_COLLIDERS = [
  ['Hips', 'Spine', 0.13], ['Spine', 'Spine2', 0.12], ['Spine2', 'Neck', 0.12], ['Head', null, 0.1],
  ['LeftUpLeg', 'LeftLeg', 0.7], ['RightUpLeg', 'RightLeg', 0.7],
  ['LeftLeg', 'LeftFoot', 0.06], ['RightLeg', 'RightFoot', 0.06],
  ['LeftFoot', 'LeftToeBase', 0.07], ['RightFoot', 'RightToeBase', 0.07],
  ['LeftArm', 'LeftForeArm', 0.05], ['RightArm', 'RightForeArm', 0.05],
  ['LeftForeArm', 'LeftHand', 0.04], ['RightForeArm', 'RightHand', 0.04],
  ['LeftHand', 'LeftHandMiddle1', 0.07], ['RightHand', 'RightHandMiddle1', 0.07],
];

/**
 * Boxes (center, half sizes, orientation) that follow the shape of an
 * object made of box-like parts: one per connected part of its meshes, in
 * the object's own space, placed with its current world transform. Suitable
 * as obstacles for createCloth().
 *
 * With `solidBelow`, every box is extended downward to the object's lowest
 * point, so the object counts as solid underneath what it shows (the space
 * below a seat, say) and nothing can slip through a thin surface.
 *
 * @param {THREE.Object3D} object
 * @param {{solidBelow?: boolean}} [options]
 * @returns {{center: THREE.Vector3, half: THREE.Vector3, quaternion: THREE.Quaternion}[]}
 */
export function boxesFromObject(object, { solidBelow = false } = {}) {
  object.updateWorldMatrix(true, true);
  const inverse = new THREE.Matrix4().copy(object.matrixWorld).invert();
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const size = new THREE.Vector3();
  object.matrixWorld.decompose(position, rotation, size);
  const parts = [];
  const v = new THREE.Vector3();
  object.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const to = new THREE.Matrix4().multiplyMatrices(inverse, mesh.matrixWorld);
    const pos = mesh.geometry.attributes.position;
    const index = mesh.geometry.index;
    // Vertices that share a position belong to the same part.
    const parent = [];
    const find = (a) => {
      while (parent[a] !== a) {
        parent[a] = parent[parent[a]];
        a = parent[a];
      }
      return a;
    };
    const byPosition = new Map();
    const slot = [];
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const key = `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`;
      if (!byPosition.has(key)) {
        byPosition.set(key, i);
        parent[i] = i;
      }
      slot[i] = byPosition.get(key);
    }
    const count = index ? index.count : pos.count;
    const corner = (t, k) => slot[index ? index.getX(t + k) : t + k];
    for (let t = 0; t + 2 < count; t += 3) {
      parent[find(corner(t, 0))] = find(corner(t, 1));
      parent[find(corner(t, 1))] = find(corner(t, 2));
    }
    const boxes = new Map();
    for (let t = 0; t + 2 < count; t += 3) {
      const root = find(corner(t, 0));
      if (!boxes.has(root)) boxes.set(root, new THREE.Box3());
      for (let k = 0; k < 3; k++) {
        v.fromBufferAttribute(pos, index ? index.getX(t + k) : t + k).applyMatrix4(to);
        boxes.get(root).expandByPoint(v);
      }
    }
    parts.push(...boxes.values());
  });
  let lowest = Infinity;
  for (const box of parts) lowest = Math.min(lowest, box.min.y);
  return parts.map((box) => {
    if (solidBelow) box.min.y = lowest;
    const center = box.getCenter(new THREE.Vector3()).multiply(size).applyQuaternion(rotation).add(position);
    const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5).multiply(size);
    return { center, half, quaternion: rotation.clone() };
  });
}

/**
 * Finds the cloth and hair chains of the avatar in `armature`, which must
 * be in its standing rest pose, and returns an object to simulate them.
 *
 * @param {THREE.Object3D} armature
 * @param {object} [options]
 * @param {number} [options.scale] Avatar size relative to one whose hips are 0.95 m high.
 * @returns {{chainCount: number, particleCount: number, setObstacles: (boxes: object[]) => void,
 *   update: (dt: number) => void, reset: () => void, calibrate: () => void, bodyCapsules: object[]} | null}
 */
export function createCloth(armature, { scale = 1 } = {}) {
  const hips = armature.getObjectByName('Hips');
  if (!hips) return null;
  armature.updateMatrixWorld(true);
  const direction0 = new THREE.Vector3();

  // --- Chains and particles ------------------------------------------------
  const particles = [];   // parents always before children
  const chains = [];
  const kindOf = (bone) => {
    for (const [pattern, kind] of KIND_BY_PARENT) if (pattern.test(bone.parent.name)) return kind;
    return null;
  };
  const isSecondary = (bone) => bone.isBone && bone.name.startsWith('J_Sec_');
  const worldPosition = (bone) => bone.getWorldPosition(new THREE.Vector3());

  armature.traverse((bone) => {
    if (!isSecondary(bone) || isSecondary(bone.parent)) return;
    const kind = kindOf(bone);
    if (!kind) return;
    const chain = { kind, root: bone, particles: [], settings: KINDS[kind] };
    const visit = (b, parentParticle, depth) => {
      const particle = {
        bone: b, parent: parentParticle, depth, chain, children: [],
        restQuaternion: b.quaternion.clone(), restPosition: b.position.clone(),
        position: worldPosition(b), previous: worldPosition(b), target: new THREE.Vector3(),
        length: 0, radii: null, ties: [],
        followQuaternion: new THREE.Quaternion(), followDirection: new THREE.Vector3(),
        bodyQuaternion: new THREE.Quaternion(), pose: new THREE.Quaternion(),
        restAngle: 0, gravityFactor: 0, stepStart: new THREE.Vector3(), rootShift: new THREE.Vector3(), contact: 0, touched: false, settleOffset: new THREE.Vector3(), frozenLocal: new THREE.Vector3(),
      };
      if (parentParticle) {
        particle.length = particle.position.distanceTo(parentParticle.position);
        parentParticle.children.push(particle);
      }
      particles.push(particle);
      chain.particles.push(particle);
      for (const child of b.children) if (isSecondary(child)) visit(child, particle, depth + 1);
    };
    visit(bone, null, 0);
    chains.push(chain);
  });
  if (chains.length === 0) return null;

  // Each bone's direction toward its first child, in the bone's own space.
  // A bone whose first child sits on top of it has no direction: it simply
  // takes its parent's orientation.
  for (const p of particles) {
    p.hasAxis = p.children.length > 0 && p.children[0].length > 1e-4;
    p.restLocalDirection = p.hasAxis ? p.children[0].bone.position.clone().normalize() : new THREE.Vector3();
  }

  // How far each bone hangs from straight down at rest.
  for (const p of particles) {
    if (!p.parent || p.length < 1e-4) continue;
    direction0.copy(p.position).sub(p.parent.position).normalize();
    p.restAngle = Math.acos(THREE.MathUtils.clamp(-direction0.y, -1, 1));
  }

  // --- Ties between neighboring chains --------------------------------------
  const tieable = particles.filter((p) => p.depth > 0 && p.chain.settings.tie);
  for (const p of tieable) {
    const candidates = tieable
      .filter((q) => q.chain !== p.chain && q.chain.kind === p.chain.kind && q.depth === p.depth)
      .map((q) => ({ q, d: p.position.distanceTo(q.position) }))
      .sort((a, b) => a.d - b.d);
    if (candidates.length === 0) continue;
    const limit = Math.min(NEIGHBOR_MAX, candidates[0].d * NEIGHBOR_REACH);
    for (const { q, d } of candidates.slice(0, 3)) {
      if (d > limit) break;
      if (p.ties.some((t) => t.other === q) || q.ties.some((t) => t.other === p)) continue;
      p.ties.push({ other: q, rest: d });
    }
  }

  // --- Body capsules --------------------------------------------------------
  const capsules = [];
  for (const [first, second, radius] of BODY_COLLIDERS) {
    const a = armature.getObjectByName(first);
    if (!a) continue;
    capsules.push({
      name: first, a, b: (second && armature.getObjectByName(second)) || a, radius: radius * scale,
      ax: new THREE.Vector3(), bx: new THREE.Vector3(),
    });
  }
  const refreshCapsules = () => {
    for (const c of capsules) {
      c.a.getWorldPosition(c.ax);
      c.b.getWorldPosition(c.bx);
    }
  };
  const nearestOnAxis = (c, point, out) => {
    const ex = c.bx.x - c.ax.x, ey = c.bx.y - c.ax.y, ez = c.bx.z - c.ax.z;
    const lengthSquared = ex * ex + ey * ey + ez * ez;
    let t = lengthSquared > 1e-12 ? ((point.x - c.ax.x) * ex + (point.y - c.ax.y) * ey + (point.z - c.ax.z) * ez) / lengthSquared : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return out.set(c.ax.x + ex * t, c.ax.y + ey * t, c.ax.z + ez * t);
  };

  const nearest = new THREE.Vector3();

  // --- Surface points -----------------------------------------------------------
  // The garment is skinned to the chain bones, so its surface hangs a few
  // centimeters off the bone line. Points taken from the vertices each bone
  // carries stand for that surface: they are kept out of obstacles and
  // body capsules, and a point pushed out moves the two particles of its
  // bone.
  const particleOfBone = new Map(particles.map((p) => [p.bone, p]));
  const gathered = new Map(particles.map((p) => [p, []]));
  const vertex = new THREE.Vector3();
  armature.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    const { bones, boneInverses } = mesh.skeleton;
    for (let i = 0; i < position.count; i++) {
      const weights = [skinWeight.getX(i), skinWeight.getY(i), skinWeight.getZ(i), skinWeight.getW(i)];
      const slots = [skinIndex.getX(i), skinIndex.getY(i), skinIndex.getZ(i), skinIndex.getW(i)];
      let strongest = 0;
      for (let k = 1; k < 4; k++) if (weights[k] > weights[strongest]) strongest = k;
      if (weights[strongest] < WEIGHT_MIN) continue;
      const owner = particleOfBone.get(bones[slots[strongest]]);
      if (!owner) continue;
      vertex.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix).applyMatrix4(boneInverses[slots[strongest]]);
      gathered.get(owner).push(vertex.x, vertex.y, vertex.z);
    }
  });
  const surfacePoints = [];
  for (const [owner, flat] of gathered) {
    const total = flat.length / 3;
    if (total === 0) continue;
    // Greedy farthest-point choice, so the points cover the piece's extent.
    const chosen = [0];
    const nearestChosen = new Float32Array(total).fill(Infinity);
    while (chosen.length < Math.min(SURFACE_POINTS, total)) {
      const last = chosen[chosen.length - 1];
      let best = -1;
      let bestDistance = -1;
      for (let i = 0; i < total; i++) {
        const dx = flat[3 * i] - flat[3 * last], dy = flat[3 * i + 1] - flat[3 * last + 1], dz = flat[3 * i + 2] - flat[3 * last + 2];
        nearestChosen[i] = Math.min(nearestChosen[i], dx * dx + dy * dy + dz * dz);
        if (nearestChosen[i] > bestDistance) {
          bestDistance = nearestChosen[i];
          best = i;
        }
      }
      if (bestDistance < 1e-8) break;
      chosen.push(best);
    }
    const child = owner.children[0];
    for (const i of chosen) {
      const offset = new THREE.Vector3(flat[3 * i], flat[3 * i + 1], flat[3 * i + 2]);
      // How far along its bone the point is: 0 at the bone's joint, 1 at the next.
      const along = owner.hasAxis ? THREE.MathUtils.clamp(offset.dot(owner.restLocalDirection) / child.length, 0, 1) : 0;
      surfacePoints.push({
        owner, offset, along, position: null, previous: null, radii: null,
      });
    }
  }

  for (const sp of surfacePoints) {
    sp.previous = new THREE.Vector3();
    sp.position = new THREE.Vector3();
  }

  // --- Simulation -------------------------------------------------------------
  let obstacles = [];
  const prepareObstacle = (box) => ({
    center: box.center, half: box.half, inverse: box.quaternion.clone().invert(), quaternion: box.quaternion,
  });
  const local = new THREE.Vector3();
  const before = new THREE.Vector3();
  const gravity = new THREE.Vector3(0, -GRAVITY * STEP * STEP, 0);
  const direction = new THREE.Vector3();
  const parentQuaternion = new THREE.Quaternion();
  const worldRotation = new THREE.Quaternion();
  const restWorldQuaternion = new THREE.Quaternion();
  const restDirectionWorld = new THREE.Vector3();
  const newWorld = new THREE.Quaternion();
  const inverseParent = new THREE.Quaternion();
  const pullTo = new THREE.Vector3();
  const scratchPosition = new THREE.Vector3();
  const scratchScale = new THREE.Vector3();

  // The pose cloth would have if it simply followed the body: every
  // chain bone at its rest rotation, which gives each particle's target
  // and the orientation its surface points are measured against.
  const poseAtRest = () => {
    for (const p of particles) {
      p.bone.quaternion.copy(p.restQuaternion);
      p.bone.position.copy(p.restPosition);
    }
    armature.updateMatrixWorld(true);
    for (const p of particles) {
      p.target.setFromMatrixPosition(p.bone.matrixWorld);
      p.bone.matrixWorld.decompose(scratchPosition, p.followQuaternion, scratchScale);
      if (!p.parent) p.bone.parent.matrixWorld.decompose(scratchPosition, p.bodyQuaternion, scratchScale);
    }
    for (const p of particles) {
      if (p.hasAxis) p.followDirection.copy(p.children[0].target).sub(p.target).normalize();
      if (!p.parent || p.length < 1e-4) continue;
      direction.copy(p.target).sub(p.parent.target).normalize();
      const angle = Math.acos(THREE.MathUtils.clamp(-direction.y, -1, 1));
      p.gravityFactor = THREE.MathUtils.clamp((angle - p.restAngle - GRAVITY_FREE) / GRAVITY_RAMP, 0, 1);
    }
  };

  // A capsule is never made bigger, for a particle or surface point, than
  // the gap it has to it in the pose the avatar has now, so cloth is never
  // pushed by the body it already rests against (an arm hanging over a
  // skirt, say). Called with the avatar in its everyday standing pose.
  const calibrate = () => {
    poseAtRest();
    refreshCapsules();
    for (const p of particles) {
      p.radii = new Float32Array(capsules.length);
      capsules.forEach((c, i) => {
        nearestOnAxis(c, p.target, nearest);
        p.radii[i] = Math.max(0, Math.min(c.radius + THICKNESS, p.target.distanceTo(nearest) - REST_SLACK));
      });
    }
    for (const sp of surfacePoints) {
      sp.position.copy(sp.offset).applyQuaternion(sp.owner.followQuaternion).add(sp.owner.target);
      sp.previous.copy(sp.position);
      sp.radii = new Float32Array(capsules.length);
      capsules.forEach((c, i) => {
        nearestOnAxis(c, sp.position, nearest);
        sp.radii[i] = Math.max(0, Math.min(c.radius + SURFACE_MARGIN, sp.position.distanceTo(nearest) - REST_SLACK));
      });
    }
  };
  calibrate();

  // Moves `position` out of every body capsule it is inside, using that
  // point's own radius for each capsule; true if it had to move.
  const keepOutOfCapsules = (position, radii) => {
    let pushed = false;
    for (let i = 0; i < capsules.length; i++) {
      const radius = radii[i];
      if (radius <= 0) continue;
      nearestOnAxis(capsules[i], position, nearest);
      const distance = position.distanceTo(nearest);
      if (distance >= radius) continue;
      if (distance > 1e-6) position.sub(nearest).multiplyScalar(radius / distance).add(nearest);
      else position.y += radius;
      pushed = true;
    }
    return pushed;
  };

  // Moves `position` out of every obstacle box, through the face it came in
  // by (the one `previous` was farthest beyond), or through the nearest face
  // if `previous` was inside as well; true if it had to move.
  const keepOutOfBoxes = (position, previous, margin) => {
    let pushed = false;
    for (const o of obstacles) {
      if (o.hollow) continue;
      local.copy(position).sub(o.center).applyQuaternion(o.inverse);
      const hx = o.half.x + margin, hy = o.half.y + margin, hz = o.half.z + margin;
      if (Math.abs(local.x) >= hx || Math.abs(local.y) >= hy || Math.abs(local.z) >= hz) continue;
      before.copy(previous).sub(o.center).applyQuaternion(o.inverse);
      const ox = Math.abs(before.x) - hx, oy = Math.abs(before.y) - hy, oz = Math.abs(before.z) - hz;
      let axis;
      if (ox >= 0 || oy >= 0 || oz >= 0) axis = ox >= oy && ox >= oz ? 0 : oy >= oz ? 1 : 2;
      else {
        const dx = hx - Math.abs(local.x), dy = hy - Math.abs(local.y), dz = hz - Math.abs(local.z);
        axis = dx <= dy && dx <= dz ? 0 : dy <= dz ? 1 : 2;
      }
      if (axis === 0) local.x = (before.x || local.x || 1) < 0 ? -hx : hx;
      else if (axis === 1) local.y = (before.y || local.y || 1) < 0 ? -hy : hy;
      else local.z = (before.z || local.z || 1) < 0 ? -hz : hz;
      position.copy(local).applyQuaternion(o.quaternion).add(o.center);
      pushed = true;
    }
    return pushed;
  };

  const swing = new THREE.Quaternion();
  const shift = new THREE.Vector3();

  // The world orientation every chain bone has for the current particle
  // positions: its parent's orientation and its own rest rotation, turned
  // the shortest way to point at the particle below it. This is the pose
  // writeBones gives the bones.
  const computeOrientations = () => {
    for (const p of particles) {
      restWorldQuaternion.copy(p.parent ? p.parent.pose : p.bodyQuaternion).multiply(p.restQuaternion);
      p.pose.copy(restWorldQuaternion);
      if (!p.hasAxis) continue;
      direction.copy(p.children[0].position).sub(p.position);
      const norm = direction.length();
      if (norm < 1e-9) continue;
      restDirectionWorld.copy(p.restLocalDirection).applyQuaternion(restWorldQuaternion);
      swing.setFromUnitVectors(restDirectionWorld, direction.multiplyScalar(1 / norm));
      p.pose.premultiply(swing);
    }
  };

  // Keeps the garment's surface points out of body capsules (`capsulePhase`)
  // or out of obstacle boxes, moving the two particles of each point's bone
  // by the shift needed, split by how close the point is to each.
  const solveSurface = (capsulePhase) => {
    computeOrientations();
    for (const sp of surfacePoints) {
      const owner = sp.owner;
      const child = owner.children[0];
      sp.position.copy(sp.offset).applyQuaternion(owner.pose).add(owner.position);
      shift.copy(sp.position);
      if (capsulePhase) keepOutOfCapsules(sp.position, sp.radii);
      else keepOutOfBoxes(sp.position, sp.previous, SURFACE_MARGIN);
      shift.subVectors(sp.position, shift);
      if (shift.lengthSq() < 1e-12) continue;
      owner.touched = true;
      if (child) child.touched = true;
      const headWeight = 1 - sp.along;
      const tailWeight = owner.hasAxis ? sp.along : 0;
      const sum = headWeight * headWeight + tailWeight * tailWeight;
      if (sum < 0.02) continue;
      if (headWeight > 0) owner.position.addScaledVector(shift, headWeight / sum);
      if (tailWeight > 0) child.position.addScaledVector(shift, tailWeight / sum);
    }
  };

  const step = () => {
    // Integrate: velocity, gravity, and a pull toward the animated pose.
    for (const p of particles) {
      if (!p.parent) {
        p.previous.copy(p.position);
        p.position.copy(p.target).add(p.rootShift);
        continue;
      }
      p.stepStart.copy(p.position);
      const s = p.chain.settings;
      const vx = (p.position.x - p.previous.x) * (1 - s.drag);
      const vy = (p.position.y - p.previous.y) * (1 - s.drag);
      const vz = (p.position.z - p.previous.z) * (1 - s.drag);
      p.previous.copy(p.position);
      const folded = Math.max(p.gravityFactor, p.contact);
      const fall = s.gravity * folded;
      const pull = s.stiffness * (1 - (1 - DRAPE_STIFFNESS) * folded);
      direction.set(
        vx + gravity.x * fall + (p.target.x - p.position.x) * pull,
        vy + gravity.y * fall + (p.target.y - p.position.y) * pull,
        vz + gravity.z * fall + (p.target.z - p.position.z) * pull,
      );
      const moved = direction.length();
      if (moved > MAX_SPEED * STEP) direction.multiplyScalar((MAX_SPEED * STEP) / moved);
      p.position.add(direction);
    }
    for (let iteration = 0; iteration < ITERATIONS; iteration++) {
      // Distance to the particle above, plus a pull toward the straight
      // continuation of the bone above it.
      for (const p of particles) {
        if (!p.parent) continue;
        const up = p.parent;
        if (up.parent && up.length > 1e-4) {
          direction.copy(up.position).sub(up.parent.position);
          const norm = direction.length();
          if (norm > 1e-9) {
            pullTo.copy(up.position).addScaledVector(direction, p.length / norm);
            p.position.lerp(pullTo, p.chain.settings.bend * (1 - Math.max(p.gravityFactor, p.contact)));
          }
        }
        direction.copy(p.position).sub(up.position);
        const norm = direction.length();
        if (norm > 1e-9) p.position.copy(up.position).addScaledVector(direction, p.length / norm);
        // No sharper a fold than MAX_BEND at the particle above.
        if (up.parent && up.length > 1e-4) {
          pullTo.copy(up.position).sub(up.parent.position).normalize();
          direction.copy(p.position).sub(up.position).normalize();
          const cosine = pullTo.dot(direction);
          if (cosine < Math.cos(MAX_BEND)) {
            direction.addScaledVector(pullTo, -cosine).normalize();
            direction.multiplyScalar(Math.sin(MAX_BEND)).addScaledVector(pullTo, Math.cos(MAX_BEND));
            p.position.copy(up.position).addScaledVector(direction, p.length);
          }
        }
      }
      // Distance limits to the neighbors beside it.
      for (const p of particles) {
        for (const tie of p.ties) {
          const q = tie.other;
          direction.copy(q.position).sub(p.position);
          const distance = direction.length();
          if (distance < 1e-9) continue;
          const wanted = THREE.MathUtils.clamp(distance, tie.rest * TIE_MIN, tie.rest * TIE_MAX);
          if (wanted === distance) continue;
          const strength = distance > wanted ? TIE_STRETCH : 1;
          direction.multiplyScalar(((distance - wanted) / distance) * 0.5 * strength);
          p.position.add(direction);
          q.position.sub(direction);
        }
      }
      // Body first, then obstacles, so cloth squeezed between the two ends
      // up outside the obstacle.
      for (const p of particles) if (keepOutOfCapsules(p.position, p.radii)) p.touched = true;
      solveSurface(true);
      for (const p of particles) if (keepOutOfBoxes(p.position, p.previous, THICKNESS)) p.touched = true;
      solveSurface(false);
      for (const p of particles) {
        if (p.parent) continue;
        direction.copy(p.position).sub(p.target);
        const distance = direction.length();
        if (distance > ROOT_SHIFT_MAX) p.position.copy(p.target).addScaledVector(direction, ROOT_SHIFT_MAX / distance);
      }
    }
    // A chain's first bone drifts to where it was pushed, and back, at a
    // limited rate.
    for (const p of particles) {
      if (p.parent) continue;
      direction.copy(p.position).sub(p.target).sub(p.rootShift);
      const change = direction.length();
      if (change > ROOT_SHIFT_RATE) direction.multiplyScalar(ROOT_SHIFT_RATE / change);
      p.rootShift.add(direction);
      p.position.copy(p.target).add(p.rootShift);
    }
    // However hard a thigh or a hand shoves a particle, it moves at most
    // MAX_SPEED relative to the avatar, so cloth is carried aside smoothly
    // instead of being flung.
    for (const p of particles) {
      if (!p.parent) continue;
      direction.copy(p.position).sub(p.stepStart);
      const moved = direction.length();
      if (moved > MAX_SPEED * STEP) p.position.copy(p.stepStart).addScaledVector(direction, (MAX_SPEED * STEP) / moved);
    }
    for (const p of particles) {
      p.contact = p.touched ? 1 : p.contact * CONTACT_FADE;
      p.touched = false;
    }
    for (const sp of surfacePoints) sp.previous.copy(sp.position);
  };

  // Turns every chain bone to point at the particle below it.
  const writeBones = () => {
    for (const p of particles) {
      const bone = p.bone;
      bone.quaternion.copy(p.restQuaternion);
      if (!p.parent) bone.parent.worldToLocal(bone.position.copy(p.position));
      bone.updateWorldMatrix(false, false);
      if (!p.hasAxis) continue;
      bone.parent.matrixWorld.decompose(scratchPosition, parentQuaternion, scratchScale);
      restWorldQuaternion.copy(parentQuaternion).multiply(p.restQuaternion);
      const child = p.children[0];
      direction.copy(child.position).sub(p.position);
      if (direction.lengthSq() < 1e-12) continue;
      direction.normalize();
      restDirectionWorld.copy(p.restLocalDirection).applyQuaternion(restWorldQuaternion);
      worldRotation.setFromUnitVectors(restDirectionWorld, direction);
      newWorld.copy(worldRotation).multiply(restWorldQuaternion);
      inverseParent.copy(parentQuaternion).invert();
      bone.quaternion.copy(inverseParent).multiply(newWorld);
      bone.updateWorldMatrix(false, false);
    }
  };

  // The avatar's own movement (walking, turning, being placed) is applied
  // to the whole cloth, less FRAME_LAG: only the motion of the body parts
  // against each other, and a little of the avatar's own, swings it.
  const frame = new THREE.Matrix4();
  const frameDelta = new THREE.Matrix4();
  const lastFrameInverse = new THREE.Matrix4();
  let haveFrame = false;
  const armaturePosition = new THREE.Vector3();
  const lastArmaturePosition = new THREE.Vector3();
  const armatureRotation = new THREE.Quaternion();
  const lastArmatureRotation = new THREE.Quaternion();
  // How far the avatar as a whole moved and turned during the last frame.
  const motion = { distance: 0, angle: 0 };
  const followAvatar = () => {
    armature.updateWorldMatrix(true, false);
    frame.copy(armature.matrixWorld);
    frame.decompose(armaturePosition, armatureRotation, scratchScale);
    motion.distance = haveFrame ? armaturePosition.distanceTo(lastArmaturePosition) : 0;
    motion.angle = haveFrame ? armatureRotation.angleTo(lastArmatureRotation) : 0;
    lastArmaturePosition.copy(armaturePosition);
    lastArmatureRotation.copy(armatureRotation);
    if (haveFrame) {
      frameDelta.multiplyMatrices(frame, lastFrameInverse);
      for (const p of particles) {
        for (const point of [p.position, p.previous]) {
          scratchPosition.copy(point).applyMatrix4(frameDelta);
          point.lerp(scratchPosition, 1 - FRAME_LAG);
        }
      }
    }
    lastFrameInverse.copy(frame).invert();
    haveFrame = true;
  };

  // --- Resting ----------------------------------------------------------------
  // While the whole body is still, each kind of garment (skirt, sleeve, hair) comes to rest on its own, so that
  // the idle sway of the body does not keep it moving. A kind is in one of these modes:
  //  sim     simulated as usual.
  //  rest    it hangs as it does in the standing pose (no chain folded, none close to an obstacle): its distance
  //          from where the animation puts it fades to nothing, and from then on it follows the body exactly.
  //  drape   it is folded or pushed by an obstacle (a skirt over the legs of a seated avatar): it is simulated
  //          until nothing of it moves against the body any more.
  //  frozen  it is held where it came to lie, relative to the bone its chains hang from.
  // Kinds never touch each other (neighbors are only tied within a kind), so one can rest while another moves.
  const restStates = [...new Set(chains.map((chain) => chain.kind))].map((kind) => {
    const ofKind = chains.filter((chain) => chain.kind === kind);
    return {
      chains: ofKind, particles: ofKind.flatMap((chain) => chain.particles), mode: 'sim', time: 0, quiet: 0, measured: false,
    };
  });

  const bodyPoints = capsules.flatMap((c) => [c.ax, c.bx]);
  const lastBodyPoints = bodyPoints.map(() => new THREE.Vector3());
  const armatureInverse = new THREE.Matrix4();
  const bodyPoint = new THREE.Vector3();
  let haveBody = false;
  // The fastest speed, in meters/second, at which any part of the body moves against the avatar as a whole;
  // called once per frame, after the capsules have been refreshed.
  const fastestBodyPart = (dt) => {
    armatureInverse.copy(armature.matrixWorld).invert();
    let fastest = 0;
    bodyPoints.forEach((point, i) => {
      bodyPoint.copy(point).applyMatrix4(armatureInverse);
      if (haveBody) fastest = Math.max(fastest, bodyPoint.distanceTo(lastBodyPoints[i]) / dt);
      lastBodyPoints[i].copy(bodyPoint);
    });
    haveBody = true;
    return fastest;
  };

  const hipsWorld = new THREE.Vector3();
  // Marks the obstacle boxes that hold the hips well inside them as hollow; they are ignored (see HOLLOW_DEPTH).
  const refreshHollowBoxes = () => {
    hips.getWorldPosition(hipsWorld);
    for (const o of obstacles) {
      local.copy(hipsWorld).sub(o.center).applyQuaternion(o.inverse);
      o.hollow = Math.abs(local.x) < o.half.x - HOLLOW_DEPTH
        && Math.abs(local.y) < o.half.y - HOLLOW_DEPTH
        && Math.abs(local.z) < o.half.z - HOLLOW_DEPTH;
    }
  };

  const blocked = (point) => obstacles.some((o) => {
    if (o.hollow) return false;
    local.copy(point).sub(o.center).applyQuaternion(o.inverse);
    return Math.abs(local.x) < o.half.x + REST_CLEARANCE
      && Math.abs(local.y) < o.half.y + REST_CLEARANCE
      && Math.abs(local.z) < o.half.z + REST_CLEARANCE;
  });

  const holdPoint = new THREE.Vector3();
  const holdInverse = new THREE.Matrix4();
  // Moves `state` on to its next mode for this frame, given whether the body has been still long enough.
  // True when its particles are to be held (applyRest) instead of simulated.
  const decideRest = (state, calm, dt) => {
    if (!calm) {
      state.mode = 'sim';
      return false;
    }
    if (state.mode === 'sim') {
      state.time = 0;
      state.quiet = 0;
      state.measured = false;
      if (state.particles.every((p) => p.gravityFactor === 0 && !blocked(p.target))) {
        state.mode = 'rest';
        for (const p of state.particles) p.settleOffset.copy(p.position).sub(p.target);
      } else {
        state.mode = 'drape';
      }
    }
    state.time += dt;
    if (state.mode === 'rest') return true;
    if (state.mode === 'drape') {
      const hadLast = state.measured;
      let fastest = 0;
      for (const chain of state.chains) {
        holdInverse.copy(chain.root.parent.matrixWorld).invert();
        for (const p of chain.particles) {
          holdPoint.copy(p.position).applyMatrix4(holdInverse);
          if (hadLast) fastest = Math.max(fastest, holdPoint.distanceTo(p.frozenLocal) / dt);
          p.frozenLocal.copy(holdPoint);
        }
      }
      state.measured = true;
      state.quiet = hadLast && fastest <= DRAPE_REST_SPEED ? state.quiet + dt : 0;
      if (state.quiet < DRAPE_REST_TIME && state.time < DRAPE_MAX_WAIT) return false;
      state.mode = 'frozen';
    }
    return true;
  };

  // Puts the particles of a resting kind where its mode says, after the simulation of this frame.
  const applyRest = (state) => {
    if (state.mode === 'rest') {
      const progress = Math.min(1, state.time / SETTLE_TIME);
      const remaining = 1 - progress * progress * (3 - 2 * progress);
      for (const p of state.particles) p.position.copy(p.target).addScaledVector(p.settleOffset, remaining);
    } else {
      for (const chain of state.chains) {
        const matrix = chain.root.parent.matrixWorld;
        for (const p of chain.particles) p.position.copy(p.frozenLocal).applyMatrix4(matrix);
      }
    }
    for (const p of state.particles) {
      if (!p.parent) p.rootShift.copy(p.position).sub(p.target);
      p.previous.copy(p.position);
      p.contact = 0;
      p.touched = false;
    }
  };

  let started = false;
  let leftover = 0;
  let calmTime = 0;
  const reset = () => {
    poseAtRest();
    for (const p of particles) {
      p.position.copy(p.target);
      p.previous.copy(p.target);
      p.rootShift.set(0, 0, 0);
    }
    started = true;
    haveFrame = false;
    calmTime = 0;
    haveBody = false;
    for (const state of restStates) state.mode = 'sim';
    writeBones();
  };

  return {
    chainCount: chains.length,
    particleCount: particles.length,
    bodyCapsules: capsules,
    /** Sets the boxes cloth must stay out of (see boxesFromObject); an empty list removes them. */
    setObstacles(boxes) {
      obstacles = boxes.map(prepareObstacle);
    },
    reset,
    calibrate,
    /**
     * Advances the simulation by `dt` seconds and poses the chain bones; call
     * once per frame after the character's own pose is final.
     */
    update(dt) {
      if (!started) {
        calibrate();
        reset();
      }
      followAvatar();
      refreshCapsules();
      poseAtRest();
      for (const p of particles) {
        if (p.parent) continue;
        if (p.target.distanceTo(p.position) > TELEPORT_DISTANCE + ROOT_SHIFT_MAX) {
          reset();
          refreshCapsules();
          break;
        }
      }
      // The whole body is still when the avatar as a whole neither moves nor turns and no part of the body moves
      // against it. Cloth and hair rest only after it has been still for a moment, so they swing out first.
      refreshHollowBoxes();
      const bodyFastest = dt > 0 ? fastestBodyPart(dt) : 0;
      const still = dt > 0 && motion.distance <= CALM_SPEED * dt && motion.angle <= CALM_TURN * dt
        && bodyFastest <= CALM_SPEED;
      calmTime = still ? calmTime + dt : 0;
      const holding = restStates.filter((state) => decideRest(state, calmTime >= CALM_DELAY, dt));
      leftover = Math.min(leftover + dt, STEP * MAX_STEPS_PER_FRAME);
      let steps = 0;
      if (holding.length < restStates.length) {
        while (leftover >= STEP) {
          step();
          leftover -= STEP;
          steps++;
        }
      } else {
        leftover = 0;
      }
      if (steps === 0) {
        // Nothing to advance: still follow the roots.
        for (const p of particles) if (!p.parent) p.position.copy(p.target).add(p.rootShift);
      }
      for (const state of holding) applyRest(state);
      writeBones();
    },
  };
}
