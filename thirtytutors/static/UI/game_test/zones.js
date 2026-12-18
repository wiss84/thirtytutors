// A zone is a self-contained chunk of the open world (a city block, a
// forest, etc.) that loads only once the player gets within `loadRadius`
// of its center, and unloads again once they've moved past
// `unloadRadius` - instead of every zone in the world sitting loaded in
// memory/on the GPU at once regardless of where the player is.
//
// `unloadRadius` should always be noticeably bigger than `loadRadius`.
// If they were equal (or close), standing near that single boundary
// distance would load and unload the zone every time updateZones runs -
// this load/unload gap is what prevents that ("hysteresis").
//
// `load(scene)` does the actual work of adding the zone's content to the
// scene and must return `{ root: THREE.Object3D, colliders: [] }` -
// `root` is the single object updateZones will remove on unload,
// `colliders` follows the same shape room.js's loadRoom/loadRooms
// already produce, so a zone's colliders merge into the same
// movement/camera-collision array either way.
export function createZone({ id, center, loadRadius, unloadRadius, load, dispose }) {
  return { id, center, loadRadius, unloadRadius, load, dispose, loaded: null, loading: false };
}

// Frees the GPU-side resources (geometry/textures/materials) a zone's
// objects were using. Removing an object from the scene only stops it
// from being drawn - three.js does not automatically free geometry,
// textures, or materials, so without this an unloaded zone's memory
// stays held until the page is reloaded.
function defaultDispose(root) {
  root.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of materials) {
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
          if (mat[key]) mat[key].dispose();
        }
        mat.dispose();
      }
    }
  });
}

/**
 * Checks every zone's distance from `playerPosition` and loads/unloads
 * as needed, then returns the merged colliders and ground-height lookup
 * of every zone that is CURRENTLY loaded (safe to call again even while
 * some zones are still mid-load - those simply contribute neither yet).
 *
 * This is async because a zone's `load` usually is (GLB fetches), but
 * the caller should NOT await this from inside the render loop (that
 * would freeze rendering until a slow load finishes) - see scene.html's
 * usage: call it periodically without awaiting, and use whatever this
 * last resolved with on every rendered frame in the meantime.
 *
 * @param {object} scene The three.js scene zones add their content to
 * @param {object[]} zones
 * @param {{x: number, z: number}} playerPosition
 * @returns {Promise<{colliders: object[], ground: {heightAt: (x: number, z: number, maxY?: number) => number | null}, seats: object[], vehicles: object[], doors: object[], spawns: object[], roots: object[], water: object[], ladders: object[]}>}
 */
export async function updateZones(scene, zones, playerPosition) {
  for (const zone of zones) {
    const dx = playerPosition.x - zone.center.x;
    const dz = playerPosition.z - zone.center.z;
    const distance = Math.sqrt(dx * dx + dz * dz);

    if (!zone.loaded && !zone.loading && distance <= zone.loadRadius) {
      zone.loading = true;
      zone.loaded = await zone.load(scene);
      zone.loading = false;
    } else if (zone.loaded && distance > zone.unloadRadius) {
      scene.remove(zone.loaded.root);
      (zone.dispose || defaultDispose)(zone.loaded.root);
      zone.loaded = null;
    }
  }

  const colliders = [];
  const grounds = [];
  const seats = [];
  const vehicles = [];
  const doors = [];
  const spawns = [];
  const roots = [];
  const water = [];
  const ladders = [];
  for (const zone of zones) {
    if (zone.loaded) {
      roots.push(zone.loaded.root);
      colliders.push(...zone.loaded.colliders);
      if (zone.loaded.ground) grounds.push(zone.loaded.ground);
      if (zone.loaded.seats) seats.push(...zone.loaded.seats);
      if (zone.loaded.vehicles) vehicles.push(...zone.loaded.vehicles);
      if (zone.loaded.doors) doors.push(...zone.loaded.doors);
      if (zone.loaded.spawns) spawns.push(...zone.loaded.spawns);
      if (zone.loaded.water) water.push(...zone.loaded.water);
      if (zone.loaded.ladders) ladders.push(...zone.loaded.ladders);
    }
  }
  // First matching zone wins - zones don't currently overlap in XZ, so
  // order between them never actually matters in practice.
  const ground = {
    heightAt(x, z, maxY) {
      for (const g of grounds) {
        const h = g.heightAt(x, z, maxY);
        if (h !== null) return h;
      }
      return null;
    },
  };
  return { colliders, ground, seats, vehicles, doors, spawns, roots, water, ladders };
}
