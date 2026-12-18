// Finds the open edges of the house: edges used by exactly one triangle, after
// vertices closer than WELD are joined (also across meshes). A closed surface has
// none; a hole left by a removed item has a ring of them.

const WELD = 2e-3;

// parts: [{ world: Float64Array (x, y, z per vertex), index: Uint32Array (3 per triangle) }]
// Returns a Float32Array of segments (x1, y1, z1, x2, y2, z2 per open edge).
export function findOpenEdges(parts) {
  const vertexIds = new Map();
  const coordinates = [];
  const edgeCount = new Map();
  const SHIFT = 67108864;
  for (const { world, index } of parts) {
    const ids = new Int32Array(world.length / 3);
    for (let v = 0; v < ids.length; v++) {
      const x = world[v * 3];
      const y = world[v * 3 + 1];
      const z = world[v * 3 + 2];
      const key = `${Math.round(x / WELD)},${Math.round(y / WELD)},${Math.round(z / WELD)}`;
      let id = vertexIds.get(key);
      if (id === undefined) {
        id = coordinates.length / 3;
        vertexIds.set(key, id);
        coordinates.push(x, y, z);
      }
      ids[v] = id;
    }
    for (let t = 0; t < index.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const a = ids[index[t + k]];
        const b = ids[index[t + (k + 1) % 3]];
        if (a === b) continue;
        const key = a < b ? a * SHIFT + b : b * SHIFT + a;
        edgeCount.set(key, (edgeCount.get(key) || 0) + 1);
      }
    }
  }
  const open = [];
  for (const [key, count] of edgeCount) {
    if (count !== 1) continue;
    const b = key % SHIFT;
    const a = (key - b) / SHIFT;
    open.push(coordinates[a * 3], coordinates[a * 3 + 1], coordinates[a * 3 + 2],
      coordinates[b * 3], coordinates[b * 3 + 1], coordinates[b * 3 + 2]);
  }
  return new Float32Array(open);
}
