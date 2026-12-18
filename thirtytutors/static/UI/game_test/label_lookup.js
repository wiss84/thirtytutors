// Label keys and the lookup of a label, shared by the game (tutor.js) and the label tool of the placement mode.
//
// The key of a piece is its name without the number Blender adds to a duplicate (".001", which arrives in the
// game as "001"), so every copy of a piece shares one label. A label can also belong to one copy only: it is
// saved under "@" plus the object's exact name ("@socks002") and wins over the shared label of its kind.

/**
 * The label key of a piece: its name without the number of a duplicate. Doors share a key by kind:
 * GarageDoor_..., Door_glass_..., Door_front and any other Door_... (a door is named one by one).
 */
export function labelKey(name) {
  if (/^GarageDoor_/.test(name)) return 'GarageDoor';
  if (/^Door_glass_/.test(name)) return 'Door_glass';
  if (/^Door_front/.test(name)) return 'Door_front';
  if (/^Door_/.test(name)) return 'Door';
  return name.replace(/\.?\d{3}$/, '');
}

/** The label key of one specific object, for a label that belongs to that copy only: "@" plus its exact name. */
export function copyLabelKey(name) {
  return `@${name}`;
}

/** The label of an object: its own label when it has one, else the shared label of its kind; undefined when it has none. */
export function lookupLabel(labels, name) {
  return labels[copyLabelKey(name)] || labels[labelKey(name)];
}
