import * as THREE from "three";

// Keeps the close-view camera from filming the back of things.
//
// When the close view has to put the camera behind a wall or above a ceiling, single-sided surfaces
// (walls, ceilings) are invisible from the wrong side, but double-sided objects are not: a TV hung on
// the wall shows its back, a roof laid on a ceiling shows its top. Each frame this casts rays from the
// camera to the character; every object those rays hit that is small enough to be furniture (or is a
// roof) is hidden while it is in the way and shown again shortly after it no longer is. A piece of
// furniture is hidden whole; inside a larger group of objects (the house's walls, floors and roof)
// only a roof mesh is ever hidden. Everything else (walls, floors, streets) stays: the first such
// surface a ray hits ends that ray, so whatever lies behind it stays as it is.
//
// Debug aid: window.__cameraDebug = true logs each object that gets hidden or shown again.

const HIDE_MAX_SIZE = 4;          // meters; the longest side of the box around an object that may be hidden
const ROOF_MATERIAL = /roof/i;    // a mesh whose materials all have such a name may be hidden whatever its size
const DOOR_NAME = /^(Garage)?Door_/i; // doors are never hidden
const RELEASE_DELAY = 0.25;       // seconds an object must stay out of the way before it is shown again
const SIDE_OFFSET = 0.35;         // meters left and right of the head at which the extra rays aim
const AIM_DROPS = [0, 0.6, 1.3];  // meters below the head at which rays aim (head, chest, feet)

const materialsOf = (mesh) => (Array.isArray(mesh.material) ? mesh.material : [mesh.material]);

export function createCameraBlockers() {
  const raycaster = new THREE.Raycaster();
  const entryOf = new Map();   // mesh -> { target, hideable }; the target is what gets hidden for that mesh
  const hidden = new Map();    // target -> seconds since it last blocked the view
  let candidates = [];         // { mesh, box } for every mesh that can block the view
  let builtFor = [];
  const rayBox = new THREE.Box3();
  const direction = new THREE.Vector3();
  const side = new THREE.Vector3();
  const aims = Array.from({ length: AIM_DROPS.length + 2 }, () => new THREE.Vector3());

  const log = (verb, target) => {
    if (typeof window !== 'undefined' && window.__cameraDebug) console.log(`[camera] ${verb} ${target.name || '(unnamed)'}`);
  };

  const releaseAll = () => {
    for (const target of hidden.keys()) {
      target.visible = true;
      log('showed', target);
    }
    hidden.clear();
  };

  // Lists every mesh of the rooms' top-level objects with the box around it. Fully transparent
  // meshes (glass) are left out: they do not block the view.
  const build = (roots) => {
    releaseAll();
    candidates = [];
    entryOf.clear();
    builtFor = [...roots];
    const unitBox = new THREE.Box3();
    const size = new THREE.Vector3();
    for (const root of roots) {
      root.updateWorldMatrix(true, true);
      for (const unit of root.children) {
        const meshes = [];
        unit.traverse((object) => {
          if (!object.isMesh) return;
          if (materialsOf(object).every((material) => material && material.transparent)) return;
          meshes.push(object);
        });
        if (!meshes.length) continue;
        unitBox.setFromObject(unit).getSize(size);
        const small = !DOOR_NAME.test(unit.name) && Math.max(size.x, size.y, size.z) <= HIDE_MAX_SIZE;
        for (const mesh of meshes) {
          const roof = materialsOf(mesh).every((material) => material && ROOF_MATERIAL.test(material.name));
          const entry = small ? { target: unit, hideable: true } : { target: mesh, hideable: roof };
          entryOf.set(mesh, entry);
          candidates.push({ mesh, box: new THREE.Box3().setFromObject(mesh) });
        }
      }
    }
  };

  const sameRoots = (roots) => roots.length === builtFor.length && roots.every((root, i) => root === builtFor[i]);

  return {
    /**
     * @param {object} state
     * @param {THREE.Object3D[]} state.roots The loaded rooms
     * @param {THREE.Vector3} state.camera Where the camera is
     * @param {THREE.Vector3} state.target The character's head
     * @param {boolean} state.active False gives every hidden object back at once
     * @param {number} state.dt Seconds since the last frame
     */
    update({ roots, camera, target, active, dt }) {
      if (!active || !roots.length) {
        releaseAll();
        return;
      }
      if (!sameRoots(roots)) build(roots);

      // The camera looks at the character; the rays aim at its head, chest and feet and at two points
      // beside its head, so that an object in front of only part of the character counts as well.
      direction.subVectors(target, camera).setY(0);
      if (direction.lengthSq() < 1e-6) direction.set(0, 0, 1);
      side.set(-direction.z, 0, direction.x).normalize().multiplyScalar(SIDE_OFFSET);
      AIM_DROPS.forEach((drop, i) => aims[i].copy(target).y -= drop);
      aims[AIM_DROPS.length].copy(target).add(side);
      aims[AIM_DROPS.length + 1].copy(target).sub(side);

      rayBox.makeEmpty().expandByPoint(camera);
      for (const aim of aims) rayBox.expandByPoint(aim);
      const nearby = [];
      for (const { mesh, box } of candidates) {
        const { target } = entryOf.get(mesh);
        if (!target.visible && !hidden.has(target)) continue;
        if (box.intersectsBox(rayBox)) nearby.push(mesh);
      }

      const blocking = new Set();
      if (nearby.length) {
        for (const aim of aims) {
          direction.subVectors(aim, camera);
          const distance = direction.length();
          if (distance < 1e-3) continue;
          raycaster.set(camera, direction.divideScalar(distance));
          raycaster.far = distance;
          for (const hit of raycaster.intersectObjects(nearby, false)) {
            const entry = entryOf.get(hit.object);
            if (!entry.hideable) break;
            blocking.add(entry.target);
          }
        }
      }

      for (const target of blocking) {
        if (!hidden.has(target)) {
          target.visible = false;
          log('hid', target);
        }
        hidden.set(target, 0);
      }
      for (const [target, idle] of hidden) {
        if (blocking.has(target)) continue;
        if (idle + dt >= RELEASE_DELAY) {
          target.visible = true;
          hidden.delete(target);
          log('showed', target);
        } else {
          hidden.set(target, idle + dt);
        }
      }
    },
  };
}
