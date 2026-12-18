// Builds the colliders of a scene from its meshes, and draws their outlines for debugging.
import * as THREE from "three";
import { FOOTPRINT_MIN_HEIGHT, FOOTPRINT_DEFAULT_HEIGHT, findStructuralTriangles, buildStackedFootprint, buildFootprintGrid } from "./collision_grids.js";

/**
 * Builds world-space AABB colliders from named meshes under `root`.
 * Each config entry's `padding` (meters, added on every side) is the
 * "how many cm around this object should be off-limits" knob - 0 means
 * only the object's own bounding box blocks movement, larger values
 * push the walkable boundary further out from it.
 *
 * @param {THREE.Object3D} root
 * @param {{name: string, padding?: number}[]} configs
 * @returns {{name: string, box: THREE.Box3}[]}
 */
export function buildColliders(root, configs) {
  const colliders = [];
  const box = new THREE.Box3();
  for (const { name, padding = 0 } of configs) {
    const obj = root.getObjectByName(name);
    if (!obj) {
      console.warn(`buildColliders: no mesh named "${name}" found - skipping this collider.`);
      continue;
    }
    box.setFromObject(obj);
    box.expandByScalar(padding);
    colliders.push({ name, box: box.clone() });
  }
  return colliders;
}

/**
 * Builds world-space AABB colliders by matching mesh node names against
 * type rules, instead of listing every individual mesh name by hand
 * (what `buildColliders` requires). Built for scenes assembled from a
 * small number of repeated kit pieces (Blender `Alt+D` linked
 * duplicates, or any exporter that names repeats `Base`, `Base.001`,
 * `Base.002`, ...): each mesh's node name has its trailing `.NNN`
 * suffix stripped to get its "base" piece name, `rules` is checked in
 * order, and the first rule whose `prefix` the base name starts with
 * decides whether that instance becomes a collider (and with how much
 * padding). Meshes matching no rule are left out of collision entirely
 * (ground/decal/decorative meshes should normally have no matching
 * rule, rather than an explicit rule with collidable:false, since the
 * bare fact that a piece may repeat hundreds of times shouldn't need
 * to be represented as hundreds of skipped-collider checks).
 *
 * Each collider blocks by the real X/Z outline of its geometry between its
 * base and `colliderHeight` meters above it (2 m if the rule gives none),
 * not by its bounding box. Spaces fully enclosed by the outline (the
 * inside of a building or car) block too, unless the rule has `open: true`,
 * which leaves them walkable (a playground, a frame). A rule with
 * `walkIn: true` marks a building the player enters: camera rays are tested
 * against its walls (the footprint grid), not its bounding box, so the
 * camera cannot leave the building through a wall. A collider whose
 * `disabled` is true blocks nothing (an open door).
 *
 * A rule's `ignoreBelow` (meters above the object's lowest point) is for
 * one mesh that contains both an obstacle and walkable ground, such as a
 * house with its driveway, garden and steps, or a hotel with its stairs and
 * deck. Geometry below that height no longer blocks like a wall: it blocks
 * only where it rises more than STEP_UP_MAX above the character's feet, so
 * flat ground and low steps can be walked on while a raised deck's edge
 * still stops you. Set it just above the highest walkable surface of the
 * mesh. The blocking slice then runs from `ignoreBelow` up one person's
 * height (or to `colliderHeight`). With `baseAtOrigin: true`, heights are
 * measured from the object's origin instead of its lowest point: for an
 * object whose origin is at floor level but which also reaches below it (a
 * house with a pool). With `stacked: true` the object gets one footprint per
 * 10 cm of height (see buildStackedFootprint) and what blocks is decided from
 * the character's feet, so a building with several floors and stairs works;
 * `ignoreBelow` and `colliderHeight` are not used then.
 *
 * @param {THREE.Object3D} root
 * @param {{prefix: string, padding?: number, colliderHeight?: number, ignoreBelow?: number, open?: boolean, walkIn?: boolean, baseAtOrigin?: boolean, stacked?: boolean}[]} rules Checked in order; first match wins.
 * @returns {{name: string, box: THREE.Box3, padding: number, grid: object | null, walkIn: boolean, disabled?: boolean}[]}
 */
export function buildCollidersByRule(root, rules) {
  const started = performance.now();
  const colliders = [];
  // Only root.children is checked, not every descendant: each piece is a
  // direct child of the room root, and a piece with more than one
  // material loads as a Group wrapping several anonymously-named Mesh
  // children, with the piece's real name only on the Group. Matching the
  // top-level object (Mesh or Group alike) is what makes multi-material
  // pieces findable at all. Box3.setFromObject already includes all of
  // an object's descendants.
  for (const obj of root.children) {
    const baseName = obj.name.replace(/\.\d+$/, '');
    const rule = rules.find((r) => baseName.startsWith(r.prefix));
    if (!rule) continue;
    let box = new THREE.Box3().setFromObject(obj, true);
    const baseY = rule.baseAtOrigin ? obj.getWorldPosition(_origin).y : box.min.y;
    if (rule.colliderHeight !== undefined) {
      const low = boxBelowHeight(obj, box.min.y + rule.colliderHeight);
      if (!low.isEmpty()) box = low;
    }
    // Without ignoreBelow the slice runs from just above the ground up to
    // colliderHeight. With it, the slice starts at ignoreBelow and is one
    // person tall, and what lies below is only an obstacle where it is
    // taller than a character can step (see STEP_UP_MAX).
    const hasLow = rule.ignoreBelow !== undefined;
    const sliceBottom = hasLow ? rule.ignoreBelow : FOOTPRINT_MIN_HEIGHT;
    const sliceTop = rule.colliderHeight ?? (hasLow ? rule.ignoreBelow + FOOTPRINT_DEFAULT_HEIGHT : FOOTPRINT_DEFAULT_HEIGHT);
    // A building the player walks into is split into its structure (large
    // connected pieces: walls, floors, roof, stairs) and its furniture.
    // Structure blocks like a wall from STEP_UP_MAX above the feet, except
    // its flat floor and ceiling slabs and the surfaces facing down (the
    // underside of a roof or of the flight of stairs above), which would
    // otherwise block a whole room, or the stairs, as soon as the character's
    // head reaches them. Furniture
    // blocks from just above the feet, so a bed frame or a table is never
    // climbed. The camera is stopped by the structure only, slabs included.
    const pieces = rule.stacked && rule.walkIn ? findStructuralTriangles(obj) : null;
    const grid = rule.stacked
      ? buildStackedFootprint(obj, box, baseY, box.max.y, pieces ? pieces.movement : null, pieces ? pieces.furniture : null)
      : buildFootprintGrid(obj, box, baseY + sliceBottom, baseY + sliceTop, !rule.open, hasLow);
    const cameraGrid = pieces ? buildStackedFootprint(obj, box, baseY, box.max.y, pieces.camera) : null;
    if (rule.padding) box.expandByScalar(rule.padding);
    colliders.push({ name: obj.name, box, padding: rule.padding || 0, grid, cameraGrid, walkIn: !!rule.walkIn });
  }
  console.log(`[collision] ${colliders.length} colliders built in ${(performance.now() - started).toFixed(0)} ms`);
  return colliders;
}

const _vertex = new THREE.Vector3();
const _origin = new THREE.Vector3();

// World-space AABB of only the geometry at or below `maxY`. Used to give
// tall/overhanging pieces (traffic light arms, streetlight arms, tree
// canopies) a footprint of just their base, since collision is XZ-only
// and would otherwise block walking underneath the overhang.
function boxBelowHeight(obj, maxY) {
  const box = new THREE.Box3();
  obj.traverse((child) => {
    if (!child.isMesh) return;
    const position = child.geometry.attributes.position;
    if (!position) return;
    for (let i = 0; i < position.count; i++) {
      _vertex.fromBufferAttribute(position, i).applyMatrix4(child.matrixWorld);
      if (_vertex.y <= maxY) box.expandByPoint(_vertex);
    }
  });
  return box;
}

/**
 * Debug aid: outlines of every enabled collider's blocking shape (the edges of
 * its occupied footprint cells, or its bounding box if it has none) as
 * red lines just above the collider's base, drawn over everything else.
 *
 * @param {{box: THREE.Box3, grid?: object | null}[]} colliders
 * @returns {THREE.LineSegments}
 */
export function createColliderOutlines(colliders) {
  const positions = [];
  const add = (ax, az, bx, bz, y) => positions.push(ax, y, az, bx, y, bz);
  for (const { box, grid, disabled } of colliders) {
    if (disabled) continue;
    const y = (grid && grid.stack ? grid.stack.base : box.min.y) + 0.1;
    if (grid) {
      const { x0, z0, cell, nx, nz } = grid;
      // A stacked grid is drawn as the union of its bands.
      let data = grid.data;
      if (grid.stack) {
        data = new Uint8Array(nx * nz);
        for (const band of grid.stack.bands) {
          if (band) for (let i = 0; i < data.length; i++) if (band[i] !== 0) data[i] = 1;
        }
      }
      const occupied = (ix, iz) => ix >= 0 && iz >= 0 && ix < nx && iz < nz && data[iz * nx + ix] !== 0;
      for (let iz = 0; iz < nz; iz++) {
        for (let ix = 0; ix < nx; ix++) {
          if (!occupied(ix, iz)) continue;
          const ax = x0 + ix * cell;
          const az = z0 + iz * cell;
          if (!occupied(ix, iz - 1)) add(ax, az, ax + cell, az, y);
          if (!occupied(ix, iz + 1)) add(ax, az + cell, ax + cell, az + cell, y);
          if (!occupied(ix - 1, iz)) add(ax, az, ax, az + cell, y);
          if (!occupied(ix + 1, iz)) add(ax + cell, az, ax + cell, az + cell, y);
        }
      }
    } else {
      add(box.min.x, box.min.z, box.max.x, box.min.z, y);
      add(box.max.x, box.min.z, box.max.x, box.max.z, y);
      add(box.max.x, box.max.z, box.min.x, box.max.z, y);
      add(box.min.x, box.max.z, box.min.x, box.min.z, y);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0xff3030, depthTest: false }));
  lines.renderOrder = 999;
  lines.frustumCulled = false;
  return lines;
}
