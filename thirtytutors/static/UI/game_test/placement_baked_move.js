// Moving, turning and resizing the objects that are already baked into the house, in the placement
// mode (the objects the dot picks, see placement_baked.js).
//
// Select a house object with the dot and the keys of the placed pieces work on it: arrows move it in a straight
// line (away from / toward the camera, to its right / left) along a world axis or along the object's own axes,
// as the "Arrows" button of the panel says (placement_axes.js), R / F up / down, [ / ] rotate, ; / '
// smaller / bigger, , . U I
// tilt (this object only), 0 upright again, Enter drops it onto the surface below. G (whole set / one
// piece), Z (what ; and ' resize: everything / width / depth / height, the last three along the selected
// object and the pieces of its set that point the same way),
// X (fine steps) and Shift (faster) are the same settings as for the placed pieces. The pieces of a
// furniture item that touch each other (a bed with its mattress, blanket and pillows) are one set.
// The parts of the house (windows, cabinets, tables) are moved one by one; doors, the ceiling and the
// roof cannot be moved.
//
// The object really moves, so the placement shows exactly what the house will look like. Its
// collider, seats and E doors stay where they were until the house file is exported again.
//
// The moved objects are saved in the placement JSON under "moved": one entry per object with its
// world position, yaw, pitch, roll and size in the format of the placed pieces. The name is the
// object's name in the game: the duplicate suffix ".001" that Blender adds arrives as "001".

import * as THREE from "three";
import { isLabelable } from './placement_labels.js';
import { snappedForward } from './placement_axes.js';

const MOVE_SPEED = { normal: 0.3, fast: 1.2, fine: 0.05 };     // meters/second
const ROTATE_SPEED = { normal: 1.0, fast: 3.0, fine: 0.2 };    // radians/second
const SCALE_RATE = { normal: 0.4, fast: 1.2, fine: 0.08 };     // e-folds/second
const MIN_SCALE = 0.1;             // smallest and biggest size relative to the original
const MAX_SCALE = 10;
const SET_GAP = 0.12;              // meters: pieces closer than this to each other belong to one set
const RAY_START_ABOVE = 0.05;      // meters above an object's top where the drop ray starts
const RAY_LENGTH = 8;
const CHANGED = { position: 1e-4, angle: 1e-4, scale: 1e-5 };
const NOT_MOVABLE = /^(Garage)?Door_|^Shell__(ceiling|roof)/;
const MOVE_KEYS = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyR', 'KeyF',
  'BracketLeft', 'BracketRight', 'Semicolon', 'Quote', 'Comma', 'Period', 'KeyU', 'KeyI',
]);
const AXES = ['everything', 'width', 'depth', 'height'];
const AXIS_KEYS = [null, 'x', 'z', 'y'];
const UP = new THREE.Vector3(0, 1, 0);
const AXIS_VECTORS = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
const ALIGNED = 0.98;              // |cos| a piece's own axis needs to follow the stretched direction

function round(value) {
  return Math.round(value * 10000) / 10000;
}

function itemOf(name) {
  return name.includes('__') ? name.split('__')[0] : name.replace(/\.?\d{3}$/, '');
}

function element(tag, css, text) {
  const node = document.createElement(tag);
  if (css) node.style.cssText = css;
  if (text !== undefined) node.textContent = text;
  return node;
}

const BUTTON_CSS = 'padding:3px 8px;margin:2px 4px 2px 0;font-size:12px;cursor:pointer;background:#3a4560;color:#ede9e3;border:1px solid #4c597a;border-radius:3px';

function button(label, onClick) {
  const node = element('button', BUTTON_CSS, label);
  node.addEventListener('click', () => {
    node.blur();
    onClick();
  });
  return node;
}

// Position, orientation (as a quaternion and as YXZ angles) and size of an object in the world.
function worldState(node) {
  node.updateWorldMatrix(true, false);
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  node.matrixWorld.decompose(position, quaternion, scale);
  return { position, quaternion, scale, euler: new THREE.Euler().setFromQuaternion(quaternion, 'YXZ') };
}

// The world transform of an object in the format of a placed piece.
function worldEntry(node) {
  const { position, scale, euler } = worldState(node);
  const even = Math.abs(scale.x - scale.y) < 1e-6 && Math.abs(scale.y - scale.z) < 1e-6;
  return {
    x: round(position.x), y: round(position.y), z: round(position.z),
    yaw: round(euler.y),
    pitch: round(euler.x) || undefined,
    roll: round(euler.z) || undefined,
    scale: even ? round(scale.x) : [round(scale.x), round(scale.y), round(scale.z)],
  };
}

function setWorldPosition(node, point) {
  node.position.copy(node.parent.worldToLocal(point.clone()));
}

function setWorldQuaternion(node, quaternion) {
  const parent = node.parent.getWorldQuaternion(new THREE.Quaternion());
  node.quaternion.copy(parent.invert().multiply(quaternion));
}

function setWorldTransform(node, entry, delta) {
  node.parent.updateWorldMatrix(true, false);
  setWorldPosition(node, new THREE.Vector3(entry.x + delta.x, entry.y + delta.y, entry.z + delta.z));
  setWorldQuaternion(node, new THREE.Quaternion().setFromEuler(new THREE.Euler(entry.pitch || 0, entry.yaw || 0, entry.roll || 0, 'YXZ')));
  const scale = Array.isArray(entry.scale) ? new THREE.Vector3(entry.scale[0], entry.scale[1], entry.scale[2]) : new THREE.Vector3().setScalar(entry.scale || 1);
  node.scale.copy(scale.divide(node.parent.getWorldScale(new THREE.Vector3())));
}

function isInside(object, ancestor) {
  for (let node = object; node; node = node.parent) if (node === ancestor) return true;
  return false;
}

function boxOf(node) {
  return new THREE.Box3().setFromObject(node);
}

// Changes the YXZ angles of an object's orientation with `change(euler)`, turning the object about the
// centre of its box (the origin of an object can lie far from its geometry).
function reorient(node, change) {
  const centre = boxOf(node).getCenter(new THREE.Vector3());
  const before = worldState(node).quaternion;
  const euler = new THREE.Euler().setFromQuaternion(before, 'YXZ');
  change(euler);
  const after = new THREE.Quaternion().setFromEuler(euler);
  const delta = after.clone().multiply(before.clone().invert());
  setWorldPosition(node, node.getWorldPosition(new THREE.Vector3()).sub(centre).applyQuaternion(delta).add(centre));
  setWorldQuaternion(node, after);
}

// Stretches a set along the width ('x'), depth ('z') or height ('y') of the selected object: the pieces
// whose own axis points that way are scaled and all pieces move apart along it, about the middle of the
// set and its bottom. Nothing happens if a scale would leave its limits (`withinLimits(object, key, factor)`).
function stretchSet(members, selected, key, factor, withinLimits) {
  const direction = key === 'y' ? UP.clone() : AXIS_VECTORS[key].clone().applyQuaternion(worldState(selected).quaternion);
  const scaled = [];
  for (const o of members) {
    let localKey = null;
    if (o === selected) {
      localKey = key;
    } else {
      const quaternion = worldState(o).quaternion;
      let best = ALIGNED;
      for (const k of ['x', 'y', 'z']) {
        const cos = Math.abs(AXIS_VECTORS[k].clone().applyQuaternion(quaternion).dot(direction));
        if (cos > best) {
          best = cos;
          localKey = k;
        }
      }
    }
    if (localKey) {
      if (!withinLimits(o, localKey, factor)) return;
      scaled.push([o, localKey]);
    }
  }
  const union = new THREE.Box3();
  members.forEach((o) => union.expandByObject(o));
  const pivot = union.getCenter(new THREE.Vector3());
  pivot.y = union.min.y;
  for (const o of members) {
    const point = o.getWorldPosition(new THREE.Vector3());
    point.addScaledVector(direction, point.clone().sub(pivot).dot(direction) * (factor - 1));
    setWorldPosition(o, point);
  }
  for (const [o, k] of scaled) o.scale[k] *= factor;
}

// Scales an object along one of its own axes ('x', 'y' or 'z') while the middle and the bottom of its
// box stay where they are.
function stretch(node, key, factor) {
  const before = boxOf(node);
  node.scale[key] *= factor;
  node.updateWorldMatrix(false, false);
  const after = boxOf(node);
  const point = node.getWorldPosition(new THREE.Vector3());
  point.x += (before.min.x + before.max.x - after.min.x - after.max.x) / 2;
  point.z += (before.min.z + before.max.z - after.min.z - after.max.z) / 2;
  point.y += before.min.y - after.min.y;
  setWorldPosition(node, point);
}

/**
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {THREE.Camera} options.camera
 * @param {HTMLElement} options.parent The panel the section is added to
 * @param {(text: string) => void} options.setStatus
 * @param {() => ({root: THREE.Object3D, itemNames: Set<string>} | null)} options.getScope As in placement_baked.js
 * @param {() => (THREE.Object3D | null)} options.getSelected The selected house object
 * @param {() => Map<string, THREE.Object3D>} options.getNamed The house objects by their name in the game
 * @param {() => ({heightAt: Function})} options.getGround
 * @param {() => ({groupMode: boolean, axisMode: number, fine: boolean, shift: boolean})} options.getOptions
 *   The settings the placed pieces use: whole set / one piece, what ; and ' resize, fine steps, faster
 * @param {() => void} options.onToggleSet Switches between the whole set and one piece
 * @param {() => void} options.onChange Called after the objects changed (to save them)
 */
export function createBakedMover({ scene, camera, parent, setStatus, getScope, getSelected, getNamed, getGround, getOptions, onToggleSet, onChange }) {
  const originals = new Map();     // house object -> how it stands in the loaded house (local and world)
  const held = new Set();
  const forward = new THREE.Vector3();
  const downRay = new THREE.Raycaster();
  let cache = { node: null, list: [] };
  let setHelper = null;

  // --- Panel section
  const section = element('div', 'margin-top:8px;padding-top:6px;border-top:1px solid #4c597a');
  parent.appendChild(section);
  section.appendChild(element('div', 'font-weight:600;margin-bottom:4px', 'House objects (move, delete)'));
  const readout = element('div', 'margin:4px 0;color:#66ccff;white-space:pre-line', 'Select a house object with the dot first.');
  section.appendChild(readout);
  const setButton = button('Whole set', () => onToggleSet());
  section.appendChild(setButton);
  section.appendChild(button('Put back', () => putBack()));

  // --- Targets
  function target() {
    const node = getSelected();
    const scope = getScope();
    if (!node || !scope) return null;
    const inHouse = node.parent === scope.root || node.parent === scope.root.parent;
    return { node, scope, movable: inHouse && !NOT_MOVABLE.test(node.name) };
  }

  // The objects that move together with `node`: the pieces of its furniture item that touch each
  // other while "whole set" mode is on, otherwise just the object.
  function membersOf(node, scope) {
    if (!getOptions().groupMode || node.parent === scope.root) return [node];
    if (cache.node === node) return cache.list;
    const item = itemOf(node.name);
    const pieces = scope.root.parent.children
      .filter((o) => o !== scope.root && o.visible && itemOf(o.name) === item && isLabelable(o.name, scope.itemNames) && !NOT_MOVABLE.test(o.name))
      .map((object) => ({ object, box: new THREE.Box3().setFromObject(object) }));
    const first = pieces.find((p) => p.object === node);
    const list = [node];
    if (first) {
      const open = new Set(pieces);
      open.delete(first);
      const queue = [first];
      for (let i = 0; i < queue.length; i++) {
        const reach = queue[i].box.clone().expandByScalar(SET_GAP);
        for (const other of [...open]) {
          if (!reach.intersectsBox(other.box)) continue;
          open.delete(other);
          queue.push(other);
          list.push(other.object);
        }
      }
    }
    cache = { node, list };
    return list;
  }

  function remember(node) {
    if (originals.has(node)) return;
    originals.set(node, {
      position: node.position.clone(),
      quaternion: node.quaternion.clone(),
      scale: node.scale.clone(),
      world: worldState(node),
    });
  }

  function isChanged(node, original) {
    const now = worldState(node);
    return now.position.distanceTo(original.world.position) > CHANGED.position
      || now.quaternion.angleTo(original.world.quaternion) > CHANGED.angle
      || now.scale.distanceTo(original.world.scale) > CHANGED.scale;
  }

  function putOriginalBack(node) {
    const original = originals.get(node);
    if (!original) return;
    node.position.copy(original.position);
    node.quaternion.copy(original.quaternion);
    node.scale.copy(original.scale);
    originals.delete(node);
  }

  // --- Readout and helpers
  function refreshHelper() {
    if (setHelper) {
      scene.remove(setHelper);
      setHelper.geometry.dispose();
      setHelper = null;
    }
    const current = target();
    if (current && current.movable && membersOf(current.node, current.scope).length > 1) {
      setHelper = new THREE.Box3Helper(new THREE.Box3(), 0x66ccff);
      scene.add(setHelper);
    }
  }

  function refreshReadout() {
    const current = target();
    const { groupMode, axisMode, fine } = getOptions();
    setButton.textContent = groupMode ? 'Whole set (G)' : 'One piece (G)';
    if (!current) {
      readout.textContent = 'Select a house object with the dot first.';
      return;
    }
    const { node, scope, movable } = current;
    const state = worldState(node);
    const original = originals.get(node);
    const ratio = original ? state.scale.clone().divide(original.world.scale) : new THREE.Vector3(1, 1, 1);
    const degrees = (radians) => (radians * 180 / Math.PI).toFixed(0);
    const lines = [node.name];
    if (!movable) {
      lines.push(node.parent !== scope.root && node.parent !== scope.root.parent
        ? 'Attached to a door or drawer: it moves with it.'
        : 'Doors, the ceiling and the roof cannot be moved.');
    } else {
      lines.push(`x ${state.position.x.toFixed(3)}  y ${state.position.y.toFixed(3)}  z ${state.position.z.toFixed(3)}`);
      lines.push(`turn ${degrees(state.euler.y)} deg  tilt ${degrees(state.euler.x)}/${degrees(state.euler.z)} deg  size w ${ratio.x.toFixed(2)} h ${ratio.y.toFixed(2)} d ${ratio.z.toFixed(2)}  resizing: ${AXES[axisMode]} (Z)${fine ? '  (fine steps)' : ''}`);
      const count = membersOf(node, scope).length;
      if (count > 1) lines.push(`set of ${count}: moving the whole set (G)`);
      else if (node.parent !== scope.root) lines.push('moving this piece only');
      if (original && isChanged(node, original)) lines.push('MOVED from its place in the house file');
    }
    readout.textContent = lines.join('\n');
  }

  function putBack() {
    const current = target();
    if (!current) return;
    for (const node of membersOf(current.node, current.scope)) putOriginalBack(node);
    refreshReadout();
    onChange();
    setStatus('Put back where it stands in the house file.');
  }

  function dropMembers(members, scope) {
    const boxes = members.map((node) => new THREE.Box3().setFromObject(node, true));
    let lowest = 0;
    boxes.forEach((box, i) => { if (box.min.y < boxes[lowest].min.y) lowest = i; });
    const meshes = [];
    const collect = (root) => root.traverseVisible((object) => {
      if (object.isMesh && !members.some((m) => isInside(object, m))) meshes.push(object);
    });
    collect(scope.root);
    for (const child of scope.root.parent.children) {
      if (child !== scope.root && isLabelable(child.name, scope.itemNames)) collect(child);
    }
    const at = boxes[lowest].getCenter(new THREE.Vector3());
    const fromY = boxes[lowest].max.y + RAY_START_ABOVE;
    downRay.set(new THREE.Vector3(at.x, fromY, at.z), new THREE.Vector3(0, -1, 0));
    downRay.far = RAY_LENGTH;
    const hit = downRay.intersectObjects(meshes, false)[0];
    const y = hit ? hit.point.y : getGround().heightAt(at.x, at.z, fromY);
    if (y === null || y === undefined) {
      setStatus('Nothing found below this object.');
      return;
    }
    const dy = y - boxes[lowest].min.y;
    for (const node of members) {
      const point = node.getWorldPosition(new THREE.Vector3());
      point.y += dy;
      setWorldPosition(node, point);
    }
  }

  function handleKeyDown(e) {
    const current = target();
    if (!current || !current.movable) return false;
    if (MOVE_KEYS.has(e.code)) {
      e.preventDefault();
      held.add(e.code);
      return true;
    }
    if (e.repeat && ['Enter', 'Digit0'].includes(e.code)) {
      e.preventDefault();
      return true;
    }
    switch (e.code) {
      case 'Enter': {
        e.preventDefault();
        const members = membersOf(current.node, current.scope);
        members.forEach(remember);
        dropMembers(members, current.scope);
        onChange();
        return true;
      }
      case 'Digit0': {
        remember(current.node);
        reorient(current.node, (euler) => {
          euler.x = 0;
          euler.z = 0;
        });
        onChange();
        return true;
      }
      default:
        return false;
    }
  }

  function applyKeys(current, dt) {
    const { node, scope } = current;
    const { axisMode, fine, shift, itemAxes } = getOptions();
    const mode = shift ? 'fast' : fine ? 'fine' : 'normal';
    snappedForward(camera, forward, itemAxes ? worldState(node).euler.y : null);
    let along = 0, across = 0, up = 0, turn = 0, size = 0;
    if (held.has('ArrowUp')) along += 1;
    if (held.has('ArrowDown')) along -= 1;
    if (held.has('ArrowRight')) across += 1;
    if (held.has('ArrowLeft')) across -= 1;
    if (held.has('KeyR')) up += 1;
    if (held.has('KeyF')) up -= 1;
    if (held.has('BracketLeft')) turn += 1;
    if (held.has('BracketRight')) turn -= 1;
    if (held.has('Quote')) size += 1;
    if (held.has('Semicolon')) size -= 1;
    const members = membersOf(node, scope);
    members.forEach(remember);
    const step = MOVE_SPEED[mode] * dt;
    const dx = (forward.x * along - forward.z * across) * step;
    const dz = (forward.z * along + forward.x * across) * step;
    const dy = up * step;
    const angle = turn * ROTATE_SPEED[mode] * dt;
    let factor = size ? Math.exp(size * SCALE_RATE[mode] * dt) : 1;
    const withinLimits = (object, key, by) => {
      const ratio = object.scale[key] * by / originals.get(object).scale[key];
      return ratio >= MIN_SCALE && ratio <= MAX_SCALE;
    };
    if (AXIS_KEYS[axisMode]) {
      if (factor !== 1) {
        if (members.length === 1) {
          if (withinLimits(node, AXIS_KEYS[axisMode], factor)) stretch(node, AXIS_KEYS[axisMode], factor);
        } else {
          stretchSet(members, node, AXIS_KEYS[axisMode], factor, withinLimits);
        }
      }
      factor = 1;
    } else if (!members.every((o) => ['x', 'y', 'z'].every((key) => withinLimits(o, key, factor)))) {
      factor = 1;
    }
    const points = members.map((o) => o.getWorldPosition(new THREE.Vector3()));
    const union = new THREE.Box3();
    members.forEach((o) => union.expandByObject(o));
    const pivot = union.getCenter(new THREE.Vector3());
    const baseY = union.min.y;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const turned = new THREE.Quaternion().setFromAxisAngle(UP, angle);
    members.forEach((o, i) => {
      const p = points[i];
      const rx = p.x - pivot.x;
      const rz = p.z - pivot.z;
      p.set(
        pivot.x + (rx * cos + rz * sin) * factor + dx,
        baseY + (p.y - baseY) * factor + dy,
        pivot.z + (-rx * sin + rz * cos) * factor + dz,
      );
      setWorldPosition(o, p);
      if (angle) setWorldQuaternion(o, worldState(o).quaternion.premultiply(turned));
      if (factor !== 1) o.scale.multiplyScalar(factor);
    });
    const tilt = ROTATE_SPEED[mode] * dt;
    const tiltX = (held.has('Comma') ? tilt : 0) - (held.has('Period') ? tilt : 0);
    const tiltZ = (held.has('KeyU') ? tilt : 0) - (held.has('KeyI') ? tilt : 0);
    if (tiltX || tiltZ) {
      reorient(node, (euler) => {
        euler.x += tiltX;
        euler.z += tiltZ;
      });
    }
    onChange();
  }

  return {
    /** The section of the panel: the delete controls are added to it. */
    section,
    handleKeyDown,

    handleKeyUp(e) {
      held.delete(e.code);
    },

    /** Called when the selected house object or the set / piece setting changes. */
    onSelectionChange() {
      held.clear();
      cache = { node: null, list: [] };
      refreshHelper();
      refreshReadout();
    },

    /** The objects the movement keys work on now (the selected object, or its whole set); empty if it cannot be moved. */
    selectedMembers() {
      const current = target();
      return current && current.movable ? membersOf(current.node, current.scope) : [];
    },

    /** The world transform of a house object in the format of a placed piece. */
    worldEntry,

    update(dt) {
      const current = target();
      if (!current) return;
      if (current.movable && held.size) applyKeys(current, dt);
      if (setHelper) {
        setHelper.box.makeEmpty();
        for (const o of membersOf(current.node, current.scope)) setHelper.box.expandByObject(o);
      }
      refreshReadout();
    },

    /** The house objects that stand somewhere else than in the loaded house, for the placement JSON. */
    exported() {
      const list = [];
      for (const [node, original] of originals) {
        if (isChanged(node, original)) list.push({ name: node.name, ...worldEntry(node) });
      }
      return list.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    },

    /** Puts saved objects where they were left; `delta` is how far the city moved since they were saved. */
    restore(list, delta = { x: 0, y: 0, z: 0 }) {
      if (!Array.isArray(list)) return 0;
      const named = getNamed();
      let applied = 0;
      for (const entry of list) {
        const node = named.get(entry.name);
        if (!node || NOT_MOVABLE.test(node.name)) {
          console.warn(`[placement] no house object that can be moved is called ${entry.name}`);
          continue;
        }
        remember(node);
        setWorldTransform(node, entry, delta);
        applied += 1;
      }
      return applied;
    },

    /** Every house object back where it stands in the loaded house. */
    reset() {
      for (const node of [...originals.keys()]) putOriginalBack(node);
      held.clear();
      refreshReadout();
    },
  };
}
