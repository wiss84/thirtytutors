// Colour change of the placement mode: recolours a placed piece live, and saves the colour with
// the piece so the Blender place script can apply it when the piece is baked into the house.
//
// Select a placed piece, then in the "Colour" section of the placement panel pick a material (a
// piece with several materials has a list; "All materials" colours them all), a mode and a colour
// with the colour box or by typing its hex code (Enter). The piece changes at once. Three modes:
//   Tint        multiplies the colour with the material's texture: the texture's detail stays, but
//               a dark texture cannot be made brighter and black stays black.
//   Paint       one flat colour and no texture (an untextured material is simply that colour).
//   Hue shift   rotates the hue of the texture so that its dominant hue becomes the chosen hue;
//               detail, brightness and saturation are kept. Grey, black and white textures have no
//               hue, so nothing changes there (use Tint or Paint).
// The colours are saved per piece in the placement JSON, under "colors": one entry per material
// ({ material: name or null for all, mode, color: "#rrggbb", shift: degrees for hue shift }).
// House objects picked with placement_baked.js are saved under "baked" with the same entries.
// ESC frees the mouse for the panel; click the game to capture it again.

import * as THREE from "three";

const ALL = '';                   // the value of "All materials" in the material list
const SAMPLE = 48;                // a texture is looked at on a grid of SAMPLE x SAMPLE pixels
const MIN_SATURATION = 0.1;       // pixels less saturated than this have no hue
const MIN_STRENGTH = 0.02;        // a texture whose hues cancel out has no dominant hue
const MODES = [['tint', 'Tint'], ['paint', 'Paint'], ['hue', 'Hue shift']];

// Hue shift in the fragment shader, in sRGB (like the image files) so that the result is the same
// as the recoloured texture the Blender script makes.
const HUE_GLSL = `
uniform float uHueShift;
vec3 hueToSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
vec3 hueToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 hueRgbToHsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  float e = 1.0e-10;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}
vec3 hueHsvToRgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}
vec3 hueShiftColor(vec3 linearColor) {
  vec3 hsv = hueRgbToHsv(clamp(hueToSrgb(linearColor), 0.0, 1.0));
  hsv.x = fract(hsv.x + uHueShift);
  return hueToLinear(hueHsvToRgb(hsv));
}
`;

/** [hue in degrees, saturation 0..1, value 0..1] of an sRGB colour given as 0..1 numbers. */
export function rgbToHsv(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d + 6) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  return [h * 60, max > 0 ? d / max : 0, max];
}

function hexToRgb(hex) {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16 & 255) / 255, (value >> 8 & 255) / 255, (value & 255) / 255];
}

/**
 * The hue (degrees) that most of the saturated pixels of a material have, or null when the
 * material is grey, black or white (or the texture cannot be read).
 */
export function dominantHue(material) {
  let x = 0;
  let y = 0;
  let count = 0;
  const add = (r, g, b) => {
    const [h, s, v] = rgbToHsv(r, g, b);
    count += 1;
    if (s < MIN_SATURATION) return;
    const weight = s * v;
    x += Math.cos(h * Math.PI / 180) * weight;
    y += Math.sin(h * Math.PI / 180) * weight;
  };
  const image = material.map && material.map.image;
  if (image && image.width > 0) {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = SAMPLE;
      canvas.height = SAMPLE;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0, SAMPLE, SAMPLE);
      const data = context.getImageData(0, 0, SAMPLE, SAMPLE).data;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] > 127) add(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255);
      }
    } catch (error) {
      return null;
    }
  } else if (material.color) {
    add(...hexToRgb(`#${material.color.getHexString()}`));
  }
  if (!count || Math.hypot(x, y) / count < MIN_STRENGTH) return null;
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

/** Degrees (-180..180) that turn the dominant hue of `material` into the hue of `hex`, or null when it has none. */
export function hueShiftFor(material, hex) {
  const dominant = dominantHue(material);
  if (dominant === null) return null;
  const [r, g, b] = hexToRgb(hex);
  const target = rgbToHsv(r, g, b)[0];
  const shift = ((target - dominant + 540) % 360) - 180;
  return Math.round(shift * 10) / 10;
}

function enableHueShift(material, shiftDegrees) {
  const uniform = { value: shiftDegrees / 360 };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHueShift = uniform;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${HUE_GLSL}`)
      .replace('#include <map_fragment>', '#include <map_fragment>\n  diffuseColor.rgb = hueShiftColor(diffuseColor.rgb);');
  };
  material.customProgramCacheKey = () => 'hueShift';
  material.needsUpdate = true;
}

function materialLabel(material) {
  return material.name || 'unnamed material';
}

function element(tag, css, text) {
  const node = document.createElement(tag);
  if (css) node.style.cssText = css;
  if (text !== undefined) node.textContent = text;
  return node;
}

const BUTTON_CSS = 'padding:3px 8px;margin:2px 4px 2px 0;font-size:12px;cursor:pointer;background:#3a4560;color:#ede9e3;border:1px solid #4c597a;border-radius:3px';

function button(label, onClick) {
  const node = element('button', BUTTON_CSS, label);
  node.addEventListener('click', () => {
    node.blur();
    onClick();
  });
  return node;
}

/**
 * @param {object} options
 * @param {HTMLElement} options.parent The panel the colour section is added to
 * @param {() => (THREE.Object3D | null)} options.getSelected The selected placed piece
 * @param {(text: string) => void} options.setStatus
 * @param {() => void} options.onChange Called after the colours of a piece changed (to save them)
 */
export function createColors({ parent, getSelected, setStatus, onChange }) {
  // A recoloured piece: its meshes' original materials, the copies it shows now and its colours.
  const states = new WeakMap();

  const meshesOf = (object) => {
    const meshes = [];
    object.traverse((child) => {
      if (child.isMesh && child.material) meshes.push(child);
    });
    return meshes;
  };

  function capture(object) {
    let state = states.get(object);
    if (!state) {
      state = { originals: new Map(), clones: new Set(), spec: [] };
      for (const mesh of meshesOf(object)) state.originals.set(mesh, mesh.material);
      states.set(object, state);
    }
    return state;
  }

  // The materials the piece was loaded with, one per name, in the order they appear.
  function originalMaterials(object) {
    const state = states.get(object);
    const list = [];
    const seen = new Set();
    const sources = state ? [...state.originals.values()] : meshesOf(object).map((mesh) => mesh.material);
    for (const entry of sources) {
      for (const material of Array.isArray(entry) ? entry : [entry]) {
        if (!seen.has(material.name)) {
          seen.add(material.name);
          list.push(material);
        }
      }
    }
    return list;
  }

  function restore(state) {
    for (const [mesh, original] of state.originals) mesh.material = original;
    for (const clone of state.clones) clone.dispose();
    state.clones.clear();
  }

  function recolored(original, entry) {
    if (!original.color) return original;
    const clone = original.clone();
    if (entry.mode === 'tint') {
      clone.color.copy(original.color).multiply(new THREE.Color(entry.color));
    } else if (entry.mode === 'paint') {
      clone.map = null;
      clone.color.set(entry.color);
    } else if (entry.mode === 'hue') {
      enableHueShift(clone, entry.shift || 0);
    }
    clone.needsUpdate = true;
    return clone;
  }

  function show(object, spec) {
    const state = capture(object);
    restore(state);
    state.spec = spec;
    if (!spec.length) return;
    const everything = spec.find((entry) => entry.material === null);
    const copies = new Map();
    const swap = (original) => {
      const entry = spec.find((e) => e.material === original.name) || everything;
      if (!entry) return original;
      if (!copies.has(original)) {
        const clone = recolored(original, entry);
        copies.set(original, clone);
        if (clone !== original) state.clones.add(clone);
      }
      return copies.get(original);
    };
    for (const [mesh, original] of state.originals) {
      mesh.material = Array.isArray(original) ? original.map(swap) : swap(original);
    }
  }

  // --- Panel section
  const section = element('div', 'margin-top:8px;padding-top:6px;border-top:1px solid #4c597a');
  parent.appendChild(section);
  section.appendChild(element('div', 'font-weight:600;margin-bottom:4px', 'Colour'));
  const info = element('div', 'color:#ffdd00;white-space:pre-line;margin-bottom:4px', '');
  section.appendChild(info);
  const controls = element('div', 'display:none');
  section.appendChild(controls);

  const materialSelect = element('select', 'width:100%;margin-bottom:4px;font-size:12px');
  const modeSelect = element('select', 'margin-right:6px;font-size:12px');
  for (const [value, label] of MODES) {
    const option = element('option', '', label);
    option.value = value;
    modeSelect.appendChild(option);
  }
  const picker = element('input', 'width:44px;height:24px;padding:0;margin-right:6px;vertical-align:middle;cursor:pointer');
  picker.type = 'color';
  picker.value = '#ffffff';
  const hex = element('input', 'width:70px;font-size:12px;font-family:monospace;vertical-align:middle');
  hex.type = 'text';
  hex.maxLength = 7;
  hex.value = '#ffffff';
  const row = element('div', 'margin-bottom:4px');
  row.append(modeSelect, picker, hex);
  controls.append(materialSelect, row, button('Reset material', () => resetMaterial()), button('Reset all', () => resetAll()));
  section.appendChild(element('div', 'margin-top:4px;color:#a9b0bd;line-height:1.5;white-space:pre-line', [
    'Tint: multiplies the texture (keeps detail; cannot brighten dark textures).',
    'Paint: one flat colour, no texture.',
    'Hue shift: turns the texture\'s main hue to the chosen one (keeps detail and brightness).',
    'Colours are saved with the piece and applied when it is baked in Blender.',
  ].join('\n')));

  function selectedPiece() {
    const object = getSelected();
    return object && object.userData.file !== '__cut' ? object : null;
  }

  const entryFor = (object, key) => {
    const spec = (states.get(object) || { spec: [] }).spec;
    if (key === ALL) return spec.find((entry) => entry.material === null) || spec[0] || null;
    return spec.find((entry) => entry.material === key) || null;
  };

  function refresh() {
    const object = selectedPiece();
    if (!object) {
      info.textContent = 'Select a placed piece or a house object (click it with the dot) to change its colour.';
      controls.style.display = 'none';
      return;
    }
    const materials = originalMaterials(object);
    if (!materials.length) {
      info.textContent = `${object.userData.piece || object.name}\nThis piece has no material to colour.`;
      controls.style.display = 'none';
      return;
    }
    const keep = materialSelect.value;
    materialSelect.textContent = '';
    const all = element('option', '', materials.length > 1 ? `All materials (${materials.length})` : materialLabel(materials[0]));
    all.value = ALL;
    materialSelect.appendChild(all);
    if (materials.length > 1) {
      for (const material of materials) {
        const option = element('option', '', materialLabel(material));
        option.value = material.name;
        materialSelect.appendChild(option);
      }
    }
    materialSelect.value = materials.some((m) => m.name === keep) ? keep : ALL;
    const entry = entryFor(object, materialSelect.value);
    if (entry) {
      modeSelect.value = entry.mode;
      picker.value = entry.color;
      hex.value = entry.color;
    }
    const spec = (states.get(object) || { spec: [] }).spec;
    info.textContent = `${object.userData.piece || object.name}\n${spec.length
      ? spec.map((e) => `${e.material === null ? 'all' : e.material || 'unnamed'}: ${e.mode} ${e.color}${e.mode === 'hue' ? ` (${e.shift} deg)` : ''}`).join('\n')
      : 'original colours'}`;
    controls.style.display = 'block';
  }

  // The entry for the chosen material (or for all of them) with the colour box's colour, and the spec it joins.
  function applyFromControls() {
    const object = selectedPiece();
    if (!object) return;
    const colour = hex.value.toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(colour)) {
      setStatus('A colour is # followed by six hex digits, for example #c0392b.');
      return;
    }
    const mode = modeSelect.value;
    const key = materialSelect.value;
    const materials = originalMaterials(object);
    let spec = [...(states.get(object) || { spec: [] }).spec];
    if (mode === 'hue') {
      const targets = key === ALL ? materials : materials.filter((m) => m.name === key);
      const skipped = [];
      if (key === ALL) spec = [];
      for (const material of targets) {
        const shift = hueShiftFor(material, colour);
        if (shift === null) {
          skipped.push(materialLabel(material));
          continue;
        }
        spec = spec.filter((entry) => entry.material !== material.name);
        spec.push({ material: material.name, mode: 'hue', color: colour, shift });
      }
      if (skipped.length) setStatus(`No hue to shift in: ${skipped.join(', ')} (grey, black or white). Use Tint or Paint there.`);
    } else if (key === ALL) {
      spec = [{ material: null, mode, color: colour }];
    } else {
      spec = spec.filter((entry) => entry.material !== key);
      spec.push({ material: key, mode, color: colour });
    }
    show(object, spec);
    onChange();
    refresh();
  }

  function resetMaterial() {
    const object = selectedPiece();
    if (!object) return;
    const key = materialSelect.value;
    show(object, key === ALL ? [] : (states.get(object) || { spec: [] }).spec.filter((entry) => entry.material !== key));
    onChange();
    refresh();
  }

  function resetAll() {
    const object = selectedPiece();
    if (!object) return;
    show(object, []);
    onChange();
    refresh();
  }

  picker.addEventListener('input', () => {
    hex.value = picker.value;
    applyFromControls();
  });
  hex.addEventListener('keydown', (e) => {
    if (e.code !== 'Enter' && e.code !== 'NumpadEnter') return;
    e.preventDefault();
    const value = hex.value.trim().toLowerCase();
    hex.value = value.startsWith('#') ? value : `#${value}`;
    if (/^#[0-9a-f]{6}$/.test(hex.value)) picker.value = hex.value;
    applyFromControls();
    hex.blur();
  });
  modeSelect.addEventListener('change', () => {
    modeSelect.blur();
    const object = selectedPiece();
    if (object && entryFor(object, materialSelect.value)) applyFromControls();
  });
  materialSelect.addEventListener('change', () => {
    materialSelect.blur();
    refresh();
  });

  return {
    refresh,

    /** The colours of a placed piece for the placement JSON, or undefined when it has its original colours. */
    specOf(object) {
      const state = states.get(object);
      return state && state.spec.length ? JSON.parse(JSON.stringify(state.spec)) : undefined;
    },

    /** Shows saved colours on a piece (when it is placed or restored). */
    apply(object, spec) {
      if (Array.isArray(spec) && spec.length) show(object, spec.map((entry) => ({ ...entry })));
    },

    /** Back to the original colours (a house object whose colours are now part of the baked house). */
    clear(object) {
      show(object, []);
    },

    /** A copy made with clone(): it still shows the materials of the source, so give it its own. */
    duplicate(source, copy) {
      const state = states.get(source);
      if (!state) return;
      const from = meshesOf(source);
      const to = meshesOf(copy);
      const originals = new Map();
      to.forEach((mesh, index) => {
        const original = state.originals.get(from[index]);
        if (original) {
          mesh.material = original;
          originals.set(mesh, original);
        }
      });
      states.set(copy, { originals, clones: new Set(), spec: [] });
      show(copy, state.spec.map((entry) => ({ ...entry })));
    },

    /** Frees the material copies of a piece that was removed. */
    dispose(object) {
      const state = states.get(object);
      if (!state) return;
      for (const clone of state.clones) clone.dispose();
      state.clones.clear();
    },
  };
}
