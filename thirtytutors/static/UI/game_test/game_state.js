// Saving and restoring the game of the app: where the character stands and what changed in the world (the doors,
// drawers and garage doors that are open, where the cars and bikes are parked).
//
// Only differences from the untouched world are saved, found by each object's name in the house. The state goes
// to the server (game_saves.py), which keeps it in the save slot of the game. It is saved when the game starts,
// every AUTOSAVE_MS while something changed, when the pause menu opens, when the player asks, on quitting, and
// when the page is hidden or closed.
//
// The character is saved where it last stood on the ground. A character that is driving is saved standing beside
// the vehicle, which is saved at the pose it has.

const AUTOSAVE_MS = 60000;
const SPOT_CHECK_MS = 250;
// Frames longer than this (a sleeping tab) do not count as play time.
const MAX_FRAME_MS = 250;
// A vehicle that moved less than this (meters, radians) still counts as parked where it was.
const MOVED_DISTANCE = 0.05;
const MOVED_TURN = 0.02;
// Changes of the character smaller than this (meters, radians) are not worth a save of their own.
const SIGNATURE_STEP = 0.1;
const INDICATOR_MIN_MS = 700;
const INDICATOR_ERROR_MS = 4000;
// How long quitting waits for the last save.
const FLUSH_TIMEOUT_MS = 3000;
// How long a save waits for the server before it counts as failed. A request that never gets an answer must not
// hold up the saves after it.
const SAVE_TIMEOUT_MS = 10000;

const round = (value, step) => Math.round(value / step) * step;
const rounded = (value) => Math.round(value * 1000) / 1000;
const turnBetween = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const isNumbers = (object, fields) => !!object && fields.every((field) => Number.isFinite(object[field]));

// The entries of `items` with a key that is unique: the object's name, and for a second object with the same name
// that name with "#2" (and so on), in the order the objects are listed.
function keyed(items) {
  const seen = new Map();
  return items.map((item) => {
    const count = (seen.get(item.name) || 0) + 1;
    seen.set(item.name, count);
    return { key: count === 1 ? item.name : `${item.name}#${count}`, item };
  });
}

// A short code for the set of names a save can refer to: it changes when a door or vehicle is added, removed or renamed.
function fingerprint(keys) {
  let hash = 0x811c9dc5;
  for (const char of [...keys].sort().join('\n')) {
    hash = Math.imul(hash ^ char.codePointAt(0), 0x01000193) >>> 0;
  }
  return `w${hash.toString(16)}`;
}

function hasMoved(from, to) {
  return Math.hypot(to.x - from.x, to.z - from.z) > MOVED_DISTANCE
    || turnBetween(to.yaw, from.yaw) > MOVED_TURN
    || to.headlights !== from.headlights;
}

function roundedSpot(spot) {
  return {
    x: rounded(spot.x),
    y: rounded(spot.y),
    z: rounded(spot.z),
    facing: rounded(Math.atan2(Math.sin(spot.facing), Math.cos(spot.facing))),
  };
}

// The small "Saving..." note at the top right of the screen.
function createIndicator() {
  const element = document.createElement('div');
  element.style.cssText = 'position:fixed;top:16px;right:16px;z-index:30;padding:6px 14px;border-radius:999px;'
    + 'background:rgba(15,19,28,0.78);color:#e8eaf0;font:13px system-ui,sans-serif;pointer-events:none';
  element.hidden = true;
  document.body.appendChild(element);
  let timer = null;
  let shownAt = 0;
  return {
    saving() {
      clearTimeout(timer);
      element.textContent = 'Saving...';
      element.hidden = false;
      shownAt = performance.now();
    },
    saved() {
      clearTimeout(timer);
      timer = setTimeout(() => { element.hidden = true; }, Math.max(0, INDICATOR_MIN_MS - (performance.now() - shownAt)));
    },
    failed() {
      clearTimeout(timer);
      element.textContent = 'The game could not be saved';
      element.hidden = false;
      timer = setTimeout(() => { element.hidden = true; }, INDICATOR_ERROR_MS);
    },
  };
}

/**
 * @param {object} options
 * @param {string} options.profileId
 * @param {string} options.slotId
 * @param {object} options.slot The slot as the server returned it when the game was opened
 * @param {() => object[]} options.getDoors The doors, drawers and garage doors (doors.js: name, isOpen, setOpen)
 * @param {() => object[]} options.getVehicles The cars and bikes (vehicle.js: name, savedPose, restorePose)
 * @param {() => (object | null)} options.getDrivenVehicle The vehicle the character drives, or null
 * @param {() => ({x: number, y: number, z: number, facing: number} | null)} options.standingSpot Where the character
 *   stands now, or null while it does not stand safely on the ground (swimming, climbing, jumping, sitting down)
 * @param {(vehicle: object) => {x: number, y: number, z: number, facing: number}} options.exitSpotFor Where the
 *   character stands when it gets out of the vehicle
 * @param {(vehicle: object, pose: {x: number, z: number, yaw: number}) => boolean} [options.isVehicleSpotFree] Whether a
 *   vehicle can stand at a saved pose (nothing tall stands there in the current house); a vehicle that cannot stays where
 *   the house has it
 * @param {{saving: () => void, saved: () => void, failed: () => void}} [options.indicator]
 */
export function createGameState({
  profileId, slotId, slot, getDoors, getVehicles, getDrivenVehicle, standingSpot, exitSpotFor,
  isVehicleSpotFree = () => true, indicator = createIndicator(),
}) {
  const url = `/api/profiles/${encodeURIComponent(profileId)}/game-saves/${encodeURIComponent(slotId)}/state`;
  const doors = () => keyed(getDoors());
  const vehicles = () => keyed(getVehicles());
  // The untouched world: the poses the vehicles have right after loading, and the code of the names it holds.
  const initialPoses = new Map(vehicles().map(({ key, item }) => [key, item.savedPose()]));
  const version = fingerprint([...doors().map(({ key }) => key), ...vehicles().map(({ key }) => `vehicle:${key}`)]);
  const movedItems = (slot.world && slot.world.moved_items) || {};

  let active = false;
  let lastSpot = null;
  let lastSignature = null;
  let playMs = 0;
  let spotTimer = 0;
  let autosaveTimer = 0;
  let queue = Promise.resolve(true);

  function characterNow() {
    const driven = getDrivenVehicle();
    if (driven) return roundedSpot(exitSpotFor(driven));
    const spot = standingSpot() || lastSpot;
    if (spot) return roundedSpot(spot);
    return isNumbers(slot.character, ['x', 'y', 'z', 'facing']) ? slot.character : null;
  }

  function snapshot() {
    const openings = {};
    for (const { key, item } of doors()) {
      if (item.isOpen()) openings[key] = true;
    }
    const parked = {};
    for (const { key, item } of vehicles()) {
      const pose = item.savedPose();
      const start = initialPoses.get(key);
      if (start && !hasMoved(start, pose)) continue;
      parked[key] = { x: rounded(pose.x), z: rounded(pose.z), yaw: rounded(pose.yaw), headlights: pose.headlights };
    }
    return {
      world_version: version,
      character: characterNow(),
      world: { openings, vehicles: parked, moved_items: movedItems },
    };
  }

  // What decides whether there is something new to save.
  function signature(state) {
    const c = state.character;
    const spot = c && [round(c.x, SIGNATURE_STEP), round(c.y, SIGNATURE_STEP), round(c.z, SIGNATURE_STEP), round(c.facing, SIGNATURE_STEP)];
    return JSON.stringify([state.world, spot]);
  }

  async function write({ onlyIfChanged = false, keepalive = false } = {}) {
    const state = snapshot();
    const stateSignature = signature(state);
    if (onlyIfChanged && stateSignature === lastSignature) return true;
    const playSeconds = Math.floor(playMs / 1000);
    indicator.saving();
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...state, play_seconds_delta: playSeconds }),
        keepalive,
        signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`the server answered ${response.status}`);
      playMs -= playSeconds * 1000;
      lastSignature = stateSignature;
      indicator.saved();
      return true;
    } catch (error) {
      console.error('[save] the game could not be saved:', error);
      indicator.failed();
      return false;
    }
  }

  // One save at a time, in the order they were asked for.
  function save(options) {
    if (!active) return Promise.resolve(true);
    queue = queue.then(() => write(options), () => write(options));
    return queue;
  }

  function leavePage() {
    if (active) write({ onlyIfChanged: true, keepalive: true });
  }

  return {
    /**
     * Puts the world back as the saved game left it: opens the doors and drawers that were open and parks the
     * vehicles where they were. Returns where the character stood ({x, y, z, facing}), or null for a new game.
     */
    restore() {
      if (slot.world_version && slot.world_version !== version) {
        console.warn(`[save] the world changed since this game was saved (${slot.world_version}, now ${version}); what is gone is skipped`);
      }
      const world = slot.world || {};
      let skipped = 0;
      const doorsByKey = new Map(doors().map(({ key, item }) => [key, item]));
      for (const [key, open] of Object.entries(world.openings || {})) {
        const door = doorsByKey.get(key);
        if (door) door.setOpen(open === true);
        else skipped += 1;
      }
      const vehiclesByKey = new Map(vehicles().map(({ key, item }) => [key, item]));
      for (const [key, pose] of Object.entries(world.vehicles || {})) {
        const vehicle = vehiclesByKey.get(key);
        if (!vehicle || !isNumbers(pose, ['x', 'z', 'yaw'])) {
          skipped += 1;
        } else if (isVehicleSpotFree(vehicle, pose)) {
          vehicle.restorePose(pose);
        } else {
          console.warn(`[save] ${key} was parked where something stands now; it stays where the house has it`);
        }
      }
      if (skipped > 0) console.warn(`[save] ${skipped} saved doors or vehicles are not in the world anymore and were skipped`);
      return isNumbers(slot.character, ['x', 'y', 'z', 'facing']) ? slot.character : null;
    },

    /** Starts saving, once the game is running: saves at once (the game is now the last one played). */
    start() {
      if (active) return Promise.resolve(true);
      active = true;
      lastSpot = standingSpot();
      if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', leavePage);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'hidden') leavePage();
        });
      }
      return save();
    },

    /** Call every frame with the milliseconds it took: counts play time, follows where the character stands, autosaves. */
    tick(frameMs) {
      if (!active) return;
      playMs += Math.min(frameMs, MAX_FRAME_MS);
      spotTimer += frameMs;
      if (spotTimer >= SPOT_CHECK_MS) {
        spotTimer = 0;
        const spot = standingSpot();
        if (spot) lastSpot = spot;
      }
      autosaveTimer += frameMs;
      if (autosaveTimer >= AUTOSAVE_MS) {
        autosaveTimer = 0;
        save({ onlyIfChanged: true });
      }
    },

    /** Saves now (`onlyIfChanged`: only when something changed since the last save); resolves to whether it worked. */
    save,

    /** Saves what changed before the page is left; resolves to false when that failed or took too long. */
    flush() {
      if (!active) return Promise.resolve(true);
      const timeout = new Promise((resolve) => setTimeout(() => resolve(false), FLUSH_TIMEOUT_MS));
      return Promise.race([save({ onlyIfChanged: true }), timeout]);
    },
  };
}
