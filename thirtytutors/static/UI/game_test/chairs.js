import { findRoute } from "./route.js";
import { findStepAway } from "./step_away.js";
import { seatCentre, seatHips, standSpot, backTopPoint, setSeatOffset, sitRecord } from "./furniture_seats.js";

// Sitting down on a chair or a sofa cushion and getting up again.
//   - A seat with a free spot in front of it: the character walks there and sits down.
//   - A chair that stands too close to a table (a seated character would sit in it): the character
//     walks behind the chair, holds its backrest and pulls it back while stepping back, to where a
//     person sits comfortably, then walks to its side and sits down from there. When there is no
//     free side the chair is pulled further out, the character sits down from the front, and chair
//     and character slide forward to the seated place.
//   - Getting up: the character stands beside the seat or in front of it (the chair slides back with
//     the character on it first when neither is free), walks to where the chair was pulled from and
//     pushes it home; when there is no way there, the chair slides home by itself once the character
//     is out of its way.

const OFFSET_STEP = 0.05;     // meters; steps of the search for how far a chair is pulled back
const MAX_OFFSET = 1.2;       // meters a chair may be pulled back from home
const TORSO_AHEAD = 0.3;      // meters in front of a seated character's hips that must be free
const TORSO_RADIUS = 0.12;
const STAND_RADIUS = 0.15;    // meters; a character standing at the edge of a table is this wide
const SIDE_GAP = 0.45;        // meters between the seat's edge and a character beside it
const SWEEP_MARGIN = 0.04;    // meters behind a chair's back that must be free as it slides back
const BEHIND = 0.55;          // meters behind the backrest's top where the character holds it
const SLIDE_SECONDS = 0.7;    // time a chair (and the character on it) takes to slide
const REACH = 3;              // meters from the seat within which it can be used
const FLOOR_TOLERANCE = 0.6;  // meters of height difference between the character's feet and the seat's floor
const RETURN_CLEARANCE = 1.1; // meters the character must be from a chair before it slides home by itself
const ARRIVAL = 0.3;          // meters from a leg's end that count as arrived
const SIDE_PULL_GAPS = [0.3, 0.4]; // meters between a chair's edge and a character pulling it from the side
const CHAIR_MARGIN = 0.05;    // meters around a chair's footprint that a walking character keeps out of
const WALK_OUT_MAX = 2;       // meters the character walks at most to get out of a seat's colliders after standing up

// The states in which the chair sequence is in charge of the character, so the movement keys do nothing: walking to the
// seat, pulling the chair back, sitting down, being seated (a movement key is read as "get up"), standing up and pushing
// the chair home. The colliders of the seat are switched off during all of these, so a character who walked on could end
// up inside the chair or sofa before they are switched on again. Only 'returning' (the chair waits until the character has
// walked away from it) leaves the keys free. 'leaving' is the short walk out of the seat's colliders after standing up (see
// walkOut): the keys stay off until the colliders are back on.
const KEYS_HELD = ['toSit', 'toPull', 'pulling', 'sitting', 'scoot', 'seated', 'slideBack', 'standing', 'toPush', 'pushing', 'leaving'];

// Console reports of the sequences, switched on with `window.__chairDebug = true`.
const debug = (...args) => {
  if (window.__chairDebug) console.log('[chairs]', ...args);
};

/**
 * @param {object} options
 * @param {object} options.character The character (character.js)
 * @param {() => {x: number, z: number}} options.getPosition Where the character stands
 * @param {() => object[]} options.getColliders The room's colliders
 * @param {(x: number, z: number, ignore?: string | string[] | null, radius?: number, feetY?: number) => boolean} options.isFree Whether the character (of `radius`, by default the usual one, standing at `feetY`, by default where it is) can stand on a spot, not counting the colliders named in `ignore`
 * @param {(x: number, z: number, radius: number, ignore?: string | string[] | null, feetY?: number) => boolean} options.isOpen Whether a circle is clear of colliders, not counting the ones named in `ignore`
 * @param {(x: number, z: number, radius?: number, feetY?: number) => string[]} options.blockersAt Names of the colliders that each block a circle on their own (for the debug report)
 */
export function createChairs({ character, getPosition, getColliders, isFree, isOpen, blockersAt }) {
  let state = 'idle';
  let seat = null;
  let plan = null;
  let slide = null;
  let loggedState = 'idle';
  let frozen = []; // names of the colliders switched off while a seat is in use
  let leaveFront = { x: 0, z: 1 }; // the front of the seat that was left last
  let walkOutTried = false; // whether the walk out of the seat's colliders was tried for this use
  let refusedAt = -Infinity; // when a chair last could not be left (ms)
  // Height of the floor the character stood on when sitting down. Free spots are judged from it, as
  // the character's own height changes while seated.
  let floorY = 0;
  let follow = null; // the chair follows the walking character: {from, direction, start, sign, limit}

  const backOf = (s) => ({ x: -s.front.x, z: -s.front.z });
  const sideOf = (s) => ({ x: -s.front.z, z: s.front.x });
  const faceAngle = () => Math.atan2(seat.front.x, seat.front.z);
  const here = () => {
    const { x, z } = getPosition();
    return { x, z };
  };
  // Colliders not counted when walking to or standing at a seat: a seat that names them (a bed side),
  // else the chair itself or, for a sofa cushion, the rest of its furniture except the other cushions.
  const ignoreCache = new Map();
  const ignoring = (s) => {
    if (s.ignoreNames) return s.ignoreNames;
    if (s.movable) return s.name;
    if (!ignoreCache.has(s.name)) {
      const item = s.name.split('__')[0];
      ignoreCache.set(s.name, getColliders()
        .filter((c) => c.name === s.name || (c.name.startsWith(`${item}__`) && !/__(seat|back)_cushion/.test(c.name)))
        .map((c) => c.name));
    }
    return ignoreCache.get(s.name);
  };
  // Whether a spot lies inside the footprint of the chair when it is `pull` meters back from home.
  const inChair = (s, pull, x, z) => {
    const centre = seatCentre(s, pull);
    const along = (x - centre.x) * s.front.x + (z - centre.z) * s.front.z;
    const across = -(x - centre.x) * s.front.z + (z - centre.z) * s.front.x;
    return Math.abs(along) < s.depth / 2 + CHAIR_MARGIN && Math.abs(across) < s.width / 2 + CHAIR_MARGIN;
  };
  const walkFree = (s, radius) => (x, z) => isFree(x, z, ignoring(s), radius, floorY) && !((s.movable || s.keepOut) && inChair(s, s.offset, x, z));
  const standFree = (s, spot) => isFree(spot.x, spot.z, ignoring(s), STAND_RADIUS, floorY);

  // Switches off the colliders of the seat (and, for a sofa cushion, of its furniture) while it is used.
  function freezeCollider() {
    thaw();
    walkOutTried = false;
    const names = new Set([].concat(ignoring(seat)));
    for (const collider of getColliders()) {
      if (names.has(collider.name)) collider.disabled = true;
    }
    frozen = [...names];
  }

  function thaw() {
    for (const collider of getColliders()) {
      if (frozen.includes(collider.name)) collider.disabled = false;
    }
    frozen = [];
  }

  // Switches the colliders back on once the character no longer stands inside one of them.
  function tryThaw() {
    const names = frozen;
    thaw();
    const { x, z } = getPosition();
    if (!blockersAt(x, z, undefined, floorY).some((name) => names.includes(name))) return;
    for (const collider of getColliders()) {
      if (names.includes(collider.name)) collider.disabled = true;
    }
    frozen = names;
  }

  // The sit-down spot is judged with a narrower body (STAND_RADIUS) than the colliders use, so after standing up the
  // character can still stand inside a collider of the seat, which then stays off. The character walks the shortest way
  // out by itself, with the movement keys off, so nothing can walk through the seat before its colliders are back on.
  function walkOut() {
    walkOutTried = true;
    const names = frozen;
    const { x, z } = here();
    thaw();
    const spot = findStepAway({
      x,
      z,
      away: leaveFront,
      maxDistance: WALK_OUT_MAX,
      isFree: (px, pz) => isFree(px, pz, names, undefined, floorY),
      isClear: (px, pz) => !blockersAt(px, pz, undefined, floorY).some((name) => names.includes(name)),
    });
    for (const collider of getColliders()) {
      if (names.includes(collider.name)) collider.disabled = true;
    }
    frozen = names;
    if (!spot) return;
    const started = character.stepAway(spot.dx, spot.dz, spot.distance + 0.05, {
      faceAngle: Math.atan2(spot.dx, spot.dz),
      onEnd: () => {
        state = 'idle';
        tryThaw();
      },
    });
    if (started) state = 'leaving';
  }

  // Whether the chair can slide back to `offset` without its back running into anything.
  function sweepFree(s, offset) {
    const back = backOf(s);
    const side = sideOf(s);
    const half = s.width / 2 - 0.1;
    const stops = [];
    for (let t = 0.1; t < offset - 1e-6; t += 0.1) stops.push(t);
    stops.push(offset);
    for (const t of stops) {
      const centre = seatCentre(s, t);
      const edgeX = centre.x + back.x * (s.depth / 2 + SWEEP_MARGIN);
      const edgeZ = centre.z + back.z * (s.depth / 2 + SWEEP_MARGIN);
      for (const lateral of [-1, 0, 1]) {
        if (!isOpen(edgeX + side.x * lateral * half, edgeZ + side.z * lateral * half, SWEEP_MARGIN, s.name, floorY)) return false;
      }
    }
    return true;
  }

  // The smallest offset at which a seated character has free room in front of them (0 for a loose
  // chair); null if the chair cannot be pulled far enough.
  function seatedOffset(s) {
    if (!s.movable) return 0;
    for (let offset = 0; offset <= MAX_OFFSET + 1e-6; offset += OFFSET_STEP) {
      if (offset > 0 && !sweepFree(s, offset)) return null;
      const hips = seatHips(s, offset);
      if (isOpen(hips.x + s.front.x * TORSO_AHEAD, hips.z + s.front.z * TORSO_AHEAD, TORSO_RADIUS, s.name, floorY)) return offset;
    }
    return null;
  }

  // The smallest offset, from `from` up, at which the character can stand in front of the seat; null if none.
  function frontOffset(s, from) {
    if (!s.movable) return standFree(s, standSpot(s, 0)) ? 0 : null;
    for (let offset = from; offset <= MAX_OFFSET + 1e-6; offset += OFFSET_STEP) {
      if (offset > from + 1e-6 && !sweepFree(s, offset)) return null;
      if (standFree(s, standSpot(s, offset))) return offset;
    }
    return null;
  }

  // The spot beside the seat, at the hips' line, on `sign` (+1 or -1) side.
  function sideSpot(s, offset, sign) {
    const hips = seatHips(s, offset);
    const side = sideOf(s);
    const reach = s.width / 2 + SIDE_GAP;
    return { x: hips.x + side.x * sign * reach, z: hips.z + side.z * sign * reach };
  }

  // The free side of the seat nearest to `near`, as {sign, spot}; null if neither side is free.
  function freeSide(s, offset, near, preferred = 0) {
    let best = null;
    for (const sign of [1, -1]) {
      const spot = sideSpot(s, offset, sign);
      if (!isFree(spot.x, spot.z, ignoring(s), undefined, floorY)) continue;
      const cost = Math.hypot(spot.x - near.x, spot.z - near.z) - (sign === preferred ? 0.5 : 0);
      if (!best || cost < best.cost) best = { sign, spot, cost };
    }
    return best;
  }

  function chooseSit(s, from) {
    const sit = seatedOffset(s);
    if (sit === null) return null;
    if (s.sideFirst && sit === 0) {
      const beside = freeSide(s, sit, from);
      if (beside) return { mode: 'side', pull: 0, sit: 0, sign: beside.sign };
    }
    if (sit === 0 && standFree(s, standSpot(s, 0))) return { mode: 'direct', pull: 0, sit: 0 };
    const side = freeSide(s, sit, from);
    if (side && (s.movable || sit === 0)) return { mode: 'side', pull: sit, sit, sign: side.sign };
    const first = frontOffset(s, sit);
    if (first === null) return null;
    if (first === 0) return { mode: 'direct', pull: 0, sit };
    const back = backOf(s);
    for (let pull = first; pull <= MAX_OFFSET + 1e-6; pull += OFFSET_STEP) {
      if (pull > first + 1e-6 && !sweepFree(s, pull)) return null;
      const stand = standSpot(s, pull);
      if (!standFree(s, stand)) continue;
      const stance = pullStance(s, pull, from);
      if (!stance) continue;
      const end = { x: stance.spot.x + back.x * pull, z: stance.spot.z + back.z * pull };
      if (routeBetween(s, pull, end, stand)) return { mode: 'front', pull, sit };
    }
    return null;
  }

  // How a seated character gets up: {slideTo (the chair's offset to stand up at), spot (where to stand)};
  // null if a chair cannot be left. A movable chair slides back, with the character on it, until the
  // character can stand beside it (or in front of it, if from there the way to push it home is open).
  function planLeave() {
    debug(`leave: the character's feet are at ${character.feetY.toFixed(2)} m, the floor at ${floorY.toFixed(2)} m`);
    const offset = seat.offset;
    const near = here();
    const preferred = plan ? plan.sign : 0;
    const pulls = [];
    for (let pull = offset; seat.movable ? pull <= MAX_OFFSET + 1e-6 : pull === offset; pull += OFFSET_STEP) {
      if (pull > offset + 1e-6 && !sweepFree(seat, pull)) break;
      pulls.push(pull);
    }
    for (const strict of [true, false]) {
      for (const pull of pulls) {
        const front = standSpot(seat, pull);
        const side = freeSide(seat, pull, near, preferred);
        const frontOk = standFree(seat, front) && (!strict || !seat.movable || canPushHome(seat, pull, front));
        const spots = seat.movable ? [side && side.spot, frontOk && front]
          : seat.sideFirst ? [side && side.spot, front] : [front, side && side.spot];
        const spot = spots.find((candidate) => candidate && (seat.movable || standFree(seat, candidate)));
        if (strict) debug(`leave: chair ${pull.toFixed(2)} m back: side ${side ? 'free' : 'blocked'}, front ${frontOk ? 'free' : 'blocked'}`);
        if (spot) return { slideTo: pull, spot };
      }
    }
    if (seat.movable && plan) {
      const entry = plan.mode === 'side' ? sideSpot(seat, offset, plan.sign) : standSpot(seat, offset);
      return { slideTo: offset, spot: entry };
    }
    return seat.movable ? null : { slideTo: offset, spot: standSpot(seat, offset) };
  }

  // Whether the character can walk from `a` to `b` without crossing the chair (`pull` meters back).
  const routeBetween = (s, pull, a, b) => findRoute({
    from: a,
    to: b,
    around: seatCentre(s, pull),
    isFree: (x, z) => standFree(s, { x, z }) && !inChair(s, pull, x, z),
  });

  // Whether the character at `p` is out of the way of the chair sliding home along its front: beside
  // it or behind it.
  function outOfWay(s, p) {
    const centre = seatCentre(s);
    const dx = p.x - centre.x;
    const dz = p.z - centre.z;
    const along = dx * s.front.x + dz * s.front.z;
    const across = -dx * s.front.z + dz * s.front.x;
    return Math.abs(across) > s.width / 2 + 0.3 || along < -(s.depth / 2 + 0.3);
  }

  // Whether a character who has stood up at `spot` can walk to where pushing the chair (`pull` meters
  // back) home starts: the spot where it was pulled from, with the chair as an obstacle on the way.
  // A chair at home needs no pushing.
  function canPushHome(s, pull, spot) {
    if (pull < 0.01) return true;
    const stance = pullStance(s, pull, spot);
    if (!stance) return false;
    const back = backOf(s);
    const start = { x: stance.spot.x + back.x * pull, z: stance.spot.z + back.z * pull };
    return routeBetween(s, pull, spot, start) !== null;
  }

  // Where the character stands to pull the chair back by `pull`: behind it, else beside it, with
  // room to step back along the way. Returns {spot, hand (shift of the hand from the backrest's top)};
  // null if there is no room.
  function pullStance(s, pull, from) {
    const back = backOf(s);
    const side = sideOf(s);
    const top = backTopPoint(s, 0);
    const candidates = [{ spot: { x: top.x + back.x * BEHIND, z: top.z + back.z * BEHIND }, hand: { x: 0, z: 0 } }];
    const beside = [];
    for (const sign of [1, -1]) {
      for (const gap of SIDE_PULL_GAPS) {
        const reach = s.width / 2 + gap;
        const grip = s.width / 2 - 0.05;
        beside.push({
          spot: { x: top.x + side.x * sign * reach, z: top.z + side.z * sign * reach },
          hand: { x: side.x * sign * grip, z: side.z * sign * grip },
        });
      }
    }
    beside.sort((a, b) => Math.hypot(a.spot.x - from.x, a.spot.z - from.z) - Math.hypot(b.spot.x - from.x, b.spot.z - from.z));
    for (const candidate of [...candidates, ...beside]) {
      let clear = true;
      for (let t = 0; t <= pull + 0.05 && clear; t += 0.1) {
        clear = standFree(s, { x: candidate.spot.x + back.x * t, z: candidate.spot.z + back.z * t });
      }
      if (clear) return candidate;
    }
    return null;
  }

  function planSit(s, from) {
    const found = chooseSit(s, from);
    if (found && found.pull > 0) {
      found.stance = pullStance(s, found.pull, from);
      if (!found.stance) return null;
    }
    return found;
  }

  // Debug report of how a seat was planned: the numbers behind each choice.
  function logPlan(s, found) {
    const sit = seatedOffset(s);
    const stand = standSpot(s, 0);
    const sides = [1, -1].map((sign) => {
      const spot = sideSpot(s, sit ?? 0, sign);
      return `${sign > 0 ? '+' : '-'}side (${spot.x.toFixed(2)}, ${spot.z.toFixed(2)}) free=${isFree(spot.x, spot.z, s.name, undefined, floorY)} blockedBy=[${blockersAt(spot.x, spot.z, undefined, floorY).join(', ')}]`;
    });
    debug(`${s.name}: movable=${s.movable} width=${s.width.toFixed(2)} depth=${s.depth.toFixed(2)} front=(${s.front.x.toFixed(2)}, ${s.front.z.toFixed(2)}) seatedOffset=${sit} slideRange=${s.slideRange ? s.slideRange.map((v) => v.toFixed(2)).join(' to ') : 'none'}`);
    debug(`front stand spot (${stand.x.toFixed(2)}, ${stand.z.toFixed(2)}) free=${standFree(s, stand)} blockedBy=[${blockersAt(stand.x, stand.z, STAND_RADIUS, floorY).join(', ')}]; ${sides.join('; ')}`);
    if (s.movable) {
      let reach = 0;
      while (reach < MAX_OFFSET && sweepFree(s, reach + OFFSET_STEP)) reach += OFFSET_STEP;
      debug(`the chair can slide back ${reach.toFixed(2)} m before something stops it`);
    }
    debug('plan', found);
    debug(`hipsForward=${s.hipsForward.toFixed(2)} frontEdge=${s.frontEdge.toFixed(2)}`);
  }

  // Walks the legs of a route one after the other; the character ends facing `finalFace`.
  function walk(points, finalFace, onDone) {
    let index = 0;
    const next = () => {
      const to = points[index];
      const from = here();
      const dx = to.x - from.x;
      const dz = to.z - from.z;
      const distance = Math.hypot(dx, dz);
      const last = index === points.length - 1;
      const advance = () => {
        index++;
        if (index >= points.length) onDone(true);
        else next();
      };
      if (distance < 0.05) {
        advance();
        return;
      }
      const started = character.stepAway(dx / distance, dz / distance, distance, {
        backward: false,
        faceAngle: last ? finalFace : Math.atan2(dx, dz),
        onEnd: (finished) => {
          const now = here();
          debug(`leg ${index + 1}/${points.length} ended finished=${finished}, ${Math.hypot(to.x - now.x, to.z - now.z).toFixed(2)} m from its end`);
          if (!finished || Math.hypot(to.x - now.x, to.z - now.z) > ARRIVAL) onDone(false);
          else advance();
        },
      });
      if (!started) onDone(false);
    };
    next();
  }

  // A route from the character to `target` around the chair: first with the character's usual size
  // and, failing that, with the smaller size used for standing spots.
  function routeTo(target, around) {
    return findRoute({ from: here(), to: target, around, isFree: walkFree(seat) })
      || findRoute({ from: here(), to: target, around, isFree: walkFree(seat, STAND_RADIUS) });
  }

  function walkTo(target, around, finalFace, onDone) {
    const route = routeTo(target, around);
    if (!route) {
      onDone(false);
      return;
    }
    walk(route, finalFace, onDone);
  }

  function startSlide(to, held, onDone) {
    slide = { from: seat.offset, to, elapsed: 0, held, onDone };
  }

  function stepSlide(dt) {
    slide.elapsed += dt;
    const t = Math.min(1, slide.elapsed / SLIDE_SECONDS);
    const value = slide.from + (slide.to - slide.from) * t * t * (3 - 2 * t);
    const delta = value - seat.offset;
    const back = backOf(seat);
    setSeatOffset(seat, value);
    if (slide.held) character.moveHeld(back.x * delta, back.z * delta);
    if (t >= 1) {
      const { onDone } = slide;
      slide = null;
      onDone();
    }
  }

  function finish(allowWalkOut = true) {
    if (seat) leaveFront = { x: seat.front.x, z: seat.front.z };
    state = 'idle';
    seat = null;
    plan = null;
    slide = null;
    follow = null;
    if (frozen.length) tryThaw();
    if (allowWalkOut && frozen.length && !walkOutTried) walkOut();
  }

  // The chair goes home by itself once the character has stepped away from it.
  function beginReturn() {
    character.holdHand(null);
    follow = null;
    slide = null;
    state = 'returning';
  }

  function abort() {
    debug(`abort while ${state}`);
    character.holdHand(null);
    follow = null;
    slide = null;
    if (seat && seat.movable && seat.offset > 0.01) beginReturn();
    else finish();
  }

  function startSit() {
    if (!character.sitOn(sitRecord(seat))) {
      abort();
      return;
    }
    state = 'sitting';
  }

  // Walks to the spot where the character sits down from (in front of the seat or beside it).
  function toSeat() {
    state = 'toSit';
    const around = seatCentre(seat);
    if (plan.mode === 'side') {
      const side = freeSide(seat, seat.offset, here(), plan.sign);
      if (!side) {
        abort();
        return;
      }
      walkTo(side.spot, around, faceAngle(), (ok) => (ok ? startSit() : abort()));
    } else {
      const stand = standSpot(seat);
      walkTo({ x: stand.x, z: stand.z }, around, faceAngle(), (ok) => (ok ? startSit() : abort()));
    }
  }

  // Walks behind the chair, then pulls it back while stepping back with a hand on its backrest.
  function toPull() {
    state = 'toPull';
    walkTo(plan.stance.spot, seatCentre(seat, 0), faceAngle(), (ok) => (ok ? startPull() : abort()));
  }

  function startPull() {
    state = 'pulling';
    const back = backOf(seat);
    follow = { from: here(), direction: back, start: 0, sign: 1, limit: plan.pull, hand: plan.stance.hand };
    const started = character.stepAway(back.x, back.z, plan.pull + 0.02, {
      backward: true,
      faceAngle: faceAngle(),
      onEnd: (finished) => {
        if (!finished) {
          abort();
          return;
        }
        const now = here();
        debug(`pull ended: the character walked ${Math.hypot(now.x - follow.from.x, now.z - follow.from.z).toFixed(2)} m of ${plan.pull.toFixed(2)} m`);
        setSeatOffset(seat, plan.pull);
        character.holdHand(null);
        follow = null;
        toSeat();
      },
    });
    if (!started) abort();
  }

  // After standing up: walks to where the chair was pulled from and pushes it home, or lets it go
  // home by itself if there is no way there.
  function startPush() {
    const stance = pullStance(seat, seat.offset, here());
    const back = backOf(seat);
    const start = stance && { x: stance.spot.x + back.x * seat.offset, z: stance.spot.z + back.z * seat.offset };
    const route = start && routeTo(start, seatCentre(seat));
    if (!route) {
      beginReturn();
      return;
    }
    state = 'toPush';
    walk(route, faceAngle(), (ok) => (ok ? doPush(stance) : beginReturn()));
  }

  function doPush(stance) {
    state = 'pushing';
    const front = seat.front;
    follow = { from: here(), direction: front, start: seat.offset, sign: -1, limit: seat.offset, hand: stance.hand };
    const started = character.stepAway(front.x, front.z, seat.offset + 0.02, {
      backward: false,
      faceAngle: faceAngle(),
      onEnd: (finished) => {
        character.holdHand(null);
        follow = null;
        if (!finished) {
          beginReturn();
          return;
        }
        setSeatOffset(seat, 0);
        finish();
      },
    });
    if (!started) beginReturn();
  }

  function leave() {
    if (state !== 'seated' || performance.now() - refusedAt < 1000) return false;
    const way = planLeave();
    if (!way) {
      refusedAt = performance.now();
      debug('leave: no way out of this chair');
      return false;
    }
    debug(`leave: slide the chair to ${way.slideTo.toFixed(2)} m and stand at (${way.spot.x.toFixed(2)}, ${way.spot.z.toFixed(2)})`);
    state = 'slideBack';
    startSlide(way.slideTo, true, () => {
      sitRecord(seat);
      seat.record.standX = way.spot.x;
      seat.record.standZ = way.spot.z;
      state = 'standing';
      if (!character.standUp()) abort();
    });
    return true;
  }

  function followCharacter() {
    const p = getPosition();
    const along = (p.x - follow.from.x) * follow.direction.x + (p.z - follow.from.z) * follow.direction.z;
    setSeatOffset(seat, follow.start + follow.sign * Math.min(follow.limit, Math.max(0, along)));
    const top = backTopPoint(seat);
    if (follow.hand) {
      top.x += follow.hand.x;
      top.z += follow.hand.z;
    }
    character.holdHand(top);
  }

  return {
    /** Whether the character should be given no movement keys (the chair sequence is in charge). */
    get suppressKeys() { return KEYS_HELD.includes(state); },
    /** Whether the character sits on a seat and E (or a movement key) gets them up. */
    get seated() { return state === 'seated'; },
    get state() { return state; },

    /** Whether the character at (x, z), with feet at `feetY`, is close enough to use the seat. */
    canReach(target, x, feetY, z) {
      const centre = seatCentre(target);
      return Math.hypot(x - centre.x, z - centre.z) <= REACH && Math.abs(feetY - target.floorY) <= FLOOR_TOLERANCE;
    },

    /**
     * Starts sitting down on `target`. Returns {ok: true}, or {ok: false, note} with the id of the message (hud.note) that gives the reason.
     */
    request(target) {
      if (state === 'returning') {
        setSeatOffset(seat, 0);
        finish(false);
      }
      if (state !== 'idle') return { ok: false, note: 'hud.note.wait' };
      floorY = character.feetY;
      const found = planSit(target, here());
      if (window.__chairDebug) logPlan(target, found);
      if (!found) return { ok: false, note: 'hud.note.no_sit_room' };
      seat = target;
      plan = found;
      freezeCollider();
      if (plan.pull > 0) toPull();
      else toSeat();
      return { ok: true };
    },

    /** Gets the seated character up. Returns false if the character is not seated. */
    leave,

    /** Call once per frame, before the character's own update. */
    update(dt, keys) {
      if (state !== loggedState) {
        debug(`state ${loggedState} -> ${state}`);
        loggedState = state;
      }
      if (state === 'idle' && frozen.length) {
        tryThaw();
        if (frozen.length && !walkOutTried) walkOut();
      }
      switch (state) {
        case 'pulling':
        case 'pushing':
          followCharacter();
          break;
        case 'sitting':
          if (character.posture === 'sitting') {
            if (seat.offset > plan.sit + 0.01) {
              state = 'scoot';
              startSlide(plan.sit, true, () => {
                sitRecord(seat);
                state = 'seated';
              });
            } else {
              state = 'seated';
            }
          } else if (character.posture === 'standing') {
            abort();
          }
          break;
        case 'scoot':
        case 'slideBack':
          stepSlide(dt);
          break;
        case 'seated':
          if (keys.forward || keys.back || keys.left || keys.right) leave();
          break;
        case 'standing':
          if (character.posture === 'standing') {
            if (seat.movable && seat.offset > 0.01) startPush();
            else finish();
          }
          break;
        case 'returning': {
          if (slide) {
            stepSlide(dt);
            break;
          }
          const p = getPosition();
          const now = seatCentre(seat);
          const home = seatCentre(seat, 0);
          if (outOfWay(seat, p) || (Math.hypot(p.x - now.x, p.z - now.z) >= RETURN_CLEARANCE && Math.hypot(p.x - home.x, p.z - home.z) >= RETURN_CLEARANCE)) {
            startSlide(0, false, finish);
          }
          break;
        }
        default:
          break;
      }
    },
  };
}
