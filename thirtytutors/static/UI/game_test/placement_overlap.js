// Overlap warning for the placement mode: when the selected item (a placed piece, or a house object that
// can be moved) sinks into something, the side of its box that points into that thing turns red. A red
// side is a warning, not an error: the item may overlap on purpose (a handle screwed into a door).
//
// How it checks: the item's outer points on each of the six sides of its box are taken, and for each point
// a short line is drawn from the middle of the item to that point. If the line crosses a surface of the
// house, a piece of furniture, another placed piece or the ground by more than TOLERANCE, the point lies
// beyond that surface, and the side of the box that faces the way the surface points away from the item
// turns red (a floor turns the bottom red, a wall the side that faces it, a ceiling the top). The panel
// section names what is overlapped and by how many centimeters.
//
// It runs about ten times a second while the item moves and twice a second otherwise. The surfaces are
// looked up in a grid per mesh (placement_overlap_core.js), built the first time a mesh is near the item.
// What an item may touch without a warning: things closer than TOLERANCE, the item's own parts and the
// pieces of its own set (see getIgnored), glass and other see-through meshes, and hidden objects.

import * as THREE from "three";
import { buildGrid, firstCrossing, triangleNormal, faceOfDirection } from './placement_overlap_core.js';
import { isPickable } from './picking.js';

const TOLERANCE = 0.01;            // meters an item may sink into a surface before its side turns red
const GROUND_TOLERANCE = 0.03;     // the same for the ground, whose height is only known to a few centimeters
const BAND_FRACTION = 0.1;         // an outer point is within this fraction of the item's size from its side ...
const BAND_MIN = 0.02;             // ... but never closer than this ...
const BAND_MAX = 0.15;             // ... and never farther than this (meters)
const POINTS_PER_SIDE = 16;        // outer points checked per side
const VOXELS = 24;                 // a mesh's vertices are thinned to one per cell of a grid this fine along its longest side
const MAX_POINTS_PER_MESH = 4000;
const RECOMPUTE_MS = 100;          // pause between two checks while the item moves
const REFRESH_MS = 500;            // a check also runs this often when nothing moved (doors and drawers move)
const OBSTACLE_REFRESH_MS = 1000;  // how long the list of things the item can overlap is kept
const COLOR = 0xff2222;
const SIDE_NAMES = ['+x side', '-x side', 'top', 'bottom', '+z side', '-z side'];
const SIDE_AXIS = [0, 0, 1, 1, 2, 2];
const SIDE_SIGN = [1, -1, 1, -1, 1, -1];

function element(tag, css, text) {
  const node = document.createElement(tag);
  if (css) node.style.cssText = css;
  if (text !== undefined) node.textContent = text;
  return node;
}

const BUTTON_CSS = 'padding:3px 8px;margin:2px 4px 2px 0;font-size:12px;cursor:pointer;background:#3a4560;color:#ede9e3;border:1px solid #4c597a;border-radius:3px';

const SQUARE = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([
  -0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0,
], 3));
const PLANE = new THREE.PlaneGeometry(1, 1);

// One side of the box: a see-through red square with a red outline, drawn over everything.
function makeSide() {
  const group = new THREE.Group();
  const fill = new THREE.Mesh(PLANE, new THREE.MeshBasicMaterial({
    color: COLOR, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthTest: false, depthWrite: false,
  }));
  const outline = new THREE.LineLoop(SQUARE, new THREE.LineBasicMaterial({ color: COLOR, depthTest: false }));
  fill.renderOrder = 1001;
  outline.renderOrder = 1001;
  group.add(fill, outline);
  group.visible = false;
  return group;
}

// The vertices of a geometry, thinned to one per cell of a fine grid, as a flat array x, y, z in the geometry's own space.
function thinnedVertices(geometry) {
  const position = geometry.attributes.position;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const size = box.getSize(new THREE.Vector3());
  const cell = Math.max(Math.max(size.x, size.y, size.z) / VOXELS, 1e-4);
  const seen = new Set();
  const points = [];
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const key = Math.floor((x - box.min.x) / cell) + 64 * (Math.floor((y - box.min.y) / cell) + 64 * Math.floor((z - box.min.z) / cell));
    if (seen.has(key)) continue;
    seen.add(key);
    points.push(x, y, z);
  }
  if (points.length / 3 <= MAX_POINTS_PER_MESH) return points;
  const stride = Math.ceil(points.length / 3 / MAX_POINTS_PER_MESH);
  const thinner = [];
  for (let i = 0; i < points.length / 3; i += stride) thinner.push(points[i * 3], points[i * 3 + 1], points[i * 3 + 2]);
  return thinner;
}

// The triangle grid of a mesh, built once and rebuilt only when the mesh's triangles change (the cut preview does that).
const grids = new WeakMap();
function gridOf(geometry) {
  const position = geometry.attributes.position;
  const cached = grids.get(geometry);
  if (cached && cached.index === geometry.index && cached.count === position.count) return cached.grid;
  let flat = position.array;
  if (position.isInterleavedBufferAttribute || !(flat instanceof Float32Array) || position.itemSize !== 3) {
    flat = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) {
      flat[i * 3] = position.getX(i);
      flat[i * 3 + 1] = position.getY(i);
      flat[i * 3 + 2] = position.getZ(i);
    }
  }
  const grid = buildGrid(flat, geometry.index ? geometry.index.array : null);
  grids.set(geometry, { grid, index: geometry.index, count: position.count });
  return grid;
}

function labelOf(mesh) {
  return mesh.name || (mesh.parent && mesh.parent.name) || 'something';
}

/**
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {HTMLElement} options.parent The panel the section is added to
 * @param {() => (THREE.Object3D | null)} options.getTarget The selected item, or null
 * @param {() => THREE.Mesh[]} options.getObstacles Every mesh the item can overlap (the house, its furniture, the placed pieces)
 * @param {() => THREE.Object3D[]} options.getIgnored Objects the item may overlap without a warning (its own set)
 * @param {() => ({heightAt: (x: number, z: number, fromY: number) => (number | null)} | null)} options.getGround
 */
export function createOverlap({ scene, parent, getTarget, getObstacles, getIgnored, getGround }) {
  let enabled = true;
  let lastTarget = null;
  let sampled = null;              // [{ mesh, points }] of the current target
  let found = new Array(6).fill(null);
  let message = '';
  let dirty = true;
  let lastRun = 0;
  let obstacles = [];
  let obstaclesAt = -Infinity;
  const lastMatrix = new THREE.Matrix4();

  // --- Drawing
  const root = new THREE.Group();
  root.name = 'overlap_warning';
  const sides = [0, 1, 2, 3, 4, 5].map(() => makeSide());
  sides.forEach((side) => root.add(side));
  scene.add(root);

  // Puts side `number` of `box` in place: the squares of the box are 1 x 1 planes scaled to the box.
  const centre = new THREE.Vector3();
  const size = new THREE.Vector3();
  function placeSides(box) {
    box.getCenter(centre);
    box.getSize(size);
    const set = (number, x, y, z, rotX, rotY, width, height) => {
      const side = sides[number];
      side.position.set(x, y, z);
      side.rotation.set(rotX, rotY, 0);
      side.scale.set(width, height, 1);
    };
    set(0, box.max.x, centre.y, centre.z, 0, Math.PI / 2, size.z, size.y);
    set(1, box.min.x, centre.y, centre.z, 0, Math.PI / 2, size.z, size.y);
    set(2, centre.x, box.max.y, centre.z, -Math.PI / 2, 0, size.x, size.z);
    set(3, centre.x, box.min.y, centre.z, -Math.PI / 2, 0, size.x, size.z);
    set(4, centre.x, centre.y, box.max.z, 0, 0, size.x, size.y);
    set(5, centre.x, centre.y, box.min.z, 0, 0, size.x, size.y);
  }

  function hide() {
    for (const side of sides) side.visible = false;
  }

  // --- Panel section
  const section = element('div', 'margin-top:8px;padding-top:6px;border-top:1px solid #4c597a');
  parent.appendChild(section);
  section.appendChild(element('div', 'font-weight:600;margin-bottom:4px', 'Overlap warning'));
  const toggle = element('button', BUTTON_CSS, 'Overlap warning: on');
  toggle.addEventListener('click', () => {
    toggle.blur();
    enabled = !enabled;
    toggle.textContent = enabled ? 'Overlap warning: on' : 'Overlap warning: off';
    dirty = true;
    if (!enabled) {
      hide();
      readout.textContent = '';
    }
  });
  section.appendChild(toggle);
  const readout = element('div', 'margin:4px 0;color:#ff8888;white-space:pre-line', '');
  section.appendChild(readout);
  section.appendChild(element('div', 'margin-top:4px;color:#a9b0bd;line-height:1.5;white-space:pre-line', [
    'A side of the selected item turns red when the item sinks into the floor, a wall, the ceiling, the ground',
    'or another object by more than 1 cm. It is a warning only: the overlap may be intended.',
  ].join('\n')));

  // --- Checking
  function sampleTarget(target) {
    const list = [];
    target.traverse((object) => {
      if (!object.isMesh || object.isSkinnedMesh || !object.geometry || !object.geometry.attributes.position) return;
      const points = thinnedVertices(object.geometry);
      if (points.length) list.push({ mesh: object, points });
    });
    return list;
  }

  function currentObstacles(now) {
    if (now - obstaclesAt > OBSTACLE_REFRESH_MS) {
      obstacles = [...new Set(getObstacles())];
      obstaclesAt = now;
    }
    return obstacles;
  }

  // Returns, for each of the six sides of the item, null or { depth, name } (the deepest overlap, in meters, and what it is with).
  function check(target, now) {
    const result = new Array(6).fill(null);
    target.updateWorldMatrix(true, true);

    // The item's points in the game world, and the box that holds exactly those points.
    const world = [];
    const exact = new THREE.Box3();
    const point = new THREE.Vector3();
    for (const { mesh, points } of sampled) {
      mesh.updateWorldMatrix(true, false);
      for (let i = 0; i < points.length; i += 3) {
        point.set(points[i], points[i + 1], points[i + 2]).applyMatrix4(mesh.matrixWorld);
        world.push(point.x, point.y, point.z);
        exact.expandByPoint(point);
      }
    }
    if (exact.isEmpty()) return result;
    const middle = exact.getCenter(new THREE.Vector3());
    const extent = exact.getSize(new THREE.Vector3());

    // The outer points of each side.
    const bands = [[], [], [], [], [], []];
    for (let i = 0; i < world.length; i += 3) {
      for (let s = 0; s < 6; s++) {
        const axis = SIDE_AXIS[s];
        const edge = SIDE_SIGN[s] > 0 ? exact.max.getComponent(axis) : exact.min.getComponent(axis);
        const band = Math.min(BAND_MAX, Math.max(BAND_MIN, extent.getComponent(axis) * BAND_FRACTION));
        if (SIDE_SIGN[s] * (world[i + axis] - edge) >= -band) bands[s].push(i);
      }
    }
    const chosen = new Set();
    for (const band of bands) {
      const stride = Math.max(1, Math.ceil(band.length / POINTS_PER_SIDE));
      for (let k = 0; k < band.length; k += stride) chosen.add(band[k]);
    }

    // The things the item might overlap: near the item, solid, shown, and not part of the item or its set.
    const ignored = new Set();
    for (const object of [target, ...getIgnored()]) object.traverse((child) => ignored.add(child));
    const reach = exact.clone().expandByScalar(TOLERANCE * 2);
    const worldBox = new THREE.Box3();
    const candidates = [];
    for (const mesh of currentObstacles(now)) {
      if (ignored.has(mesh) || !mesh.geometry || !mesh.geometry.attributes.position) continue;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      worldBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
      if (!worldBox.intersectsBox(reach) || !isPickable(mesh)) continue;
      const grid = gridOf(mesh.geometry);
      if (!grid) continue;
      candidates.push({
        mesh, grid, box: worldBox.clone(),
        inverse: mesh.matrixWorld.clone().invert(),
        normals: new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld),
      });
    }

    const note = (side, depth, name) => {
      if (!result[side] || depth > result[side].depth) result[side] = { depth, name };
    };
    const from = new THREE.Vector3();
    const to = new THREE.Vector3();
    const toward = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const local = [0, 0, 0];
    const segment = new THREE.Box3();
    for (const i of chosen) {
      to.set(world[i], world[i + 1], world[i + 2]);
      from.copy(middle);
      toward.subVectors(to, from);
      segment.setFromPoints([from, to]);
      for (const candidate of candidates) {
        if (!candidate.box.intersectsBox(segment)) continue;
        const a = from.clone().applyMatrix4(candidate.inverse);
        const b = to.clone().applyMatrix4(candidate.inverse);
        const hit = firstCrossing(candidate.grid, [a.x, a.y, a.z], [b.x, b.y, b.z]);
        if (!hit) continue;
        triangleNormal(candidate.grid, hit.tri, local);
        normal.set(local[0], local[1], local[2]).applyMatrix3(candidate.normals).normalize();
        if (normal.dot(toward) > 0) normal.negate();           // the normal now faces the middle of the item
        const depth = -normal.dot(toward) * (1 - hit.t);       // how far past the surface the point lies
        if (depth <= TOLERANCE) continue;
        note(faceOfDirection(-normal.x, -normal.y, -normal.z), depth, labelOf(candidate.mesh));
      }
    }

    // The ground under the lowest points.
    const ground = getGround();
    if (ground) {
      for (const i of bands[3]) {
        const level = ground.heightAt(world[i], world[i + 2], world[i + 1] + 0.3);
        if (level !== null && level !== undefined && level - world[i + 1] > GROUND_TOLERANCE) note(3, level - world[i + 1], 'the ground');
      }
    }
    return result;
  }

  function describe(result) {
    const parts = [];
    result.forEach((entry, side) => {
      if (entry) parts.push(`${SIDE_NAMES[side]}: ${(entry.depth * 100).toFixed(1)} cm into ${entry.name}`);
    });
    return parts.length ? `Overlaps (red sides)\n${parts.join('\n')}` : 'No overlap.';
  }

  return {
    /** Call every frame while the placement mode is open. */
    update() {
      const target = enabled ? getTarget() : null;
      if (!target || target.userData.file === '__cut' || target.userData.file === '__patch') {
        hide();
        lastTarget = null;
        if (enabled) readout.textContent = '';
        return;
      }
      target.updateWorldMatrix(true, true);
      const now = performance.now();
      if (target !== lastTarget) {
        lastTarget = target;
        sampled = sampleTarget(target);
        found = new Array(6).fill(null);
        dirty = true;
        lastRun = 0;
      } else if (!lastMatrix.equals(target.matrixWorld)) {
        dirty = true;
      }
      lastMatrix.copy(target.matrixWorld);
      if ((dirty && now - lastRun > RECOMPUTE_MS) || now - lastRun > REFRESH_MS) {
        lastRun = now;
        dirty = false;
        try {
          found = check(target, now);
          message = describe(found);
        } catch (error) {
          console.error('[placement] the overlap check failed; it is switched off', error);
          enabled = false;
          toggle.textContent = 'Overlap warning: off';
          message = 'The overlap check failed (see the console).';
        }
        readout.textContent = message;
      }
      placeSides(new THREE.Box3().setFromObject(target));
      sides.forEach((side, number) => { side.visible = Boolean(found[number]); });
    },

    /** Hides the red sides (the placement mode was closed). */
    hide() {
      hide();
      lastTarget = null;
    },
  };
}
