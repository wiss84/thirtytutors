// Doors and drawers of placed pieces in the placement mode: O opens or closes the selected piece
// (its whole set while "whole set" mode is on) with the hinge, angle and slide of its entry in
// `applianceDoors` of the city in room.js, so what the placement shows is what the game does after
// the piece is baked into the house. A piece without such an entry has nothing to open.
//
// It is a preview: a piece is always saved in its closed position (poseOf), and a piece that is
// moved, turned, resized, dropped, hung, duplicated or removed snaps closed first (forget).

import * as THREE from "three";
import { collectApplianceDoors } from './doors.js';
import { ROOMS } from './room.js';

// A character position far away from every door: nothing counts as being in the way.
const FAR = 1e6;
const SPECS = ROOMS.city.applianceDoors;

function element(tag, css, text) {
  const node = document.createElement(tag);
  if (css) node.style.cssText = css;
  if (text !== undefined) node.textContent = text;
  return node;
}

const BUTTON_CSS = 'padding:3px 8px;margin:2px 4px 2px 0;font-size:12px;cursor:pointer;background:#3a4560;color:#ede9e3;border:1px solid #4c597a;border-radius:3px';

function specFor(object) {
  const piece = object.userData.piece || '';
  return SPECS.find((spec) => piece.startsWith(spec.prefix)) || null;
}

/**
 * @param {object} options
 * @param {HTMLElement} options.parent The panel the section is added to
 * @param {(text: string) => void} options.setStatus
 * @param {() => THREE.Object3D[]} options.getTargets The placed pieces the key works on
 */
export function createOpener({ parent, setStatus, getTargets }) {
  // piece -> { door, open, position, quaternion }: the door made from the piece as it stood closed
  const entries = new Map();

  const section = element('div', 'margin-top:8px;padding-top:6px;border-top:1px solid #4c597a');
  parent.appendChild(section);
  section.appendChild(element('div', 'font-weight:600;margin-bottom:4px', 'Doors and drawers'));
  const openButton = element('button', BUTTON_CSS, 'Open / close (O)');
  openButton.addEventListener('click', () => {
    openButton.blur();
    toggle();
  });
  section.appendChild(openButton);
  section.appendChild(element('div', 'margin-top:4px;color:#a9b0bd;line-height:1.5;white-space:pre-line', [
    'O opens or closes the selected piece (the whole set while "whole set" mode is on) like the E key',
    'does in the game, using its entry in applianceDoors (room.js).',
    'Preview only: the piece is saved closed and snaps closed when it is changed.',
  ].join('\n')));

  function closeNow(piece, entry) {
    if (entry.open) entry.door.toggle(FAR, FAR);
    entry.door.update(1e6, FAR, FAR);
    piece.position.copy(entry.position);
    piece.quaternion.copy(entry.quaternion);
  }

  // Makes the doors of the pieces that have no door yet, from the way they stand now (closed).
  function ensure(pieces) {
    const fresh = pieces.filter((piece) => !entries.has(piece));
    if (!fresh.length) return;
    const root = {
      children: fresh,
      updateMatrixWorld(force) {
        for (const piece of fresh) piece.updateMatrixWorld(force);
      },
    };
    for (const door of collectApplianceDoors(root, SPECS)) {
      entries.set(door.object, {
        door,
        open: false,
        position: door.object.position.clone(),
        quaternion: door.object.quaternion.clone(),
      });
    }
  }

  function toggle() {
    const targets = getTargets().filter((piece) => specFor(piece));
    if (!targets.length) {
      setStatus('Nothing to open: this piece has no entry in applianceDoors (room.js). Add one with its hinge side, depth and angle (or slide).');
      return;
    }
    ensure(targets);
    const list = targets.map((piece) => entries.get(piece));
    const opening = !list.some((entry) => entry.open);
    for (const entry of list) {
      if (entry.open === opening) continue;
      entry.door.toggle(FAR, FAR);
      entry.open = opening;
    }
    setStatus(`${opening ? 'Opening' : 'Closing'} ${list.length} door/drawer piece(s). Preview only: it is saved closed.`);
  }

  return {
    toggle,

    /** The door of a placed piece that has an entry in applianceDoors (made on demand), or null. */
    doorOf(piece) {
      if (!specFor(piece)) return null;
      ensure([piece]);
      return entries.get(piece).door;
    },

    update(dt) {
      for (const { door } of entries.values()) door.update(dt, FAR, FAR);
    },

    /** The position and rotation to save for a piece: the closed ones while it is open. */
    poseOf(piece) {
      const entry = entries.get(piece);
      if (!entry) return { position: piece.position, rotation: piece.rotation };
      return { position: entry.position, rotation: new THREE.Euler().setFromQuaternion(entry.quaternion, 'YXZ') };
    },

    /** Snaps the pieces closed and drops their doors; call before a piece is changed. */
    forget(pieces) {
      for (const piece of pieces) {
        const entry = entries.get(piece);
        if (!entry) continue;
        closeNow(piece, entry);
        entries.delete(piece);
      }
    },

    forgetAll() {
      for (const [piece, entry] of entries) closeNow(piece, entry);
      entries.clear();
    },
  };
}
