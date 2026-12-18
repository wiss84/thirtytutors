// Deleting the objects that are already baked into the house, in the placement mode: Del with a house
// object selected (the dot picks it, see placement_baked.js) hides it, together with the rest of its set
// while G says so, and the placement JSON lists its name under "removed". The Blender place script then
// deletes the object from the house, together with its mesh and whatever else it leaves unused.
// Doors, the ceiling and the roof cannot be deleted.
//
// The hidden object is still in the loaded house file: its collider, seat and E door stay until the
// house is exported again. "Bring back" shows every hidden object again.
//
// The name is the object's name in the game: the duplicate suffix ".001" that Blender adds arrives as
// "001".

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

const LISTED = 4;                  // how many deleted names the readout shows

/**
 * @param {object} options
 * @param {HTMLElement} options.parent The section of the panel the delete controls are added to
 * @param {(text: string) => void} options.setStatus
 * @param {() => Map<string, THREE.Object3D>} options.getNamed The house objects by their name in the game
 * @param {() => void} options.onDelete Called by the "Delete selected" button
 * @param {() => void} options.onChange Called after the deleted objects changed (to save them)
 */
export function createBakedRemover({ parent, setStatus, getNamed, onDelete, onChange }) {
  const removed = new Set();       // the house objects that are hidden

  // --- Panel controls, added to the section of the house object mover
  const section = parent;
  const readout = element('div', 'margin:4px 0;color:#ff9966;white-space:pre-line', '');
  section.appendChild(readout);
  section.appendChild(button('Delete selected (Del)', () => onDelete()));
  section.appendChild(button('Bring back', () => {
    reset();
    onChange();
    setStatus('Every deleted house object is back.');
  }));

  function refresh() {
    if (!removed.size) {
      readout.textContent = 'No house object is deleted.';
      return;
    }
    const names = [...removed].map((node) => node.name).sort();
    const shown = names.slice(0, LISTED).join(', ');
    readout.textContent = `${names.length} deleted: ${shown}${names.length > LISTED ? ', ...' : ''}`;
  }

  function reset() {
    for (const node of removed) node.visible = true;
    removed.clear();
    refresh();
  }

  refresh();

  return {
    /** Hides the house objects `nodes` and marks them as deleted. */
    remove(nodes) {
      for (const node of nodes) {
        node.visible = false;
        removed.add(node);
      }
      refresh();
    },

    /** The names of the deleted house objects, for the placement JSON. */
    names() {
      return new Set([...removed].map((node) => node.name));
    },

    /** Hides the objects with the saved names; returns how many were found. */
    restore(list) {
      if (!Array.isArray(list)) return 0;
      const named = getNamed();
      let applied = 0;
      for (const name of list) {
        const node = named.get(name);
        if (!node) {
          console.warn(`[placement] no house object called ${name}`);
          continue;
        }
        node.visible = false;
        removed.add(node);
        applied += 1;
      }
      refresh();
      return applied;
    },

    /** Shows every deleted object again. */
    reset,
  };
}
