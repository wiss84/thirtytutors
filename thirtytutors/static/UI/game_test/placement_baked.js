// House objects in the placement mode: the dot can pick the objects that are already baked into the
// house, so that the Colour section of the placement panel recolours them like a placed piece.
//
// Aim the dot at a furniture piece, a door or a separate house part (window, kitchen cabinet,
// counter, table, the ceiling, the roof, ...) and click: a green box, drawn through walls, shows what
// was picked and the Colour section changes its colours. Walls and floors are parts of larger meshes
// that are not separate objects, so they cannot be picked. A placed piece that is closer to the dot
// than the house object is picked instead.
//
// The colours of the house objects are saved in the placement JSON under "baked": one entry per
// object ({ name, colors }, the colours in the format of placement_colors.js). The name is the
// object's name in the game: the duplicate suffix ".001" that Blender adds arrives as "001".

import * as THREE from "three";
import { isPickable, attachedItemOf, attachedItemsOf } from './picking.js';
import { isLabelable } from './placement_labels.js';

const PICK_RANGE = 60;             // meters from the camera that can be picked
const BOX_COLOR = 0x66ff99;

/**
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {THREE.Camera} options.camera
 * @param {(text: string) => void} options.setStatus
 * @param {() => ({root: THREE.Object3D, itemNames: Set<string>} | null)} options.getScope
 *   `root` is the house object (Home_House): its parent holds the furniture pieces and the doors,
 *   `root` holds the separate house parts; null while the house is not loaded.
 * @param {() => ({specOf: Function, apply: Function})} options.getColors The colour tool (placement_colors.js)
 * @param {() => void} options.onSelect Called when the selected house object changes
 */
export function createBaked({ scene, camera, setStatus, getScope, getColors, onSelect }) {
  const raycaster = new THREE.Raycaster();
  const centre = new THREE.Vector2(0, 0);
  const touched = new Set();       // house objects that were selected or restored: the ones that may have colours
  let selected = null;
  let box = null;

  // --- What can be picked: the objects the labels can be given to, and the items attached to them
  function resolve(mesh, scope) {
    const top = scope.root.parent || scope.root;
    for (let node = mesh; node; node = node.parent) {
      if (node.parent === top || node.parent === scope.root) {
        if (!isLabelable(node.name, scope.itemNames)) return null;
        return attachedItemOf(mesh, node, scope.itemNames) || node;
      }
    }
    return null;
  }

  function objectsByName(scope) {
    const found = new Map();
    const add = (node) => {
      if (!isLabelable(node.name, scope.itemNames)) return;
      if (!found.has(node.name)) found.set(node.name, node);
      for (const item of attachedItemsOf(node, scope.itemNames)) if (!found.has(item.name)) found.set(item.name, item);
    };
    const top = scope.root.parent || scope.root;
    for (const child of top.children) {
      if (child === scope.root) child.children.forEach(add);
      else add(child);
    }
    return found;
  }

  function clearBox() {
    if (!box) return;
    scene.remove(box);
    box.geometry.dispose();
    box.material.dispose();
    box = null;
  }

  function select(node) {
    if (node === selected) return;
    clearBox();
    selected = node;
    if (node) {
      touched.add(node);
      box = new THREE.BoxHelper(node, BOX_COLOR);
      box.material.depthTest = false;
      box.renderOrder = 999;
      scene.add(box);
    }
    onSelect();
  }

  return {
    /** The house object that is selected, or null. */
    get selected() { return selected; },

    select,

    /**
     * The house object under the dot when it is the first thing the dot hits and closer than
     * `placedDistance` (the distance of a placed piece under the dot, Infinity if there is none);
     * otherwise null.
     */
    find(placedDistance) {
      const scope = getScope();
      if (!scope) return null;
      raycaster.setFromCamera(centre, camera);
      raycaster.far = PICK_RANGE;
      const hit = raycaster.intersectObject(scope.root.parent || scope.root, true).find((h) => isPickable(h.object));
      if (!hit) return null;
      const node = resolve(hit.object, scope);
      if (!node) {
        if (placedDistance === Infinity) setStatus('That is part of the house (a wall or floor): it cannot be picked.');
        return null;
      }
      if (hit.distance >= placedDistance) return null;
      setStatus(`${node.name} picked: the Colour section recolours it.`);
      return node;
    },

    /** The house objects that have colours, as { name, colors } for the placement JSON. */
    exported() {
      const list = [];
      for (const object of touched) {
        const colors = getColors().specOf(object);
        if (colors) list.push({ name: object.name, colors });
      }
      return list.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    },

    /** Shows saved colours on the house objects; returns how many objects were recoloured. */
    restore(list) {
      const scope = getScope();
      if (!scope || !Array.isArray(list)) return 0;
      const byName = objectsByName(scope);
      let applied = 0;
      for (const entry of list) {
        const node = byName.get(entry.name);
        if (!node || !Array.isArray(entry.colors)) {
          console.warn(`[placement] no house object called ${entry.name}`);
          continue;
        }
        getColors().apply(node, entry.colors);
        touched.add(node);
        applied += 1;
      }
      return applied;
    },

    /** Puts every house object back to its original colours. */
    reset() {
      for (const object of touched) getColors().clear(object);
      touched.clear();
      if (selected) touched.add(selected);
      onSelect();
    },

    /** The house objects by their name in the game. */
    named() {
      const scope = getScope();
      return scope ? objectsByName(scope) : new Map();
    },

    update() {
      if (box) box.update();
    },
  };
}
