// The game's bindings: every action a key or mouse button can trigger, its defaults, and the rules for what a
// player may bind. A keyboard binding is a KeyboardEvent.code ("KeyW"), the physical key, so it does not change with
// the keyboard layout. A mouse binding is "Mouse" and MouseEvent.button ("Mouse0" left, "Mouse1" middle, "Mouse2"
// right, "Mouse3" and "Mouse4" the side buttons). Each action has two slots: a primary and an alternate binding (null
// when empty).
//
// type 'hold': a flag in the game's `keys` object that is true while the key is down (flag names that flag).
// type 'press': one request per key press, handled by the game page (preventDefault: stop the browser's own
// reaction to that key, such as scrolling on Space).
// type 'mouse': a mouse button, read by the picker (picking.js). Only mouse buttons can be bound to these actions,
// and no mouse button to any other action.
// situations: when the action can be used. Two actions on the same key only conflict when they share a situation.
// group: the group the action is listed under in the settings; the texts of an action and of a group are the messages
// controls.action.<id> and controls.group.<group> of the interface language.

const ON_FOOT = 'foot';
const DRIVING = 'driving';
const SWIMMING = 'swim';
const ALWAYS = [ON_FOOT, DRIVING, SWIMMING];

export const ACTIONS = [
  { id: 'moveForward', group: 'movement', type: 'hold', flag: 'forward', situations: ALWAYS, defaults: ['KeyW', 'ArrowUp'], required: true },
  { id: 'moveBack', group: 'movement', type: 'hold', flag: 'back', situations: ALWAYS, defaults: ['KeyS', 'ArrowDown'], required: true },
  { id: 'moveLeft', group: 'movement', type: 'hold', flag: 'left', situations: ALWAYS, defaults: ['KeyA', 'ArrowLeft'], required: true },
  { id: 'moveRight', group: 'movement', type: 'hold', flag: 'right', situations: ALWAYS, defaults: ['KeyD', 'ArrowRight'], required: true },
  { id: 'run', group: 'movement', type: 'hold', flag: 'run', situations: [ON_FOOT, SWIMMING], defaults: ['ShiftLeft', 'ShiftRight'], required: false },
  { id: 'jump', group: 'movement', type: 'press', preventDefault: true, situations: [ON_FOOT], defaults: ['Space', null], required: true },
  { id: 'kneel', group: 'movement', type: 'press', situations: [ON_FOOT], defaults: ['KeyC', null], required: false },
  { id: 'unstuck', group: 'movement', type: 'press', situations: [ON_FOOT], defaults: ['KeyU', null], required: false },
  { id: 'interact', group: 'interaction', type: 'press', situations: ALWAYS, defaults: ['KeyE', null], required: true },
  { id: 'talkToTutor', group: 'interaction', type: 'hold', flag: 'talk', situations: ALWAYS, defaults: ['KeyT', null], required: false },
  { id: 'askAboutItem', group: 'interaction', type: 'press', situations: [ON_FOOT], defaults: ['KeyQ', null], required: false },
  { id: 'tutorTranscript', group: 'interaction', type: 'press', situations: ALWAYS, defaults: ['KeyL', null], required: false },
  { id: 'pointerToggle', group: 'mouse', type: 'mouse', situations: ALWAYS, defaults: ['Mouse1', null], required: true },
  { id: 'pick', group: 'mouse', type: 'mouse', situations: ALWAYS, defaults: ['Mouse0', null], required: true },
  { id: 'viewCycle', group: 'camera', type: 'press', situations: ALWAYS, defaults: ['KeyV', null], required: false },
  { id: 'zoomIn', group: 'camera', type: 'hold', flag: 'zoomIn', situations: ALWAYS, defaults: ['Equal', 'NumpadAdd'], required: false },
  { id: 'zoomOut', group: 'camera', type: 'hold', flag: 'zoomOut', situations: ALWAYS, defaults: ['Minus', 'NumpadSubtract'], required: false },
  { id: 'brake', group: 'driving', type: 'hold', flag: 'brake', situations: [DRIVING], defaults: ['Space', null], required: true },
  { id: 'headlights', group: 'driving', type: 'press', situations: [DRIVING], defaults: ['KeyH', null], required: false },
];

const ACTIONS_BY_ID = new Map(ACTIONS.map((action) => [action.id, action]));

// Keys a player cannot bind: the ones the browser or the operating system keep for themselves, the menu key, and
// every modifier except Shift (held together with another key, Ctrl and Alt trigger window shortcuts).
const BLOCKED_CODES = new Set([
  'Escape', 'Tab', 'ContextMenu', 'PrintScreen', 'Pause', 'ScrollLock', 'NumLock', 'CapsLock',
  'MetaLeft', 'MetaRight', 'OSLeft', 'OSRight', 'AltLeft', 'AltRight', 'ControlLeft', 'ControlRight',
  'Fn', 'FnLock', 'Power', 'Sleep', 'WakeUp',
]);
const BLOCKED_PREFIXES = ['Media', 'Audio', 'Launch', 'Browser', 'Volume'];

/** Whether a binding is a mouse button ("Mouse0" to "Mouse4"). */
export function isMouseButton(code) {
  return typeof code === 'string' && /^Mouse[0-4]$/.test(code);
}

/** Whether a key may be bound to an action (a keyboard key: mouse buttons are not). */
export function isBindableCode(code) {
  if (typeof code !== 'string' || code === '') return false;
  if (BLOCKED_CODES.has(code)) return false;
  if (/^F\d{1,2}$/.test(code)) return false;
  if (/^Mouse\d$/.test(code)) return false;
  return !BLOCKED_PREFIXES.some((prefix) => code.startsWith(prefix));
}

/** Whether `code` may be bound to `action`: a mouse button for the mouse actions, a keyboard key for all others. */
export function canBind(action, code) {
  return action.type === 'mouse' ? isMouseButton(code) : isBindableCode(code);
}

/** The default bindings: action id -> [primary, alternate]. */
export function defaultBindings() {
  const bindings = {};
  for (const action of ACTIONS) bindings[action.id] = [...action.defaults];
  return bindings;
}

function shareSituation(a, b) {
  return a.situations.some((situation) => b.situations.includes(situation));
}

/**
 * The other action that already uses `code` in a situation shared with `actionId`, or null. A key used by the
 * same action in its other slot is not reported here; the slot being replaced is the caller's to clear.
 */
export function findConflict(bindings, actionId, code) {
  const action = ACTIONS_BY_ID.get(actionId);
  for (const other of ACTIONS) {
    if (other.id === actionId || !shareSituation(action, other)) continue;
    if ((bindings[other.id] || []).includes(code)) return other;
  }
  return null;
}

function firstClash(bindings) {
  for (const action of ACTIONS) {
    const [primary, alternate] = bindings[action.id];
    if (primary && primary === alternate) return [action, action];
    for (const code of bindings[action.id]) {
      if (!code) continue;
      const other = findConflict(bindings, action.id, code);
      if (other) return [action, other];
    }
  }
  return null;
}

/**
 * Bindings read from stored settings, checked against the rules. A slot that holds an unknown shape or a key that
 * cannot be bound goes back to its default. When two actions then share a key in a situation, or one action has the
 * same key twice, the action that is not at its defaults goes back to its defaults (the defaults never clash).
 */
export function sanitizeBindings(saved) {
  const defaults = defaultBindings();
  const result = {};
  for (const action of ACTIONS) {
    const stored = saved && Array.isArray(saved[action.id]) ? saved[action.id] : [];
    result[action.id] = [0, 1].map((slot) => {
      const wanted = stored[slot];
      if (wanted === null && (slot === 1 || !action.required)) return null;
      return canBind(action, wanted) ? wanted : defaults[action.id][slot];
    });
  }
  const atDefaults = (action) => result[action.id].every((code, slot) => code === defaults[action.id][slot]);
  for (let clash = firstClash(result); clash; clash = firstClash(result)) {
    const [first, second] = clash;
    const target = first === second || atDefaults(second) ? first : second;
    result[target.id] = [...defaults[target.id]];
  }
  return result;
}

function cloneBindings(bindings) {
  const copy = {};
  for (const action of ACTIONS) copy[action.id] = [...(bindings[action.id] || [null, null])];
  return copy;
}

/**
 * Puts a key on one slot (0 primary, 1 alternate) of an action, or clears the slot when `code` is null. The given
 * bindings are not changed. Returns {status, bindings, other}:
 *   'ok'        the new bindings
 *   'blocked'   the key or button cannot be bound to this action
 *   'required'  the primary key of an essential action cannot be left empty
 *   'conflict'  `other` already uses the key in a shared situation; call again with swap: true to give `other`
 *               the key this slot had
 *   'chain'     the swap would put the old key into another clash, so nothing is changed
 */
export function setBinding(bindings, actionId, slot, code, { swap = false } = {}) {
  const action = ACTIONS_BY_ID.get(actionId);
  const next = cloneBindings(bindings);
  const current = next[actionId][slot];
  if (code === null) {
    if (slot === 0 && action.required) return { status: 'required' };
    next[actionId][slot] = null;
    return { status: 'ok', bindings: next };
  }
  if (!canBind(action, code)) return { status: 'blocked' };
  if (current === code) return { status: 'ok', bindings: next };

  const otherSlot = 1 - slot;
  if (next[actionId][otherSlot] === code) {
    if (otherSlot === 0 && action.required && current === null) return { status: 'required' };
    next[actionId][otherSlot] = current;
    next[actionId][slot] = code;
    return { status: 'ok', bindings: next };
  }

  const other = findConflict(next, actionId, code);
  if (other) {
    if (!swap) return { status: 'conflict', other };
    const otherIndex = next[other.id].indexOf(code);
    if (current === null && otherIndex === 0 && other.required) return { status: 'required', other };
    next[other.id][otherIndex] = current;
  }
  next[actionId][slot] = code;
  if (other && firstClash(next)) return { status: 'chain', other };
  return { status: 'ok', bindings: next };
}

/** The bindings with one action back at its defaults; an action that clashes with those defaults is reset too. */
export function resetAction(bindings, actionId) {
  const next = cloneBindings(bindings);
  next[actionId] = [...ACTIONS_BY_ID.get(actionId).defaults];
  return sanitizeBindings(next);
}

/** The player's saved bindings (checked with sanitizeBindings), or the defaults when none can be loaded. */
export async function loadBindings() {
  try {
    const res = await fetch('/api/game-settings');
    if (res.ok) return sanitizeBindings((await res.json()).controls);
  } catch (e) { /* the defaults are used */ }
  return defaultBindings();
}

const KEY_LABELS = {
  ArrowUp: '\u2191', ArrowDown: '\u2193', ArrowLeft: '\u2190', ArrowRight: '\u2192',
  Space: 'Space', ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift',
  Equal: '=', Minus: '-', Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'",
  BracketLeft: '[', BracketRight: ']', Backquote: '`', Backspace: 'Backspace', Enter: 'Enter',
  NumpadAdd: 'Numpad +', NumpadSubtract: 'Numpad -', NumpadMultiply: 'Numpad *', NumpadDivide: 'Numpad /',
  NumpadDecimal: 'Numpad .', NumpadEnter: 'Numpad Enter',
  Mouse0: 'Left mouse button', Mouse1: 'Middle mouse button', Mouse2: 'Right mouse button',
  Mouse3: 'Mouse button 4', Mouse4: 'Mouse button 5',
};

/** A key's or mouse button's name for the player ("KeyW" -> "W", "Mouse1" -> "Middle mouse button"). */
export function keyLabel(code) {
  if (!code) return '';
  if (KEY_LABELS[code]) return KEY_LABELS[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return `Numpad ${code.slice(6)}`;
  return code;
}

/**
 * The key map the game reads: which actions a key or mouse button belongs to, and the names for the on-screen help.
 * @param {Record<string, (string|null)[]>} [bindings] action id -> [primary, alternate]; the defaults when omitted
 */
export function createKeyMap(bindings = defaultBindings()) {
  const byCode = new Map();
  for (const action of ACTIONS) {
    for (const code of bindings[action.id] || []) {
      if (!code) continue;
      if (!byCode.has(code)) byCode.set(code, []);
      byCode.get(code).push(action);
    }
  }
  return {
    bindings,
    /** The actions bound to a key or mouse button ("Mouse0"...; empty when none). */
    actionsFor(code) {
      return byCode.get(code) || [];
    },
    /** The key name of one slot (0 primary, 1 alternate), or every key of the action joined by " / ". */
    label(actionId, slot) {
      const codes = bindings[actionId] || [];
      if (slot !== undefined) return keyLabel(codes[slot]);
      return codes.filter(Boolean).map(keyLabel).join(' / ');
    },
  };
}
