// ThirtyTutors - the language button of the top bar (index.html, present on every page): opens a list of the interface
// languages, each under its own native name, and switches to the one that is chosen. The choice is stored for this
// computer (/api/app-settings) and the page is reloaded, so that every text is drawn again in the new language.

(function () {
  const button = document.getElementById('languageBtn');
  const dropdown = document.getElementById('languageDropdown');
  if (!button || !dropdown) return;

  let loaded = false;

  function setOpen(open) {
    dropdown.classList.toggle('visible', open);
    button.setAttribute('aria-expanded', String(open));
  }

  async function choose(code) {
    if (code === window.i18n.lang) {
      setOpen(false);
      return;
    }
    try {
      const res = await fetch('/api/app-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ui_language: code }),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      window.location.reload();
    } catch (error) {
      console.error('The interface language could not be changed', error);
    }
  }

  function render(languages) {
    dropdown.replaceChildren();
    for (const language of languages) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'language-item';
      item.setAttribute('role', 'menuitemradio');
      const active = language.code === window.i18n.lang;
      item.setAttribute('aria-checked', String(active));
      item.classList.toggle('active', active);

      const nativeName = document.createElement('span');
      nativeName.className = 'language-native';
      nativeName.lang = language.code;
      nativeName.dir = language.dir;
      nativeName.textContent = language.native;
      const englishName = document.createElement('span');
      englishName.className = 'language-english';
      englishName.lang = 'en';
      englishName.dir = 'ltr';
      englishName.textContent = language.english;
      item.append(nativeName, englishName);

      item.addEventListener('click', () => choose(language.code));
      dropdown.appendChild(item);
    }
  }

  async function load() {
    try {
      const res = await fetch('/api/app-settings');
      if (!res.ok) throw new Error(`status ${res.status}`);
      render((await res.json()).languages);
      loaded = true;
    } catch (error) {
      console.error('The interface languages could not be loaded', error);
    }
  }

  button.addEventListener('click', async (event) => {
    event.stopPropagation();
    if (dropdown.classList.contains('visible')) {
      setOpen(false);
      return;
    }
    if (!loaded) await load();
    setOpen(loaded);
  });
  document.addEventListener('click', (event) => {
    if (!dropdown.contains(event.target)) setOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setOpen(false);
  });
})();
