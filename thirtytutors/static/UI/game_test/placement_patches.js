// Surface patches for the placement mode: flat rectangles that close a hole in the house with the material of the
// surface next to it. The Blender script (blender_scripts\house\blender_fill_holes.py) adds each patch to the
// mesh the material was taken from, so the patch becomes part of that object.
//
// Making a patch
//   B   then click the dot on the wall, floor or cabinet NEXT to the hole: this picks the surface. It gives the
//       patch its material, the plane it lies in and the texture mapping, so a repeating texture (wood grain,
//       tiles, marble) continues across the patch. A face that is part of the house but not of the hole is needed
//       because a click on the hole itself would go through it and hit whatever lies behind.
//   H   draws a rectangle: the mouse is freed, hold the left button and drag over the hole, let go: the patch
//       appears on the picked plane with that material, and the next click gives the mouse back to the game.
//       With "Show holes" on, the corners jump to the open edges of the house that lie in the plane (Snap).
//   J   extends from an open edge: with "Show holes" on, aim the dot at an open edge and press J. A patch that
//       starts exactly on that edge (along the whole straight run of open edges) is made in the plane of the
//       triangle the edge belongs to, with that triangle's material and texture. Make it wider or narrower
//       with the resize keys (Z chooses "height", then ; and ').
// A patch is a placed piece (listed as [patch]): the arrows, R/F, [ ], ; ', , . and U I move, turn, resize and
// tilt it, N copies it, Del removes it. Its origin is the middle of its bottom edge, so "height" grows it away
// from that edge. "Flip patch" turns it round when it faces the wrong way (a surface can only be seen from its
// front). The outline of a patch turns red when it overlaps another patch that lies in the same plane.
//
// The patches are saved in the JSON under "patches": the four corners in the game world, the texture
// coordinates of each corner, the material name and the names of the house objects the material came from.

import * as THREE from "three";
import { isPickable } from './picking.js';
import {
  planeFrame, uvMapOf, uvAt, rectangleOf, cornersOf, collinearRun, quadsOverlap,
  sub, add, mul, dot, cross, normalize, length,
} from './house_patches_core.js';

const PICK_RANGE = 60;               // meters from the camera that a surface can be picked
const SNAP_PIXELS = 14;              // how close (screen pixels) the mouse must be to an open edge to snap to it
const PLANE_NEAR = 0.04;             // meters: an open edge point snaps only when it lies this close to the plane
const EDGE_PICK_ANGLE = 0.08;        // how close (distance / range) an open edge must be to the dot to be picked
const EXTEND_DEFAULT = 0.1;          // meters: the height of a patch made from an edge
const EDGE_TOLERANCE = 4e-3;         // meters: vertices this close to an open edge's ends belong to it
const MIN_SIZE = 0.01;               // meters: a drawn rectangle must be at least this big both ways
const OVERLAP_CHECK_MS = 200;
const FLAT_TOLERANCE = 0.01;         // meters: patches closer than this to each other's plane lie in it
const COLORS = { normal: 0x66ddff, selected: 0xffdd00, overlap: 0xff2222 };
const CENTRE = new THREE.Vector2(0, 0);
const LOCAL_CORNERS = [[-0.5, 0, 0], [0.5, 0, 0], [0.5, 1, 0], [-0.5, 1, 0]];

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

const round = (value, places = 4) => Math.round(value * 10 ** places) / 10 ** places;

// The names of the object a mesh belongs to, from the mesh up to the child of the house root.
function pathOf(mesh, root) {
  const names = [];
  for (let node = mesh; node && node !== root; node = node.parent) {
    if (node.name) names.push(node.name);
  }
  return names;
}

// The unit quad of a patch: x from -0.5 to 0.5, y from 0 to 1, facing +z, with an outline.
function makePatchMesh(info, material) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(LOCAL_CORNERS.flat(), 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const shown = material.clone();
  shown.polygonOffset = true;
  shown.polygonOffsetFactor = -1;
  shown.polygonOffsetUnits = -2;
  const mesh = new THREE.Mesh(geometry, shown);
  mesh.name = 'patch';
  mesh.userData.patch = info;
  const outline = new THREE.LineLoop(
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(LOCAL_CORNERS.flat(), 3)),
    new THREE.LineBasicMaterial({ color: COLORS.normal, depthTest: false }),
  );
  outline.renderOrder = 1002;
  outline.userData.isPatchOutline = true;
  outline.raycast = () => {};
  mesh.add(outline);
  return mesh;
}

/**
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {THREE.Camera} options.camera
 * @param {THREE.WebGLRenderer} options.renderer
 * @param {HTMLElement} options.parent The panel the section is added to
 * @param {(text: string) => void} options.setStatus
 * @param {() => ({root: THREE.Object3D, meshes: THREE.Mesh[]} | null)} options.getHouse The house, or null while it is not loaded
 * @param {() => ({visible: boolean, segments: Float32Array | null})} options.getHoles The open-edge overlay
 * @param {() => THREE.Object3D[]} options.getPlaced Every placed piece
 * @param {() => (THREE.Object3D | null)} options.getSelected The selected placed piece
 * @param {(mesh: THREE.Mesh, state: object, select: boolean) => THREE.Object3D} options.createPiece Registers a patch mesh as a placed piece
 * @param {(visible: boolean) => void} options.setCrosshair Shows or hides the dot of the placement mode
 * @param {() => void} options.onChange Called after a patch was added or changed (to save)
 */
export function createPatches({ scene, camera, renderer, parent, setStatus, getHouse, getHoles, getPlaced, getSelected, createPiece, setCrosshair, onChange }) {
  const canvas = renderer.domElement;
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const lastMatrix = new WeakMap();
  const materialCache = new Map();
  let source = null;               // the picked surface: { path, material, materialName, map, normal, point }
  let pickArmed = false;
  let drawArmed = false;
  let drag = null;                 // { start: Vector3, end: Vector3 } while the mouse button is down
  let snapOn = true;
  let lastCheck = 0;
  let pickMarker = null;
  let snapMarker = null;
  let preview = null;

  // --- Panel section
  const section = element('div', 'margin-top:8px;padding-top:6px;border-top:1px solid #4c597a');
  parent.appendChild(section);
  section.appendChild(element('div', 'font-weight:600;margin-bottom:4px', 'Patches (fill holes)'));
  const readout = element('div', 'margin:4px 0;color:#9be37a;white-space:pre-line', 'No surface picked. B, then click the dot on the surface next to the hole.');
  section.appendChild(readout);
  const holesButton = button('Show holes', () => {
    const holes = getHoles();
    if (holes.visible) {
      holes.hide();
      holesButton.textContent = 'Show holes';
      return;
    }
    const house = getHouse();
    if (!house) {
      setStatus('The house is not loaded yet.');
      return;
    }
    const count = holes.show(house.root);
    holesButton.textContent = 'Hide holes';
    setStatus(`${count} open edges of the house shown as red lines (through walls). Press the button again to hide them (press twice to refresh).`);
  });
  section.appendChild(holesButton);
  section.appendChild(button('Pick surface (B)', () => togglePick()));
  section.appendChild(button('Draw patch (H)', () => startDraw()));
  section.appendChild(button('Extend from edge (J)', () => extendFromEdge()));
  section.appendChild(button('Flip patch', () => flip()));
  const snapButton = button('Snap: on', () => {
    snapOn = !snapOn;
    snapButton.textContent = snapOn ? 'Snap: on' : 'Snap: off';
  });
  section.appendChild(snapButton);
  section.appendChild(element('div', 'margin-top:4px;color:#a9b0bd;line-height:1.5;white-space:pre-line', [
    'B, then click the dot on the wall, floor or cabinet NEXT to the hole: its material and plane are taken.',
    'H: the mouse is freed; drag a rectangle over the hole (corners snap to the red hole edges when "Show holes"',
    'is on), let go: the patch appears and the next click gives the mouse back to the game.',
    'J: aim the dot at an open edge ("Show holes" on): a patch starts on that edge, in the plane and with the',
    'material of the surface it belongs to. Resize it with Z (height) and ; \'.',
    'The patch is a placed piece: move, turn, resize, tilt, N copy, Del remove. A red outline = overlaps another patch.',
  ].join('\n')));

  // --- The picked surface
  function describeSource() {
    if (!source) return 'No surface picked. B, then click the dot on the surface next to the hole.';
    const name = source.path.length ? source.path[source.path.length - 1] : 'the house';
    const note = source.map ? '' : '\nWARNING: no texture coordinates here: the patch will not continue the texture.';
    const material = source.materialName || '(no name)';
    return `Surface: ${name}\nmaterial: ${material}${note}`;
  }

  function clearPickMarker() {
    if (!pickMarker) return;
    scene.remove(pickMarker);
    pickMarker.geometry.dispose();
    pickMarker.material.dispose();
    pickMarker = null;
  }

  function showPickMarker(point) {
    clearPickMarker();
    pickMarker = new THREE.Mesh(
      new THREE.SphereGeometry(0.03, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0x66ff66, depthTest: false, transparent: true }),
    );
    pickMarker.position.set(point[0], point[1], point[2]);
    pickMarker.renderOrder = 1003;
    scene.add(pickMarker);
  }

  function sourceFromTriangle(mesh, world, uvs, normal, materialIndex, root) {
    const material = Array.isArray(mesh.material) ? mesh.material[materialIndex] : mesh.material;
    const map = uvs ? uvMapOf(world[0], world[1], world[2], uvs[0], uvs[1], uvs[2]) : null;
    return {
      path: pathOf(mesh, root), material, materialName: material ? material.name : '', map, normal,
    };
  }

  function pickSurface() {
    const house = getHouse();
    if (!house) {
      setStatus('The house is not loaded yet.');
      return;
    }
    raycaster.setFromCamera(CENTRE, camera);
    raycaster.far = PICK_RANGE;
    const hit = raycaster.intersectObjects(house.meshes, false).find((h) => h.face && isPickable(h.object));
    if (!hit) {
      setStatus('The dot does not point at the house.');
      return;
    }
    const mesh = hit.object;
    const position = mesh.geometry.attributes.position;
    const uv = mesh.geometry.attributes.uv;
    const { a, b, c } = hit.face;
    const world = [a, b, c].map((i) => new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).toArray());
    const uvs = uv ? [a, b, c].map((i) => [uv.getX(i), uv.getY(i)]) : null;
    const normal = hit.face.normal.clone().transformDirection(mesh.matrixWorld);
    if (normal.dot(raycaster.ray.direction) > 0) normal.negate();
    source = { ...sourceFromTriangle(mesh, world, uvs, normal.toArray(), hit.face.materialIndex, house.root), point: hit.point.toArray() };
    showPickMarker(source.point);
    readout.textContent = describeSource();
    setStatus(source.materialName
      ? `Surface picked (material ${source.materialName}). H draws a patch on it; J extends from an open edge.`
      : 'This surface has no material name: the Blender script cannot find its material. Pick another surface.');
  }

  function togglePick() {
    pickArmed = !pickArmed;
    setStatus(pickArmed ? 'Click the dot on the surface next to the hole (B again cancels).' : 'Surface pick cancelled.');
  }

  // --- Making a patch
  function stateOf(position, frame, width, height) {
    const matrix = new THREE.Matrix4().makeBasis(new THREE.Vector3(...frame.u), new THREE.Vector3(...frame.v), new THREE.Vector3(...frame.n));
    const euler = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromRotationMatrix(matrix), 'YXZ');
    return { x: position[0], y: position[1], z: position[2], yaw: euler.y, pitch: euler.x, roll: euler.z, scale: [width, height, 1] };
  }

  function infoOf(from) {
    return { path: from.path, material: from.materialName, map: from.map };
  }

  function addPatch(from, position, frame, width, height) {
    if (!from.material) {
      setStatus('That surface has no material: no patch made.');
      return null;
    }
    const object = createPiece(makePatchMesh(infoOf(from), from.material), stateOf(position, frame, width, height), true);
    readout.textContent = `${describeSource()}\nPatch made: ${width.toFixed(3)} x ${height.toFixed(3)} m`;
    onChange();
    return object;
  }

  // --- Drawing: the mouse is free while the button is armed; a drag draws the rectangle
  function drawPlane() {
    return new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(...source.normal), new THREE.Vector3(...source.point));
  }

  function snapTo(event, plane) {
    const holes = getHoles();
    const segments = holes.visible ? holes.segments : null;
    if (!snapOn || !segments || !segments.length) return null;
    const rect = canvas.getBoundingClientRect();
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const screen = (vector) => {
      const p = vector.clone().project(camera);
      return [(p.x * 0.5 + 0.5) * rect.width + rect.left, (-p.y * 0.5 + 0.5) * rect.height + rect.top, p.z];
    };
    let best = null;
    let bestDistance = SNAP_PIXELS;
    for (let i = 0; i < segments.length; i += 6) {
      a.set(segments[i], segments[i + 1], segments[i + 2]);
      b.set(segments[i + 3], segments[i + 4], segments[i + 5]);
      const nearA = Math.abs(plane.distanceToPoint(a)) <= PLANE_NEAR;
      const nearB = Math.abs(plane.distanceToPoint(b)) <= PLANE_NEAR;
      if (!nearA && !nearB) continue;
      const pa = screen(a);
      const pb = screen(b);
      if (pa[2] > 1 || pb[2] > 1) continue;
      const dx = pb[0] - pa[0];
      const dy = pb[1] - pa[1];
      const length2 = dx * dx + dy * dy;
      let t = length2 < 1e-6 ? 0 : ((event.clientX - pa[0]) * dx + (event.clientY - pa[1]) * dy) / length2;
      t = Math.min(1, Math.max(0, t));
      if (t < 0.15) t = 0;
      else if (t > 0.85) t = 1;
      if (t === 0 && !nearA) continue;
      if (t === 1 && !nearB) continue;
      if (t > 0 && t < 1 && !(nearA && nearB)) continue;
      const distance = Math.hypot(event.clientX - (pa[0] + dx * t), event.clientY - (pa[1] + dy * t));
      if (distance < bestDistance) {
        bestDistance = distance;
        best = a.clone().lerp(b, t);
      }
    }
    return best;
  }

  function mousePoint(event, plane) {
    const snapped = snapTo(event, plane);
    if (snapMarker) snapMarker.visible = Boolean(snapped);
    if (snapped) {
      if (!snapMarker) {
        snapMarker = new THREE.Mesh(
          new THREE.SphereGeometry(0.02, 10, 8),
          new THREE.MeshBasicMaterial({ color: 0xffdd00, depthTest: false, transparent: true }),
        );
        snapMarker.renderOrder = 1003;
        scene.add(snapMarker);
      }
      snapMarker.position.copy(snapped);
      return plane.projectPoint(snapped, new THREE.Vector3());
    }
    const rect = canvas.getBoundingClientRect();
    ndc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    return raycaster.ray.intersectPlane(plane, new THREE.Vector3());
  }

  function clearPreview() {
    if (!preview) return;
    scene.remove(preview);
    preview.traverse((child) => {
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
    });
    preview = null;
  }

  function showPreview(corners) {
    const flat = corners.flat();
    if (!preview) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Array(12).fill(0), 3));
      geometry.setIndex([0, 1, 2, 0, 2, 3]);
      const fill = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
        color: 0xffdd00, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthTest: false, depthWrite: false,
      }));
      const outlineGeometry = new THREE.BufferGeometry();
      outlineGeometry.setAttribute('position', geometry.attributes.position);
      const outline = new THREE.LineLoop(outlineGeometry, new THREE.LineBasicMaterial({ color: 0xffdd00, depthTest: false }));
      fill.renderOrder = 1002;
      outline.renderOrder = 1002;
      fill.frustumCulled = false;
      outline.frustumCulled = false;
      preview = new THREE.Group();
      preview.add(fill, outline);
      scene.add(preview);
    }
    const attribute = preview.children[0].geometry.attributes.position;
    attribute.array.set(flat);
    attribute.needsUpdate = true;
  }

  function startDraw() {
    if (drawArmed) {
      cancel();
      setStatus('Drawing cancelled.');
      return;
    }
    if (!source) {
      setStatus('Pick a surface first: B, then click the dot on the wall or floor next to the hole.');
      return;
    }
    drawArmed = true;
    setCrosshair(false);
    if (document.pointerLockElement) document.exitPointerLock();
    canvas.style.cursor = 'crosshair';
    setStatus('Hold the left mouse button and drag over the hole. H again cancels.');
  }

  function cancel() {
    drawArmed = false;
    drag = null;
    clearPreview();
    if (snapMarker) snapMarker.visible = false;
    canvas.style.cursor = '';
    clearPickMarker();
    setCrosshair(true);
    pickArmed = false;
  }

  canvas.addEventListener('mousedown', (event) => {
    if (!drawArmed || event.button !== 0 || document.pointerLockElement || !source) return;
    event.preventDefault();
    const plane = drawPlane();
    const point = mousePoint(event, plane);
    if (!point) {
      setStatus('The mouse does not point at the picked plane from here.');
      return;
    }
    drag = { plane, start: point, end: point.clone() };
  });

  window.addEventListener('mousemove', (event) => {
    if (!drawArmed || !source) return;
    const plane = drag ? drag.plane : drawPlane();
    const point = mousePoint(event, plane);
    if (!drag || !point) return;
    drag.end = point;
    const frame = planeFrame(source.normal);
    const rectangle = rectangleOf(source.point, frame, drag.start.toArray(), drag.end.toArray(), 0);
    if (rectangle) showPreview(cornersOf(rectangle.position, frame, rectangle.width, rectangle.height));
  });

  window.addEventListener('mouseup', (event) => {
    if (!drag || event.button !== 0) return;
    const { start, end } = drag;
    const picked = source;
    cancel();
    const frame = planeFrame(picked.normal);
    const rectangle = rectangleOf(picked.point, frame, start.toArray(), end.toArray(), MIN_SIZE);
    if (!rectangle) {
      setStatus('That rectangle is too small: no patch made. Click the game to get the mouse back, then H to try again.');
      return;
    }
    addPatch(picked, rectangle.position, frame, rectangle.width, rectangle.height);
    setStatus('Patch made. Click the game to get the mouse back. Move it with the arrows, R/F, [ ], tilt with , . U I, resize with Z and ; \'.');
  });

  // --- Extending from an open edge
  function nearestSegment(segments) {
    raycaster.setFromCamera(CENTRE, camera);
    const ray = raycaster.ray;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const onRay = new THREE.Vector3();
    const onSegment = new THREE.Vector3();
    let best = -1;
    let bestScore = EDGE_PICK_ANGLE;
    for (let i = 0; i < segments.length / 6; i++) {
      a.set(segments[i * 6], segments[i * 6 + 1], segments[i * 6 + 2]);
      b.set(segments[i * 6 + 3], segments[i * 6 + 4], segments[i * 6 + 5]);
      const distance = Math.sqrt(ray.distanceSqToSegment(a, b, onRay, onSegment));
      const score = distance / Math.max(onRay.distanceTo(ray.origin), 0.5);
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
    return best;
  }

  // The triangle of the house that has the open edge a-b: { mesh, world, uvs, materialIndex } or null.
  function triangleOnEdge(meshes, a, b) {
    const va = new THREE.Vector3(...a);
    const vb = new THREE.Vector3(...b);
    const middle = va.clone().add(vb).multiplyScalar(0.5);
    const sphere = new THREE.Sphere();
    for (const mesh of meshes) {
      const geometry = mesh.geometry;
      if (!geometry.boundingSphere) geometry.computeBoundingSphere();
      sphere.copy(geometry.boundingSphere).applyMatrix4(mesh.matrixWorld);
      if (sphere.distanceToPoint(middle) > 0.05) continue;
      const position = geometry.attributes.position;
      const index = geometry.index;
      const count = index ? index.count : position.count;
      const cache = new Map();
      const worldOf = (i) => {
        let w = cache.get(i);
        if (!w) {
          w = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
          cache.set(i, w);
        }
        return w;
      };
      for (let t = 0; t < count; t += 3) {
        const ids = [0, 1, 2].map((k) => (index ? index.getX(t + k) : t + k));
        const world = ids.map(worldOf);
        const nearA = world.findIndex((w) => w.distanceTo(va) < EDGE_TOLERANCE);
        const nearB = world.findIndex((w) => w.distanceTo(vb) < EDGE_TOLERANCE);
        if (nearA < 0 || nearB < 0 || nearA === nearB) continue;
        const uv = geometry.attributes.uv;
        const group = geometry.groups.find((g) => t >= g.start && t < g.start + g.count);
        return {
          mesh,
          world: world.map((w) => w.toArray()),
          third: world[3 - nearA - nearB].toArray(),
          uvs: uv ? ids.map((i) => [uv.getX(i), uv.getY(i)]) : null,
          materialIndex: group ? group.materialIndex : 0,
        };
      }
    }
    return null;
  }

  function extendFromEdge() {
    const house = getHouse();
    const holes = getHoles();
    if (!house) {
      setStatus('The house is not loaded yet.');
      return;
    }
    if (!holes.visible || !holes.segments || !holes.segments.length) {
      setStatus('Press "Show holes" first, then aim the dot at an open edge.');
      return;
    }
    const segments = holes.segments;
    const index = nearestSegment(segments);
    if (index < 0) {
      setStatus('No open edge near the dot: aim at a red line.');
      return;
    }
    const run = collinearRun(segments, index);
    const a = [segments[index * 6], segments[index * 6 + 1], segments[index * 6 + 2]];
    const b = [segments[index * 6 + 3], segments[index * 6 + 4], segments[index * 6 + 5]];
    const found = triangleOnEdge(house.meshes, a, b);
    if (!run || !found) {
      setStatus('Could not find the surface this edge belongs to (press "Show holes" again to refresh the lines).');
      return;
    }
    const [p0, p1, p2] = found.world;
    let normal = normalize(cross(sub(p1, p0), sub(p2, p0)));
    if (found.mesh.matrixWorld.determinant() < 0) normal = mul(normal, -1);
    const from = sourceFromTriangle(found.mesh, found.world, found.uvs, normal, found.materialIndex, house.root);
    if (!from.material) {
      setStatus('The surface of that edge has no material: no patch made.');
      return;
    }
    const direction = normalize(sub(run.to, run.from));
    const middle = mul(add(run.from, run.to), 0.5);
    let outward = normalize(cross(normal, direction));
    if (dot(outward, sub(found.third, middle)) > 0) outward = mul(outward, -1);
    const u = dot(cross(normal, direction), outward) > 0 ? direction : mul(direction, -1);
    const frame = { u, v: cross(normal, u), n: normal };
    source = { ...from, point: middle };
    showPickMarker(middle);
    addPatch(source, middle, frame, length(sub(run.to, run.from)), EXTEND_DEFAULT);
    clearPickMarker();
    setStatus(`Patch made on the edge (${(length(sub(run.to, run.from)) * 100).toFixed(0)} cm long, ${EXTEND_DEFAULT * 100} cm high). Z until "resizing: height", then ' makes it larger, ; smaller.`);
  }

  // --- The patches as placed pieces
  function flip() {
    const selected = getSelected();
    if (!selected || selected.userData.file !== '__patch') {
      setStatus('Select a patch first (click it with the dot).');
      return;
    }
    selected.rotateY(Math.PI);
    onChange();
    setStatus('Patch turned round.');
  }

  function patchesNow() {
    return getPlaced().filter((object) => object.userData.file === '__patch');
  }

  function refreshUv(object) {
    object.updateWorldMatrix(true, false);
    const previous = lastMatrix.get(object);
    const elements = object.matrixWorld.elements;
    if (previous && previous.every((value, i) => value === elements[i])) return;
    lastMatrix.set(object, elements.slice());
    const info = object.userData.patch;
    if (!info || !info.map) return;
    const uv = object.geometry.attributes.uv;
    LOCAL_CORNERS.forEach((corner, i) => {
      const world = new THREE.Vector3(...corner).applyMatrix4(object.matrixWorld);
      const value = uvAt(info.map, world.toArray());
      uv.setXY(i, value[0], value[1]);
    });
    uv.needsUpdate = true;
  }

  function worldCorners(object) {
    object.updateWorldMatrix(true, false);
    return LOCAL_CORNERS.map((corner) => new THREE.Vector3(...corner).applyMatrix4(object.matrixWorld).toArray());
  }

  function overlappingSet(list) {
    const frames = list.map((object) => {
      const q = object.getWorldQuaternion(new THREE.Quaternion());
      return {
        u: new THREE.Vector3(1, 0, 0).applyQuaternion(q).toArray(),
        v: new THREE.Vector3(0, 1, 0).applyQuaternion(q).toArray(),
        n: new THREE.Vector3(0, 0, 1).applyQuaternion(q).toArray(),
        corners: worldCorners(object),
      };
    });
    const found = new Set();
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = frames[i];
        const b = frames[j];
        if (Math.abs(dot(a.n, b.n)) < 0.995) continue;
        if (!b.corners.every((c) => Math.abs(dot(sub(c, a.corners[0]), a.n)) < FLAT_TOLERANCE)) continue;
        const flat = (corners) => corners.map((c) => [dot(sub(c, a.corners[0]), a.u), dot(sub(c, a.corners[0]), a.v)]);
        if (quadsOverlap(flat(a.corners), flat(b.corners))) {
          found.add(list[i]);
          found.add(list[j]);
        }
      }
    }
    return found;
  }

  function colorOutlines(list) {
    const overlapping = overlappingSet(list);
    const selected = getSelected();
    for (const object of list) {
      const color = overlapping.has(object) ? COLORS.overlap : object === selected ? COLORS.selected : COLORS.normal;
      object.traverse((child) => {
        if (child.userData.isPatchOutline) child.material.color.setHex(color);
      });
    }
  }

  function findMaterial(name) {
    if (materialCache.has(name)) return materialCache.get(name);
    const house = getHouse();
    let found = null;
    if (house) {
      for (const mesh of house.meshes) {
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          if (!found && material && material.name === name) found = material;
        }
        if (found) break;
      }
    }
    if (found) materialCache.set(name, found);
    return found;
  }

  return {
    /** Gives a patch that was just registered (or copied) its own geometry, material and outline. */
    adopt(object) {
      object.geometry = object.geometry.clone();
      object.material = object.material.clone();
      object.traverse((child) => {
        if (child.userData.isPatchOutline) {
          child.material = child.material.clone();
          child.raycast = () => {};
        }
      });
    },

    /** Frees what a removed patch used. */
    dispose(object) {
      if (object.userData.file !== '__patch') return;
      object.geometry.dispose();
      object.material.dispose();
      object.traverse((child) => {
        if (child.userData.isPatchOutline) child.material.dispose();
      });
    },

    /** A line for the readout about a selected patch, or ''. */
    describe(object) {
      const info = object.userData.patch;
      if (!info) return '';
      return `PATCH: material ${info.material || '?'} of ${info.path && info.path.length ? info.path[info.path.length - 1] : 'the house'}${info.map ? '' : ' (no texture mapping)'}`;
    },

    /** The dot was clicked: when a surface pick is waiting it is made now. Returns true when the click was used. */
    handleDotClick() {
      if (!pickArmed) return false;
      pickArmed = false;
      pickSurface();
      return true;
    },

    togglePick,
    startDraw,
    extendFromEdge,
    cancel,
    flip,

    /** The patches for the JSON: pose for restoring and corners, texture coordinates and material for Blender. */
    exported() {
      return patchesNow().map((object) => {
        const info = object.userData.patch || {};
        const corners = worldCorners(object);
        const uvs = info.map ? corners.map((c) => uvAt(info.map, c).map((v) => round(v, 6))) : null;
        return {
          x: round(object.position.x), y: round(object.position.y), z: round(object.position.z),
          yaw: round(object.rotation.y, 6), pitch: round(object.rotation.x, 6), roll: round(object.rotation.z, 6),
          size: [round(object.scale.x), round(object.scale.y)],
          material: info.material || '',
          path: info.path || [],
          map: info.map || null,
          corners: corners.map((c) => c.map((v) => round(v))),
          uvs,
        };
      });
    },

    /** Puts saved patches back; `delta` is how far the city moved since they were saved. Returns how many came back. */
    restore(list, delta) {
      if (!Array.isArray(list)) return 0;
      let restored = 0;
      for (const entry of list) {
        const material = findMaterial(entry.material);
        if (!material) {
          console.warn(`[placement] no house material called ${entry.material}: a patch was not restored`);
          continue;
        }
        let map = entry.map || null;
        if (map) map = { ...map, p0: [map.p0[0] + delta.x, map.p0[1] + delta.y, map.p0[2] + delta.z] };
        const mesh = makePatchMesh({ path: entry.path || [], material: entry.material, map }, material);
        createPiece(mesh, {
          x: entry.x + delta.x, y: entry.y + delta.y, z: entry.z + delta.z,
          yaw: entry.yaw, pitch: entry.pitch, roll: entry.roll, scale: [entry.size[0], entry.size[1], 1],
        }, false);
        restored += 1;
      }
      return restored;
    },

    update() {
      const list = patchesNow();
      for (const object of list) {
        object.scale.z = 1;
        refreshUv(object);
      }
      const now = performance.now();
      if (now - lastCheck > OVERLAP_CHECK_MS) {
        lastCheck = now;
        colorOutlines(list);
      }
    },
  };
}
