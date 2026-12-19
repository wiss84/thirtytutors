import * as THREE from "three";

// Picking by mouse. The pointer button (the middle mouse button, the scroll wheel pressed like a button, unless the
// player chose another in the controls) shows a pointer on the screen and the camera stops following the mouse;
// pressed again it hides the pointer. A click of the pick button (the left one by default) with the pointer shown
// picks the door, car, bench or furniture piece under it and makes it glow, and the pointer then disappears. The
// glow stays until the picked object is used (E), another click picks something else, a click on nothing clears
// it, or GLOW_SECONDS pass. Only things
// worth learning can be picked: doors, vehicles, benches and the pieces of the furniture items
// (see isItemName), including an item that is attached to a door or drawer (it is picked as itself,
// not as the door); walls, floors, streets, trees and the like are never picked, they only
// block the click.
//
// The pointer is drawn by this module while the real one stays locked to the game (the same
// pointer lock the camera uses), so it can look like anything: see makeCursor.

const PICK_RANGE = 60;               // meters from the camera that can be picked
const GLOW_COLOR = 0xffc83d;
const GLOW_BASE = 0.5;               // emissive intensity of the glow
const GLOW_PULSE = 0.25;             // how far it swings up and down
const GLOW_SPEED = 4;                // radians per second
const GLOW_SECONDS = 5;              // the glow, and with it the pick, ends after this long
const CURSOR_SIZE = 40;
// The nib of the drawn pen inside the CURSOR_SIZE box: the spot that picks.
const CURSOR_TIP_X = 7.5;
const CURSOR_TIP_Y = 32.5;
// The soft golden glow around the pen swings between these two while it is shown.
const CURSOR_GLOW_LOW = 'drop-shadow(0 0 2px rgba(255,200,61,0.55)) drop-shadow(0 1px 3px rgba(0,0,0,0.5))';
const CURSOR_GLOW_HIGH = 'drop-shadow(0 0 7px rgba(255,200,61,0.95)) drop-shadow(0 1px 3px rgba(0,0,0,0.5))';
const CURSOR_GLOW_MS = 900;

const CURSOR_SVG = `
<svg width="${CURSOR_SIZE}" height="${CURSOR_SIZE}" viewBox="0 0 34 34" xmlns="http://www.w3.org/2000/svg">
  <g transform="rotate(45 17 17)" stroke-linejoin="round" stroke-linecap="round">
    <path d="M13.5 21.5V7.5Q13.5 3.5 17 3.5Q20.5 3.5 20.5 7.5V21.5Z" fill="#b07d08" stroke="#191206" stroke-width="1.1"/>
    <path d="M13.5 19H20.5" stroke="#604208" stroke-width="1.6"/>
    <path d="M18.5 8.5V15.5" stroke="#eec958" stroke-width="1.4"/>
    <path d="M17 32L13 21.5H21Z" fill="#f6d66e" stroke="#191206" stroke-width="0.9"/>
    <path d="M17 29V24.5" stroke="#78560c" stroke-width="0.8"/>
  </g>
</svg>`;

function makeCursor() {
  const node = document.createElement('div');
  node.style.cssText = [
    'position:fixed', 'left:0', 'top:0', `width:${CURSOR_SIZE}px`, `height:${CURSOR_SIZE}px`,
    `transform-origin:${CURSOR_TIP_X}px ${CURSOR_TIP_Y}px`,
    'z-index:30', 'pointer-events:none', 'display:none',
    `filter:${CURSOR_GLOW_LOW}`,
  ].join(';');
  node.innerHTML = CURSOR_SVG;
  document.body.appendChild(node);
  return node;
}

export function isPickable(object) {
  if (!object.isMesh) return false;
  for (let node = object; node; node = node.parent) {
    if (!node.visible) return false;
  }
  const materials = Array.isArray(object.material) ? object.material : [object.material];
  return materials.some((material) => !material || !material.transparent || material.opacity > 0.05);
}

/**
 * Whether a top-level object's name is that of a furniture piece: a piece of an item is named
 * <item>__<piece> and a one-piece item is named like the item; the ".001" style suffix of a
 * duplicate is ignored, with or without its dot (the glTF loader removes dots from node names,
 * so it can arrive as "001").
 *
 * @param {string} name
 * @param {Set<string>} itemNames The names of the item files (items.json)
 */
export function isItemName(name, itemNames) {
  const base = name.replace(/\.?\d{3}$/, '');
  return base.includes('__') || itemNames.has(base);
}

// The item a name belongs to: the part before "__", without a duplicate suffix.
const itemOf = (name) => name.replace(/\.?\d{3}$/, '').split('__')[0];

// An item that is attached to a door or drawer is a child of that door's object. When the clicked mesh
// lies inside such an item, this returns the item's topmost object below the door; null when the mesh
// belongs to the door itself (its own pieces are named after the door's own item).
export function attachedItemOf(hit, carrier, itemNames) {
  const carrierItem = itemOf(carrier.name);
  let found = null;
  for (let node = hit; node && node !== carrier; node = node.parent) {
    if (isItemName(node.name, itemNames) && itemOf(node.name) !== carrierItem && node.userData.placedId === undefined) found = node;
  }
  return found;
}

// Every item attached to `carrier`: the topmost objects below it that are items of another kind than the
// carrier itself. Pieces placed in the placement mode are not included.
export function attachedItemsOf(carrier, itemNames) {
  const carrierItem = itemOf(carrier.name);
  const found = [];
  const visit = (node) => {
    for (const child of node.children) {
      if (child.userData.placedId !== undefined) continue;
      if (isItemName(child.name, itemNames) && itemOf(child.name) !== carrierItem) found.push(child);
      else visit(child);
    }
  };
  visit(carrier);
  return found;
}

// Pieces of the house's own group (a child of a loaded room, not a room's child itself) that can be picked: the
// names, without a duplicate suffix, of the tables, the roof and the windows the house is built with.
const NESTED_ITEM_BASES = new Set(['Shell__table', 'Shell__roof', 'Shell__window']);

// The nested item the clicked mesh lies in, below the top-level object `top`; null when there is none.
function nestedItemOf(hit, top) {
  for (let node = hit; node && node !== top; node = node.parent) {
    if (NESTED_ITEM_BASES.has(node.name.replace(/\.?\d{3}$/, ''))) return { kind: 'item', node };
  }
  return null;
}

/** Reads the item names from `<url>items.json`; an empty set when it cannot be read. */
export async function loadItemNames(url) {
  try {
    const response = await fetch(`${url}items.json`);
    return new Set(await response.json());
  } catch {
    return new Set();
  }
}

/**
 * What a clicked mesh stands for: a door, a vehicle, a bench or a furniture piece, a ladder, or nothing
 * (null) when it is none of these. `node` is the object that glows.
 *
 * @param {THREE.Object3D} hit The mesh that was clicked
 * @param {{roots: THREE.Object3D[], doors: object[], vehicles: object[], seats: object[], ladders?: object[], itemNames: Set<string>}} world
 *   `roots` are the loaded rooms; their children are the top-level objects.
 * @returns {{kind: 'door'|'vehicle'|'seat'|'ladder'|'item', node: THREE.Object3D, door?: object, vehicle?: object, seat?: object, ladder?: object} | null}
 */
export function resolveTarget(hit, { roots, doors, vehicles, seats, ladders = [], itemNames }) {
  for (let node = hit; node; node = node.parent) {
    const door = doors.find((d) => d.object === node);
    if (door) {
      const attached = attachedItemOf(hit, node, itemNames);
      return attached ? { kind: 'item', node: attached } : { kind: 'door', node, door };
    }
    const vehicle = vehicles.find((v) => v.rig === node);
    if (vehicle) return { kind: 'vehicle', node, vehicle };
    const seat = seats.find((s) => s.object === node || (s.pickObjects && s.pickObjects.includes(node)));
    if (seat) return { kind: 'seat', node, seat };
    const ladder = ladders.find((l) => l.object === node);
    if (ladder) return { kind: 'ladder', node, ladder };
  }
  for (let node = hit; node; node = node.parent) {
    if (!roots.includes(node.parent)) continue;
    if (isItemName(node.name, itemNames)) return { kind: 'item', node };
    return nestedItemOf(hit, node);
  }
  return null;
}

/**
 * @param {object} options
 * @param {THREE.WebGLRenderer} options.renderer
 * @param {THREE.Camera} options.camera
 * @param {() => boolean} options.isActive Whether picking is available now (the mouse is locked to the game)
 * @param {() => THREE.Object3D[]} options.getRoots What can be picked: the loaded rooms and the vehicle rigs
 * @param {(mesh: THREE.Object3D) => object} options.describe Turns the clicked mesh into a target, see resolveTarget
 * @param {(code: string) => {id: string}[]} options.actionsFor The actions bound to a mouse button ("Mouse0"...; see
 *   controls.js): 'pointerToggle' shows or hides the pointer, 'pick' picks what is under it
 */
export function createPicker({ renderer, camera, isActive, getRoots, describe, actionsFor }) {
  const cursor = makeCursor();
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let cursorShown = false;
  let x = window.innerWidth / 2;
  let y = window.innerHeight / 2;
  let target = null;
  let glow = null;
  let glowTime = 0;
  let cursorGlow = null;

  function placeCursor() {
    cursor.style.transform = `translate(${x - CURSOR_TIP_X}px, ${y - CURSOR_TIP_Y}px)`;
  }

  function showCursor() {
    placeCursor();
    cursor.style.display = 'block';
    cursor.animate(
      [{ opacity: 0, scale: '1.5' }, { opacity: 1, scale: '1' }],
      { duration: 120, easing: 'ease-out' },
    );
    cursorGlow = cursor.animate(
      [{ filter: CURSOR_GLOW_LOW }, { filter: CURSOR_GLOW_HIGH }],
      { duration: CURSOR_GLOW_MS, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' },
    );
  }

  function hideCursor() {
    cursorShown = false;
    cursor.style.display = 'none';
    if (cursorGlow) {
      cursorGlow.cancel();
      cursorGlow = null;
    }
  }

  function removeGlow() {
    if (!glow) return;
    for (const { mesh, original, clones } of glow.meshes) {
      mesh.material = original;
      for (const clone of clones) clone.dispose();
    }
    glow = null;
  }

  function applyGlow(node) {
    glow = { meshes: [], materials: [] };
    node.traverse((mesh) => {
      if (!mesh.isMesh || !mesh.material) return;
      const original = mesh.material;
      const list = Array.isArray(original) ? original : [original];
      const clones = [];
      const replaced = list.map((material) => {
        if (!('emissive' in material)) return material;
        const clone = material.clone();
        clone.emissive = new THREE.Color(GLOW_COLOR);
        clone.emissiveMap = null;
        clone.emissiveIntensity = GLOW_BASE;
        clones.push(clone);
        glow.materials.push(clone);
        return clone;
      });
      mesh.material = Array.isArray(original) ? replaced : replaced[0];
      glow.meshes.push({ mesh, original, clones });
    });
    glowTime = 0;
  }

  function setTarget(next) {
    removeGlow();
    target = next;
    if (target) applyGlow(target.node);
  }

  function pick() {
    ndc.set((x / window.innerWidth) * 2 - 1, -(y / window.innerHeight) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    raycaster.far = PICK_RANGE;
    const roots = getRoots();
    const hit = raycaster.intersectObjects(roots, true).find((h) => isPickable(h.object));
    setTarget(hit ? describe(hit.object) : null);
  }

  // The camera is moved by the mouse through the pointer lock; while the pointer is shown these events
  // are taken here first and move the drawn pointer instead.
  window.addEventListener('mousemove', (e) => {
    if (!cursorShown) return;
    e.stopImmediatePropagation();
    x = Math.min(Math.max(x + e.movementX, 0), window.innerWidth);
    y = Math.min(Math.max(y + e.movementY, 0), window.innerHeight);
    placeCursor();
  }, true);

  renderer.domElement.addEventListener('mousedown', (e) => {
    const actions = actionsFor(`Mouse${e.button}`).map((action) => action.id);
    if (actions.includes('pointerToggle')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (cursorShown) {
        hideCursor();
      } else if (isActive()) {
        cursorShown = true;
        showCursor();
      }
      return;
    }
    if (!cursorShown || !actions.includes('pick')) return;
    e.stopImmediatePropagation();
    pick();
    if (target) hideCursor();
  });
  // The right button opens no browser menu over the game when the player has bound it.
  renderer.domElement.addEventListener('contextmenu', (e) => {
    if (actionsFor('Mouse2').length > 0) e.preventDefault();
  });

  document.addEventListener('pointerlockchange', () => {
    if (!document.pointerLockElement) hideCursor();
  });
  window.addEventListener('blur', hideCursor);

  return {
    /** What is picked now: {kind, node, ...} or null. */
    get target() { return target; },

    clear() {
      setTarget(null);
    },

    update(dt) {
      if (cursorShown && !isActive()) hideCursor();
      if (!glow) return;
      glowTime += dt;
      if (glowTime > GLOW_SECONDS) {
        setTarget(null);
        return;
      }
      const intensity = GLOW_BASE + GLOW_PULSE * Math.sin(glowTime * GLOW_SPEED);
      for (const material of glow.materials) material.emissiveIntensity = intensity;
    },
  };
}
