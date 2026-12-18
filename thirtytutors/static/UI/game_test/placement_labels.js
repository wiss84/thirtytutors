// Label tool of the placement mode: gives the furniture pieces and the separate house parts an
// English name that the game can later show and teach.
//
// T (or the button in the placement panel) switches label mode on. Aim the dot at a piece and click:
// a blue box and a glow show which object was picked, its key and label appear in the panel, and the
// label is typed into the box and set with Enter or the Set button (ESC frees the mouse for typing,
// click the game to capture it again). An empty label removes the label.
//
// The key of a piece is its name without the number that Blender adds to a duplicate
// (".001", which arrives in the game as "001"), so every copy of a piece shares one label: one
// label covers all windows. Placed pieces use the name they have in their item file, so a label
// also applies to the same piece once it has been baked into the house. Doors are named one by
// one (Door_f01, Door_g05, ...), so they share a label by kind: every GarageDoor_..., every
// Door_glass_..., Door_front and all the other Door_... (see labelKey). Walls, floors, ceilings and
// everything outside the house have no label. The vehicles (the car and the bikes) are labeled one by one,
// each under its own name.
//
// A house object (a piece that is part of the baked house, not one still being placed) can also get a label of
// its own: tick "This copy only" and the label is saved under "@" plus the object's exact name ("@socks002"),
// so it belongs to that one object while the other copies keep the shared label. A copy's own label wins over
// the shared one (see lookupLabel). A baked copy has the names the house file gives it (socks, socks001,
// socks002, ...), so copies are labeled after the last bake.
//
// The labels are kept in the browser (localStorage) between page loads. "Download" saves them as
// labels.json; a labels.json saved in the game_test folder is read at start and the edits made in
// the browser are applied on top of it. "List" shows every label, flags the ones whose piece is no
// longer in the loaded scene, and lists the pieces that still have no label; clicking a row picks
// that piece (its box is drawn through walls).

import * as THREE from "three";
import { isItemName, isPickable, attachedItemOf, attachedItemsOf } from './picking.js';
import { labelKey, copyLabelKey, lookupLabel } from './label_lookup.js';
import { fixLabels } from './label_fixes.js';

export { labelKey, copyLabelKey, lookupLabel };

const STORAGE_KEY = 'game_test.labels.v1';
const LABELS_URL = '/game_test/labels.json';
const PICK_RANGE = 60;             // meters from the camera that can be picked
const BOX_COLOR = 0x44ddff;
const GLOW_COLOR = 0xffc83d;
const GLOW_INTENSITY = 0.5;

// Furniture pieces and doors can be labeled (see isItemName in picking.js for the pieces).
export function isLabelable(name, itemNames) {
  return /^(Garage)?Door_/.test(name) || isItemName(name, itemNames);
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

function loadLocal() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (!saved || typeof saved !== 'object') return {};
    const labels = {};
    for (const [key, value] of Object.entries(saved)) {
      if (typeof value === 'string' || value === null) labels[key] = value;
    }
    return labels;
  } catch (error) {
    return {};
  }
}

/**
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {THREE.Camera} options.camera
 * @param {HTMLElement} options.parent The panel the label section is added to
 * @param {(text: string) => void} options.setStatus
 * @param {() => ({root: THREE.Object3D, placed: THREE.Object3D[], itemNames: Set<string>} | null)} options.getScope
 *   `root` is the house object (Home_House): its parent holds the furniture pieces and `root` holds the
 *   separate house parts; `placed` are the pieces placed in placement mode; null while the house is not loaded.
 * @param {() => object[]} [options.getVehicles] The vehicles of the loaded rooms (cars and bikes); each is picked as a whole
 *   and labeled under its own name
 */
export function createLabels({ scene, camera, parent, setStatus, getScope, getVehicles = () => [] }) {
  const raycaster = new THREE.Raycaster();
  const centre = new THREE.Vector2(0, 0);
  let active = false;
  let fileLabels = {};
  const local = loadLocal();
  // The browser's own copy may still hold spellings that have been corrected since (see label_fixes.js).
  const fixedLocal = fixLabels(local);
  if (JSON.stringify(fixedLocal) !== JSON.stringify(local)) {
    Object.assign(local, fixedLocal);
    saveLocal();
  }
  let current = null;              // { key, node, copyKey, individual }: what the editor shows (copyKey: the "@name" key of the object, null when it cannot have its own label)
  let box = null;
  let glowed = [];
  let listOpen = false;

  // --- Panel section
  const section = element('div', 'margin-top:8px;padding-top:6px;border-top:1px solid #4c597a');
  parent.appendChild(section);
  section.appendChild(element('div', 'font-weight:600;margin-bottom:4px', 'Labels'));
  const modeButton = button('Label mode: off (T)', () => setActive(!active));
  const listButton = button('List', () => {
    listOpen = !listOpen;
    listButton.textContent = listOpen ? 'Hide list' : 'List';
    renderList();
  });
  const rows = element('div');
  rows.append(modeButton, listButton, button('Download labels', () => downloadLabels()), button('Copy labels', () => copyLabels()));
  section.appendChild(rows);
  const readout = element('div', 'margin:4px 0;color:#44ddff;white-space:pre-line', '');
  section.appendChild(readout);
  const editor = element('div', 'display:none;margin-bottom:4px');
  const input = element('input', 'width:150px;font-size:12px;margin-right:4px');
  input.type = 'text';
  input.placeholder = 'English name';
  const editKey = () => (current.individual ? current.copyKey : current.key);
  input.addEventListener('keydown', (e) => {
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      e.preventDefault();
      if (current) applyLabel(editKey(), input.value);
      input.blur();
    }
  });
  editor.append(input, button('Set', () => current && applyLabel(editKey(), input.value)), button('Clear', () => current && applyLabel(editKey(), '')));
  const copyRow = element('label', 'display:block;margin:2px 0;cursor:pointer');
  const copyBox = element('input', 'margin-right:4px;vertical-align:middle');
  copyBox.type = 'checkbox';
  copyRow.append(copyBox, element('span', '', 'This copy only'));
  const copyNote = element('div', 'color:#ffaa55;margin:2px 0;white-space:pre-line', '');
  copyBox.addEventListener('change', () => {
    copyBox.blur();
    if (!current) return;
    current.individual = copyBox.checked;
    refresh();
  });
  editor.append(copyRow, copyNote);
  section.appendChild(editor);
  const listBox = element('div', 'display:none;max-height:200px;overflow:auto;border:1px solid #4c597a;border-radius:3px;margin-bottom:4px');
  section.appendChild(listBox);
  section.appendChild(element('div', 'color:#a9b0bd;line-height:1.5;white-space:pre-line', [
    'Label mode (T): click a piece with the dot; it gets a blue box.',
    'Type its English name, Enter sets it (ESC frees the mouse; click the game to capture it again).',
    'Copies of a piece share one label. Tick "This copy only" to label one baked copy on its own.',
    'List: all labels, stale ones and pieces without a label.',
  ].join('\n')));

  // --- Labels: the file's labels with this browser's edits on top (null = removed here)
  function effective() {
    const labels = { ...fileLabels };
    for (const [key, text] of Object.entries(local)) {
      if (text === null) delete labels[key];
      else labels[key] = text;
    }
    return labels;
  }

  function saveLocal() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(local)); } catch (error) { /* storage unavailable */ }
  }

  function applyLabel(key, text) {
    const value = text.trim().replace(/\s+/g, ' ');
    if (!value) {
      if (key in fileLabels) local[key] = null;
      else delete local[key];
    } else if (fileLabels[key] === value) {
      delete local[key];
    } else {
      local[key] = value;
    }
    saveLocal();
    setStatus(value ? `${key}: ${value}` : `${key}: label removed`);
    refresh();
  }

  fetch(LABELS_URL, { cache: 'no-store' })
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => {
      if (data && data.labels && typeof data.labels === 'object') {
        fileLabels = fixLabels(data.labels);
        refresh();
      }
    })
    .catch(() => { /* no labels.json yet */ });

  // --- What is in the scene
  // Every labelable piece of the house and of the placed pieces: key -> { count, own, node }. `count` copies use the
  // shared label of the key, `own` copies have a label of their own (each is also listed under its "@name" key);
  // node: the first copy.
  function sceneKeys(scope, labels) {
    const found = new Map();
    const add = (key, node, own = false) => {
      let entry = found.get(key);
      if (!entry) {
        entry = { count: 0, own: 0, node: null, nodeIsOwn: false };
        found.set(key, entry);
      }
      if (own) entry.own += 1;
      else entry.count += 1;
      if (!entry.node || (entry.nodeIsOwn && !own)) {
        entry.node = node;
        entry.nodeIsOwn = own;
      }
    };
    const addHouse = (node) => {
      const own = copyLabelKey(node.name) in labels;
      add(labelKey(node.name), node, own);
      if (own) found.set(copyLabelKey(node.name), { count: 1, own: 0, node, nodeIsOwn: false });
    };
    const top = scope.root.parent || scope.root;
    for (const child of top.children) {
      const parts = child === scope.root ? child.children : [child];
      for (const part of parts) {
        if (!isLabelable(part.name, scope.itemNames)) continue;
        addHouse(part);
        for (const item of attachedItemsOf(part, scope.itemNames)) addHouse(item);
      }
    }
    for (const object of scope.placed) {
      if (object.userData.file !== '__cut') add(labelKey(object.userData.piece), object);
    }
    for (const vehicle of getVehicles()) add(labelKey(vehicle.name), vehicle.rig);
    return found;
  }

  // The labelable object a clicked mesh belongs to, or null (walls, floors, ceilings, outside). An item that
  // is attached to a door or drawer is its own object.
  function resolve(mesh, scope) {
    const top = scope.root.parent || scope.root;
    for (let node = mesh; node; node = node.parent) {
      if (node.userData.placedId !== undefined) return { key: labelKey(node.userData.piece), node };
      if (node.parent === top || node.parent === scope.root) {
        if (!isLabelable(node.name, scope.itemNames)) return null;
        const target = attachedItemOf(mesh, node, scope.itemNames) || node;
        return { key: labelKey(target.name), node: target };
      }
    }
    return null;
  }

  function inCutBox(mesh) {
    for (let node = mesh; node; node = node.parent) {
      if (node.userData.file === '__cut') return true;
    }
    return false;
  }

  // --- Highlight: a box drawn through walls and a glow on a copy of the materials
  function clearHighlight() {
    if (box) {
      scene.remove(box);
      box.geometry.dispose();
      box.material.dispose();
      box = null;
    }
    for (const { mesh, original, clones } of glowed) {
      mesh.material = original;
      for (const clone of clones) clone.dispose();
    }
    glowed = [];
  }

  function highlight(node) {
    clearHighlight();
    box = new THREE.BoxHelper(node, BOX_COLOR);
    box.material.depthTest = false;
    box.renderOrder = 999;
    scene.add(box);
    if (node.userData.placedId !== undefined) return;   // a placed piece may be recoloured: the box is enough
    node.traverse((mesh) => {
      if (!mesh.isMesh || !mesh.material) return;
      const original = mesh.material;
      const clones = [];
      const replaced = (Array.isArray(original) ? original : [original]).map((material) => {
        if (!('emissive' in material)) return material;
        const clone = material.clone();
        clone.emissive = new THREE.Color(GLOW_COLOR);
        clone.emissiveMap = null;
        clone.emissiveIntensity = GLOW_INTENSITY;
        clones.push(clone);
        return clone;
      });
      mesh.material = Array.isArray(original) ? replaced : replaced[0];
      glowed.push({ mesh, original, clones });
    });
  }

  const isVehicleNode = (node) => getVehicles().some((vehicle) => vehicle.rig === node);

  // `key` is a shared key, or an "@name" key (a label of one copy only). A placed piece and a vehicle have no
  // label of their own for one copy.
  function selectKey(key, node) {
    clearHighlight();
    const own = key.startsWith('@');
    const copyKey = own ? key
      : (node && node.userData.placedId === undefined && !isVehicleNode(node) ? copyLabelKey(node.name) : null);
    current = {
      key: own ? labelKey(key.slice(1)) : key,
      node,
      copyKey,
      individual: own || (copyKey !== null && copyKey in effective()),
    };
    if (node) highlight(node);
    refresh();
  }

  // The vehicle under the dot when it is the first thing hit and closer than `limit`, as { vehicle, distance }.
  function vehicleUnderDot(limit) {
    const vehicles = getVehicles();
    if (!vehicles.length) return null;
    raycaster.far = Math.min(PICK_RANGE, limit);
    const hit = raycaster.intersectObjects(vehicles.map((vehicle) => vehicle.rig), true).find((h) => isPickable(h.object));
    if (!hit) return null;
    const vehicle = vehicles.find((candidate) => {
      for (let node = hit.object; node; node = node.parent) if (node === candidate.rig) return true;
      return false;
    });
    return vehicle ? { vehicle, distance: hit.distance } : null;
  }

  // --- Picking: the dot at the centre of the screen
  function pick() {
    const scope = getScope();
    if (!scope) {
      setStatus('The house is not loaded yet.');
      return;
    }
    raycaster.setFromCamera(centre, camera);
    raycaster.far = PICK_RANGE;
    const hits = raycaster.intersectObjects([scope.root.parent || scope.root, ...scope.placed], true);
    const hit = hits.find((h) => isPickable(h.object) && !inCutBox(h.object));
    const vehicleHit = vehicleUnderDot(hit ? hit.distance : Infinity);
    if (vehicleHit) {
      setStatus('');
      selectKey(labelKey(vehicleHit.vehicle.name), vehicleHit.vehicle.rig);
      return;
    }
    const target = hit ? resolve(hit.object, scope) : null;
    if (!target) {
      setStatus(hit
        ? 'That is part of the house (a wall, floor or ceiling): it has no label.'
        : 'Nothing found there.');
      return;
    }
    setStatus('');
    selectKey(target.key, target.node);
  }

  // --- Panel
  function refresh() {
    const labels = effective();
    if (current) {
      const scope = getScope();
      const found = scope ? sceneKeys(scope, labels) : new Map();
      const editing = current.individual ? current.copyKey : current.key;
      const entry = found.get(editing);
      const text = labels[editing];
      const lines = [editing];
      if (current.individual) lines.push(entry ? 'this copy only' : 'not in the loaded scene');
      else lines.push(entry ? `${entry.count + entry.own} in the scene` : 'not in the loaded scene');
      lines.push(`label: ${text || '(none)'}`);
      if (current.individual) lines.push(`shared label: ${labels[current.key] || '(none)'}`);
      readout.textContent = lines.join('\n');
      input.value = text || '';
      editor.style.display = 'block';
      copyRow.style.display = current.copyKey ? 'block' : 'none';
      copyBox.checked = current.individual;
      const ownText = current.copyKey ? labels[current.copyKey] : undefined;
      if (current.node && current.node.userData.placedId !== undefined) {
        copyNote.textContent = 'Bake this piece into the house first to give a copy its own label.';
      } else if (!current.individual && ownText) {
        copyNote.textContent = `This copy has its own label: ${ownText}`;
      } else {
        copyNote.textContent = '';
      }
    } else {
      readout.textContent = active ? 'Label mode is on: aim the dot at a piece and click it.' : '';
      editor.style.display = 'none';
    }
    renderList();
  }

  function renderList() {
    listBox.style.display = listOpen ? 'block' : 'none';
    listBox.textContent = '';
    if (!listOpen) return;
    const labels = effective();
    const scope = getScope();
    const found = scope ? sceneKeys(scope, labels) : new Map();
    const row = (text, color, onClick) => {
      const node = element('div', `padding:2px 6px;cursor:pointer;color:${color}`, text);
      node.addEventListener('click', onClick);
      listBox.appendChild(node);
    };
    const labeled = Object.keys(labels).sort();
    listBox.appendChild(element('div', 'padding:2px 6px;background:#3a4560', `Labeled (${labeled.length})`));
    for (const key of labeled) {
      const entry = found.get(key);
      row(`${key} -> ${labels[key]}${entry ? '' : '  (not in the loaded scene)'}`, entry ? '#ede9e3' : '#ffaa55', () => selectKey(key, entry ? entry.node : null));
    }
    const unlabeled = [...found.keys()].filter((key) => !(key in labels) && found.get(key).count > 0).sort();
    listBox.appendChild(element('div', 'padding:2px 6px;background:#3a4560', `Without a label (${unlabeled.length})`));
    for (const key of unlabeled) {
      row(`${key}  (${found.get(key).count})`, '#a9b0bd', () => selectKey(key, found.get(key).node));
    }
  }

  function setActive(value) {
    active = value;
    modeButton.textContent = active ? 'Label mode: ON (T)' : 'Label mode: off (T)';
    if (!active) {
      clearHighlight();
      current = null;
    } else {
      setStatus('Label mode: aim the dot at a piece and click it.');
    }
    refresh();
  }

  // --- Saving
  function exportText() {
    const labels = effective();
    const sorted = {};
    for (const key of Object.keys(labels).sort()) sorted[key] = labels[key];
    return `${JSON.stringify({ version: 1, labels: sorted }, null, 2)}\n`;
  }

  function downloadLabels() {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([exportText()], { type: 'application/json' }));
    link.download = 'labels.json';
    link.click();
    URL.revokeObjectURL(link.href);
    setStatus('Downloaded labels.json. Saved as game_test\\labels.json it is read at the next start.');
  }

  async function copyLabels() {
    try {
      await navigator.clipboard.writeText(exportText());
      setStatus(`Copied ${Object.keys(effective()).length} labels to the clipboard.`);
    } catch (error) {
      console.log(exportText());
      setStatus('Could not use the clipboard; the labels are in the browser console.');
    }
  }

  return {
    get active() { return active; },
    toggle: () => setActive(!active),
    setActive,
    pick,
    update() {
      if (box) box.update();
    },
  };
}
