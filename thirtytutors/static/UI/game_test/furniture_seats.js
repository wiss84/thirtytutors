import * as THREE from "three";
import { detectChair, detectCushion, detectBenches } from "./seat_detect.js";

// Seats made of furniture: chairs and the seat cushions of a sofa. Each is found from the
// furniture's geometry when the room loads (see seat_detect.js). A chair can be pulled back along
// its backrest and pushed home again (see chairs.js); `offset` is how far back it is from home.

// How far in front of the seat's centre a seated character's hips lie, in meters (a chair). A cushion
// seats the hips nearer its front edge so the legs hang past it; see EDGE_SIT_GAP.
const HIPS_FORWARD = 0.03;
// How far in front of the hips the character stands to sit down, in meters: the sit-down clip
// moves the hips this far backward.
const STAND_AHEAD = 0.44;
const EDGE_SIT_GAP = 0.15; // meters from the front edge of a cushion to the hips of someone sitting on it
const BED_EDGE_GAP = 0.2;  // meters from the outer edge of a bed's frame to the hips of someone sitting on its side
const BED_SPOTS = [0.3, 0.5, 0.7]; // where along the mattress's length a bed side offers a seat (fractions)
const BED_SEAT_WIDTH = 0.6;
const BED_SEAT_DEPTH = 0.5;
const SOFT_SEAT_SINK = 0.04; // meters a person sinks into a soft seat (a cushion, a mattress)
const SIDE_CLEARANCE = 0.25; // meters of a cushion's width kept free at each end when sitting along it, for the hips

const _vertex = new THREE.Vector3();
const _world = new THREE.Vector3();

// A duplicate's name ends in ".001", ".002", ...; the glTF loader removes the dot, so it can arrive as "001".
const SUFFIX = /\.?\d{3}$/;
const baseName = (object) => object.name.replace(SUFFIX, '');
// The duplicate number of an object ("001"), or "" for the original: the pieces of one copy of an item share it.
const copyOf = (object) => (object.name.match(SUFFIX) || [''])[0].replace('.', '');

// World positions and triangle indices of all the meshes of `object`.
function worldTriangles(object) {
  object.updateMatrixWorld(true);
  const positions = [];
  const indices = [];
  let base = 0;
  object.traverse((child) => {
    if (!child.isMesh || !child.geometry.attributes.position) return;
    const attribute = child.geometry.attributes.position;
    for (let i = 0; i < attribute.count; i++) {
      _vertex.fromBufferAttribute(attribute, i).applyMatrix4(child.matrixWorld);
      positions.push(_vertex.x, _vertex.y, _vertex.z);
    }
    const index = child.geometry.index;
    const count = index ? index.count : attribute.count;
    for (let i = 0; i < count; i++) indices.push(base + (index ? index.getX(i) : i));
    base += attribute.count;
  });
  return { positions: Float32Array.from(positions), indices };
}

/**
 * The seat height over the point (x, z): the highest surface of the triangles there, less the depth
 * a person sinks into it; `fallback` if no triangle lies over the point.
 */
function softSeatHeight(positions, indices, x, z, fallback) {
  let best = -Infinity;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;
    const d = (positions[b + 2] - positions[c + 2]) * (positions[a] - positions[c]) + (positions[c] - positions[b]) * (positions[a + 2] - positions[c + 2]);
    if (Math.abs(d) < 1e-12) continue;
    const u = ((positions[b + 2] - positions[c + 2]) * (x - positions[c]) + (positions[c] - positions[b]) * (z - positions[c + 2])) / d;
    const v = ((positions[c + 2] - positions[a + 2]) * (x - positions[c]) + (positions[a] - positions[c]) * (z - positions[c + 2])) / d;
    const w = 1 - u - v;
    if (u < 0 || v < 0 || w < 0) continue;
    best = Math.max(best, u * positions[a + 1] + v * positions[b + 1] + w * positions[c + 1]);
  }
  return best === -Infinity ? fallback : best - SOFT_SEAT_SINK;
}

/** The [lowest, highest] value of a flat x, y, z array along the unit direction (dx, dz). */
function extentAlong(positions, dx, dz) {
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const along = positions[i] * dx + positions[i + 2] * dz;
    low = Math.min(low, along);
    high = Math.max(high, along);
  }
  return [low, high];
}

// How far a seat on a cushion can move sideways, as [toward the low side, toward the high side] from the seat's centre
// (the side axis is the front turned a quarter turn): the whole width of the cushion, not only the width of its top
// surface, which on a rounded cushion is narrow.
function slideRangeOf(positions, centre, front) {
  const sideX = -front.z;
  const sideZ = front.x;
  const [low, high] = extentAlong(positions, sideX, sideZ);
  const middle = centre.x * sideX + centre.z * sideZ;
  return [low - middle, high - middle];
}

// The seats along the two long sides of a bed (not its ends). A person sits on the mattress next to
// the outer edge of the frame, which is wider than the mattress, so the legs hang outside the frame.
// The bed's width runs along the local x axis of `object` (the mattress).
function bedSideSeats(object, spec, root) {
  const frame = root.children.find((child) => baseName(child) === spec.frame && copyOf(child) === copyOf(object));
  if (!frame) {
    console.warn(`[seats] no ${spec.frame} for ${object.name}`);
    return [];
  }
  object.updateMatrixWorld(true);
  const axis = new THREE.Vector3(1, 0, 0).transformDirection(object.matrixWorld);
  const length = Math.hypot(axis.x, axis.z);
  const side = { x: axis.x / length, z: axis.z / length };
  const along = { x: -side.z, z: side.x };
  const mattressMesh = worldTriangles(object);
  const mattress = mattressMesh.positions;
  const outline = worldTriangles(frame).positions;
  const [frameLow, frameHigh] = extentAlong(outline, side.x, side.z);
  const [lengthLow, lengthHigh] = extentAlong(mattress, along.x, along.z);
  let topY = -Infinity;
  for (let i = 1; i < mattress.length; i += 3) topY = Math.max(topY, mattress[i]);
  let floorY = Infinity;
  for (let i = 1; i < outline.length; i += 3) floorY = Math.min(floorY, outline[i]);

  const group = [];
  const pickObjects = root.children.filter((child) => spec.pick.test(baseName(child)) && copyOf(child) === copyOf(object));
  for (const sign of [1, -1]) {
    const front = new THREE.Vector3(side.x * sign, 0, side.z * sign);
    const across = sign > 0 ? frameHigh - BED_EDGE_GAP : frameLow + BED_EDGE_GAP;
    for (const fraction of BED_SPOTS) {
      const place = lengthLow + (lengthHigh - lengthLow) * fraction;
      const hipsX = side.x * across + along.x * place;
      const hipsZ = side.z * across + along.z * place;
      const seatY = softSeatHeight(mattress, mattressMesh.indices, hipsX, hipsZ, topY);
      group.push({
        furniture: true,
        movable: false,
        object,
        pickObjects,
        group,
        ignoreNames: [...new Set([object.name, frame.name, ...pickObjects.map((child) => child.name)])],
        name: `${object.name}_side_${group.length + 1}`,
        home: object.getWorldPosition(new THREE.Vector3()),
        offset: 0,
        centre: new THREE.Vector3(hipsX - front.x * HIPS_FORWARD, seatY, hipsZ - front.z * HIPS_FORWARD),
        front,
        hipsForward: HIPS_FORWARD,
        floorY,
        width: BED_SEAT_WIDTH,
        depth: BED_SEAT_DEPTH,
        frontEdge: BED_SEAT_DEPTH / 2,
        backTop: null,
        record: { hipsX: 0, hipsZ: 0, seatTopY: seatY, standX: 0, standZ: 0, faceAngle: Math.atan2(front.x, front.z), object },
      });
    }
  }
  return group;
}

// The seats of the benches built into a structure (a gazebo with a picnic table): `spec.perBench` seats on every
// bench, each facing across the bench toward the middle of the structure. A seat is entered from the end of its
// bench, never across it, because the structure keeps its colliders (the bench and the table block the way).
function benchRowSeats(object, spec) {
  const { positions, indices } = worldTriangles(object);
  const found = detectBenches(positions, indices, spec.perBench || 2);
  if (!found) {
    console.warn(`[seats] no bench found in ${object.name}`);
    return [];
  }
  const group = [];
  for (const spot of found.seats) {
    const front = new THREE.Vector3(spot.front.x, 0, spot.front.z);
    group.push({
      furniture: true,
      movable: false,
      keepOut: true,
      sideFirst: true,
      ignoreNames: [],
      object,
      group,
      name: `${object.name}_seat_${group.length + 1}`,
      home: object.getWorldPosition(new THREE.Vector3()),
      offset: 0,
      centre: new THREE.Vector3(spot.centre.x, found.topY, spot.centre.z),
      front,
      hipsForward: HIPS_FORWARD,
      floorY: found.floorY,
      width: spot.width,
      depth: spot.depth,
      frontEdge: spot.depth / 2,
      backTop: null,
      record: { hipsX: 0, hipsZ: 0, seatTopY: found.topY, standX: 0, standZ: 0, faceAngle: Math.atan2(front.x, front.z), object },
    });
  }
  return group;
}

/**
 * The seats of the top-level objects of `root` whose names start with a spec's prefix. A spec is
 * {prefix, kind: 'chair'} for a chair with a backrest, {prefix, kind: 'cushion', backPrefix} for
 * a seat cushion, whose front faces away from the nearest object starting with `backPrefix`,
 * {prefix, kind: 'bench', faceTo} for a hard seat without a backrest (a piano bench), whose front
 * faces the nearest object starting with `faceTo`,
 * {prefix, kind: 'benches', perBench} for benches built into one object (a gazebo): every bench offers
 * `perBench` seats (2 by default), facing the middle of the object, or
 * {prefix, kind: 'bed', frame, pick} for a bed whose mattress object starts with `prefix`: its two
 * long sides offer seats, `frame` is the name of its frame object and `pick` matches the names of
 * the objects that select it.
 *
 * @param {THREE.Object3D} root
 * @param {{prefix: string, kind: 'chair' | 'cushion' | 'bench' | 'benches' | 'bed', backPrefix?: string, faceTo?: string, perBench?: number, frame?: string, pick?: RegExp}[]} specs
 * @returns {object[]} Seats: {furniture: true, movable, object, name, home, offset, centre (x, z and
 *   the height of the seat), front, hipsForward, floorY, width, depth, frontEdge, backTop, record}
 */
export function collectFurnitureSeats(root, specs) {
  root.updateMatrixWorld(true);
  const seats = [];
  for (const spec of specs) {
    const referencePrefix = spec.backPrefix || spec.faceTo;
    const backPoints = referencePrefix
      ? root.children
        .filter((object) => baseName(object).startsWith(referencePrefix))
        .map((object) => {
          const box = new THREE.Box3().setFromObject(object);
          return [(box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2];
        })
      : [];
    for (const object of root.children) {
      if (!baseName(object).startsWith(spec.prefix)) continue;
      if (spec.kind === 'bed') {
        seats.push(...bedSideSeats(object, spec, root));
        continue;
      }
      if (spec.kind === 'benches') {
        seats.push(...benchRowSeats(object, spec));
        continue;
      }
      const { positions, indices } = worldTriangles(object);
      const flatSeat = spec.kind === 'cushion' || spec.kind === 'bench';
      const found = flatSeat ? detectCushion(positions, indices, backPoints, spec.kind === 'bench') : detectChair(positions, indices);
      if (!found) {
        console.warn(`[seats] no seat found in ${object.name}`);
        continue;
      }
      const front = new THREE.Vector3(found.front.x, 0, found.front.z);
      const cushion = spec.kind === 'cushion';
      const hipsForward = cushion ? Math.max(HIPS_FORWARD, found.frontEdge - EDGE_SIT_GAP) : HIPS_FORWARD;
      const seatY = cushion
        ? softSeatHeight(positions, indices, found.centre.x + front.x * hipsForward, found.centre.z + front.z * hipsForward, found.topY)
        : found.topY;
      seats.push({
        furniture: true,
        movable: spec.kind === 'chair',
        // A cushion can be sat on at any spot along its width (see seatAlong).
        slideRange: cushion ? slideRangeOf(positions, found.centre, front) : null,
        // A bench is entered and left from its side, never from the front, where the instrument stands: only the
        // bench itself is ignored (so the piano blocks the front), and a walking character keeps out of it.
        ...(spec.kind === 'bench' ? { ignoreNames: [object.name], keepOut: true, sideFirst: true } : {}),
        object,
        name: object.name,
        home: object.getWorldPosition(new THREE.Vector3()),
        offset: 0,
        centre: new THREE.Vector3(found.centre.x, seatY, found.centre.z),
        front,
        hipsForward,
        floorY: found.floorY,
        width: found.width,
        depth: found.depth,
        frontEdge: found.frontEdge,
        backTop: found.backTop ? new THREE.Vector3(found.backTop.x, found.backTop.y, found.backTop.z) : null,
        record: { hipsX: 0, hipsZ: 0, seatTopY: seatY, standX: 0, standZ: 0, faceAngle: Math.atan2(front.x, front.z), object },
      });
    }
  }
  console.log(`[seats] ${seats.length} furniture seats`);
  return seats;
}

/**
 * The seat of a cushion moved along its width to the spot in front of which (x, z) lies, so the character sits where they
 * stand: kept `SIDE_CLEARANCE` from each end of the cushion. Any other seat comes back as it is.
 */
export function seatAlong(seat, x, z) {
  if (!seat.slideRange) return seat;
  const sideX = -seat.front.z;
  const sideZ = seat.front.x;
  const along = (x - seat.centre.x) * sideX + (z - seat.centre.z) * sideZ;
  const low = seat.slideRange[0] + SIDE_CLEARANCE;
  const high = seat.slideRange[1] - SIDE_CLEARANCE;
  const shift = low > high ? 0 : Math.max(low, Math.min(high, along));
  if (Math.abs(shift) < 0.01) return seat;
  const centre = seat.centre.clone();
  centre.x += sideX * shift;
  centre.z += sideZ * shift;
  return { ...seat, centre };
}

/** The centre of the seat (its surface) with the chair `offset` meters back from home. */
export function seatCentre(seat, offset = seat.offset, out = new THREE.Vector3()) {
  return out.copy(seat.centre).addScaledVector(seat.front, -offset);
}

/** Where a seated character's hips go (x and z; y is the seat's height). */
export function seatHips(seat, offset = seat.offset, out = new THREE.Vector3()) {
  return seatCentre(seat, offset, out).addScaledVector(seat.front, seat.hipsForward);
}

/** Where the character stands to sit down, and stands after getting up (x and z). */
export function standSpot(seat, offset = seat.offset, out = new THREE.Vector3()) {
  return seatHips(seat, offset, out).addScaledVector(seat.front, STAND_AHEAD);
}

/** The top of the chair's backrest, where a hand rests. */
export function backTopPoint(seat, offset = seat.offset, out = new THREE.Vector3()) {
  return out.copy(seat.backTop).addScaledVector(seat.front, -offset);
}

/** Moves the chair to `offset` meters back from its home. */
export function setSeatOffset(seat, offset) {
  seat.offset = offset;
  _world.copy(seat.home).addScaledVector(seat.front, -offset);
  const { parent } = seat.object;
  seat.object.position.copy(parent ? parent.worldToLocal(_world) : _world);
}

/** The seat as character.sitOn takes it, for the chair's present place. */
export function sitRecord(seat) {
  const hips = seatHips(seat);
  const stand = standSpot(seat);
  Object.assign(seat.record, { hipsX: hips.x, hipsZ: hips.z, standX: stand.x, standZ: stand.z });
  return seat.record;
}
