// Draws the open edges of the house (see house_holes_core.js) as red lines that show
// through walls, so the holes left by removed items can be found and patched.

import * as THREE from "three";
import { findOpenEdges } from "./house_holes_core.js";

const SKIP_NAMES = new Set(['House_floor']);

export function createHoleOverlay(scene) {
  let lines = null;
  let current = null;

  function hide() {
    if (!lines) return;
    scene.remove(lines);
    lines.geometry.dispose();
    lines.material.dispose();
    lines = null;
    current = null;
  }

  // Shows the open edges of the house as it is displayed now. Returns their number.
  function show(house) {
    hide();
    house.updateWorldMatrix(true, true);
    const parts = [];
    const vector = new THREE.Vector3();
    house.traverse((mesh) => {
      if (!mesh.isMesh || SKIP_NAMES.has(mesh.name) || SKIP_NAMES.has(mesh.parent && mesh.parent.name)) return;
      const position = mesh.geometry.attributes.position;
      const world = new Float64Array(position.count * 3);
      for (let v = 0; v < position.count; v++) {
        vector.fromBufferAttribute(position, v).applyMatrix4(mesh.matrixWorld);
        world[v * 3] = vector.x;
        world[v * 3 + 1] = vector.y;
        world[v * 3 + 2] = vector.z;
      }
      const index = mesh.geometry.index
        ? Uint32Array.from(mesh.geometry.index.array)
        : Uint32Array.from({ length: position.count }, (_, i) => i);
      parts.push({ world, index });
    });
    const segments = findOpenEdges(parts);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(segments, 3));
    lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0xff2020, depthTest: false, transparent: true }));
    lines.renderOrder = 999;
    lines.frustumCulled = false;
    scene.add(lines);
    current = segments;
    return segments.length / 6;
  }

  return { show, hide, get visible() { return lines !== null; }, get segments() { return current; } };
}
