// Graphics presets and the helpers that choose and apply them.
//
// A preset sets the render resolution scale (relative to the screen's device pixel ratio, which is capped at
// MAX_PIXEL_RATIO), anti-aliasing (a renderer option, so it is read when the renderer is created) and the
// strength of the environment reflections. The stored setting is { preset, detected }: preset is 'auto', 'low',
// 'medium' or 'high'; with 'auto' the game measures its own frame rate on the first game (detectPreset) and
// stores the result in `detected`.

// The name of a preset for the player is the message graphics.<key> of the interface language.
export const PRESETS = {
  low: { renderScale: 0.6, antialias: false, environment: 0.1 },
  medium: { renderScale: 0.85, antialias: true, environment: 0.3 },
  high: { renderScale: 1, antialias: true, environment: 0.6 },
};

// The order in which the first-run measurement tries the presets.
const DETECTION_ORDER = ['high', 'medium', 'low'];
const TARGET_FPS = 50;
const MAX_PIXEL_RATIO = 2;
const MIN_PIXEL_RATIO = 0.5;

export function defaultGraphics() {
  return { preset: 'auto', detected: null };
}

/** Stored graphics settings checked against the known presets; anything else becomes the default. */
export function sanitizeGraphics(saved) {
  const graphics = defaultGraphics();
  if (!saved || typeof saved !== 'object') return graphics;
  if (saved.preset === 'auto' || Object.hasOwn(PRESETS, saved.preset)) graphics.preset = saved.preset;
  if (typeof saved.detected === 'string' && Object.hasOwn(PRESETS, saved.detected)) graphics.detected = saved.detected;
  return graphics;
}

/** The preset in force: the chosen one, or for 'auto' the detected one (the fallback until one is detected). */
export function effectivePreset(graphics, fallback = 'medium') {
  if (graphics.preset !== 'auto') return graphics.preset;
  return graphics.detected || fallback;
}

/** The renderer's pixel ratio for a preset. */
export function pixelRatioFor(presetKey, devicePixelRatio) {
  const ratio = Math.min(devicePixelRatio || 1, MAX_PIXEL_RATIO) * PRESETS[presetKey].renderScale;
  return Math.max(MIN_PIXEL_RATIO, Math.round(ratio * 100) / 100);
}

/** The player's saved graphics settings, or the defaults when none can be loaded. */
export async function loadGraphics() {
  try {
    const res = await fetch('/api/game-settings');
    if (res.ok) return sanitizeGraphics((await res.json()).graphics);
  } catch (e) { /* the defaults are used */ }
  return defaultGraphics();
}

/**
 * The average frame rate of the page over `sampleMs`, after `warmupMs` that are not counted; null when the page is
 * hidden (the browser slows hidden pages down, so nothing can be measured).
 */
export function measureFps({ warmupMs = 500, sampleMs = 1500 } = {}) {
  return new Promise((resolve) => {
    let start = null;
    let sampleStart = null;
    let frames = 0;
    const tick = (now) => {
      if (document.hidden) {
        resolve(null);
        return;
      }
      if (start === null) start = now;
      if (sampleStart === null) {
        if (now - start >= warmupMs) sampleStart = now;
      } else {
        frames += 1;
        if (now - sampleStart >= sampleMs) {
          resolve(frames / ((now - sampleStart) / 1000));
          return;
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/**
 * Tries the presets from High down and returns the first one whose measured frame rate reaches the target, or
 * 'low' when none does; null when the frame rate cannot be measured.
 * @param {{applyPreset: (key: string) => void, measure?: () => Promise<number | null>, target?: number}} options
 */
export async function detectPreset({ applyPreset, measure = measureFps, target = TARGET_FPS }) {
  for (const key of DETECTION_ORDER) {
    applyPreset(key);
    const fps = await measure();
    if (fps === null) return null;
    if (fps >= target) return key;
  }
  return 'low';
}
