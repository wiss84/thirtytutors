// Items that follow a door or a drawer, in the placement mode: L attaches the selected item (a placed
// one or a house object) to the door or drawer it lies in or against (a pair of socks in an open drawer, a handle or a sign on a
// door), or detaches it again. An attached item keeps its place relative to that door or drawer, so it
// moves with it when the door swings or the drawer slides, in the preview (O for placed pieces, E for
// the doors and drawers of the house) and in the game after the house is built.
//
// The door or drawer is the one whose box (widened by MARGIN) contains the middle of the item; with
// several, the smallest. It can be a door or drawer of the house or a placed piece with an entry in
// applianceDoors (room.js). The item is saved in the position it has while the door or drawer is
// closed, whatever state it was in when the item was attached or moved, together with an "attach" field
// that names the door or drawer ({ to: name in the game } or { placed: id of the placed piece });
// the Blender place script then makes the item a child of that object.
//
// A house object (a pair of shoes baked into a cabinet) is attached the same way. It is saved under
// "moved" in the JSON, in its closed position, with the same "attach" field, and the Blender place
// script makes it a child of the door or drawer. Doors, the ceiling and the roof cannot be attached.
//
// Moving, turning, resizing or dropping an attached item changes its place relative to the door or
// drawer; the item follows the door or drawer from there.

import * as THREE from "three";

const MARGIN = 0.06;       // meters the middle of an item may lie outside the box of its door or drawer
const SAME = 1e-5;

function element(tag, css, text) {
  const node = document.createElement(tag);
  if (css) node.style.cssText = css;
  if (text !== undefined) node.textContent = text;
  return node;
}

const BUTTON_CSS = 'padding:3px 8px;margin:2px 4px 2px 0;font-size:12px;cursor:pointer;background:#3a4560;color:#ede9e3;border:1px solid #4c597a;border-radius:3px';

function sameMatrix(a, b) {
  for (let i = 0; i < 16; i++) if (Math.abs(a.elements[i] - b.elements[i]) > SAME) return false;
  return true;
}

// The name of an item in messages: a placed piece's name, or a house object's name in the game.
function labelOf(item) {
  return item.userData.piece || item.name;
}

// Sets the world matrix of an item whatever the transform of its parent is.
function setWorldMatrix(item, world) {
  item.parent.updateWorldMatrix(true, false);
  item.parent.matrixWorld.clone().invert().multiply(world).decompose(item.position, item.quaternion, item.scale);
  item.updateMatrixWorld(true);
}

/**
 * @param {object} options
 * @param {HTMLElement} options.parent The panel the section is added to
 * @param {(text: string) => void} options.setStatus
 * @param {() => (THREE.Object3D | null)} options.getSelected The selected placed item or house object
 * @param {(item: THREE.Object3D) => boolean} options.isAttachable Whether the item may be attached (false for doors, the ceiling and the roof)
 * @param {() => THREE.Object3D[]} options.getPlaced All placed pieces
 * @param {() => object[]} options.getDoors The doors and drawers of the house (collectDoors / collectApplianceDoors in doors.js)
 * @param {(piece: THREE.Object3D) => (object | null)} options.doorOf The door of a placed piece with an entry in applianceDoors, or null
 * @param {() => void} options.onChange Called after an attachment changed (to save it)
 */
export function createAttach({ parent, setStatus, getSelected, getPlaced, getDoors, doorOf, isAttachable, onChange }) {
  // item -> { carrier: { object, closed(), name, baked }, relative: Matrix4, applied: Matrix4 }
  const links = new Map();

  // --- Panel section
  const section = element('div', 'margin-top:8px;padding-top:6px;border-top:1px solid #4c597a');
  parent.appendChild(section);
  section.appendChild(element('div', 'font-weight:600;margin-bottom:4px', 'Attach to doors and drawers'));
  const readout = element('div', 'margin:4px 0;color:#ffcc66;white-space:pre-line', 'Select an item first.');
  section.appendChild(readout);
  const attachButton = element('button', BUTTON_CSS, 'Attach / detach (L)');
  attachButton.addEventListener('click', () => {
    attachButton.blur();
    toggle();
  });
  section.appendChild(attachButton);
  section.appendChild(element('div', 'margin-top:4px;color:#a9b0bd;line-height:1.5;white-space:pre-line', [
    'L attaches the selected item to the door or drawer it lies in or against, or detaches it. Open the',
    'drawer or door first if the item is inside it (O for placed pieces, E for the house), place the item,',
    'then press L: it follows the door or drawer from then on and is saved in the closed position.',
  ].join('\n')));

  function refresh() {
    const item = getSelected();
    if (!item) {
      readout.textContent = 'Select an item first.';
      return;
    }
    const entry = links.get(item);
    readout.textContent = entry
      ? `${labelOf(item)} follows ${entry.carrier.name}`
      : `${labelOf(item)} is not attached to a door or drawer`;
  }

  // The door or drawer that contains the middle of the item: the smallest one if several do.
  function findCarrier(item) {
    item.updateMatrixWorld(true);
    const centre = new THREE.Box3().setFromObject(item).getCenter(new THREE.Vector3());
    let best = null;
    let bestVolume = Infinity;
    const consider = (object, make) => {
      if (object === item) return;
      const box = new THREE.Box3().setFromObject(object).expandByScalar(MARGIN);
      if (!box.containsPoint(centre)) return;
      const size = box.getSize(new THREE.Vector3());
      const volume = size.x * size.y * size.z;
      if (volume >= bestVolume) return;
      const carrier = make();
      if (!carrier) return;
      best = carrier;
      bestVolume = volume;
    };
    for (const door of getDoors()) {
      consider(door.object, () => ({ object: door.object, closed: () => door.closedMatrix(), name: door.object.name, baked: true }));
    }
    for (const piece of getPlaced()) {
      if (piece.userData.file === '__cut') continue;
      consider(piece, () => (doorOf(piece)
        ? { object: piece, closed: () => doorOf(piece).closedMatrix(), name: piece.userData.piece, baked: false }
        : null));
    }
    return best;
  }

  function link(item, carrier) {
    item.updateMatrixWorld(true);
    carrier.object.updateMatrixWorld(true);
    links.set(item, {
      carrier,
      relative: carrier.object.matrixWorld.clone().invert().multiply(item.matrixWorld),
      applied: item.matrixWorld.clone(),
    });
  }

  function toggle() {
    const item = getSelected();
    if (!item) {
      setStatus('Select an item first.');
      return;
    }
    if (links.has(item)) {
      links.delete(item);
      refresh();
      onChange();
      setStatus(`${labelOf(item)} is detached.`);
      return;
    }
    if (!isAttachable(item)) {
      setStatus('Doors, the ceiling and the roof cannot be attached to a door or drawer.');
      return;
    }
    const carrier = findCarrier(item);
    if (!carrier) {
      setStatus('No door or drawer around this item: open the drawer (or put the item against the door) first, then press L.');
      return;
    }
    link(item, carrier);
    refresh();
    onChange();
    setStatus(`${labelOf(item)} now follows ${carrier.name}. It is saved in the closed position.`);
  }

  return {
    toggle,

    /** Keeps the attached items with their doors and drawers; call every frame after the doors moved. */
    update() {
      for (const [item, entry] of links) {
        entry.carrier.object.updateMatrixWorld(true);
        item.updateMatrixWorld(true);
        const carrierWorld = entry.carrier.object.matrixWorld;
        if (!sameMatrix(item.matrixWorld, entry.applied)) {
          entry.relative.copy(carrierWorld).invert().multiply(item.matrixWorld);   // the item was changed by hand
        } else {
          const world = carrierWorld.clone().multiply(entry.relative);
          if (!sameMatrix(world, item.matrixWorld)) {
            setWorldMatrix(item, world);
          }
        }
        entry.applied.copy(item.matrixWorld);
      }
      refresh();
    },

    /** The position and rotation to save for an attached item: the ones it has while its door or drawer is closed; null if not attached. */
    poseOf(item) {
      const entry = links.get(item);
      if (!entry) return null;
      const position = new THREE.Vector3();
      const quaternion = new THREE.Quaternion();
      entry.carrier.closed().multiply(entry.relative).decompose(position, quaternion, new THREE.Vector3());
      return { position, rotation: new THREE.Euler().setFromQuaternion(quaternion, 'YXZ') };
    },

    /** The "attach" field of an item for the placement JSON, or undefined. */
    describe(item) {
      const entry = links.get(item);
      if (!entry) return undefined;
      return entry.carrier.baked ? { to: entry.carrier.object.name } : { placed: entry.carrier.object.userData.placedId };
    },

    /**
     * Attaches the restored items again: `restored` maps the id an item had when it was saved to { object, attach };
     * `bakedEntries` are the saved "moved" entries (the ones with an "attach" field belong to house objects)
     * and `named` holds the house objects by their name in the game. Call it after the moved house objects
     * were put back.
     */
    restore(restored, bakedEntries = [], named = new Map()) {
      const entries = [...restored.values()];
      for (const entry of bakedEntries) {
        const object = entry.attach && named.get(entry.name);
        if (object) entries.push({ object, attach: entry.attach });
      }
      let count = 0;
      for (const { object, attach } of entries) {
        if (!attach) continue;
        let carrier = null;
        if (attach.placed !== undefined) {
          const other = restored.get(attach.placed);
          const piece = other && other.object;
          if (piece && doorOf(piece)) carrier = { object: piece, closed: () => doorOf(piece).closedMatrix(), name: piece.userData.piece, baked: false };
        } else {
          const door = getDoors().find((d) => d.object.name === attach.to);
          if (door) carrier = { object: door.object, closed: () => door.closedMatrix(), name: door.object.name, baked: true };
        }
        if (!carrier) {
          console.warn(`[placement] ${labelOf(object)} was attached to a door or drawer that is not there anymore`);
          continue;
        }
        link(object, carrier);
        count += 1;
      }
      return count;
    },

    /** The house objects (not placed pieces) that are attached to a door or drawer. */
    attachedBaked() {
      return [...links.keys()].filter((item) => item.userData.placedId === undefined);
    },

    /** Detaches every item that is one of `objects` or is attached to one of them; call before they are removed. */
    release(objects) {
      for (const [item, entry] of [...links]) {
        if (objects.includes(item) || objects.includes(entry.carrier.object)) links.delete(item);
      }
    },

    reset() {
      links.clear();
    },
  };
}
