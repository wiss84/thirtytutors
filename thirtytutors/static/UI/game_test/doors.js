import * as THREE from "three";
import { rayGridDistance } from "./collision.js";
import { buildFootprintGrid, FOOTPRINT_MIN_HEIGHT } from "./collision_grids.js";

const { t } = window;

// Doors. A door is a top-level object of the room whose name starts with a
// prefix (see collectDoors). Its origin is its hinge and its closed rotation
// is whatever the room file gives it.
// - A swinging door (any name not starting with TILT_PREFIX) turns about the
//   vertical axis through the hinge, toward the inside of the building that
//   owns it.
// - A tilting door (a garage door, named with TILT_PREFIX) hangs from a
//   horizontal hinge on its top edge, in the middle of that edge; opening
//   swings its bottom edge up and out until the panel lies flat outside the
//   building above head height.

const OPEN_ANGLE = Math.PI / 2;
const SWING_SECONDS = 0.7;
// A door can be used when the character is within this distance (meters) of the middle of the
// closed door or of the door panel as it currently stands, and the character's feet are within
// REACH_HEIGHT of its bottom edge.
const REACH = 2;
const REACH_HEIGHT = 0.6;
// Pieces of one item closer to each other than this (meters) belong to the same copy of the item.
const COPY_GAP = 0.3;
// A door will not close while the character is within the door's width plus
// this margin of the hinge, in the quarter of the floor the door sweeps.
const CLEAR_MARGIN = 0.4;
// How far (meters) the character may stand past the line of the closed door, or past the hinge,
// outside the area the door sweeps, before it counts as being in the way.
const SIDE_MARGIN = 0.1;
// Which side of a door is the inside: rays start this far (meters) to each
// side of the door's middle and look this far for the owning building's walls.
const PROBE_START = 0.3;
const PROBE_RANGE = 40;
// Doors whose name starts with this tilt about a horizontal hinge.
const TILT_PREFIX = 'GarageDoor_';
const TILT_SECONDS = 1.2;

const _swing = new THREE.Quaternion();
const _tilt = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);

// The blocking shape of `object` as it stands now: its box and the footprint of its geometry. A character
// is blocked by it only while its height range overlaps the box (see collision_move.js), so an open door
// does not block the floor above or below it.
function currentShape(object) {
  object.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(object, true);
  return { box, grid: buildFootprintGrid(object, box, box.min.y + FOOTPRINT_MIN_HEIGHT, box.max.y, false, false) };
}

/**
 * Creates a door for every top-level object in `root` whose name starts with
 * one of `prefixes`. A door's collider (the entry of `colliders` with the same
 * name) does not block while the door is moving; once it stands open it blocks
 * where the open panel is, and closed again it blocks the doorway.
 *
 * @param {THREE.Object3D} root
 * @param {string|string[]} prefixes
 * @param {{name: string, disabled?: boolean}[]} colliders
 * @param {string[]} [ownerPrefixes] Name prefixes of the buildings doors belong to; a door belongs to the smallest one whose footprint contains it.
 * @param {string[]} [reversed] Names of doors that open toward the outside of their building instead of the inside.
 * @returns {object[]}
 */
export function collectDoors(root, prefixes, colliders, ownerPrefixes = [], reversed = []) {
  root.updateMatrixWorld(true);
  const list = Array.isArray(prefixes) ? prefixes : [prefixes];
  const doors = [];
  for (const object of root.children) {
    if (list.some((prefix) => object.name.startsWith(prefix))) doors.push(createDoor(root, object, colliders, ownerPrefixes, reversed.includes(object.name)));
  }
  return doors;
}

function findOwner(root, door, centre, ownerPrefixes) {
  let best = null;
  let bestArea = Infinity;
  for (const object of root.children) {
    if (object === door) continue;
    const baseName = object.name.replace(/\.\d+$/, '');
    if (!ownerPrefixes.some((prefix) => baseName.startsWith(prefix))) continue;
    const box = new THREE.Box3().setFromObject(object);
    if (centre.x < box.min.x - 0.2 || centre.x > box.max.x + 0.2) continue;
    if (centre.z < box.min.z - 0.2 || centre.z > box.max.z + 0.2) continue;
    const area = (box.max.x - box.min.x) * (box.max.z - box.min.z);
    if (area < bestArea) {
      best = { object, box };
      bestArea = area;
    }
  }
  return best;
}

// +1 or -1: the direction along `normalAxis` that leads into the building.
// A ray from each side of the door looks for the building's walls: the side
// where a wall is found (or the farther one, if both find one) is the inside,
// because outdoors there is nothing to hit. If the building has no footprint
// to test against, the direction toward the middle of its bounding box is used.
function insideDirection(ownerCollider, ownerBox, centre, normalAxis) {
  if (ownerCollider && ownerCollider.grid) {
    const hit = (sign) => {
      const origin = centre.clone();
      origin[normalAxis] += sign * PROBE_START;
      const direction = new THREE.Vector3();
      direction[normalAxis] = sign;
      return rayGridDistance(origin, direction, ownerCollider, PROBE_RANGE);
    };
    const forward = hit(1);
    const backward = hit(-1);
    if (forward !== null && backward === null) return 1;
    if (backward !== null && forward === null) return -1;
    if (forward !== null && backward !== null) return forward > backward ? 1 : -1;
  }
  return ownerBox.getCenter(new THREE.Vector3())[normalAxis] < centre[normalAxis] ? -1 : 1;
}

function createDoor(root, object, colliders, ownerPrefixes, reversed) {
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const hinge = object.getWorldPosition(new THREE.Vector3());

  // The door is a thin slab: its thinner horizontal side is its normal.
  const normalAxis = size.x < size.z ? 'x' : 'z';
  const width = normalAxis === 'x' ? size.z : size.x;

  let inward = 1;
  const owner = findOwner(root, object, centre, ownerPrefixes);
  if (owner) {
    const ownerCollider = colliders.find((c) => c.name === owner.object.name) || null;
    inward = insideDirection(ownerCollider, owner.box, centre, normalAxis);
  } else {
    console.warn(`[doors] no building found around "${object.name}" - it opens in a fixed direction.`);
  }
  if (reversed) inward = -inward;

  if (object.name.startsWith(TILT_PREFIX)) {
    return createTiltDoor(object, colliders, { box, size, centre, hinge, normalAxis, width, inward });
  }

  // Turning the vector from the hinge to the door's middle by +90 degrees
  // about the vertical axis gives (z, -x) and by -90 degrees gives (-z, x).
  // The door opens the way that sends its free edge toward the inside.
  const toMiddleX = centre.x - hinge.x;
  const toMiddleZ = centre.z - hinge.z;
  const alongInward = (x, z) => (normalAxis === 'x' ? x : z) * inward;
  const plus = alongInward(toMiddleZ, -toMiddleX);
  const minus = alongInward(-toMiddleZ, toMiddleX);
  const angle = plus >= minus ? OPEN_ANGLE : -OPEN_ANGLE;

  const closedQuaternion = object.quaternion.clone();
  const collider = colliders.find((c) => c.name === object.name) || null;
  const closedBox = collider ? collider.box : null;
  const closedGrid = collider ? collider.grid : null;
  let openShape = null;
  // Where the middle of the door panel is right now (it moves as the door swings).
  const panelCentre = centre.clone();
  let progress = 0;
  let target = 0;

  // The door sweeps a quarter of a disc about its hinge: from its closed position, along the
  // leaf, to its open one, toward the inside.
  const leafLength = Math.hypot(toMiddleX, toMiddleZ) || 1;
  const leafX = toMiddleX / leafLength;
  const leafZ = toMiddleZ / leafLength;
  const canClose = (x, z) => {
    const dx = x - hinge.x;
    const dz = z - hinge.z;
    const along = dx * leafX + dz * leafZ;
    const side = (normalAxis === 'x' ? dx : dz) * inward;
    return !(Math.hypot(dx, dz) < width + CLEAR_MARGIN && along > -SIDE_MARGIN && side > -SIDE_MARGIN);
  };

  // Puts the panel where `progress` says it is.
  const place = () => {
    const eased = progress * progress * (3 - 2 * progress);
    const turn = angle * eased;
    _swing.setFromAxisAngle(_up, turn);
    object.quaternion.copy(closedQuaternion).premultiply(_swing);
    panelCentre.x = hinge.x + toMiddleX * Math.cos(turn) + toMiddleZ * Math.sin(turn);
    panelCentre.z = hinge.z - toMiddleX * Math.sin(turn) + toMiddleZ * Math.cos(turn);
    if (collider) {
      if (progress === 1) {
        if (!openShape) openShape = currentShape(object);
        collider.box = openShape.box;
        collider.grid = openShape.grid;
        collider.disabled = false;
      } else {
        collider.box = closedBox;
        collider.grid = closedGrid;
        collider.disabled = progress > 0;
      }
    }
  };

  return {
    name: object.name,
    object,
    centre,
    panelCentre,
    bottom: box.min.y,

    /** The world matrix of the door object when the door is closed. */
    closedMatrix: () => closedWorldMatrix(object, hinge, closedQuaternion),

    /** The prompt to show while the character stands by this door: a message id and its parameters (see the hud.prompt messages). */
    prompt() {
      return { id: target === 0 ? 'hud.prompt.door_open' : 'hud.prompt.door_close' };
    },

    /** Whether the character at (x, z) stands out of the area the door sweeps. */
    isClear: canClose,

    /** The unit direction from the hinge to the character at (x, z): the way out of the swing. */
    awayDirection(x, z) {
      const fromX = x - hinge.x;
      const fromZ = z - hinge.z;
      const length = Math.hypot(fromX, fromZ);
      if (length > 1e-3) return { x: fromX / length, z: fromZ / length };
      return { x: normalAxis === 'x' ? inward : 0, z: normalAxis === 'z' ? inward : 0 };
    },

    /** Opens the door, or closes it if the character is clear of its swing; returns whether anything changed. */
    toggle(x, z) {
      if (target === 0) {
        target = 1;
        return true;
      }
      if (!canClose(x, z)) return false;
      target = 0;
      return true;
    },

    /** Whether the door is open or opening (false: closed or closing). */
    isOpen: () => target === 1,

    /** Puts the door straight into the open or the closed state, without the movement. */
    setOpen(open) {
      target = open ? 1 : 0;
      progress = target;
      place();
    },

    /** Whether the door is on its way (opening or closing). */
    isMoving: () => progress !== target,

    /** Advances the swing; a closing door opens again if the character steps into its path. */
    update(dt, playerX, playerZ) {
      if (target === 0 && progress > 0 && !canClose(playerX, playerZ)) target = 1;
      if (progress === target) return;
      const step = dt / SWING_SECONDS;
      progress = target > progress ? Math.min(target, progress + step) : Math.max(target, progress - step);
      place();
    },
  };
}

// The world matrix of a door object when it is closed: its closed rotation and scale at the given
// world position (an animated door object only changes its position and rotation).
function closedWorldMatrix(object, worldPosition, closedQuaternion) {
  object.parent.updateWorldMatrix(true, false);
  const local = new THREE.Matrix4().compose(object.parent.worldToLocal(worldPosition.clone()), closedQuaternion, object.scale);
  return local.premultiply(object.parent.matrixWorld);
}

// A garage door. Closed, it is a vertical panel in the doorway whose thin
// side is along `normalAxis`; its origin (`hinge`) is the middle of its top
// edge. Open, it lies flat outside the building, so it is solid only while
// closed, and it will not close while the character stands in the area it
// sweeps on the outside.
function createTiltDoor(object, colliders, { box, size, centre, hinge, normalAxis, width, inward }) {
  const height = size.y;
  const alongAxis = normalAxis === 'x' ? 'z' : 'x';
  const axis = new THREE.Vector3();
  axis[alongAxis] = 1;
  const outward = new THREE.Vector3();
  outward[normalAxis] = -inward;
  // The sign of the turn that sends the bottom edge toward the outside.
  const angle = new THREE.Vector3(0, -1, 0).applyAxisAngle(axis, OPEN_ANGLE).dot(outward) > 0 ? OPEN_ANGLE : -OPEN_ANGLE;

  const toMiddle = centre.clone().sub(hinge);
  const closedQuaternion = object.quaternion.clone();
  const collider = colliders.find((c) => c.name === object.name) || null;
  const panelCentre = centre.clone();
  let progress = 0;
  let target = 0;

  const canClose = (x, z) => {
    const outwardDistance = (normalAxis === 'x' ? x - hinge.x : z - hinge.z) * outward[normalAxis];
    const sideways = Math.abs((alongAxis === 'x' ? x : z) - centre[alongAxis]);
    return !(outwardDistance > -SIDE_MARGIN && outwardDistance < height + CLEAR_MARGIN && sideways < width / 2 + CLEAR_MARGIN);
  };

  // Puts the panel where `progress` says it is.
  const place = () => {
    const eased = progress * progress * (3 - 2 * progress);
    const turn = angle * eased;
    _tilt.setFromAxisAngle(axis, turn);
    object.quaternion.copy(closedQuaternion).premultiply(_tilt);
    panelCentre.copy(toMiddle).applyAxisAngle(axis, turn).add(hinge);
    if (collider) collider.disabled = progress > 0;
  };

  return {
    name: object.name,
    object,
    centre,
    panelCentre,
    bottom: box.min.y,

    /** The world matrix of the door object when the door is closed. */
    closedMatrix: () => closedWorldMatrix(object, hinge, closedQuaternion),

    /** The prompt to show while the character stands by this door: a message id and its parameters (see the hud.prompt messages). */
    prompt() {
      return { id: target === 0 ? 'hud.prompt.garage_open' : 'hud.prompt.garage_close' };
    },

    /** Whether the character at (x, z) stands out of the area the door sweeps. */
    isClear: canClose,

    /** The unit direction out of the garage: the way out of the door's swing. */
    awayDirection() {
      return { x: outward.x, z: outward.z };
    },

    /** Opens the door, or closes it if the character is clear of its sweep; returns whether anything changed. */
    toggle(x, z) {
      if (target === 0) {
        target = 1;
        return true;
      }
      if (!canClose(x, z)) return false;
      target = 0;
      return true;
    },

    /** Whether the door is open or opening (false: closed or closing). */
    isOpen: () => target === 1,

    /** Puts the door straight into the open or the closed state, without the movement. */
    setOpen(open) {
      target = open ? 1 : 0;
      progress = target;
      place();
    },

    /** Whether the door is on its way (opening or closing). */
    isMoving: () => progress !== target,

    /** Advances the tilt; a closing door opens again if the character steps into its path. */
    update(dt, playerX, playerZ) {
      if (target === 0 && progress > 0 && !canClose(playerX, playerZ)) target = 1;
      if (progress === target) return;
      const step = dt / TILT_SECONDS;
      progress = target > progress ? Math.min(target, progress + step) : Math.max(target, progress - step);
      place();
    },
  };
}

// Appliance doors and drawers (a freezer, a fridge, a cupboard): pieces of a furniture item that
// swing about a vertical hinge on one side of the closed door, slide straight out of the front (a
// drawer) or tip forward about a horizontal hinge along the bottom of the front (a flap). The piece is
// exported in its closed position, facing local +z (the front of the
// item). Unlike a building door its origin is not the hinge: the hinge is found from the piece's
// own box, so the item can be placed, turned and scaled freely.
const APPLIANCE_SWING_SECONDS = 0.9;
// How far (meters) in front of or behind a sliding door's panel the character may stand without
// counting as being in its way.
const SLIDING_DOOR_MARGIN = 0.2;

/**
 * Creates a door for every top-level object in `root` whose name starts with the prefix of one
 * of `specs`. While a door or drawer stands open it blocks the character where it is: it takes over
 * the collider of the piece (the entry of `colliders` with its name) or adds one of its own, which
 * is switched off while it moves and when it is closed.
 *
 * @param {THREE.Object3D} root
 * @param {{prefix: string, item: string, hinge?: 'left'|'right', hingeDepth?: number, angle?: number, slide?: number}[]} specs
 *   prefix: start of the piece's name; item: what the prompt calls it, the id of a hud.appliance message ("freezer"); a door has
 *   hinge: the side of the door the hinge is on, seen from the front (default right),
 *   hingeDepth: where the hinge axis lies between the back (0) and the front (1) of the piece,
 *   and angle: degrees the door opens by, outward; a drawer has slide: how far it comes out, in
 *   the piece's own units; a sliding door has slideSide: how far it moves toward the left seen from
 *   the front, in the piece's own units; a flap has tilt: the degrees its top edge tips forward by
 *   about a horizontal hinge along the bottom of its front (hingeDepth places that hinge between the
 *   back (0) and the front (1) of the piece)
 *
 * A piece counts as standing on the floor of the lowest piece of its copy of the item (pieces of
 * one item share the part of their name before "__"; those that lie within COPY_GAP of each other
 * form one copy, so the same item on another floor has a floor of its own), so a door set high in
 * a fridge can be used from the floor in front of it.
 * @returns {object[]}
 */
export function collectApplianceDoors(root, specs, colliders = []) {
  root.updateMatrixWorld(true);
  const itemOf = (object) => object.name.split('__')[0];
  const doorObjects = root.children.filter((object) => specs.some((s) => object.name.startsWith(s.prefix)));
  const items = new Set(doorObjects.map(itemOf));
  const pieces = root.children
    .filter((object) => items.has(itemOf(object)))
    .map((object) => ({ object, item: itemOf(object), box: new THREE.Box3().setFromObject(object) }));
  const floors = new Map();
  const unvisited = new Set(pieces);
  while (unvisited.size > 0) {
    const [start] = unvisited;
    unvisited.delete(start);
    const copy = [start];
    for (let i = 0; i < copy.length; i++) {
      const reach = copy[i].box.clone().expandByScalar(COPY_GAP);
      for (const other of unvisited) {
        if (other.item !== copy[i].item || !reach.intersectsBox(other.box)) continue;
        unvisited.delete(other);
        copy.push(other);
      }
    }
    const floor = Math.min(...copy.map((piece) => piece.box.min.y));
    for (const piece of copy) floors.set(piece.object, floor);
  }
  return doorObjects.map((object) => (
    createApplianceDoor(object, specs.find((s) => object.name.startsWith(s.prefix)), floors.get(object), colliders)
  ));
}

// The box of an object's geometry in the object's own (unscaled) coordinates.
function localBox(object) {
  const inverse = object.matrixWorld.clone().invert();
  const toObject = new THREE.Matrix4();
  const corner = new THREE.Vector3();
  const box = new THREE.Box3();
  object.traverse((mesh) => {
    if (!mesh.isMesh) return;
    mesh.geometry.computeBoundingBox();
    const g = mesh.geometry.boundingBox;
    toObject.multiplyMatrices(inverse, mesh.matrixWorld);
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? g.max.x : g.min.x, i & 2 ? g.max.y : g.min.y, i & 4 ? g.max.z : g.min.z).applyMatrix4(toObject);
      box.expandByPoint(corner);
    }
  });
  return box;
}

function createApplianceDoor(object, spec, floor, colliders) {
  const { item } = spec;
  const own = colliders.find((c) => c.name === object.name) || null;
  const blocker = own || { name: `${object.name}#open`, box: new THREE.Box3(), grid: null, padding: 0, walkIn: false, disabled: true };
  if (!own) colliders.push(blocker);
  const closedBox = own ? own.box : null;
  const closedGrid = own ? own.grid : null;
  let openShape = null;
  // Blocks where the piece stands open; closed, the piece's own collider is back (or none).
  const syncBlocker = (value) => {
    if (value === 1) {
      if (!openShape) openShape = currentShape(object);
      blocker.box = openShape.box;
      blocker.grid = openShape.grid;
      blocker.disabled = false;
    } else if (own) {
      blocker.box = closedBox;
      blocker.grid = closedGrid;
      blocker.disabled = value > 0;
    } else {
      blocker.disabled = true;
    }
  };
  const local = localBox(object);
  const closedWorldPosition = object.getWorldPosition(new THREE.Vector3());
  const closedQuaternion = object.quaternion.clone();
  const worldScale = object.getWorldScale(new THREE.Vector3());
  const front = new THREE.Vector3(0, 0, 1).applyQuaternion(object.getWorldQuaternion(new THREE.Quaternion()));

  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const panelCentre = centre.clone();
  const origin = new THREE.Vector3();
  let progress = 0;
  let target = 0;

  // moveTo(eased) puts the piece at `eased` (0 closed, 1 open) of its way; canClose(x, z) tells
  // whether the character stands clear of the area the piece sweeps.
  let moveTo;
  let canClose;
  let awayFrom;
  if (spec.slide !== undefined) {
    // A drawer slides straight out of the front by `slide` (in the piece's own units).
    const distance = spec.slide * worldScale.z;
    const halfDepth = (local.max.z - local.min.z) * worldScale.z / 2;
    const halfWidth = (local.max.x - local.min.x) * worldScale.x / 2;
    const frontLength = Math.hypot(front.x, front.z) || 1;
    awayFrom = () => ({ x: front.x / frontLength, z: front.z / frontLength });
    canClose = (x, z) => {
      const dx = x - centre.x;
      const dz = z - centre.z;
      const ahead = dx * front.x + dz * front.z;
      const sideways = Math.abs(dx * front.z - dz * front.x);
      return !(ahead > halfDepth - CLEAR_MARGIN && ahead < halfDepth + distance + CLEAR_MARGIN && sideways < halfWidth + CLEAR_MARGIN);
    };
    moveTo = (eased) => {
      origin.copy(closedWorldPosition).addScaledVector(front, distance * eased);
      object.position.copy(object.parent.worldToLocal(origin));
      panelCentre.copy(centre).addScaledVector(front, distance * eased);
    };
  } else if (spec.slideSide !== undefined) {
    // A sliding door moves along its own width, toward the left seen from the front, by `slideSide`
    // (in the piece's own units); it runs in a track next to a fixed panel.
    const distance = spec.slideSide * worldScale.x;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(object.getWorldQuaternion(new THREE.Quaternion()));
    right.y = 0;
    right.normalize();
    const frontLength = Math.hypot(front.x, front.z) || 1;
    const ahead = { x: front.x / frontLength, z: front.z / frontLength };
    const halfWidth = (local.max.x - local.min.x) * worldScale.x / 2;
    const halfDepth = (local.max.z - local.min.z) * worldScale.z / 2;
    awayFrom = () => ({ x: ahead.x, z: ahead.z });
    canClose = (x, z) => {
      const dx = x - centre.x;
      const dz = z - centre.z;
      const along = dx * right.x + dz * right.z;
      const across = Math.abs(dx * ahead.x + dz * ahead.z);
      return !(across < halfDepth + SLIDING_DOOR_MARGIN && along > -distance - halfWidth - SLIDING_DOOR_MARGIN && along < halfWidth + SLIDING_DOOR_MARGIN);
    };
    moveTo = (eased) => {
      origin.copy(closedWorldPosition).addScaledVector(right, -distance * eased);
      object.position.copy(object.parent.worldToLocal(origin));
      panelCentre.copy(centre).addScaledVector(right, -distance * eased);
    };
  } else if (spec.tilt !== undefined) {
    // A flap hangs from a horizontal hinge along the bottom of its front and tips forward by `tilt`
    // degrees: its top edge swings out and down.
    const { hingeDepth = 0.9 } = spec;
    const axis = new THREE.Vector3(1, 0, 0).applyQuaternion(object.getWorldQuaternion(new THREE.Quaternion())).normalize();
    const maxTurn = THREE.MathUtils.degToRad(spec.tilt);
    const pivot = object.localToWorld(new THREE.Vector3(0, local.min.y, local.min.z + (local.max.z - local.min.z) * hingeDepth));
    const toMiddle = centre.clone().sub(pivot);
    const toOrigin = closedWorldPosition.clone().sub(pivot);
    const frontLength = Math.hypot(front.x, front.z) || 1;
    const ahead = { x: front.x / frontLength, z: front.z / frontLength };
    const reach = (local.max.y - local.min.y) * worldScale.y;
    const halfWidth = (local.max.x - local.min.x) * worldScale.x / 2;
    awayFrom = () => ({ x: ahead.x, z: ahead.z });
    canClose = (x, z) => {
      const dx = x - pivot.x;
      const dz = z - pivot.z;
      const out = dx * ahead.x + dz * ahead.z;
      const sideways = Math.abs(dx * ahead.z - dz * ahead.x);
      return !(out > -SIDE_MARGIN && out < reach + CLEAR_MARGIN && sideways < halfWidth + CLEAR_MARGIN);
    };
    moveTo = (eased) => {
      const turn = maxTurn * eased;
      _tilt.setFromAxisAngle(axis, turn);
      object.quaternion.copy(closedQuaternion).premultiply(_tilt);
      origin.copy(toOrigin).applyAxisAngle(axis, turn).add(pivot);
      object.position.copy(object.parent.worldToLocal(origin));
      panelCentre.copy(toMiddle).applyAxisAngle(axis, turn).add(pivot);
    };
  } else {
    // A door turns about a vertical hinge on one side.
    const { hinge: side = 'right', hingeDepth = 0.5 } = spec;
    const openAngle = THREE.MathUtils.degToRad(spec.angle) * (side === 'left' ? -1 : 1);
    const pivot = object.localToWorld(new THREE.Vector3(
      side === 'left' ? local.min.x : local.max.x,
      0,
      local.min.z + (local.max.z - local.min.z) * hingeDepth,
    ));
    const toMiddle = centre.clone().sub(pivot);
    const toOrigin = closedWorldPosition.clone().sub(pivot);
    const width = Math.max(size.x, size.z);
    awayFrom = (x, z) => {
      const length = Math.hypot(x - pivot.x, z - pivot.z);
      return length > 1e-3 ? { x: (x - pivot.x) / length, z: (z - pivot.z) / length } : { x: front.x, z: front.z };
    };
    // The door sweeps from its closed position along the leaf toward the front.
    const leafLength = Math.hypot(toMiddle.x, toMiddle.z) || 1;
    const leafX = toMiddle.x / leafLength;
    const leafZ = toMiddle.z / leafLength;
    canClose = (x, z) => {
      const dx = x - pivot.x;
      const dz = z - pivot.z;
      const along = dx * leafX + dz * leafZ;
      return !(Math.hypot(dx, dz) < width + CLEAR_MARGIN && along > -SIDE_MARGIN && dx * front.x + dz * front.z > -SIDE_MARGIN);
    };
    moveTo = (eased) => {
      const turn = openAngle * eased;
      _swing.setFromAxisAngle(_up, turn);
      object.quaternion.copy(closedQuaternion).premultiply(_swing);
      origin.copy(toOrigin).applyAxisAngle(_up, turn).add(pivot);
      object.position.copy(object.parent.worldToLocal(origin));
      panelCentre.copy(toMiddle).applyAxisAngle(_up, turn).add(pivot);
    };
  }

  return {
    name: object.name,
    object,
    centre,
    panelCentre,
    bottom: floor,

    /** The world matrix of the piece when it is closed. */
    closedMatrix: () => closedWorldMatrix(object, closedWorldPosition, closedQuaternion),

    /** The prompt to show while the character stands by this door: a message id and its parameters (see the hud.prompt messages). */
    prompt() {
      return { id: target === 0 ? 'hud.prompt.appliance_open' : 'hud.prompt.appliance_close', params: { item: t(`hud.appliance.${item}`) } };
    },

    /** Whether the character at (x, z) stands out of the area the door or drawer sweeps. */
    isClear: canClose,

    /** The unit direction in which the character at (x, z) steps to get out of the way. */
    awayDirection: awayFrom,

    /** Opens the door, or closes it if the character is clear of its swing; returns whether anything changed. */
    toggle(x, z) {
      if (target === 0) {
        target = 1;
        return true;
      }
      if (!canClose(x, z)) return false;
      target = 0;
      return true;
    },

    /** Whether the door or drawer is open or opening (false: closed or closing). */
    isOpen: () => target === 1,

    /** Puts the door or drawer straight into the open or the closed state, without the movement. */
    setOpen(open) {
      target = open ? 1 : 0;
      progress = target;
      moveTo(progress * progress * (3 - 2 * progress));
      syncBlocker(progress);
    },

    /** Whether the door or drawer is on its way (opening or closing). */
    isMoving: () => progress !== target,

    /** Advances the movement; a closing door opens again if the character steps into its path. */
    update(dt, playerX, playerZ) {
      if (target === 0 && progress > 0 && !canClose(playerX, playerZ)) target = 1;
      if (progress === target) return;
      const step = dt / APPLIANCE_SWING_SECONDS;
      progress = target > progress ? Math.min(target, progress + step) : Math.max(target, progress - step);
      moveTo(progress * progress * (3 - 2 * progress));
      syncBlocker(progress);
    },
  };
}

/**
 * Whether the character can use `door` from where they stand: close enough to it (to the middle
 * of the closed door or of the panel as it stands now), at its floor level, and with nothing
 * (a wall) between them.
 *
 * @param {object} door
 * @param {number} x Character world X
 * @param {number} y Character world Y (feet)
 * @param {number} z Character world Z
 * @param {(fromX: number, fromZ: number, toX: number, toZ: number) => boolean} [canReach] Whether nothing stands between the character and the point
 */
export function canReachDoor(door, x, y, z, canReach = null) {
  if (Math.abs(y - door.bottom) > REACH_HEIGHT) return false;
  const toCentre = Math.hypot(x - door.centre.x, z - door.centre.z);
  const toPanel = Math.hypot(x - door.panelCentre.x, z - door.panelCentre.z);
  if (Math.min(toCentre, toPanel) >= REACH) return false;
  const near = toPanel < toCentre ? door.panelCentre : door.centre;
  return !canReach || canReach(x, z, near.x, near.z);
}
