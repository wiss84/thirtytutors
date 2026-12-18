/**
 * Reusable language-name autocomplete for the native/target language text
 * inputs on /get-started, /avatar-select, and the Settings modal's
 * General tab (see thirtytutors/languages.py's own module docstring for
 * why this is a suggestion aid, not a hard allowlist - every input stays
 * plain free text underneath, on or off this list).
 *
 * Self-contained: attachLanguageAutocomplete(inputEl) wraps the given
 * input in its own positioning wrapper and builds the dropdown itself, so
 * a page only needs to call it - no HTML markup changes needed on the
 * consuming page. Loaded globally (see index.html) so every page that
 * needs it already has it, the same way theme.js/statsPane.js are.
 */

let languagesPromise = null;
let loadedLanguages = [];

function loadLanguages() {
  // Fetched once and shared across every input on the page, and across
  // every page for the rest of this session - the list is static for the
  // lifetime of the running app, no reason to refetch it per input or per
  // keystroke.
  if (!languagesPromise) {
    languagesPromise = fetch('/api/languages')
      .then((r) => r.json())
      .then((data) => {
        loadedLanguages = data.languages || [];
        return loadedLanguages;
      })
      .catch(() => []); // fails open - a missing suggestion list should never block typing a language name manually
  }
  return languagesPromise;
}

// The names in the list are English and are what the app stores and sends to the model. The interface shows them
// through the messages `language.<slug>` of the page's language (the English name when it has none), and a person may
// type either form.

function languageSlug(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function normalizeLanguageText(text) {
  return String(text).trim().replace(/\s+/g, ' ').toLowerCase();
}

// The name of a language as the interface shows it: `english` is a stored name (a list entry or free text).
function languageLabel(english) {
  if (!english) return '';
  const key = `language.${languageSlug(english)}`;
  return window.i18n.has(key) ? window.t(key) : english;
}

// The name to store for what is in a language input: the English list entry that the text names in English or in the
// interface language, else the text as typed.
function resolveLanguageName(text) {
  const typed = normalizeLanguageText(text);
  if (!typed) return '';
  const entry = loadedLanguages.find(
    (name) => normalizeLanguageText(name) === typed || normalizeLanguageText(languageLabel(name)) === typed,
  );
  return entry || String(text).trim();
}

window.languageLabel = languageLabel;
window.resolveLanguageName = resolveLanguageName;

function attachLanguageAutocomplete(inputEl) {
  if (!inputEl || inputEl.dataset.langAutocompleteAttached) return;
  inputEl.dataset.langAutocompleteAttached = 'true';
  inputEl.setAttribute('autocomplete', 'off'); // avoid the browser's own native suggestion dropdown fighting with this one

  const wrap = document.createElement('div');
  wrap.className = 'lang-autocomplete-wrap';
  inputEl.parentNode.insertBefore(wrap, inputEl);
  wrap.appendChild(inputEl);

  const dropdown = document.createElement('div');
  dropdown.className = 'lang-autocomplete-dropdown';
  wrap.appendChild(dropdown);

  let allLanguages = [];
  loadLanguages().then((list) => {
    const collator = new Intl.Collator(window.i18n.locale);
    allLanguages = list
      .map((english) => ({ english, label: languageLabel(english) }))
      .sort((a, b) => collator.compare(a.label, b.label));
  });

  let matches = [];
  let activeIndex = -1;

  function close() {
    dropdown.classList.remove('visible');
    dropdown.innerHTML = '';
    matches = [];
    activeIndex = -1;
  }

  // Puts a suggestion in the input (its name in the interface language). The page's own input handlers run first (e.g. get_started's Next-button
  // gating on nativeLanguageInput, which should fire the same way it would for a person typing); this
  // dropdown's own input handler would reopen the list for the text just chosen, so the list is closed last.
  function choose(label) {
    inputEl.value = label;
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    close();
  }

  function render() {
    dropdown.innerHTML = '';
    matches.forEach((lang, i) => {
      const item = document.createElement('div');
      item.className = 'lang-autocomplete-item' + (i === activeIndex ? ' active' : '');
      item.textContent = lang;
      // mousedown (not click) - fires before the input's own blur, so
      // picking a suggestion by clicking isn't raced/cancelled by the
      // blur handler below closing the dropdown first.
      item.addEventListener('mousedown', (e) => {
        e.preventDefault();
        choose(lang);
      });
      dropdown.appendChild(item);
    });
    dropdown.classList.toggle('visible', matches.length > 0);
  }

  function updateMatches() {
    const query = normalizeLanguageText(inputEl.value);
    if (!query) {
      matches = [];
      activeIndex = -1;
      render();
      return;
    }
    // "Starts with" matches first (most relevant to what's being typed),
    // then "contains" matches, each group alphabetical in the interface
    // language - capped so the list stays scannable rather than dumping
    // the whole ~95-entry list for a single-letter query. A name matches by
    // its interface-language form or its English form.
    const startsWith = [];
    const contains = [];
    for (const { english, label } of allLanguages) {
      const labelText = normalizeLanguageText(label);
      const englishText = normalizeLanguageText(english);
      if (labelText.startsWith(query) || englishText.startsWith(query)) startsWith.push(label);
      else if (labelText.includes(query) || englishText.includes(query)) contains.push(label);
    }
    matches = [...startsWith, ...contains].slice(0, 8);
    // Text that is already exactly one language needs no suggestion.
    if (matches.length === 1 && normalizeLanguageText(matches[0]) === query) matches = [];
    activeIndex = -1;
    render();
  }

  inputEl.addEventListener('input', updateMatches);
  inputEl.addEventListener('focus', updateMatches);
  inputEl.addEventListener('blur', () => close());

  inputEl.addEventListener('keydown', (e) => {
    if (!matches.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIndex = Math.min(activeIndex + 1, matches.length - 1);
      render();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex = Math.max(activeIndex - 1, 0);
      render();
    } else if (e.key === 'Enter') {
      if (activeIndex >= 0) {
        e.preventDefault();
        choose(matches[activeIndex]);
      }
    } else if (e.key === 'Escape') {
      close();
    }
  });
}

window.attachLanguageAutocomplete = attachLanguageAutocomplete;
