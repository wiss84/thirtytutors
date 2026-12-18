// Placement mode: a debug tool for putting the items in
// rooms_scenes_models/House_appliances/modified_glb/ (dishes, clothes,
// appliances, ...) into the home while standing in it.
//
// P opens and closes it. The drawer on the right (the game view shrinks to make room for it; drag its left
// edge to change its width) lists the item files; pick one
// and click a piece to add it in front of the character, or add the whole set
// as it is arranged in its file. Its sections can be folded with a click on their titles. Aim the dot at the centre of the screen at a
// placed piece and click to select it (or click its row in the panel; press
// ESC first to free the mouse, click the game to capture it again).
//
// Keys for the selected piece (the arrow keys then move the piece, not the
// character; WASD still walks):
//   arrows        move in a straight line, away from / toward the camera and to its right / left, along a world
//                 axis or along the item's own axes: the "Arrows" button of the panel switches between the two
//   R / F         up / down
//   [ / ]         rotate
//   ; / '         smaller / bigger
//   Enter         drop onto the surface below it (table top, shelf, floor)
//   N             duplicate        Delete / Backspace   remove
//   Tab           select the next placed piece
//   G             move the whole set / one piece (pieces added with "Add whole set" belong together)
//   Q             hang on the wall in front of it (Shift+Q if it ends up facing the wall)
//   C             hang from the ceiling above it (lamps): its top touches the ceiling
//   Y             mark the piece as REPLACING an old item of the house (red box); the old
//                 item is cut out of the house where the piece stands
//   Z             cycle what ; and ' resize: everything / width / depth / height (the whole set while
//                 "whole set" mode is on, see G; otherwise the selected piece)
//   , .  U I  0   tilt forward/back, tilt sideways, back to upright (the selected piece only)
// "Add cut box" puts a red box in front of the character: move, turn and resize it over a
// part of the house that should disappear (it is listed as [cut] and saved as file "__cut";
// its size in meters is its scale). The cut script removes the house triangles inside it.
// The house is shown as it will be after the cuts: the old items that pieces replace (Y) and the
// triangles inside cut boxes are hidden live, with the same rules as the Blender script
// (house_cuts_core.js). "Cut preview" in the panel switches this off to see the original house.
//   Shift         faster           X   fine steps on / off
//   T             label mode on / off: click a piece with the dot to give it an English name
//                 (placement_labels.js)
// The "Colour" section of the panel recolours the selected piece (Tint, Paint or Hue shift); the colours
// are saved with the piece in the JSON (placement_colors.js).
// A click with the dot on an object that is already baked into the house (furniture, door, window,
// cabinet, ceiling, roof) selects it for the Colour section as well (placement_baked.js); those
// colours are saved under "baked" in the JSON.
// The keys above then move, turn and resize that object too (placement_baked_move.js; the moved
// objects are saved under "moved" in the JSON) and N makes a placed copy of it (file "__copy").
// O opens or closes the selected piece when it is a door or a drawer of an item (placement_open.js).
// L attaches the selected item (a placed one or a house object) to the door or drawer it lies in or
// against (placement_attach.js).
// Del with a house object selected hides it and saves it under "removed" in the JSON: the Blender place
// script deletes it from the house (placement_baked_remove.js).
// A side of the selected item's box turns red where the item sinks into the floor, a wall, the ceiling,
// the ground or another object (placement_overlap.js).
// Patches close holes: "Show holes" draws the open edges of the house as red lines; B picks the surface next to a
// hole with the dot (its material and plane), H drags a
// rectangle over the hole with the free mouse, J extends a patch from an open edge, see placement_patches.js.
// The Blender script blender_fill_holes.py adds each patch to the mesh the material came from.
// A ground piece (asphalt, garden tile and their curves) stays flat; Enter puts it on the lowest layer that the ground
// pieces it overlaps do not use (placement_ground.js).
//
// "Copy JSON" puts every placed piece (game-world position, rotation, size)
// on the clipboard; "Download" saves it as a file. The list is also kept in
// the browser (localStorage) between page loads until "Clear all".

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { createHouseCuts } from './house_cuts.js';
import { createHoleOverlay } from './house_holes.js';
import { createLabels } from './placement_labels.js';
import { createColors } from './placement_colors.js';
import { createBaked } from './placement_baked.js';
import { createBakedMover } from './placement_baked_move.js';
import { createOpener } from './placement_open.js';
import { createAttach } from './placement_attach.js';
import { createBakedRemover } from './placement_baked_remove.js';
import { createOverlap } from './placement_overlap.js';
import { createPatches } from './placement_patches.js';
import { snappedForward } from './placement_axes.js';
import { isGroundPiece, isLayeredName, layerHeight, onBase } from './placement_ground.js';
import { DEV_ITEMS_URL } from './asset_paths.js';

export const ITEMS_URL = DEV_ITEMS_URL;
const STORAGE_KEY = 'game_test.houseItems.v1';
const HOUSE_PREFIX = 'Home_House';

const MOVE_SPEED = { normal: 0.3, fast: 1.2, fine: 0.05 };     // meters/second
const ROTATE_SPEED = { normal: 1.0, fast: 3.0, fine: 0.2 };    // radians/second
const SCALE_RATE = { normal: 0.4, fast: 1.2, fine: 0.08 };     // e-folds/second
const MIN_SCALE = 0.1;
const MIN_PATCH_SCALE = 0.005;     // a patch can be a strip of a few millimeters
const PATCH_BLOCKED = new Set(['Enter', 'KeyQ', 'KeyC', 'KeyY', 'KeyO', 'KeyL']);
const MAX_SCALE = 10;
const SPAWN_DISTANCE = 1;          // meters in front of the character
const RAY_START_ABOVE = 0.05;      // meters above a piece's top where the drop ray starts
const RAY_LENGTH = 8;
const WALL_RAY_LENGTH = 4;         // meters searched for a wall in front of a piece
const WALL_GAP = 0.005;            // meters between a hung piece's back and the wall
const CEILING_RAY_LENGTH = 6;      // meters searched for a ceiling above a piece
const CEILING_GAP = 0.003;         // meters between a hung piece's top and the ceiling
const SAVE_DELAY_MS = 500;
const CUTS_DELAY_MS = 250;         // pause after the last change before the cut preview is recomputed
const DRAWER_WIDTH = { min: 280, max: 640, start: 340 };
const DRAWER_KEY = 'game_test.placementDrawer.v1';
const SECTIONS_KEY = 'game_test.placementSections.v1';
const MOVE_KEYS = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyR', 'KeyF',
  'BracketLeft', 'BracketRight', 'Semicolon', 'Quote', 'Comma', 'Period', 'KeyU', 'KeyI',
]);

function round(value) {
  return Math.round(value * 10000) / 10000;
}

// A patch is a flat rectangle: only its width and height count, and it may be much smaller than a piece.
function minScaleOf(object) {
  return object.userData.file === '__patch' ? MIN_PATCH_SCALE : MIN_SCALE;
}

function withinSize(object, factor) {
  const { x, y, z } = object.scale;
  if (object.userData.file === '__patch') return Math.min(x, y) * factor >= MIN_PATCH_SCALE && Math.max(x, y) * factor <= MAX_SCALE;
  return Math.min(x, y, z) * factor >= MIN_SCALE && Math.max(x, y, z) * factor <= MAX_SCALE;
}

const AXES = ['everything', 'width', 'depth', 'height'];
const AXIS_VECTORS = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};
const ALIGNED = 0.98;              // |cos| a piece's own axis needs to follow the stretched direction

// One number while the piece is scaled evenly, otherwise [width, height, depth].
function scaleForExport(object) {
  const { x, y, z } = object.scale;
  if (Math.abs(x - y) < 1e-6 && Math.abs(y - z) < 1e-6) return round(x);
  return [round(x), round(y), round(z)];
}

// The box drawn around a piece marked as replacing an old item: this is the area that is cut.
function boxOf(object) {
  const box = new THREE.Box3().setFromObject(object);
  return [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z].map(round);
}

// A 1 m cube, origin at the bottom centre like the item pieces, drawn as a red glass box.
function makeCutBox() {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  geometry.translate(0, 0.5, 0);
  const fill = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    color: 0xff2222, transparent: true, opacity: 0.3, depthWrite: false,
  }));
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), new THREE.LineBasicMaterial({ color: 0xff2222 }));
  const box = new THREE.Group();
  box.name = 'cut_box';
  box.add(fill, edges);
  return box;
}

function setCutColor(box, color) {
  box.traverse((child) => {
    if (child.isLineSegments) child.material.color.set(color);
  });
}

function ownMaterials(object) {
  object.traverse((child) => {
    if (child.material) child.material = child.material.clone();
  });
}

function element(tag, css, text) {
  const node = document.createElement(tag);
  if (css) node.style.cssText = css;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createPlacement({ scene, camera, renderer, getPlayerPosition, getGround, getDoors = () => [], getVehicles = () => [] }) {
  const loader = new GLTFLoader();
  const loadedFiles = new Map(); // file name -> Promise of the loaded scene
  const placed = [];
  let files = [];
  let nextId = 1;
  let active = false;
  let started = false;
  let selected = null;
  let helper = null;
  let fine = false;
  let axisMode = 0;
  let arrowsOnItem = false;
  let groupMode = true;
  let nextGroup = 1;
  let groupHelper = null;
  let shiftDown = false;
  let dirtySince = 0;
  let houseMeshes = null;
  let cityRoot = null;
  let houseRoot = null;
  let cutsEnabled = true;
  let cutsDirtySince = 0;
  const houseCuts = createHouseCuts();
  const holeOverlay = createHoleOverlay(scene);
  const held = new Set();
  const downRay = new THREE.Raycaster();
  const wallRay = new THREE.Raycaster();
  const pickRay = new THREE.Raycaster();
  const forward = new THREE.Vector3();

  // --- Drawer: docked on the right; the game view shrinks to the space that is left (scene.html asks for drawerWidth)
  let drawerWidth = DRAWER_WIDTH.start;
  try {
    drawerWidth = Math.min(DRAWER_WIDTH.max, Math.max(DRAWER_WIDTH.min, Number(localStorage.getItem(DRAWER_KEY)) || DRAWER_WIDTH.start));
  } catch (error) { /* storage unavailable */ }
  const panel = element('div', [
    'position:fixed', 'right:0', 'top:0', 'bottom:0', `width:${drawerWidth}px`, 'z-index:20', 'display:none',
    'flex-direction:column', 'box-sizing:border-box', 'background:#181d29', 'color:#ede9e3',
    'font:12px system-ui,sans-serif', 'border-left:1px solid #4c597a',
  ].join(';'));
  const drawerHead = element('div', 'display:flex;align-items:center;justify-content:space-between;padding:8px 10px;border-bottom:1px solid #4c597a;font-weight:600');
  drawerHead.appendChild(element('span', '', 'Placement mode'));
  const drawerStatus = element('div', 'padding:4px 10px;min-height:16px;color:#a9b0bd;border-bottom:1px solid #4c597a;white-space:pre-line');
  const content = element('div', 'flex:1;overflow:auto;padding:2px 10px 12px');
  const grip = element('div', 'position:absolute;left:-3px;top:0;bottom:0;width:7px;cursor:ew-resize');
  panel.append(drawerHead, drawerStatus, content, grip);
  const crosshair = element('div', [
    'position:fixed', 'left:50%', 'top:50%', 'width:6px', 'height:6px', 'margin:-3px 0 0 -3px',
    'border-radius:50%', 'background:#ffdd00', 'z-index:19', 'pointer-events:none', 'display:none',
  ].join(';'));
  document.body.appendChild(panel);
  document.body.appendChild(crosshair);

  const buttonCss = 'padding:3px 8px;margin:2px 4px 2px 0;font-size:12px;cursor:pointer;background:#3a4560;color:#ede9e3;border:1px solid #4c597a;border-radius:3px';
  function button(label, onClick) {
    const node = element('button', buttonCss, label);
    node.addEventListener('click', () => {
      node.blur();
      onClick();
    });
    return node;
  }

  const closeButton = button('Close (P)', () => setActive(false));
  closeButton.style.margin = '0';
  drawerHead.appendChild(closeButton);

  // The sections of the drawer fold with a click on their title; which ones are open is remembered.
  let sectionState = {};
  try { sectionState = JSON.parse(localStorage.getItem(SECTIONS_KEY) || '{}') || {}; } catch (error) { sectionState = {}; }
  document.head.appendChild(element('style', '', [
    '.pl-head{cursor:pointer;user-select:none;font-weight:600;margin-bottom:4px}',
    '.pl-head::before{content:"▾  ";color:#8f9bb8}',
    '.pl-collapsed>.pl-head::before{content:"▸  "}',
    '.pl-collapsed>.pl-head{margin-bottom:0}',
    '.pl-collapsed>:not(.pl-head){display:none!important}',
  ].join('')));

  // `section` is a div whose first child is its title; every other child folds away with it.
  function collapsible(section, key, open) {
    const heading = section.firstElementChild;
    heading.classList.add('pl-head');
    section.classList.toggle('pl-collapsed', !(key in sectionState ? sectionState[key] : open));
    heading.addEventListener('click', () => {
      sectionState[key] = !section.classList.toggle('pl-collapsed');
      try { localStorage.setItem(SECTIONS_KEY, JSON.stringify(sectionState)); } catch (error) { /* storage unavailable */ }
    });
  }

  const SECTION_CSS = 'margin-top:8px;padding-top:6px;border-top:1px solid #4c597a';
  function ownSection(key, title, open) {
    const section = element('div', SECTION_CSS);
    section.appendChild(element('div', '', title));
    content.appendChild(section);
    collapsible(section, key, open);
    return section;
  }

  // A place in the drawer for a module that builds its own section (the module adds it as the first child).
  const pendingSlots = [];
  function slot(key, open) {
    const holder = element('div');
    content.appendChild(holder);
    pendingSlots.push({ holder, key, open });
    return holder;
  }

  function applyLayout() {
    panel.style.width = `${drawerWidth}px`;
    window.dispatchEvent(new Event('resize'));
  }

  function centreCrosshair() {
    crosshair.style.left = `${(window.innerWidth - (active ? drawerWidth : 0)) / 2}px`;
  }
  window.addEventListener('resize', centreCrosshair);

  grip.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const move = (event) => {
      drawerWidth = Math.min(DRAWER_WIDTH.max, Math.max(DRAWER_WIDTH.min, window.innerWidth - event.clientX));
      applyLayout();
    };
    const stop = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', stop);
      try { localStorage.setItem(DRAWER_KEY, String(drawerWidth)); } catch (error) { /* storage unavailable */ }
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', stop);
  });

  // Order of the drawer: what to place, the pieces placed, cutting, patches, house objects, details of a piece,
  // tools, saving.
  const itemsSection = ownSection('items', 'Add items', true);
  const fileSelect = element('select', 'width:100%;margin:4px 0;font-size:12px');
  itemsSection.appendChild(fileSelect);
  const piecesBox = element('div', 'margin-bottom:6px');
  itemsSection.appendChild(piecesBox);

  const placedSection = ownSection('placed', 'Placed pieces', true);
  const readout = element('div', 'margin:6px 0;color:#ffdd00;white-space:pre-line;min-height:48px', 'Nothing selected.');
  placedSection.appendChild(readout);
  const listBox = element('div', 'max-height:170px;overflow:auto;border:1px solid #4c597a;border-radius:3px;margin-bottom:6px');
  placedSection.appendChild(listBox);
  const arrowsButton = button('Arrows: world axes', () => {
    arrowsOnItem = !arrowsOnItem;
    arrowsButton.textContent = arrowsOnItem ? 'Arrows: item axes' : 'Arrows: world axes';
  });
  placedSection.appendChild(arrowsButton);

  const cutSection = ownSection('cut', 'Cut and replace', false);
  cutSection.appendChild(button('Add cut box', () => addCutBox()));
  const previewButton = button('Cut preview: on', () => {
    cutsEnabled = !cutsEnabled;
    previewButton.textContent = cutsEnabled ? 'Cut preview: on' : 'Cut preview: off';
    refreshCuts();
  });
  cutSection.appendChild(previewButton);
  cutSection.appendChild(element('div', 'margin-top:4px;color:#a9b0bd;line-height:1.5', 'Add cut box: a red box; the house is cut away inside it. Y marks a placed piece as replacing an old item. Cut preview shows the house without what is cut or replaced.'));

  const slots = {
    patches: slot('patches', true),
    mover: slot('mover', false),
    colors: slot('colors', false),
    opener: slot('opener', false),
    attach: slot('attach', false),
    labels: slot('labels', false),
    overlap: slot('overlap', false),
  };

  const saveSection = ownSection('save', 'Save', true);
  saveSection.appendChild(button('Copy JSON', () => copyJson()));
  saveSection.appendChild(button('Download', () => downloadJson()));
  saveSection.appendChild(button('Clear all', () => clearAll()));
  const keysSection = ownSection('keys', 'Keys', false);
  const labels = createLabels({
    scene, camera, parent: slots.labels,
    setStatus: (text) => setStatus(text),
    getScope: () => (ensureHouse() ? { root: houseRoot, placed, itemNames: new Set(files) } : null),
    getVehicles,
  });
  const baked = createBaked({
    scene, camera,
    setStatus: (text) => setStatus(text),
    getScope: () => (ensureHouse() ? { root: houseRoot, itemNames: new Set(files) } : null),
    getColors: () => colors,
    onSelect: () => {
      colors.refresh();
      mover.onSelectionChange();
    },
  });
  const mover = createBakedMover({
    scene, camera, parent: slots.mover,
    setStatus: (text) => setStatus(text),
    getScope: () => (ensureHouse() ? { root: houseRoot, itemNames: new Set(files) } : null),
    getSelected: () => baked.selected,
    getNamed: () => baked.named(),
    getOptions: () => ({ groupMode, axisMode, fine, shift: shiftDown, itemAxes: arrowsOnItem }),
    onToggleSet: () => toggleBakedSet(),
    getGround,
    onChange: () => scheduleSave(),
  });
  const remover = createBakedRemover({
    parent: mover.section,
    setStatus: (text) => setStatus(text),
    getNamed: () => baked.named(),
    onDelete: () => removeBaked(),
    onChange: () => scheduleSave(),
  });
  const colors = createColors({
    parent: slots.colors,
    getSelected: () => selected || baked.selected,
    setStatus: (text) => setStatus(text),
    onChange: () => scheduleSave(),
  });
  const opener = createOpener({
    parent: slots.opener,
    setStatus: (text) => setStatus(text),
    getTargets: () => (selected ? members(selected) : []),
  });
  const attach = createAttach({
    parent: slots.attach,
    setStatus: (text) => setStatus(text),
    getSelected: () => selected || baked.selected,
    getPlaced: () => placed,
    getDoors,
    doorOf: (piece) => opener.doorOf(piece),
    isAttachable: (item) => item.userData.placedId !== undefined || mover.selectedMembers().includes(item),
    onChange: () => scheduleSave(),
  });
  const overlap = createOverlap({
    scene, parent: slots.overlap,
    getTarget: () => selected || (mover.selectedMembers().length ? baked.selected : null),
    getIgnored: () => (selected ? members(selected) : mover.selectedMembers()),
    getGround: () => getGround(),
    getObstacles: () => {
      const meshes = ensureHouse() ? [...houseMeshes] : [];
      const add = (object) => object.traverse((child) => { if (child.isMesh) meshes.push(child); });
      for (const object of baked.named().values()) add(object);
      for (const object of placed) if (object.userData.file !== '__cut') add(object);
      return meshes;
    },
  });
  const patches = createPatches({
    scene, camera, renderer, parent: slots.patches,
    setStatus: (text) => setStatus(text),
    getHouse: () => (ensureHouse() ? { root: houseRoot, meshes: houseMeshes } : null),
    getHoles: () => holeOverlay,
    getPlaced: () => placed,
    getSelected: () => selected,
    createPiece: (mesh, state, select) => addPatchPiece(mesh, state, select),
    setCrosshair: (visible) => { crosshair.style.display = visible && active ? 'block' : 'none'; },
    onChange: () => scheduleSave(),
  });
  const status = drawerStatus;
  for (const { holder, key, open } of pendingSlots) {
    if (holder.firstElementChild) collapsible(holder.firstElementChild, key, open);
  }
  keysSection.appendChild(element('div', 'color:#a9b0bd;line-height:1.5;white-space:pre-line', [
    'Arrows: move in a straight line (world axes or the item\'s own axes: button "Arrows") · R/F: up/down · [ ]: rotate · ; \': resize · Z: what to resize',
    'Tilt: , . forward/back · U I sideways · 0: upright again',
    'Enter: drop on the surface below · Q: hang on the wall ahead · C: hang from the ceiling',
    'N: duplicate · Del: remove · Y: replaces an old item',
    'Tab: next piece · G: whole set / one piece · Shift: faster · X: fine steps',
    'O: open / close the selected piece if it is a door or drawer (preview only)',
    'L: attach the selected item (placed or house object) to the door or drawer it lies in or against (or detach it)',
    'House object (click the dot on a furniture piece, door, window, cabinet, the ceiling or the roof; walls and floors cannot be picked): the same keys move it (Enter drops it), N makes a placed copy, Del deletes it (not doors, the ceiling or the roof). Colour recolours it.',
    'Put back / Bring back undo a move or a delete. A moved house object keeps its collider, seats and E doors in the old place until the house is exported again.',
    'The JSON keeps the colours under "baked", the moves under "moved" and the deleted objects under "removed". "Clear all" puts the house objects back: press it after the Blender scripts have baked them, so nothing is applied twice.',
    'Click the dot on a piece to select it.',
    'Patches: B picks the surface next to a hole, H drags a patch over it, J extends one from an open edge.',
    'T: label mode',
  ].join('\n')));

  fileSelect.addEventListener('change', () => {
    fileSelect.blur();
    showPieces(fileSelect.value);
  });

  function setStatus(text) {
    status.textContent = text;
  }

  // --- Loading
  function loadFile(file) {
    if (!loadedFiles.has(file)) {
      loadedFiles.set(file, loader.loadAsync(`${ITEMS_URL}${file}.glb`).then((gltf) => gltf.scene));
    }
    return loadedFiles.get(file);
  }

  async function showPieces(file) {
    piecesBox.textContent = '';
    if (!file) return;
    setStatus(`Loading ${file}...`);
    try {
      const set = await loadFile(file);
      piecesBox.appendChild(button('Add whole set', () => addWholeSet(file)));
      for (const child of set.children) {
        piecesBox.appendChild(button(child.name, () => addPiece(file, child.name)));
      }
      setStatus('');
    } catch (error) {
      setStatus(`Could not load ${file}: ${error.message}`);
    }
  }

  async function loadFileList() {
    try {
      const res = await fetch(`${ITEMS_URL}items.json`);
      files = await res.json();
    } catch (error) {
      files = [];
      setStatus(`Could not read ${ITEMS_URL}items.json`);
    }
    fileSelect.textContent = '';
    fileSelect.appendChild(element('option', '', 'Choose an item file...')).value = '';
    for (const file of files) {
      const option = element('option', '', file);
      option.value = file;
      fileSelect.appendChild(option);
    }
  }

  // --- House: pieces are dropped onto its meshes (furniture included)
  function ensureHouse() {
    if (houseMeshes) return houseMeshes.length > 0;
    let house = null;
    scene.traverse((object) => {
      if (!house && object.name.startsWith(HOUSE_PREFIX)) house = object;
    });
    if (!house) return false;
    houseRoot = house;
    houseMeshes = [];
    house.traverse((object) => {
      if (object.isMesh) houseMeshes.push(object);
    });
    let root = house;
    while (root.parent && root.parent !== scene) root = root.parent;
    cityRoot = root;
    return houseMeshes.length > 0;
  }

  // Every mesh a dropped piece can land on: the house, the baked items and the other placed pieces
  // (not the ones being dropped).
  function surfaceMeshes(ignored) {
    const meshes = ensureHouse() ? [...houseMeshes] : [];
    const skip = new Set(ignored);
    const add = (object) => {
      if (skip.has(object)) return;
      object.traverseVisible((child) => {
        if (child.isMesh) meshes.push(child);
      });
    };
    for (const object of baked.named().values()) add(object);
    for (const object of placed) if (object.userData.file !== '__cut') add(object);
    return meshes;
  }

  // `ignored` (the pieces being dropped) makes the baked items and other placed pieces count as surfaces too;
  // without it only the house itself does. Returns { y, object } (object is null for the ground of the room).
  function surfaceHit(x, z, fromY, ignored = null) {
    const meshes = ignored ? surfaceMeshes(ignored) : (ensureHouse() ? houseMeshes : []);
    if (meshes.length) {
      downRay.set(new THREE.Vector3(x, fromY, z), new THREE.Vector3(0, -1, 0));
      downRay.far = RAY_LENGTH;
      const hits = downRay.intersectObjects(meshes, false);
      if (hits.length) return { y: hits[0].point.y, object: hits[0].object };
    }
    const y = getGround().heightAt(x, z, fromY);
    return y === null ? null : { y, object: null };
  }

  function surfaceHeightAt(x, z, fromY) {
    const hit = surfaceHit(x, z, fromY);
    return hit ? hit.y : null;
  }

  // The ground pieces (placed and baked) other than the ones being dropped.
  function groundPieces(ignored) {
    const skip = new Set(ignored);
    const pieces = placed.filter((object) => !skip.has(object) && isGroundPiece(object));
    for (const object of baked.named().values()) if (!skip.has(object) && isLayeredName(object.name)) pieces.push(object);
    return pieces;
  }

  function dropToSurface(object, ignored) {
    // Exact box from the real vertices: the quick box of a tilted piece is bigger than the piece
    // and would leave it floating.
    const box = new THREE.Box3().setFromObject(object, true);
    // A ground piece lands on the real ground, never on another ground piece.
    const flat = isGroundPiece(object);
    const others = flat ? groundPieces(ignored) : [];
    const hit = surfaceHit(object.position.x, object.position.z, Math.max(box.max.y, object.position.y) + RAY_START_ABOVE, flat ? [...ignored, ...others] : ignored);
    if (hit === null) return false;
    let y = hit.y;
    if (flat) y = layerHeight(box, y, Boolean(hit.object) && onBase(hit.object), others.map((other) => new THREE.Box3().setFromObject(other, true)));
    // The lowest point of the piece lands on the surface, also when the piece is tilted
    // and its own origin is not the lowest point.
    object.position.y += y - box.min.y;
    return true;
  }

  function spawnPoint() {
    camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() < 1e-6) forward.set(0, 0, -1);
    forward.normalize();
    const player = getPlayerPosition();
    const point = new THREE.Vector3(player.x + forward.x * SPAWN_DISTANCE, player.y, player.z + forward.z * SPAWN_DISTANCE);
    const y = surfaceHeightAt(point.x, point.z, player.y + 1.5);
    if (y !== null) point.y = y;
    return point;
  }

  // --- Placed pieces
  function register(source, file, state) {
    const object = source.clone(true);
    if (file === '__cut') ownMaterials(object);
    object.userData.placedId = nextId++;
    object.userData.file = file;
    object.userData.piece = source.name;
    object.userData.group = state.group || 0;
    object.userData.replace = Boolean(state.replace);
    object.position.set(state.x, state.y, state.z);
    object.rotation.order = 'YXZ';
    object.rotation.set(state.pitch || 0, state.yaw || 0, state.roll || 0);
    if (isGroundPiece(object)) {
      object.rotation.x = 0;
      object.rotation.z = 0;
    }
    if (Array.isArray(state.scale)) object.scale.set(state.scale[0], state.scale[1], state.scale[2]);
    else object.scale.setScalar(state.scale || 1);
    scene.add(object);
    placed.push(object);
    if (file === '__patch') patches.adopt(object);
    colors.apply(object, state.colors);
    return object;
  }

  async function addPiece(file, pieceName, state) {
    if (file === '__copy') return addCopy(pieceName, state);
    if (file === '__cut') return addCutBox(state);
    const set = await loadFile(file);
    const source = set.children.find((child) => child.name === pieceName);
    if (!source) {
      console.warn(`[placement] ${file} has no piece called ${pieceName}`);
      return null;
    }
    const at = state || spawnPoint();
    const object = register(source, file, { x: at.x, y: at.y, z: at.z, yaw: at.yaw, pitch: at.pitch, roll: at.roll, scale: at.scale, group: at.group, replace: at.replace, colors: at.colors });
    if (!state) selectPiece(object);
    refreshList();
    scheduleSave();
    return object;
  }

  function addCutBox(state) {
    const at = state || spawnPoint();
    const object = register(makeCutBox(), '__cut', {
      x: at.x, y: at.y, z: at.z, yaw: at.yaw, scale: state ? state.scale : [0.6, 0.6, 0.6],
    });
    if (!state) selectPiece(object);
    refreshList();
    scheduleSave();
    return object;
  }

  // A patch (see placement_patches.js): a flat rectangle with the material of the surface next to a hole.
  function addPatchPiece(mesh, state, select = true) {
    const object = register(mesh, '__patch', state);
    if (select) selectPiece(object);
    refreshList();
    scheduleSave();
    return object;
  }

  async function addWholeSet(file) {
    const set = await loadFile(file);
    const base = spawnPoint();
    const group = nextGroup++;
    let last = null;
    for (const source of set.children) {
      last = register(source, file, {
        x: base.x + source.position.x, y: base.y + source.position.y, z: base.z + source.position.z, group,
      });
    }
    if (last) selectPiece(last);
    refreshList();
    scheduleSave();
  }

  // The pieces that move together with `object`: its whole set while "whole set"
  // mode is on (G), otherwise just the piece.
  function members(object) {
    const group = object.userData.group;
    if (!groupMode || !group) return [object];
    return placed.filter((other) => other.userData.group === group);
  }

  // Stretches `group` along one axis of the selected piece (key 'x' width, 'y' height, 'z' depth).
  // The selected piece is scaled along that axis; every other piece whose own axis points the same
  // way is scaled along it too, and the pieces move apart or together along that direction around
  // the set's pivot (middle of the origins, lowest origin for height). Nothing changes when a
  // piece would leave the allowed size range.
  function stretchGroup(group, key, factor) {
    const direction = key === 'y'
      ? AXIS_VECTORS.y.clone()
      : AXIS_VECTORS[key].clone().applyQuaternion(selected.quaternion);
    const scaled = [];
    for (const o of group) {
      let localKey = null;
      if (o === selected) {
        localKey = key;
      } else {
        let best = ALIGNED;
        for (const k of ['x', 'y', 'z']) {
          const cos = Math.abs(AXIS_VECTORS[k].clone().applyQuaternion(o.quaternion).dot(direction));
          if (cos > best) {
            best = cos;
            localKey = k;
          }
        }
      }
      if (localKey) {
        const next = o.scale[localKey] * factor;
        if (next < minScaleOf(o) || next > MAX_SCALE) return;
        scaled.push([o, localKey]);
      }
    }
    const pivot = new THREE.Vector3();
    let baseY = Infinity;
    for (const o of group) {
      pivot.x += o.position.x;
      pivot.z += o.position.z;
      baseY = Math.min(baseY, o.position.y);
    }
    pivot.x /= group.length;
    pivot.z /= group.length;
    pivot.y = baseY;
    const offset = new THREE.Vector3();
    for (const o of group) {
      offset.copy(o.position).sub(pivot);
      o.position.addScaledVector(direction, offset.dot(direction) * (factor - 1));
    }
    for (const [o, localKey] of scaled) o.scale[localKey] *= factor;
  }

  function dropGroup(object) {
    const group = members(object);
    let lowest = group[0];
    for (const other of group) if (other.position.y < lowest.position.y) lowest = other;
    const before = lowest.position.y;
    if (!dropToSurface(lowest, group)) {
      setStatus('Nothing found below this piece.');
      return;
    }
    const dy = lowest.position.y - before;
    for (const other of group) if (other !== lowest) other.position.y += dy;
  }

  // Puts a piece flat against the wall it faces: the ray starts at the middle of
  // the piece and goes the way the camera looks. The piece's front (+Z in its
  // own file) ends up facing into the room, or the other way with `flipped`.
  function hangOnWall(object, flipped) {
    if (!ensureHouse()) return;
    camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() < 1e-6) return;
    forward.normalize();
    const savedYaw = object.rotation.y;
    object.rotation.y = 0;
    object.updateMatrixWorld(true);
    const local = new THREE.Box3().setFromObject(object);
    object.rotation.y = savedYaw;
    object.updateMatrixWorld(true);
    const back = flipped ? local.max.z - object.position.z : local.min.z - object.position.z;
    wallRay.set(new THREE.Vector3(object.position.x, (local.min.y + local.max.y) / 2, object.position.z), forward);
    wallRay.far = WALL_RAY_LENGTH;
    const hit = wallRay.intersectObjects(houseMeshes, false)[0];
    if (!hit || !hit.face) {
      setStatus('No wall found in front of this piece.');
      return;
    }
    const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    normal.y = 0;
    if (normal.lengthSq() < 0.25) {
      setStatus('The surface in front of this piece is not a wall.');
      return;
    }
    normal.normalize();
    if (normal.dot(forward) > 0) normal.negate();
    const front = flipped ? -1 : 1;
    const yaw = Math.atan2(front * normal.x, front * normal.z);
    const offset = WALL_GAP + Math.abs(back);
    const x = hit.point.x + normal.x * offset;
    const z = hit.point.z + normal.z * offset;
    const turn = yaw - object.rotation.y;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    const fromX = object.position.x;
    const fromZ = object.position.z;
    for (const other of members(object)) {
      if (other === object) continue;
      const rx = other.position.x - fromX;
      const rz = other.position.z - fromZ;
      other.position.x = x + rx * cos + rz * sin;
      other.position.z = z - rx * sin + rz * cos;
      other.rotation.y += turn;
    }
    object.position.x = x;
    object.position.z = z;
    object.rotation.y = yaw;
    setStatus('Hung on the wall. Use R/F for the height; Shift+Q if the front faces the wall.');
  }

  // Moves a piece (or its whole set) up until its top touches the ceiling above.
  // Ceiling slabs may only have a face on one side, so the house materials are
  // made double-sided for the length of the ray cast.
  function hangFromCeiling(object) {
    if (!ensureHouse()) return;
    const group = members(object);
    const box = new THREE.Box3();
    for (const other of group) box.expandByObject(other);
    const swapped = [];
    for (const mesh of houseMeshes) {
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (material.side === THREE.FrontSide && !swapped.includes(material)) swapped.push(material);
      }
    }
    for (const material of swapped) material.side = THREE.DoubleSide;
    wallRay.set(new THREE.Vector3(object.position.x, box.max.y, object.position.z), new THREE.Vector3(0, 1, 0));
    wallRay.far = CEILING_RAY_LENGTH;
    const hit = wallRay.intersectObjects(houseMeshes, false)[0];
    for (const material of swapped) material.side = THREE.FrontSide;
    if (!hit) {
      setStatus('No ceiling found above this piece.');
      return;
    }
    const dy = hit.point.y - box.max.y - CEILING_GAP;
    for (const other of group) other.position.y += dy;
    setStatus('Hung from the ceiling.');
  }

  function removeSelected() {
    if (!selected) return;
    opener.forget(members(selected));
    attach.release(members(selected));
    for (const object of members(selected)) {
      scene.remove(object);
      colors.dispose(object);
      patches.dispose(object);
      placed.splice(placed.indexOf(object), 1);
    }
    selectPiece(null);
    refreshList();
    scheduleSave();
  }

  // Del with a house object selected: hides it (its whole set while G says so); the Blender place
  // script deletes it from the house.
  function removeBaked() {
    const members = mover.selectedMembers();
    if (!members.length) {
      setStatus('Doors, the ceiling and the roof cannot be deleted.');
      return;
    }
    attach.release(members);
    remover.remove(members);
    baked.select(null);
    scheduleSave();
    setStatus(`Deleted ${members.length} house object(s): hidden now, and the Blender place script removes them from the house.`);
  }

  // A copy of a house object (file '__copy'): a placed piece cloned from the house object of that name.
  function addCopy(pieceName, state) {
    const source = baked.named().get(pieceName);
    if (!source) {
      console.warn(`[placement] no house object called ${pieceName}`);
      return null;
    }
    return register(source, '__copy', state);
  }

  // N with a house object selected: a placed copy of it (of its whole set while G says so).
  function duplicateBaked() {
    const sources = mover.selectedMembers();
    if (!sources.length) {
      setStatus('Doors, the ceiling and the roof cannot be copied.');
      return;
    }
    const group = sources.length > 1 ? nextGroup++ : 0;
    const chosen = baked.selected;
    let chosenCopy = null;
    for (const source of sources) {
      const state = { ...mover.worldEntry(source), group };
      const copy = register(source, '__copy', state);
      colors.duplicate(source, copy);
      if (source === chosen) chosenCopy = copy;
    }
    selectPiece(chosenCopy);
    refreshList();
    scheduleSave();
    setStatus(`Copied ${sources.length} house object(s): the copies are placed pieces now. Move them, and Download the JSON to bake them.`);
  }

  function toggleBakedSet() {
    groupMode = !groupMode;
    if (selected) selectPiece(selected);
    mover.onSelectionChange();
  }

  function duplicateSelected() {
    if (!selected) return;
    const sources = members(selected);
    opener.forget(sources);
    const group = sources.length > 1 ? nextGroup++ : 0;
    let selectedCopy = null;
    for (const source of sources) {
      const copy = source.clone(true);
      copy.userData.placedId = nextId++;
      copy.userData.group = group;
      copy.userData.replace = false;
      if (copy.userData.file === '__cut') ownMaterials(copy);
      if (copy.userData.file === '__patch') patches.adopt(copy);
      scene.add(copy);
      placed.push(copy);
      colors.duplicate(source, copy);
      if (source === selected) selectedCopy = copy;
    }
    selectPiece(selectedCopy);
    refreshList();
    scheduleSave();
  }

  function clearAll() {
    for (const object of placed) {
      scene.remove(object);
      colors.dispose(object);
      patches.dispose(object);
    }
    opener.forgetAll();
    attach.reset();
    placed.length = 0;
    selectPiece(null);
    refreshList();
    try { localStorage.removeItem(STORAGE_KEY); } catch (error) { /* storage unavailable */ }
    refreshCuts();
    baked.reset();
    mover.reset();
    remover.reset();
    setStatus('All placed pieces removed and the house objects are back to their original colours and places, and deleted house objects are back.');
    saveLocal();
  }

  function selectPiece(object) {
    if (object) {
      baked.select(null);
    }
    if (selected && selected.userData.file === '__cut') setCutColor(selected, 0xff2222);
    selected = object;
    if (helper) {
      scene.remove(helper);
      helper.geometry.dispose();
      helper = null;
    }
    if (object && object.userData.file === '__cut') {
      setCutColor(object, 0xffdd00);
    } else if (object) {
      helper = new THREE.BoxHelper(object, object.userData.replace ? 0xff4444 : 0xffdd00);
      scene.add(helper);
    }
    if (groupHelper) {
      scene.remove(groupHelper);
      groupHelper.geometry.dispose();
      groupHelper = null;
    }
    if (object && members(object).length > 1) {
      groupHelper = new THREE.Box3Helper(new THREE.Box3(), 0x66ccff);
      scene.add(groupHelper);
    }
    refreshList();
    refreshReadout();
    colors.refresh();
  }

  function selectNext() {
    if (!placed.length) return;
    const index = selected ? placed.indexOf(selected) : -1;
    selectPiece(placed[(index + 1) % placed.length]);
  }

  function refreshReadout() {
    if (!selected) {
      readout.textContent = 'Nothing selected.';
      return;
    }
    const p = selected.position;
    const setLine = selected.userData.group
      ? `\nset of ${placed.filter((o) => o.userData.group === selected.userData.group).length}: moving ${groupMode ? 'the whole set' : 'this piece only'} (G)`
      : '';
    readout.textContent = `${selected.userData.piece}\nx ${p.x.toFixed(3)}  y ${p.y.toFixed(3)}  z ${p.z.toFixed(3)}\n` +
      `turn ${(selected.rotation.y * 180 / Math.PI).toFixed(0)} deg  tilt ${(selected.rotation.x * 180 / Math.PI).toFixed(0)}/${(selected.rotation.z * 180 / Math.PI).toFixed(0)} deg  size w ${selected.scale.x.toFixed(2)} h ${selected.scale.y.toFixed(2)} d ${selected.scale.z.toFixed(2)}  resizing: ${AXES[axisMode]} (Z)${fine ? '  (fine steps)' : ''}${setLine}${selected.userData.replace ? '\nREPLACES an old item of the house (Y)' : ''}${selected.userData.file === '__cut' ? '\nCUT BOX: the house is cut away inside this box' : ''}${selected.userData.file === '__patch' ? `\n${patches.describe(selected)}` : ''}`;
  }

  function refreshList() {
    listBox.textContent = '';
    placed.forEach((object, index) => {
      const row = element('div', `padding:2px 6px;cursor:pointer;${object === selected ? 'background:#3a4560' : ''}`,
        `${index + 1}. ${object.userData.replace ? '[replaces] ' : object.userData.file === '__cut' ? '[cut] ' : object.userData.file === '__copy' ? '[copy] ' : object.userData.file === '__patch' ? '[patch] ' : ''}${object.userData.piece}`);
      row.addEventListener('click', () => selectPiece(object));
      listBox.appendChild(row);
    });
  }

  // --- Saving
  // The position and rotation an item is saved with: the closed ones for an item on a door or drawer and for a piece that is open.
  function poseOf(object) {
    return attach.poseOf(object) || opener.poseOf(object);
  }

  function exportText() {
    ensureHouse();
    const offset = cityRoot
      ? { x: round(cityRoot.position.x), y: round(cityRoot.position.y), z: round(cityRoot.position.z), scale: round(cityRoot.scale.x) }
      : null;
    const removedNames = remover.names();
    const attachedBaked = attach.attachedBaked();
    const attachedNames = new Set(attachedBaked.map((object) => object.name));
    const movedList = mover.exported().filter((entry) => !removedNames.has(entry.name) && !attachedNames.has(entry.name));
    for (const object of attachedBaked) {
      const pose = attach.poseOf(object);
      movedList.push({
        name: object.name,
        ...mover.worldEntry(object),
        x: round(pose.position.x), y: round(pose.position.y), z: round(pose.position.z),
        yaw: round(pose.rotation.y),
        pitch: round(pose.rotation.x) || undefined,
        roll: round(pose.rotation.z) || undefined,
        attach: attach.describe(object),
      });
    }
    movedList.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const items = placed.filter((object) => object.userData.file !== '__patch').map((object) => JSON.stringify({
      file: object.userData.file,
      id: object.userData.placedId,
      piece: object.userData.piece,
      x: round(poseOf(object).position.x), y: round(poseOf(object).position.y), z: round(poseOf(object).position.z),
      yaw: round(poseOf(object).rotation.y), scale: scaleForExport(object),
      pitch: round(poseOf(object).rotation.x) || undefined,
      roll: round(poseOf(object).rotation.z) || undefined,
      group: object.userData.group || undefined,
      attach: attach.describe(object),
      replace: object.userData.replace || undefined,
      colors: colors.specOf(object),
      box: object.userData.replace ? boxOf(object) : undefined,
    }));
    return '{\n"version": 1,\n' +
      '"note": "game world, y up, meters; yaw in radians about +y; cityOffset is where the city file origin sits in the game world",\n' +
      `"cityOffset": ${JSON.stringify(offset)},\n"items": [\n${items.join(',\n')}\n],\n` +
      `"patches": [\n${patches.exported().map((entry) => JSON.stringify(entry)).join(',\n')}\n],\n` +
      `"baked": [\n${baked.exported().filter((entry) => !removedNames.has(entry.name)).map((entry) => JSON.stringify(entry)).join(',\n')}\n],\n` +
      `"removed": ${JSON.stringify([...removedNames].sort())},\n` +
      `"moved": [\n${movedList.map((entry) => JSON.stringify(entry)).join(',\n')}\n]\n}\n`;
  }

  function scheduleSave() {
    dirtySince = dirtySince || performance.now();
    cutsDirtySince = cutsDirtySince || performance.now();
  }

  // --- Cut preview: the house without the old items that pieces replace or cut boxes remove
  function buildCutRegions() {
    const regions = [];
    const sets = new Map();
    for (const object of placed) {
      if (object.userData.file === '__cut') {
        object.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(object);
        regions.push({
          kind: 'oriented',
          inverse: object.matrixWorld.clone().invert().elements.slice(),
          lo: box.min.toArray(),
          hi: box.max.toArray(),
        });
      } else if (object.userData.replace) {
        const key = object.userData.group ? `g${object.userData.group}` : `p${object.userData.placedId}`;
        if (!sets.has(key)) sets.set(key, []);
        sets.get(key).push(boxOf(object));
      }
    }
    for (const boxes of sets.values()) {
      regions.push({
        kind: 'aabb',
        lo: [0, 1, 2].map((axis) => Math.min(...boxes.map((b) => b[axis]))),
        hi: [0, 1, 2].map((axis) => Math.max(...boxes.map((b) => b[3 + axis]))),
      });
    }
    return regions;
  }

  function refreshCuts() {
    cutsDirtySince = 0;
    if (!ensureHouse()) return;
    const regions = cutsEnabled ? buildCutRegions() : [];
    const hidden = houseCuts.apply(houseRoot, regions);
    if (regions.length) setStatus(`Cut preview: ${hidden} triangles of the house hidden.`);
  }

  function saveLocal() {
    dirtySince = 0;
    try { localStorage.setItem(STORAGE_KEY, exportText()); } catch (error) { /* storage unavailable */ }
  }

  async function copyJson() {
    const text = exportText();
    console.log(text);
    try {
      await navigator.clipboard.writeText(text);
      setStatus(`Copied ${placed.length} pieces to the clipboard.`);
    } catch (error) {
      setStatus('Could not use the clipboard; the JSON is in the browser console.');
    }
  }

  function downloadJson() {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([exportText()], { type: 'application/json' }));
    link.download = 'house_items_placement.json';
    link.click();
    URL.revokeObjectURL(link.href);
    setStatus('Downloaded house_items_placement.json');
  }

  async function restore() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (error) { saved = null; }
    if (!saved || !Array.isArray(saved.items)) return;
    // The game puts the lowest point of the city at height 0, so the city's offset changes when
    // the city file changes. Saved pieces and holes follow the city by the difference.
    ensureHouse();
    const delta = { x: 0, y: 0, z: 0 };
    if (cityRoot && saved.cityOffset) {
      delta.x = cityRoot.position.x - (saved.cityOffset.x || 0);
      delta.y = cityRoot.position.y - (saved.cityOffset.y || 0);
      delta.z = cityRoot.position.z - (saved.cityOffset.z || 0);
    }
    const moved = Math.abs(delta.x) + Math.abs(delta.y) + Math.abs(delta.z) > 0.001;
    const restored = new Map();
    for (const item of saved.items) {
      if (item.group) nextGroup = Math.max(nextGroup, item.group + 1);
      const object = await addPiece(item.file, item.piece, { x: item.x + delta.x, y: item.y + delta.y, z: item.z + delta.z, yaw: item.yaw, pitch: item.pitch, roll: item.roll, scale: item.scale, group: item.group, replace: item.replace, colors: item.colors });
      if (object && item.id !== undefined) restored.set(item.id, { object, attach: item.attach });
    }
    const patchCount = patches.restore(saved.patches, delta);
    const bakedCount = baked.restore(saved.baked);
    const movedCount = mover.restore(saved.moved, delta);
    const removedCount = remover.restore(saved.removed);
    attach.restore(restored, saved.moved, baked.named());
    refreshList();
    setStatus(moved
      ? `Restored ${placed.length} pieces. The city moved by ${round(delta.y)} m in height since the last session; pieces were moved with it.`
      : `Restored ${placed.length} pieces from the last session.`);
    if (bakedCount) setStatus(`${status.textContent} ${bakedCount} house objects recoloured.`);
    if (movedCount) setStatus(`${status.textContent} ${movedCount} house objects moved.`);
    if (removedCount) setStatus(`${status.textContent} ${removedCount} house objects deleted.`);
    if (patchCount) setStatus(`${status.textContent} ${patchCount} patches restored.`);
  }

  // --- Open / close
  function setActive(value) {
    active = value;
    panel.style.display = active ? 'flex' : 'none';
    crosshair.style.display = active ? 'block' : 'none';
    centreCrosshair();
    applyLayout();
    if (!active) {
      held.clear();
      overlap.hide();
      labels.setActive(false);
      patches.cancel();
      baked.select(null);
      selectPiece(null);
      return;
    }
    if (!started) {
      started = true;
      loadFileList().then(restore);
    }
  }

  // --- Input
  function handleKeyDown(e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return true;
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') shiftDown = true;
    if (e.code === 'KeyP' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (!e.repeat) setActive(!active);
      return true;
    }
    if (!active) return false;
    if (e.code === 'Tab') {
      e.preventDefault();
      if (!e.repeat) selectNext();
      return true;
    }
    if (e.code === 'KeyT' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (!e.repeat) labels.toggle();
      return true;
    }
    if ((e.code === 'KeyB' || e.code === 'KeyH' || e.code === 'KeyJ') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (!e.repeat) {
        if (e.code === 'KeyB') patches.togglePick();
        else if (e.code === 'KeyH') patches.startDraw();
        else patches.extendFromEdge();
      }
      return true;
    }
    if (!selected && baked.selected) {
      if (!e.repeat && ['KeyG', 'KeyZ', 'KeyX', 'KeyN'].includes(e.code)) {
        if (e.code === 'KeyG') toggleBakedSet();
        else if (e.code === 'KeyN') duplicateBaked();
        else if (e.code === 'KeyZ') {
          axisMode = (axisMode + 1) % AXES.length;
          setStatus('');
          mover.onSelectionChange();
        } else {
          fine = !fine;
          mover.onSelectionChange();
        }
        return true;
      }
      if (e.code === 'Delete' || e.code === 'Backspace') {
        e.preventDefault();
        if (!e.repeat) removeBaked();
        return true;
      }
      if (mover.handleKeyDown(e)) return true;
    }
    if (!selected && e.code === 'KeyL') {
      e.preventDefault();
      if (!e.repeat) attach.toggle();
      return true;
    }
    if (!selected) return false;
    if (selected.userData.file === '__patch' && PATCH_BLOCKED.has(e.code)) {
      e.preventDefault();
      setStatus('A patch is not dropped, hung, opened or attached: move it with the arrows and R/F, tilt it with , . U I.');
      return true;
    }
    if (MOVE_KEYS.has(e.code)) {
      e.preventDefault();
      held.add(e.code);
      return true;
    }
    if (e.repeat && ['Enter', 'KeyN', 'KeyX', 'KeyG', 'KeyQ', 'KeyC', 'KeyY', 'KeyZ', 'KeyO', 'KeyL', 'Digit0', 'Delete', 'Backspace'].includes(e.code)) {
      e.preventDefault();
      return true;
    }
    switch (e.code) {
      case 'Enter':
        e.preventDefault();
        opener.forget(members(selected));
        dropGroup(selected);
        scheduleSave();
        return true;
      case 'KeyG':
        groupMode = !groupMode;
        selectPiece(selected);
        return true;
      case 'KeyQ':
        opener.forget(members(selected));
        hangOnWall(selected, e.shiftKey);
        scheduleSave();
        return true;
      case 'KeyC':
        opener.forget(members(selected));
        hangFromCeiling(selected);
        scheduleSave();
        return true;
      case 'KeyY': {
        if (selected.userData.file === '__cut') {
          setStatus('A cut box always cuts; delete it if it is not needed.');
          return true;
        }
        const flag = !selected.userData.replace;
        for (const other of members(selected)) other.userData.replace = flag;
        selectPiece(selected);
        scheduleSave();
        return true;
      }
      case 'Digit0':
        opener.forget(members(selected));
        selected.rotation.x = 0;
        selected.rotation.z = 0;
        refreshReadout();
        scheduleSave();
        return true;
      case 'KeyZ':
        axisMode = (axisMode + 1) % AXES.length;
        setStatus(axisMode && members(selected).length > 1
          ? 'Width, depth and height resize the whole set (G switches to this piece only).' : '');
        refreshReadout();
        return true;
      case 'KeyL':
        attach.toggle();
        return true;
      case 'KeyO':
        opener.toggle();
        return true;
      case 'KeyN':
        duplicateSelected();
        return true;
      case 'KeyX':
        fine = !fine;
        refreshReadout();
        return true;
      case 'Delete':
      case 'Backspace':
        e.preventDefault();
        removeSelected();
        return true;
      default:
        return false;
    }
  }

  function handleKeyUp(e) {
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') shiftDown = false;
    held.delete(e.code);
    mover.handleKeyUp(e);
  }

  renderer.domElement.addEventListener('mousedown', (e) => {
    if (!active || e.button !== 0 || document.pointerLockElement !== renderer.domElement) return;
    if (labels.active) {
      labels.pick();
      return;
    }
    if (patches.handleDotClick()) return;
    pickRay.setFromCamera(new THREE.Vector2(0, 0), camera);
    const hits = pickRay.intersectObjects(placed, true);
    let hit = hits.length ? hits[0].object : null;
    while (hit && hit.userData.placedId === undefined) hit = hit.parent;
    const placedDistance = hits.length ? hits[0].distance : Infinity;
    const house = baked.find(placedDistance);
    if (house) {
      selectPiece(null);
      baked.select(house);
      return;
    }
    selectPiece(hit);
    if (!hit) baked.select(null);
  });

  function update(dt) {
    if (!active) return;
    if (selected && held.size) {
      const mode = shiftDown ? 'fast' : fine ? 'fine' : 'normal';
      snappedForward(camera, forward, arrowsOnItem ? selected.rotation.y : null);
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
      const step = MOVE_SPEED[mode] * dt;
      const group = members(selected);
      opener.forget(group);
      const dx = (forward.x * along - forward.z * across) * step;
      const dz = (forward.z * along + forward.x * across) * step;
      const dy = up * step;
      const angle = turn * ROTATE_SPEED[mode] * dt;
      let factor = size ? Math.exp(size * SCALE_RATE[mode] * dt) : 1;
      const axis = AXES[axisMode];
      if (axis !== 'everything') {
        const key = axis === 'width' ? 'x' : axis === 'height' ? 'y' : 'z';
        if (factor !== 1) stretchGroup(group, key, factor);
        factor = 1;
      } else if (!group.every((o) => withinSize(o, factor))) {
        factor = 1;
      }
      let pivotX = 0, pivotZ = 0, baseY = Infinity;
      for (const o of group) {
        pivotX += o.position.x;
        pivotZ += o.position.z;
        baseY = Math.min(baseY, o.position.y);
      }
      pivotX /= group.length;
      pivotZ /= group.length;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      for (const o of group) {
        const rx = o.position.x - pivotX;
        const rz = o.position.z - pivotZ;
        o.position.x = pivotX + (rx * cos + rz * sin) * factor + dx;
        o.position.z = pivotZ + (-rx * sin + rz * cos) * factor + dz;
        o.position.y = baseY + (o.position.y - baseY) * factor + dy;
        o.rotation.y += angle;
        if (factor !== 1) o.scale.multiplyScalar(factor);
      }
      const tiltRate = ROTATE_SPEED[mode] * dt;
      if (!isGroundPiece(selected)) {
        if (held.has('Comma')) selected.rotation.x += tiltRate;
        if (held.has('Period')) selected.rotation.x -= tiltRate;
        if (held.has('KeyU')) selected.rotation.z += tiltRate;
        if (held.has('KeyI')) selected.rotation.z -= tiltRate;
      }
      scheduleSave();
    }
    if (helper) helper.update();
    labels.update();
    baked.update();
    mover.update(dt);
    opener.update(dt);
    attach.update();
    overlap.update();
    patches.update();
    if (groupHelper && selected) {
      groupHelper.box.makeEmpty();
      for (const o of members(selected)) groupHelper.box.expandByObject(o);
    }
    if (selected) refreshReadout();
    if (dirtySince && performance.now() - dirtySince > SAVE_DELAY_MS) saveLocal();
    if (cutsDirtySince && performance.now() - cutsDirtySince > CUTS_DELAY_MS) refreshCuts();
  }

  return {
    get active() { return active; },
    get drawerWidth() { return active ? drawerWidth : 0; },
    toggle: () => setActive(!active),
    handleKeyDown,
    handleKeyUp,
    update,
  };
}
