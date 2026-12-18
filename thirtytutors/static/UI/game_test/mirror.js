// Real mirrors: a piece whose name is listed in MIRRORS gets a reflecting plane in front of its glass. The
// plane shows the scene seen from the mirror's side (the room, the avatar), drawn into a texture by a second
// camera that is the main camera mirrored in the glass plane.
//
// A mirror piece must be a flat slab: its thinnest side is the glass. The plane is laid 1.5 mm in front of
// the face from which the camera or the avatar first has a clear line of sight to the glass (the other face
// is against the wall). Copies are found by their names: Blender's duplicate suffix ".001" (it arrives as
// "001") is ignored, so a copy of a listed piece is a mirror too. A piece that is hidden or deleted shows no
// reflection, and the plane follows the piece when it is moved.
//
// The reflection is drawn before the main frame, once per frame for every mirror that is in view. It only
// draws REFLECTION_DEPTH metres of the room in front of the glass, and only the objects that are on
// MIRROR_LAYER: the city objects within ROOM_RADIUS of a mirror (marked when the city is loaded), the avatar,
// the lights and the other objects directly in the scene (marked again every LAYER_REFRESH_MS). A mirror is
// active while the camera or the avatar is within MAX_DISTANCE of it; the textured glass of the piece shows
// otherwise. Mirrors do not appear inside each other's reflections.
//
// Debug in the browser console: `window.__mirrorsOff = true` hides every reflection; `window.__mirrorDebug
// = true` paints whatever the reflection does not draw in magenta; `window.__mirrorStatus()` prints one line
// per mirror once (distance, which side of the glass the camera is on, whether the reflection runs, how
// many reflections were drawn and how many were not, by reason, since the last call). The reasons are
// behind (the camera is behind the glass), tooClose, degenerate (the clip plane could not be set up) and
// outOfView (the glass is not on the screen). While a mirror is active its original glass is not drawn, so
// the glass cannot show through the reflecting plane.
import * as THREE from 'three';

// The names of the mirror pieces. An entry may also be { name, side: 1 } or { name, side: -1 } to say which
// face of the glass is the front (+1: the positive direction of the thinnest local axis) instead of letting
// the game find out.
export const MIRRORS = [
  'bathroom_closet__mirror',
];

const MAX_DISTANCE = 10;           // metres from the camera (or the avatar) to the centre of the glass
const REFLECTION_DEPTH = 3;        // metres of the room in front of the glass that the reflection draws
const FAR_FACTOR = 1.3;            // slack for things seen at an angle
const MIN_FAR = 6;
const PIXELS_PER_METRE = 900;      // size of the reflection texture per metre of glass
const MIN_PIXELS = 128;
const MAX_PIXELS = 1024;
const GAP = 0.0015;                // metres between the glass and the reflecting plane
const CLIP_BIAS = 0.003;           // keeps the clip plane just behind the glass
const MIN_GLASS_DISTANCE = 0.1;    // no reflection while the camera is closer to the glass than this
const TINT = 0.94;                 // the reflection is a little darker than what it shows
const FRONT_TEST_INTERVAL_MS = 300;
const FRONT_TEST_OFFSET = 0.012;   // metres in front of the glass the line of sight ends
const DUPLICATE_SUFFIX = /\.?\d{3}$/;
const DEBUG_COLOR = new THREE.Color(0xff00ff);
const MIRROR_LAYER = 7;            // the objects that the reflections draw are on this layer as well as on the default one
const ROOM_RADIUS = 4;             // metres around a mirror: the city objects within it are drawn in its reflection
const LAYER_REFRESH_MS = 1000;
const SLOW_REFLECTION_MS = 12;     // a mirror whose reflection takes longer than this is redrawn every second frame

const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];

const VERTEX_SHADER = `
  uniform mat4 textureMatrix;
  varying vec4 vUv;
  #include <common>
  #include <logdepthbuf_pars_vertex>
  void main() {
    vUv = textureMatrix * vec4( position, 1.0 );
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    #include <logdepthbuf_vertex>
  }
`;

const FRAGMENT_SHADER = `
  uniform float tint;
  uniform sampler2D tDiffuse;
  varying vec4 vUv;
  #include <logdepthbuf_pars_fragment>
  void main() {
    #include <logdepthbuf_fragment>
    vec4 base = texture2DProj( tDiffuse, vUv );
    gl_FragColor = vec4( base.rgb * tint, 1.0 );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const wanted = new Map(MIRRORS.map((entry) => (
  typeof entry === 'string' ? [entry, 0] : [entry.name, entry.side === 1 || entry.side === -1 ? entry.side : 0]
)));

const baseName = (object) => object.name.replace(DUPLICATE_SUFFIX, '');

function sameList(a, b) {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}

function isInside(object, ancestor) {
  for (let node = object; node; node = node.parent) if (node === ancestor) return true;
  return false;
}

function isShown(object) {
  for (let node = object; node; node = node.parent) if (!node.visible) return false;
  return true;
}

function makeVirtualCamera() {
  const camera = new THREE.PerspectiveCamera();
  camera.layers.set(MIRROR_LAYER);
  return camera;
}

// Scratch objects.
const reflectorWorldPosition = new THREE.Vector3();
const cameraWorldPosition = new THREE.Vector3();
const rotationMatrix = new THREE.Matrix4();
const normal = new THREE.Vector3();
const view = new THREE.Vector3();
const lookAtPosition = new THREE.Vector3();
const target = new THREE.Vector3();
const clipPlane = new THREE.Vector4();
const clipVector = new THREE.Vector4();
const q = new THREE.Vector4();
const reflectorPlane = new THREE.Plane();
const offset = new THREE.Vector3();
const projScreen = new THREE.Matrix4();
const frustum = new THREE.Frustum();
const previousClear = new THREE.Color();

// Takes the place of the glass's own material while a mirror is active: it draws nothing and writes no depth.
const HIDDEN_GLASS = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

/**
 * @param {object} options
 * @param {THREE.WebGLRenderer} options.renderer
 * @param {THREE.Scene} options.scene The scene the reflecting planes are added to and that is drawn into them
 * @param {() => THREE.Vector3} [options.getFocus] The world position of the avatar's head: a mirror is also active when the avatar is near it
 * @param {() => THREE.Object3D[]} [options.getExtraRoots] Objects that move every frame and belong in the reflections (the avatar)
 * @param {() => void} [options.beforeReflection] Called before a reflection is drawn (show the parts of the avatar that the first-person view hides)
 * @param {() => void} [options.afterReflection] Called after it (hide them again)
 */
export function createMirrors({ renderer, scene, getFocus = null, getExtraRoots = () => [], beforeReflection = () => {}, afterReflection = () => {} }) {
  let mirrors = [];
  let knownRoots = [];
  let lastLayerRefresh = 0;
  let lastCamera = null;
  const raycaster = new THREE.Raycaster();

  // Lays the plane 1.5 mm in front of the face of the glass that `mirror.sign` names.
  function place(mirror) {
    const { object, normalAxis, a, sizes, centre, sign } = mirror;
    object.updateWorldMatrix(true, false);
    const worldScale = new THREE.Vector3().setFromMatrixScale(object.matrixWorld);
    const gap = GAP / (worldScale.getComponent(normalAxis) || 1);
    const x = AXES[a].clone();
    const z = AXES[normalAxis].clone().multiplyScalar(sign);
    const y = new THREE.Vector3().crossVectors(z, x);
    const position = centre.clone().addScaledVector(z, sizes[normalAxis] / 2 + gap);
    mirror.local.makeBasis(x, y, z).setPosition(position);
  }

  function build(object, side) {
    const geometry = object.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const size = geometry.boundingBox.getSize(new THREE.Vector3());
    const centre = geometry.boundingBox.getCenter(new THREE.Vector3());
    const sizes = [size.x, size.y, size.z];
    const normalAxis = sizes.indexOf(Math.min(...sizes));
    const [a, b] = [0, 1, 2].filter((axis) => axis !== normalAxis);
    object.updateWorldMatrix(true, false);
    const worldScale = new THREE.Vector3().setFromMatrixScale(object.matrixWorld);
    const widthMetres = sizes[a] * worldScale.getComponent(a);
    const heightMetres = sizes[b] * worldScale.getComponent(b);
    const pixels = (metres) => THREE.MathUtils.clamp(Math.round(metres * PIXELS_PER_METRE), MIN_PIXELS, MAX_PIXELS);
    const renderTarget = new THREE.WebGLRenderTarget(pixels(widthMetres), pixels(heightMetres), {
      samples: 4,
      type: THREE.HalfFloatType,
    });
    const textureMatrix = new THREE.Matrix4();
    const material = new THREE.ShaderMaterial({
      name: 'MirrorMaterial',
      uniforms: {
        tint: { value: TINT },
        tDiffuse: { value: renderTarget.texture },
        textureMatrix: { value: textureMatrix },
      },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(sizes[a], sizes[b]), material);
    plane.matrixAutoUpdate = false;
    plane.matrixWorldAutoUpdate = false;
    plane.visible = false;
    scene.add(plane);

    const mirror = {
      object, plane, renderTarget, textureMatrix, material,
      virtualCamera: makeVirtualCamera(),
      local: new THREE.Matrix4(),
      centre, sizes, normalAxis, a,
      sign: side || null,          // +1 / -1: the local direction of the face that looks into the room; null: not known yet
      active: false,
      frame: 0,
      cost: 0,                     // recent CPU time of a reflection in ms
      lastFrontTest: 0,
      reflections: 0,
      skipped: { behind: 0, tooClose: 0, degenerate: 0, outOfView: 0 },   // reflections not drawn, by reason, since the last status
      reflectionMs: 0,
      glassMaterial: object.material,   // the glass's own material, put back when the mirror is not active
      glassHidden: false,
      lastStatus: performance.now(),
    };
    if (mirror.sign) place(mirror);

    console.log(
      `[mirror] ${object.name}: ${widthMetres.toFixed(2)} x ${heightMetres.toFixed(2)} m glass, ` +
      `${renderTarget.width} x ${renderTarget.height} px, ` +
      `${mirror.sign ? `front set to ${mirror.sign > 0 ? '+' : '-'}${'xyz'[normalAxis]}` : 'front found when the glass is seen'}`,
    );
    return mirror;
  }

  // The face of the glass that a viewpoint sees, when nothing stands between it and the glass, is the one that
  // looks into the room (the other face is against the wall).
  function findFront(mirror, viewpoints, roots) {
    const { object, centre, normalAxis } = mirror;
    object.updateWorldMatrix(true, false);
    const centreWorld = centre.clone().applyMatrix4(object.matrixWorld);
    const axis = AXES[normalAxis].clone().transformDirection(object.matrixWorld);
    for (const from of viewpoints) {
      if (!from) continue;
      const side = Math.sign(axis.dot(offset.subVectors(from, centreWorld))) || 1;
      const end = centreWorld.clone().addScaledVector(axis, side * FRONT_TEST_OFFSET);
      const toEnd = end.clone().sub(from);
      const distance = toEnd.length();
      if (distance > MAX_DISTANCE) continue;
      raycaster.set(from, toEnd.normalize());
      raycaster.far = Math.max(distance - 0.02, 0.01);
      const blocked = raycaster.intersectObjects(roots, true).some((hit) => !isInside(hit.object, object));
      if (blocked) continue;
      mirror.sign = side;
      place(mirror);
      console.log(`[mirror] ${object.name}: front is the ${side > 0 ? '+' : '-'}${'xyz'[normalAxis]} side (seen from ${distance.toFixed(1)} m)`);
      return;
    }
  }

  // Draws the room as seen in the glass into the plane's texture: the camera is mirrored in the plane of the
  // glass, and what is behind the glass is cut away with an oblique near plane.
  function reflect(mirror, camera) {
    const { plane, virtualCamera, renderTarget, textureMatrix } = mirror;

    reflectorWorldPosition.setFromMatrixPosition(plane.matrixWorld);
    cameraWorldPosition.setFromMatrixPosition(camera.matrixWorld);
    rotationMatrix.extractRotation(plane.matrixWorld);
    normal.set(0, 0, 1).applyMatrix4(rotationMatrix);
    view.subVectors(reflectorWorldPosition, cameraWorldPosition);
    const glassDistance = view.length();
    if (view.dot(normal) > 0) {
      mirror.skipped.behind += 1;
      return;
    }
    if (glassDistance < MIN_GLASS_DISTANCE) {
      mirror.skipped.tooClose += 1;
      return;
    }

    view.reflect(normal).negate();
    view.add(reflectorWorldPosition);
    rotationMatrix.extractRotation(camera.matrixWorld);
    lookAtPosition.set(0, 0, -1).applyMatrix4(rotationMatrix).add(cameraWorldPosition);
    target.subVectors(reflectorWorldPosition, lookAtPosition);
    target.reflect(normal).negate();
    target.add(reflectorWorldPosition);

    virtualCamera.position.copy(view);
    virtualCamera.up.set(0, 1, 0).applyMatrix4(rotationMatrix).reflect(normal);
    virtualCamera.lookAt(target);
    virtualCamera.updateMatrixWorld();

    // The main camera's projection with a nearer far plane: the reflection only draws the room in front of the glass.
    const near = camera.near;
    const far = Math.max((glassDistance + REFLECTION_DEPTH) * FAR_FACTOR, MIN_FAR);
    const projection = virtualCamera.projectionMatrix;
    projection.copy(camera.projectionMatrix);
    projection.elements[10] = -(far + near) / (far - near);
    projection.elements[14] = (-2 * far * near) / (far - near);

    // Maps a point of the plane to the matching point of the texture.
    textureMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    textureMatrix.multiply(projection);
    textureMatrix.multiply(virtualCamera.matrixWorldInverse);
    textureMatrix.multiply(plane.matrixWorld);

    // An oblique near plane (the glass) so that nothing behind the mirror is drawn into the reflection.
    reflectorPlane.setFromNormalAndCoplanarPoint(normal, reflectorWorldPosition);
    reflectorPlane.applyMatrix4(virtualCamera.matrixWorldInverse);
    clipPlane.set(reflectorPlane.normal.x, reflectorPlane.normal.y, reflectorPlane.normal.z, reflectorPlane.constant);
    q.x = (Math.sign(clipPlane.x) + projection.elements[8]) / projection.elements[0];
    q.y = (Math.sign(clipPlane.y) + projection.elements[9]) / projection.elements[5];
    q.z = -1.0;
    q.w = (1.0 + projection.elements[10]) / projection.elements[14];
    const scale = clipPlane.dot(q);
    if (!Number.isFinite(scale) || Math.abs(scale) < 1e-6) {
      mirror.skipped.degenerate += 1;
      return;
    }
    clipVector.copy(clipPlane).multiplyScalar(2.0 / scale);
    projection.elements[2] = clipVector.x;
    projection.elements[6] = clipVector.y;
    projection.elements[10] = clipVector.z + 1.0 - CLIP_BIAS;
    projection.elements[14] = clipVector.w;
    virtualCamera.projectionMatrixInverse.copy(projection).invert();

    for (const extra of getExtraRoots()) if (extra) extra.updateWorldMatrix(true, true);
    const started = performance.now();
    const previousTarget = renderer.getRenderTarget();
    const previousMatrixUpdate = scene.matrixWorldAutoUpdate;
    const previousXr = renderer.xr.enabled;
    const previousShadowUpdate = renderer.shadowMap.autoUpdate;
    const previousBackground = scene.background;
    const previousAlpha = renderer.getClearAlpha();
    renderer.getClearColor(previousClear);
    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    scene.matrixWorldAutoUpdate = false;
    if (window.__mirrorDebug) {
      scene.background = DEBUG_COLOR;
      renderer.setClearColor(DEBUG_COLOR, 1);
    }
    try {
      beforeReflection();
      renderer.setRenderTarget(renderTarget);
      renderer.state.buffers.depth.setMask(true);
      if (renderer.autoClear === false) renderer.clear();
      renderer.render(scene, virtualCamera);
    } finally {
      afterReflection();
      renderer.xr.enabled = previousXr;
      renderer.shadowMap.autoUpdate = previousShadowUpdate;
      scene.matrixWorldAutoUpdate = previousMatrixUpdate;
      renderer.setRenderTarget(previousTarget);
      if (window.__mirrorDebug) {
        scene.background = previousBackground;
        renderer.setClearColor(previousClear, previousAlpha);
      }
    }
    const elapsed = performance.now() - started;
    mirror.cost = mirror.cost * 0.8 + elapsed * 0.2;
    mirror.reflections += 1;
    mirror.reflectionMs += elapsed;
  }

  // The glass's own material is replaced by an invisible one while the reflecting plane is shown.
  function setGlassHidden(mirror, hidden) {
    if (mirror.glassHidden === hidden) return;
    mirror.glassHidden = hidden;
    mirror.object.material = hidden ? HIDDEN_GLASS : mirror.glassMaterial;
  }

  function dispose() {
    for (const mirror of mirrors) {
      setGlassHidden(mirror, false);
      scene.remove(mirror.plane);
      mirror.plane.geometry.dispose();
      mirror.material.dispose();
      mirror.renderTarget.dispose();
    }
    mirrors = [];
  }

  // Puts the city objects near the mirrors on the mirror layer: the reflections draw those and nothing else of the city.
  function markRooms(roots) {
    const started = performance.now();
    const centres = mirrors.map((mirror) => mirror.centre.clone().applyMatrix4(mirror.object.matrixWorld));
    const box = new THREE.Box3();
    let marked = 0;
    let total = 0;
    for (const root of roots) {
      for (const child of root.children) {
        total += 1;
        box.setFromObject(child);
        if (box.isEmpty() || !centres.some((centre) => box.distanceToPoint(centre) < ROOM_RADIUS)) continue;
        child.traverse((object) => object.layers.enable(MIRROR_LAYER));
        marked += 1;
      }
    }
    console.log(`[mirror] ${marked} of ${total} city objects are drawn in the reflections (${(performance.now() - started).toFixed(0)} ms)`);
  }

  // The lights, the sky, the avatar and whatever else sits directly in the scene (not the city) belong in the reflections too.
  function refreshSceneLayers() {
    const planes = new Set(mirrors.map((mirror) => mirror.plane));
    for (const child of scene.children) {
      if (knownRoots.includes(child) || planes.has(child)) continue;
      child.traverse((object) => object.layers.enable(MIRROR_LAYER));
    }
    for (const extra of getExtraRoots()) if (extra) extra.traverse((object) => object.layers.enable(MIRROR_LAYER));
  }

  // Draws every mirror's reflection once, into its own texture, before any mirror is in range. The first
  // reflection compiles the shaders that a render target needs (they differ from the ones that draw to the
  // screen) and allocates the multisampled texture, which would otherwise stall the frame in which the player
  // first comes near a mirror.
  function warmUp(camera) {
    const started = performance.now();
    const previousTarget = renderer.getRenderTarget();
    renderer.compile(scene, camera);
    for (const mirror of mirrors) {
      const { virtualCamera, renderTarget } = mirror;
      reflectorWorldPosition.copy(mirror.centre).applyMatrix4(mirror.object.matrixWorld);
      virtualCamera.projectionMatrix.copy(camera.projectionMatrix);
      virtualCamera.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
      virtualCamera.position.copy(reflectorWorldPosition);
      virtualCamera.lookAt(reflectorWorldPosition.x + 1, reflectorWorldPosition.y, reflectorWorldPosition.z);
      virtualCamera.updateMatrixWorld();
      renderer.setRenderTarget(renderTarget);
      renderer.compile(scene, virtualCamera);
      renderer.render(scene, virtualCamera);
    }
    renderer.setRenderTarget(previousTarget);
    console.log(`[mirror] ${mirrors.length} mirror(s) drawn once ahead of time (${(performance.now() - started).toFixed(0)} ms)`);
  }

  function rescan(roots, camera) {
    dispose();
    for (const root of roots) {
      root.traverse((object) => {
        if (object.isMesh && wanted.has(baseName(object))) mirrors.push(build(object, wanted.get(baseName(object))));
      });
    }
    if (mirrors.length) {
      markRooms(roots);
      refreshSceneLayers();
      warmUp(camera);
    }
  }

  const api = {
    /**
     * Call once per frame before the main scene is drawn. `roots` are the loaded city objects; the mirrors are
     * looked for again when that list changes.
     */
    update(camera, roots) {
      if (!sameList(roots, knownRoots)) {
        knownRoots = [...roots];
        rescan(knownRoots, camera);
      }
      if (!mirrors.length) return;
      lastCamera = camera;

      camera.updateMatrixWorld();
      projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(projScreen);
      const focus = getFocus ? getFocus() : null;
      const now = performance.now();
      if (now - lastLayerRefresh > LAYER_REFRESH_MS) {
        lastLayerRefresh = now;
        refreshSceneLayers();
      }
      const maxSq = MAX_DISTANCE * MAX_DISTANCE;

      for (const mirror of mirrors) {
        mirror.object.updateWorldMatrix(true, false);
        reflectorWorldPosition.copy(mirror.centre).applyMatrix4(mirror.object.matrixWorld);
        const cameraDistanceSq = reflectorWorldPosition.distanceToSquared(camera.position);
        const within = cameraDistanceSq < maxSq || (focus !== null && reflectorWorldPosition.distanceToSquared(focus) < maxSq);
        if (within && mirror.sign === null && now - mirror.lastFrontTest > FRONT_TEST_INTERVAL_MS) {
          mirror.lastFrontTest = now;
          findFront(mirror, [camera.position, focus], knownRoots);
          const frontMs = performance.now() - now;
          if (frontMs > 20) console.log(`[mirror] ${mirror.object.name}: the front test took ${frontMs.toFixed(0)} ms`);
        }
        mirror.active = !window.__mirrorsOff && within && mirror.sign !== null && isShown(mirror.object);
        mirror.plane.visible = false;
        if (mirror.active) mirror.plane.matrixWorld.multiplyMatrices(mirror.object.matrixWorld, mirror.local);
      }

      // All the planes are hidden while the reflections are drawn, so no mirror shows up in another one.
      for (const mirror of mirrors) {
        if (!mirror.active) continue;
        if (!mirror.plane.geometry.boundingSphere) mirror.plane.geometry.computeBoundingSphere();
        if (!frustum.intersectsObject(mirror.plane)) {
          mirror.skipped.outOfView += 1;
          continue;
        }
        mirror.frame += 1;
        if (mirror.cost > SLOW_REFLECTION_MS && mirror.frame % 2 === 0) continue;
        try {
          reflect(mirror, camera);
        } catch (error) {
          console.error('[mirror] the reflection could not be drawn; mirrors are switched off', error);
          window.__mirrorsOff = true;
          break;
        }
      }

      for (const mirror of mirrors) {
        const shown = mirror.active && !window.__mirrorsOff;
        mirror.plane.visible = shown;
        setGlassHidden(mirror, shown);
      }
    },

    /** One line per mirror about how it works right now, since the last call (also `window.__mirrorStatus()`). */
    status() {
      const now = performance.now();
      const bits = renderer.getContext().getParameter(renderer.getContext().DEPTH_BITS);
      const lines = mirrors.map((mirror) => {
        const seconds = (now - mirror.lastStatus) / 1000;
        const count = mirror.reflections;
        const average = count ? (mirror.reflectionMs / count).toFixed(1) : '-';
        const skipped = Object.entries(mirror.skipped).filter(([, number]) => number).map(([reason, number]) => `${reason} ${number}`).join(', ') || 'none';
        let where = 'not active (too far, hidden or front unknown)';
        if (mirror.active && lastCamera) {
          reflectorWorldPosition.copy(mirror.centre).applyMatrix4(mirror.object.matrixWorld);
          const away = reflectorWorldPosition.distanceTo(lastCamera.position).toFixed(1);
          normal.set(0, 0, 1).applyMatrix4(rotationMatrix.extractRotation(mirror.plane.matrixWorld));
          const side = view.subVectors(reflectorWorldPosition, lastCamera.position).dot(normal) > 0 ? 'BEHIND the glass' : 'in front of the glass';
          where = `${away} m from the camera, camera ${side}`;
        }
        mirror.reflections = 0;
        mirror.reflectionMs = 0;
        mirror.skipped = { behind: 0, tooClose: 0, degenerate: 0, outOfView: 0 };
        mirror.lastStatus = now;
        return `[mirror] ${mirror.object.name}: ${where}; front ${mirror.sign === null ? 'unknown' : `${mirror.sign > 0 ? '+' : '-'}${'xyz'[mirror.normalAxis]}`}; ` +
          `${count} reflections in ${seconds.toFixed(1)} s (${average} ms each); not drawn: ${skipped}; depth buffer ${bits} bits`;
      });
      console.log(lines.join('\n'));
    },

    dispose,
  };
  window.__mirrorStatus = () => api.status();
  return api;
}
