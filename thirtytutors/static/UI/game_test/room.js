import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import * as THREE from "three";
import { buildColliders, buildCollidersByRule, buildGroundIndex } from "./collision.js";
import { collectBenchSeats } from "./interactions.js";
import { collectFurnitureSeats } from "./furniture_seats.js";
import { createVehicles } from "./vehicle.js";
import { createBikes } from "./bike_vehicle.js";
import { collectDoors, collectApplianceDoors } from "./doors.js";
import { collectSpawnPoints } from "./spawns.js";
import { createFogBanks } from "./fog_bank.js";
import { markBaseSurfaces } from "./base_surface.js";
import { collectWaterZones } from "./water_zones.js";
import { collectLadders } from "./ladder_zones.js";
import { HOUSE_URL } from "./asset_paths.js";

// Room definitions live here so scene.html can
// ask for "all rooms in the open world" by name, without needing to
// know GLB paths or per-room collider lists themselves. Each room is
// authored independently (own export pipeline/scale/floor mesh name),
// so every field below is per-room on purpose - nothing here is shared
// state between rooms.
// Base names come from Blender node names (Alt+D linked-duplicate groups
// keep one shared name minus Blender's auto ".001"/".002" suffix, which
// buildCollidersByRule strips before matching). Checked in order, first
// matching prefix wins; anything not listed here (street/sidewalk tiles,
// decals, drain covers) is walkable ground or purely decorative and
// deliberately has no collider. colliderHeight limits a piece's box to
// its geometry within that many meters of its base, so overhead parts
// (traffic light arms, streetlight arms, tree canopies) don't block
// walking underneath them. A piece blocks only where its geometry is, up to
// colliderHeight (2 m by default); spaces fully enclosed by its outline block
// too unless the rule has open: true.
const CITY_COLLISION_RULES = [
  { prefix: 'Building1_Large', padding: 0 },
  // Every other building (Building2_Large, Building4, BuildingGreen, ...) is
  // a solid block too.
  { prefix: 'Building', padding: 0 },
  { prefix: 'BrownBuilding', padding: 0 },
  // ignoreBelow: this mesh contains walkable ground (stairs, a wooden deck)
  // below that height in meters above its lowest point; see buildCollidersByRule.
  { prefix: 'Hotel', padding: 0, ignoreBelow: 1.3 },
  { prefix: 'Bar', padding: 0 },
  { prefix: 'Hospital', padding: 0 },
  // ignoreBelow: the driveway, garden and porch steps are part of this mesh.
  { prefix: 'HouseWithDriveway_Mesh', padding: 0, ignoreBelow: 0.4 },
  // The home: its walls, furniture and stairs block per floor (stacked), so
  // every floor is walkable, and the camera is stopped by its walls (walkIn).
  // Its origin is at floor level, so that is the base, not the bottom of its
  // pool.
  { prefix: 'Home_House', padding: 0, baseAtOrigin: true, stacked: true, walkIn: true },
  // Furniture placed in the home: top-level objects named <item>__<piece>, or the item's name for
  // an item made of one piece. Each piece blocks from just above its base up to 2 m, and only for
  // a character whose height range overlaps it, so furniture of the upper floor does not block the
  // floor below. Things that sit on a counter or hang on a wall (sink, hob, hood, TV, clocks,
  // phone, lamp) and the carpet are left out. The prefix 'toilet' also matches the toilet paper
  // dispenser, a small box against the wall.
  { prefix: 'bath__', padding: 0 },
  { prefix: 'bathroom_closet__', padding: 0 },
  { prefix: 'bathroom_sink__', padding: 0 },
  { prefix: 'bed__', padding: 0 },
  { prefix: 'computer_setup', padding: 0 },
  { prefix: 'corner_sofa__', padding: 0 },
  { prefix: 'dining__', padding: 0 },
  { prefix: 'freezer__', padding: 0 },
  { prefix: 'kitchen_unit__', padding: 0 },
  { prefix: 'office_desk__', padding: 0 },
  { prefix: 'samsung_fridge__', padding: 0 },
  { prefix: 'washer_dryer__', padding: 0 },
  { prefix: 'baby_crib', padding: 0 },
  { prefix: 'baby_boy_closet__closet', padding: 0 },
  { prefix: 'baby_girl_closet__closet', padding: 0 },
  { prefix: 'tall_wardrobe__body', padding: 0 },
  { prefix: 'shoe_cabinet__body', padding: 0 },
  { prefix: 'single_bed__bed', padding: 0 },
  { prefix: 'single_bed__mattress', padding: 0 },
  { prefix: 'sofa_1__', padding: 0 },
  { prefix: 'study__desk_with_drawers', padding: 0 },
  { prefix: 'study__wooden_chair', padding: 0 },
  { prefix: 'piano__', padding: 0 },
  { prefix: 'treadmill_machine', padding: 0 },
  { prefix: 'pram', padding: 0 },
  { prefix: 'plastic_round_bin', padding: 0 },
  { prefix: 'bookshelf_with_cabinets', padding: 0 },
  { prefix: 'dishwasher', padding: 0 },
  { prefix: 'fireplace', padding: 0 },
  { prefix: 'trash_bin_2', padding: 0 },
  { prefix: 'suitcase', padding: 0 },
  { prefix: 'standing_lamp', padding: 0 },
  // The garden: the barbecue blocks like furniture. The gazebo blocks only up to 1.3 m (its table, benches and
  // posts, not the edge of its roof, which starts at 1.9 m) and its inside is not filled in (open), so a
  // character can walk to a bench.
  { prefix: 'barbecue_grill', padding: 0 },
  { prefix: 'gazebo', padding: 0, open: true, colliderHeight: 1.3 },
  // The pool's loungers and ladder (the ladder reaches from the pool floor to its top rail).
  { prefix: 'pool_chairs__', padding: 0 },
  { prefix: 'pool__ladder', padding: 0, colliderHeight: 3.1 },
  { prefix: 'toilet', padding: 0 },
  // A door blocks its doorway while closed; doors.js switches its collider
  // off while it moves and lets it block where the open panel stands.
  { prefix: 'Door_', padding: 0 },
  { prefix: 'GarageDoor_', padding: 0 },
  { prefix: 'Sidewalk_Planter', padding: 0 },
  { prefix: 'Streetlight_Triple', padding: 0, colliderHeight: 2 },
  { prefix: 'TrafficLight_2', padding: 0, colliderHeight: 2 },
  { prefix: 'Tree_Two_2', padding: 0, colliderHeight: 2 },
  { prefix: 'Tree_Three_1', padding: 0, colliderHeight: 2 },
  { prefix: 'Tree_Three_2', padding: 0, colliderHeight: 2 },
  { prefix: 'Tree_One', padding: 0, colliderHeight: 2 },
  { prefix: 'Tree_Three_3', padding: 0, colliderHeight: 2 },
  { prefix: 'Tree_Two_1', padding: 0, colliderHeight: 2 },
  // The trees and bushes of the home's garden.
  { prefix: 'Tree', padding: 0, colliderHeight: 2 },
  { prefix: 'bushes__', padding: 0 },
  // The garden wall and gate of the home; the gate blocks like the wall while it cannot be opened.
  { prefix: 'fence__', padding: 0 },
  { prefix: 'Bench', padding: 0 },
  { prefix: 'Playground', padding: 0, open: true },
  { prefix: 'House1', padding: 0 },
  { prefix: 'House2', padding: 0 },
  { prefix: 'HouseWithDriveway_WalkIn', padding: 0 },
  { prefix: 'final_house', padding: 0 },
  { prefix: 'suburban_house', padding: 0 },
  { prefix: 'Fence_Cylinder', padding: 0 },
  { prefix: 'FenceEnd', padding: 0 },
  { prefix: 'FencePiece', padding: 0 },
];


// Pieces that are walkable surfaces: the character's height follows the
// top of whichever of these is under it (see collision.js's
// buildGroundIndex). Meshes that also have walls and a roof (the hotel, the
// house with its driveway) are listed too: the ground lookup only considers
// surfaces up to a step above the character's feet, so it finds their floors
// and stairs, not their roofs.
// The garden tiles and the asphalt of the home are ground too.
const CITY_GROUND_PREFIXES = ['Street_', 'Sidewalk_NoCurb', 'Grass', 'Sand', 'Hotel', 'HouseWithDriveway_Mesh', 'Home_House', 'garden_tile', 'asphalt', 'pool__body'];

// Flat pieces whose top faces lie on (nearly) the same plane and overlap
// in X/Z - a grass tile under a sidewalk, a road marking on asphalt -
// produce the same depth values and flicker against each other.
// separateCoplanarSurfaces gives every such piece a depth bias
// (polygonOffset) that pulls it toward the camera by its layer number.
const COPLANAR_TOP_TOLERANCE = 0.05; // meters; tops closer than this count as the same plane
const MIN_OVERLAP = 0.02;            // meters; pieces that only touch along an edge don't overlap
const THIN_PIECE_HEIGHT = 0.05;      // meters; thinner meshes are treated as surface decals
const MAX_FLAT_PIECE_HEIGHT = 1;     // meters; taller ground pieces (buildings) are not flat surfaces and are never offset
const LAYER_GRID_SIZE = 32;          // meters; cell size of the lookup grid used to find overlaps
const MAX_LAYER = 6;

// Which of two overlapping pieces draws on top: higher wins. Sidewalks over
// streets over everything else that is ground (grass, sand), and any thin
// non-ground piece (road markings, drain covers) over all of them.
function surfacePriority(name, groundPrefixes) {
  if (name.startsWith('Sidewalk')) return 2;
  if (name.startsWith('Street_')) return 1;
  if (groundPrefixes.some((prefix) => name.startsWith(prefix))) return 0;
  return 3;
}

/**
 * Finds the ground pieces and thin surface decals of a room whose top faces
 * overlap on the same plane, and gives each one a polygonOffset material
 * according to how many lower-priority pieces it sits over: a piece's layer
 * is one more than the highest layer among the lower-priority (or earlier,
 * at equal priority) pieces it overlaps; pieces overlapping nothing keep
 * their original material. Materials are shared per (material, layer).
 *
 * @param {THREE.Object3D} root
 * @param {string[]} groundPrefixes Name prefixes of the room's ground pieces.
 */
function separateCoplanarSurfaces(root, groundPrefixes) {
  root.updateMatrixWorld(true);
  const pieces = [];
  root.traverse((object) => {
    if (!object.isMesh || object.userData.baseSurface) return;
    const box = new THREE.Box3().setFromObject(object);
    if (box.isEmpty()) return;
    // A mesh made of several primitives is a group of meshes named after
    // the node, so the node's name is the one that identifies the piece.
    const name = object.parent && object.parent !== root && object.parent.name ? object.parent.name : object.name;
    const isGround = groundPrefixes.some((prefix) => name.startsWith(prefix));
    const height = box.max.y - box.min.y;
    if (isGround ? height > MAX_FLAT_PIECE_HEIGHT : height >= THIN_PIECE_HEIGHT) return;
    pieces.push({ object, box, priority: surfacePriority(name, groundPrefixes), layer: 0 });
  });
  pieces.sort((a, b) => a.priority - b.priority);

  const overlaps = (a, b) =>
    Math.min(a.box.max.x, b.box.max.x) - Math.max(a.box.min.x, b.box.min.x) > MIN_OVERLAP &&
    Math.min(a.box.max.z, b.box.max.z) - Math.max(a.box.min.z, b.box.min.z) > MIN_OVERLAP &&
    Math.abs(a.box.max.y - b.box.max.y) < COPLANAR_TOP_TOLERANCE;

  const grid = new Map();
  for (const piece of pieces) {
    const x0 = Math.floor(piece.box.min.x / LAYER_GRID_SIZE);
    const x1 = Math.floor(piece.box.max.x / LAYER_GRID_SIZE);
    const z0 = Math.floor(piece.box.min.z / LAYER_GRID_SIZE);
    const z1 = Math.floor(piece.box.max.z / LAYER_GRID_SIZE);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const cell = grid.get(`${cx},${cz}`);
        if (!cell) continue;
        for (const other of cell) {
          // Thin non-ground pieces are only separated from ground pieces: decals lying on each other
          // (folded clothes in a drawer) keep their own materials, because a depth offset on them
          // would pull them through whatever stands in front of them (a wardrobe door).
          if (piece.priority === 3 && other.priority === 3) continue;
          if (overlaps(piece, other)) piece.layer = Math.max(piece.layer, Math.min(MAX_LAYER, other.layer + 1));
        }
      }
    }
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const key = `${cx},${cz}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(piece);
      }
    }
  }

  const layered = new Map();
  const withLayer = (material, layer) => {
    const key = `${material.uuid}:${layer}`;
    if (!layered.has(key)) {
      const clone = material.clone();
      clone.polygonOffset = true;
      clone.polygonOffsetFactor = -layer;
      clone.polygonOffsetUnits = -2 * layer;
      layered.set(key, clone);
    }
    return layered.get(key);
  };
  let separated = 0;
  let highestLayer = 0;
  for (const { object, layer } of pieces) {
    if (layer === 0) continue;
    object.material = Array.isArray(object.material)
      ? object.material.map((m) => withLayer(m, layer))
      : withLayer(object.material, layer);
    separated++;
    highestLayer = Math.max(highestLayer, layer);
  }
  console.log(`[room] ${pieces.length} flat pieces checked, ${separated} overlap a lower one and were given a depth offset (highest layer ${highestLayer})`);
}

export const ROOMS = {
  // The full hand-built city, assembled and snapped together in Blender
  // (see collision.js's buildCollidersByRule for how CITY_COLLISION_RULES
  // above turns its repeated kit pieces into colliders without listing
  // every individual mesh name). Its own local origin sits at the
  // intersection piece's Blender-space (0,0,0), confirmed by reading the
  // exported file directly - recenterXZ:false places that exact point at
  // (offsetX, offsetZ) instead of bounding-box-centering the whole city
  // (which, measured directly from the export, is currently ~414m across
  // - bounding-box centering would place city geometry on top of spawn).
  // offsetZ (250) puts the city's nearest edge (currently ~207m from its
  // own center in every direction) about 28m out from the edge of
  // spawn's own 15m clearing - close enough to be visible from spawn,
  // far enough not to overlap it. Both numbers will need revisiting if
  // the city's overall size or shape changes substantially.
  city: {
    url: "/game_test/rooms_scenes_models/glb/My_City.glb",
    scale: 1,
    floorMeshName: null,
    recenterXZ: false,
    offsetX: 0,
    offsetZ: 250,
    collisionRules: CITY_COLLISION_RULES,
    groundPrefixes: CITY_GROUND_PREFIXES,
    // Ground under everything else (see base_surface.js): pushed away from the camera, never given a depth offset toward it.
    baseSurfacePrefixes: ['House_floor'],
    // Water surfaces the character swims in (see water_zones.js).
    waterPrefixes: ['pool__water'],
    // Ladders the character climbs (see ladder_zones.js).
    ladderPrefixes: ['pool__ladder'],
    // Ground pieces named like these have too many triangles to ray-cast on
    // every height query; they are indexed as a grid of surface heights.
    groundSurfaceGridPrefixes: ['Home_House'],
    seatPrefix: 'Bench',
    // Furniture a character can sit on (see furniture_seats.js): chairs with a backrest, the seat
    // cushions of a sofa (whose front faces away from the nearest back cushion) and the long sides of
    // a bed.
    furnitureSeats: [
      { prefix: 'dining__chair', kind: 'chair' },
      { prefix: 'computer_setup__chair', kind: 'chair' },
      { prefix: 'office_desk__chair', kind: 'chair' },
      { prefix: 'corner_sofa__seat_cushion', kind: 'cushion', backPrefix: 'corner_sofa__back_cushion' },
      { prefix: 'bed__mattress', kind: 'bed', frame: 'bed__bed', pick: /^bed__(bed|mattress|blanket|pillow_\d+)$/ },
      { prefix: 'single_bed__mattress', kind: 'bed', frame: 'single_bed__bed', pick: /^single_bed__(bed|mattress|blanket|pillow_\d+)$/ },
      { prefix: 'sofa_1__seat_cushion', kind: 'cushion', backPrefix: 'sofa_1__back_cushion' },
      { prefix: 'study__wooden_chair', kind: 'chair' },
      // The piano bench has no backrest; it faces the piano.
      { prefix: 'piano__seat', kind: 'bench', faceTo: 'piano__body' },
      // The gazebo's two benches, two seats on each, facing the table.
      { prefix: 'gazebo', kind: 'benches', perBench: 2 },
    ],
    // Top-level objects with this name prefix are drivable cars (see vehicle.js).
    vehiclePrefix: 'Drivable_',
    // Two-wheelers: each is the pieces <prefix>__body, <prefix>__tire_front and <prefix>__tire_rear, gathered into
    // one bike when the room loads (see bike_vehicle.js, where the profiles say where the rider sits).
    bikes: [
      { profile: 'suzuki', prefix: 'suzuki_bike', name: 'Suzuki GSX 750' },
      { profile: 'bicycle', prefix: 'bike', name: 'Bicycle' },
    ],
    // Top-level objects with one of these name prefixes are doors (see
    // doors.js). doorOwnerPrefixes names the buildings doors belong to.
    doorPrefix: ['Door_', 'GarageDoor_'],
    doorOwnerPrefixes: ['Home_House'],
    // Doors (by name) that open toward the outside of their building instead
    // of toward the inside.
    doorReversed: [
      'Door_03',
      'Door_g05', 'Door_g06', 'Door_g09',
      'Door_f02', 'Door_f05', 'Door_f06', 'Door_f07',
    ],
    // Doors and drawers that are pieces of furniture (see collectApplianceDoors in doors.js): the
    // piece is exported closed; a door turns about a hinge on the given side by `angle` degrees, a
    // drawer slides out of the front by `slide` and a sliding door moves sideways by `slideSide`
    // (in the piece's own units, meters); a flap tips forward by `tilt` degrees about a hinge along
    // the bottom of its front.
    applianceDoors: [
      { prefix: 'freezer__door', item: 'freezer', hinge: 'right', hingeDepth: 0.67, angle: 70.15 },
      { prefix: 'samsung_fridge__left_door', item: 'fridge_door', hinge: 'left', hingeDepth: 0.55, angle: 92.06 },
      { prefix: 'samsung_fridge__right_door', item: 'fridge_door', hinge: 'right', hingeDepth: 0.55, angle: 91.98 },
      { prefix: 'samsung_fridge__freezer_drawer', item: 'freezer_drawer', slide: 0.469 },
      { prefix: 'bathroom_sink__door', item: 'cabinet_door', hinge: 'left', hingeDepth: 0.23, angle: 100 },
      { prefix: 'bathroom_sink__drawer', item: 'drawer', slide: 0.4 },
      { prefix: 'dresser__drawer', item: 'drawer', slide: 0.3 },
      { prefix: 'tall_wardrobe__door_1', item: 'wardrobe_door', hinge: 'left', hingeDepth: 0.2, angle: 90 },
      { prefix: 'tall_wardrobe__door_2', item: 'wardrobe_door', hinge: 'left', hingeDepth: 0.2, angle: 90 },
      { prefix: 'tall_wardrobe__door_3', item: 'wardrobe_door', hinge: 'right', hingeDepth: 0.2, angle: 90 },
      { prefix: 'tall_wardrobe__door_4', item: 'wardrobe_door', hinge: 'left', hingeDepth: 0.2, angle: 90 },
      { prefix: 'tall_wardrobe__door_5', item: 'wardrobe_door', hinge: 'right', hingeDepth: 0.2, angle: 90 },
      { prefix: 'tall_wardrobe__drawer', item: 'drawer', slide: 0.25 },
      { prefix: 'shower_cabin__door', item: 'shower_door', slideSide: 0.5 },
      { prefix: 'baby_boy_closet__door_left', item: 'closet_door', hinge: 'left', hingeDepth: 0.2, angle: 90 },
      { prefix: 'baby_boy_closet__door_right', item: 'closet_door', hinge: 'right', hingeDepth: 0.2, angle: 90 },
      { prefix: 'baby_girl_closet__door_left', item: 'closet_door', hinge: 'left', hingeDepth: 0.2, angle: 90 },
      { prefix: 'baby_girl_closet__door_right', item: 'closet_door', hinge: 'right', hingeDepth: 0.2, angle: 90 },
      { prefix: 'shoe_cabinet__drawer', item: 'drawer', slide: 0.25 },
      { prefix: 'shoe_cabinet__flap', item: 'flap', tilt: 90, hingeDepth: 0.9 },
      { prefix: 'freezer__drawer', item: 'freezer_drawer', slide: 0.3 },
    ],
    // The character starts at the first top-level object with this name
    // prefix, facing the origin of the building named by spawnLookAtPrefix.
    spawnPrefix: 'Spawn_',
    spawnLookAtPrefix: 'Home_House',
  },
};

// The home on its own, without the city (scene.html?room=house): the same rules as in the city, the file of the
// home alone and a bank of fog around its fence (one entry of `fogBanks` per fenced place; see fog_bank.js). It
// keeps the city's offset, so everything in the home lies at the same horizontal position as in the city.
ROOMS.house = {
  ...ROOMS.city,
  url: HOUSE_URL,
  fogBanks: [{ prefix: 'fence__' }],
};

/**
 * Loads one room GLB, adds it to the scene, recenters it around its own
 * local origin, then shifts it to `offsetX`/`offsetZ` so it lands in its
 * assigned spot in the shared open world instead of stacking on top of
 * every other room. Recentering always happens before the offset is
 * applied, so `offsetX`/`offsetZ` consistently mean "meters from this
 * room's own center to its assigned spot" regardless of where the
 * source file's own origin happened to be.
 *
 * @param {THREE.Scene} scene
 * @param {{url: string, scale?: number, floorMeshName?: string|null, offsetX?: number, offsetZ?: number, collidableMeshes?: {name: string, padding?: number}[]}} roomConfig One entry from `ROOMS`.
 * @returns {Promise<{root: THREE.Object3D, colliders: {name: string, box: THREE.Box3}[], ground: object | null, seats: object[], vehicles: object[], doors: object[], spawns: object[]}>}
 */
export async function loadRoom(scene, roomConfig, { onProgress } = {}) {
  const {
    url,
    scale = 1,
    floorMeshName = 'Plane',
    offsetX = 0,
    offsetZ = 0,
    collidableMeshes = [],
    collisionRules = null,
    groundPrefixes = null,
    groundSurfaceGridPrefixes = [],
    seatPrefix = null,
    furnitureSeats = [],
    vehiclePrefix = null,
    bikes = [],
    doorPrefix = null,
    doorOwnerPrefixes = [],
    doorReversed = [],
    applianceDoors = [],
    spawnPrefix = null,
    spawnLookAtPrefix = null,
    recenterXZ = true,
    fogBanks = [],
    baseSurfacePrefixes = [],
    waterPrefixes = [],
    ladderPrefixes = [],
  } = roomConfig;

  const loader = new GLTFLoader();
  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath('/vendor/three/jsm/libs/draco/');
  loader.setDRACOLoader(dracoLoader);

  const gltf = await loader.loadAsync(url, (event) => {
    if (onProgress && event.total) onProgress(event.loaded / event.total);
  });

  // An empty whose name ends with "_ROOT" (for example Home_House_ROOT) only groups a building with
  // its doors and items, so they move together in Blender. Its children are lifted to the top level
  // with their world position kept, because doors, spawn points and collision rules look at the
  // top-level objects of the file; the empty itself is removed.
  const groupSuffix = '_ROOT';
  gltf.scene.updateMatrixWorld(true);
  for (const group of gltf.scene.children.filter((child) => child.name.endsWith(groupSuffix))) {
    for (const child of [...group.children]) gltf.scene.attach(child);
    gltf.scene.remove(group);
  }
  gltf.scene.scale.setScalar(scale);
  gltf.scene.updateMatrixWorld(true); // world-space box below must reflect the scale first

  // The character spawns near (0,0,0) by default (see character.js), but
  // any given GLB's own origin is whatever point its source file
  // happened to use, which is frequently NOT the room's center (could be
  // a corner, or arbitrary). Without this, the
  // character can spawn outside the room entirely, or embedded inside a
  // wall/furniture collider - which also looks like being permanently
  // stuck in place, since every direction's destination position is
  // still inside that same collider box. `floorMeshName` falls back to
  // the whole root object when null/not found, at the cost of precision
  // described in largeRoom's config comment above.
  const floorGroup = (floorMeshName && gltf.scene.getObjectByName(floorMeshName)) || gltf.scene;
  const floorBox = new THREE.Box3();
  if (floorGroup === gltf.scene && vehiclePrefix) {
    // Wherever a car happens to be parked must not move the whole room, so
    // cars are left out of its bounds.
    for (const child of gltf.scene.children) {
      if (!child.name.startsWith(vehiclePrefix)) floorBox.expandByObject(child);
    }
  } else {
    floorBox.setFromObject(floorGroup);
  }
  const center = floorBox.getCenter(new THREE.Vector3());
  // recenterXZ:false skips the X/Z half of this (Y still always snaps the
  // room's lowest point to the ground) - for a room whose own local
  // origin is already a deliberately-placed, stable anchor (the city's
  // intersection sits exactly at its source file's origin), bounding-box
  // recentering is actively wrong: it moves that anchor every time the
  // room's content changes size or shape, since the box's center shifts
  // with it. offsetX/offsetZ then mean "world position of this room's own
  // local origin" instead of "world position of its bounding-box center".
  if (recenterXZ) {
    gltf.scene.position.x -= center.x;
    gltf.scene.position.z -= center.z;
  }
  gltf.scene.position.y -= floorBox.min.y;
  // Applied after recentering, not before - see this function's doc
  // comment on what offsetX/offsetZ mean.
  gltf.scene.position.x += offsetX;
  gltf.scene.position.z += offsetZ;
  gltf.scene.updateMatrixWorld(true); // colliders below must reflect this final position, not the pre-recenter/pre-offset one

  scene.add(gltf.scene);
  createFogBanks(scene, gltf.scene, fogBanks);
  const baseSurfaceMeshes = markBaseSurfaces(gltf.scene, baseSurfacePrefixes);
  if (baseSurfaceMeshes > 0) console.log(`[room] ${baseSurfaceMeshes} base surface meshes pushed away from the camera by a depth offset`);
  if (groundPrefixes) separateCoplanarSurfaces(gltf.scene, groundPrefixes);

  // collisionRules (name-prefix matching against every mesh in the room)
  // takes over from collidableMeshes (explicit one-name-at-a-time list)
  // when a room provides it - built for rooms assembled from a handful of
  // repeated kit pieces, where hand-listing every individual instance
  // isn't practical. A room can still use collidableMeshes instead for a
  // small number of one-off named colliders.
  const colliders = collisionRules
    ? buildCollidersByRule(gltf.scene, collisionRules)
    : buildColliders(gltf.scene, collidableMeshes);
  const ground = groundPrefixes ? buildGroundIndex(gltf.scene, groundPrefixes, undefined, groundSurfaceGridPrefixes) : null;
  const seats = [
    ...(seatPrefix ? collectBenchSeats(gltf.scene, seatPrefix) : []),
    ...collectFurnitureSeats(gltf.scene, furnitureSeats),
  ];
  const doors = [
    ...(doorPrefix ? collectDoors(gltf.scene, doorPrefix, colliders, doorOwnerPrefixes, doorReversed) : []),
    ...collectApplianceDoors(gltf.scene, applianceDoors, colliders),
  ];
  const spawns = spawnPrefix ? collectSpawnPoints(gltf.scene, spawnPrefix, spawnLookAtPrefix) : [];
  const water = collectWaterZones(gltf.scene, waterPrefixes);
  const ladders = collectLadders(gltf.scene, ladderPrefixes, water);
  // Last: this moves each car out of the room's top-level objects into its
  // own rig, after the colliders and ground index above were built from them.
  const vehicles = [
    ...(vehiclePrefix ? createVehicles(scene, gltf.scene, vehiclePrefix, gltf.animations) : []),
    ...createBikes(scene, gltf.scene, bikes),
  ];
  return { root: gltf.scene, colliders, ground, seats, vehicles, doors, spawns, water, ladders };
}

/**
 * Loads every room config in `roomConfigs` (entries from `ROOMS`) in
 * parallel and merges their colliders into one flat array - movement and
 * camera-collision code don't need to know which room a given collider
 * belongs to, only that it exists somewhere in the shared open world.
 *
 * @param {THREE.Scene} scene
 * @param {object[]} roomConfigs
 * @returns {Promise<{roots: THREE.Object3D[], colliders: {name: string, box: THREE.Box3}[]}>}
 */
export async function loadRooms(scene, roomConfigs) {
  const results = await Promise.all(roomConfigs.map((cfg) => loadRoom(scene, cfg)));
  return {
    roots: results.map((r) => r.root),
    colliders: results.flatMap((r) => r.colliders),
  };
}
