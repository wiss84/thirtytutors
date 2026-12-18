// Corrections of misspelled labels, applied whenever labels are loaded (by the game and by the label tool of the
// placement mode). The label tool keeps its own copy of the labels in the browser, and a labels.json saved from
// an older copy would bring a fixed spelling back; running every loaded label through this makes that harmless.
//
// A fix replaces whole words only: the pattern of "Gaz" never changes a longer word that merely contains those
// letters. To correct another spelling, add a [wrong, right] pair.

const FIXES = [
  ['Paige', 'Beige'],
  ['Pijama', 'Pajama'],
  ['Wardrope', 'Wardrobe'],
  ['Gaz', 'Gas'],
  ['Hand Soup', 'Hand Soap'],
  ['Pens Cup', 'Pen Cup'],
  ['Air Condition', 'Air Conditioner'],
  ['Basket Ball', 'Basketball'],
  ['Dish Washer', 'Dishwasher'],
  ['Play Station', 'PlayStation'],
  ['Motorcycles', 'Motorcycle'],
].map(([wrong, right]) => [new RegExp(`\\b${wrong}\\b`, 'g'), right]);

/** One label with its spelling corrected and its first letter in capitals. */
export function fixLabelText(text) {
  let fixed = text;
  for (const [pattern, right] of FIXES) fixed = fixed.replace(pattern, right);
  return fixed.charAt(0).toUpperCase() + fixed.slice(1);
}

/** The labels (key -> text, or null for a label removed in the label tool) with every text corrected. */
export function fixLabels(labels) {
  const fixed = {};
  for (const [key, text] of Object.entries(labels)) {
    fixed[key] = typeof text === 'string' ? fixLabelText(text) : text;
  }
  return fixed;
}
