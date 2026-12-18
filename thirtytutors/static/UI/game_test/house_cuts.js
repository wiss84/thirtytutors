// Shows the house as it will look after the old items are cut out: hides the
// triangles chosen by house_cuts_core.js (the same rules as the Blender script).
// The meshes keep their original index, so nothing is lost and every change starts
// again from the full house.

import * as THREE from "three";
import { prepareGroup, computeRemoval, filteredIndex } from "./house_cuts_core.js";

const SKIP_NAMES = new Set(['House_floor']);

export function createHouseCuts() {
  let groups = null;

  // Meshes that belong to one Blender object (a node with several materials becomes
  // a group of meshes) form one group, because the old item may span all of them.
  function prepare(house) {
    house.updateWorldMatrix(true, true);
    const byKey = new Map();
    house.traverse((object) => {
      if (!object.isMesh || SKIP_NAMES.has(object.name) || SKIP_NAMES.has(object.parent && object.parent.name)) return;
      const key = object.parent && object.parent !== house ? object.parent : object;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(object);
    });
    groups = [];
    const vector = new THREE.Vector3();
    for (const meshes of byKey.values()) {
      const parts = [];
      const originals = [];
      for (const mesh of meshes) {
        const geometry = mesh.geometry;
        const position = geometry.attributes.position;
        const world = new Float64Array(position.count * 3);
        for (let v = 0; v < position.count; v++) {
          vector.fromBufferAttribute(position, v).applyMatrix4(mesh.matrixWorld);
          world[v * 3] = vector.x;
          world[v * 3 + 1] = vector.y;
          world[v * 3 + 2] = vector.z;
        }
        let indexAttribute = geometry.index;
        if (!indexAttribute) {
          const sequence = new Uint32Array(position.count);
          for (let i = 0; i < sequence.length; i++) sequence[i] = i;
          indexAttribute = new THREE.BufferAttribute(sequence, 1);
          geometry.setIndex(indexAttribute);
        }
        parts.push({ world, index: Uint32Array.from(indexAttribute.array) });
        originals.push(indexAttribute);
      }
      groups.push({ meshes, parts, originals, prepared: prepareGroup(parts) });
    }
  }

  // regions: see house_cuts_core.js. Returns the number of triangles hidden.
  function apply(house, regions) {
    if (!groups) {
      if (!regions.length) return 0;
      prepare(house);
    }
    let hidden = 0;
    for (const group of groups) {
      const removed = regions.length ? computeRemoval(group.prepared, regions) : null;
      group.meshes.forEach((mesh, number) => {
        const filtered = removed ? filteredIndex(group.prepared, number, group.parts[number].index, removed) : null;
        if (filtered) {
          mesh.geometry.setIndex(new THREE.BufferAttribute(filtered, 1));
          hidden += (group.parts[number].index.length - filtered.length) / 3;
        } else if (mesh.geometry.index !== group.originals[number]) {
          mesh.geometry.setIndex(group.originals[number]);
        }
      });
    }
    return hidden;
  }

  return { apply };
}
