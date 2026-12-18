import * as THREE from "three";

/**
 * The spawn points of a room: every top-level object whose name starts with
 * `prefix`. Each is returned with its world position and, if an object whose
 * name starts with `lookAtPrefix` exists, the world position of that object's
 * origin, which a character spawning there should face.
 *
 * @param {THREE.Object3D} root
 * @param {string} prefix
 * @param {string | null} [lookAtPrefix]
 * @returns {{name: string, position: THREE.Vector3, lookAt: THREE.Vector3 | null}[]}
 */
export function collectSpawnPoints(root, prefix, lookAtPrefix = null) {
  root.updateMatrixWorld(true);
  const target = lookAtPrefix ? root.children.find((o) => o.name.startsWith(lookAtPrefix)) : null;
  const lookAt = target ? target.getWorldPosition(new THREE.Vector3()) : null;
  return root.children
    .filter((o) => o.name.startsWith(prefix))
    .map((o) => ({ name: o.name, position: o.getWorldPosition(new THREE.Vector3()), lookAt }));
}
