// A bank of thick white fog standing outside a fence, all the way around it, hiding everything beyond: a ring of soft
// cloud puffs (sprites) around the outline of the pieces whose name starts with a given prefix. The puffs are not
// animated and cannot be clicked.
//
// A room asks for banks by name in its config (room.js), one entry per fenced place:
//   fogBanks: [{ prefix: 'fence__' }, { prefix: 'park_fence__', height: 6 }]
// An entry can override any of the settings below. createFogBank can also be called directly.

import * as THREE from "three";

// height: meters above the base of the fence; depth: how far the bank reaches outward; gap: distance between the
// fence and the first puffs; spacing: distance between puffs along the fence; rows and layers: how many puffs stand
// above each other and behind each other; puffSize: smallest and largest puff in meters; tints: the white shades the
// puffs are drawn in.
export const DEFAULT_FOG_BANK = {
  prefix: 'fence__',
  height: 4.5,
  depth: 2.6,
  gap: 0.3,
  spacing: 2.6,
  rows: 3,
  layers: 3,
  puffSize: [4.2, 5.8],
  tints: ['#ffffff', '#eef2f5', '#f6f8fa'],
};

// A soft white blob made of overlapping translucent circles, fading out toward its edge.
function puffTexture(seed) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  let state = seed;
  const random = () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
  for (let i = 0; i < 14; i++) {
    const radius = size * (0.16 + random() * 0.2);
    const x = size / 2 + (random() - 0.5) * size * 0.45;
    const y = size / 2 + (random() - 0.5) * size * 0.45;
    const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, 'rgba(255,255,255,0.55)');
    gradient.addColorStop(0.55, 'rgba(255,255,255,0.28)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  }
  context.globalCompositeOperation = 'destination-in';
  const mask = context.createRadialGradient(size / 2, size / 2, size * 0.18, size / 2, size / 2, size * 0.5);
  mask.addColorStop(0, 'rgba(0,0,0,1)');
  mask.addColorStop(1, 'rgba(0,0,0,0)');
  context.fillStyle = mask;
  context.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// The corners of the convex hull of the points, in order (Andrew's monotone chain). Points are { x, z }.
function convexHull(points) {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.z - b.z);
  const cross = (o, a, b) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const build = (list) => {
    const chain = [];
    for (const point of list) {
      while (chain.length >= 2 && cross(chain[chain.length - 2], chain[chain.length - 1], point) <= 0) chain.pop();
      chain.push(point);
    }
    chain.pop();
    return chain;
  };
  return [...build(sorted), ...build([...sorted].reverse())];
}

/**
 * Builds a fog bank around the pieces of the room whose name starts with `options.prefix`: a ring of cloud puffs
 * outside the convex outline of those pieces. Does nothing when the room has no such pieces.
 * @param {THREE.Scene} scene
 * @param {THREE.Object3D} root The loaded room, already placed in the scene.
 * @param {Partial<typeof DEFAULT_FOG_BANK>} [options] Overrides of DEFAULT_FOG_BANK.
 * @returns {THREE.Group | null}
 */
export function createFogBank(scene, root, options = {}) {
  const { prefix, height, depth, gap, spacing, rows, layers, puffSize, tints } = { ...DEFAULT_FOG_BANK, ...options };
  root.updateMatrixWorld(true);

  const corners = [];
  let baseY = Infinity;
  root.traverse((object) => {
    if (!object.isMesh || !object.name.startsWith(prefix)) return;
    const box = new THREE.Box3().setFromObject(object);
    baseY = Math.min(baseY, box.min.y);
    for (const x of [box.min.x, box.max.x]) for (const z of [box.min.z, box.max.z]) corners.push({ x, z });
  });
  if (corners.length === 0) return null;

  const hull = convexHull(corners);
  let area = 0;
  hull.forEach((a, i) => {
    const b = hull[(i + 1) % hull.length];
    area += a.x * b.z - b.x * a.z;
  });
  // Outward normal of an edge: to the right of its direction for a counter-clockwise outline, to the left otherwise.
  const side = area > 0 ? 1 : -1;
  const normals = hull.map((a, i) => {
    const b = hull[(i + 1) % hull.length];
    const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return { x: side * (b.z - a.z) / length, z: -side * (b.x - a.x) / length };
  });

  let seed = 7919;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const materials = [];
  for (let variant = 0; variant < 6; variant++) {
    materials.push(new THREE.SpriteMaterial({
      map: puffTexture(1000 + variant * 37),
      color: tints[variant % tints.length],
      rotation: random() * Math.PI * 2,
      transparent: true,
      depthWrite: false,
      fog: false,
    }));
  }

  const group = new THREE.Group();
  group.name = `Fog_Bank_${prefix}`;
  const addColumn = (px, pz, nx, nz) => {
    for (let layer = 0; layer < layers; layer++) {
      const out = gap + depth * (layer + 0.5) / layers;
      for (let row = 0; row < rows; row++) {
        const sprite = new THREE.Sprite(materials[Math.floor(random() * materials.length)]);
        const scale = puffSize[0] + random() * (puffSize[1] - puffSize[0]);
        sprite.scale.set(scale, scale, 1);
        sprite.position.set(
          px + nx * out + (random() - 0.5) * 0.8,
          baseY + height * (row + 0.5) / rows + (random() - 0.5) * 0.6,
          pz + nz * out + (random() - 0.5) * 0.8,
        );
        sprite.raycast = () => {};
        group.add(sprite);
      }
    }
  };

  hull.forEach((a, i) => {
    const b = hull[(i + 1) % hull.length];
    const normal = normals[i];
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / spacing));
    for (let step = 0; step < steps; step++) {
      const t = step / steps;
      addColumn(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, normal.x, normal.z);
    }
    // The corner at the start of this edge: pointing along the sum of the two normals that meet there.
    const before = normals[(i + hull.length - 1) % hull.length];
    const sum = { x: before.x + normal.x, z: before.z + normal.z };
    const length = Math.hypot(sum.x, sum.z) || 1;
    addColumn(a.x, a.z, sum.x / length, sum.z / length);
  });

  scene.add(group);
  return group;
}

/**
 * Builds one fog bank for every entry of a room's `fogBanks` list.
 * @param {THREE.Scene} scene
 * @param {THREE.Object3D} root
 * @param {Partial<typeof DEFAULT_FOG_BANK>[]} entries
 */
export function createFogBanks(scene, root, entries) {
  return entries.map((entry) => createFogBank(scene, root, entry)).filter(Boolean);
}
