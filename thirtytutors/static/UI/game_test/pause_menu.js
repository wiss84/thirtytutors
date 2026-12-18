// The in-game menu and the mouse hint of the app's game page.
//
// createPauseMenu: a full-screen menu with Resume, Settings, Save game and Quit to home. The page opens it when the
//   mouse pointer is released (the browser releases it on ESC), and Resume asks the page to capture the
//   pointer again from the click.
// createMouseHint: a small line at the bottom of the screen that asks for a click, because the browser only lets
//   a page capture the mouse pointer from a click.

const { t } = window;

const STYLE = `
  #pauseMenu {
    position: fixed; inset: 0; z-index: 25; display: flex; align-items: center; justify-content: center;
    background: rgba(15, 19, 28, 0.72); color: #e8eaf0; font-family: system-ui, sans-serif;
  }
  #pauseMenu[hidden] { display: none; }
  #pauseMenu .pause-card { width: 300px; max-width: 90vw; text-align: center; }
  #pauseMenu h2 { margin: 0 0 22px; font-size: 22px; font-weight: 600; }
  #pauseMenu .pause-btn {
    display: block; width: 100%; margin-top: 10px; padding: 13px 18px; border-radius: 12px;
    border: 1px solid #343c50; background: #1b2130; color: #e8eaf0; font-size: 16px; cursor: pointer;
  }
  #pauseMenu .pause-btn:hover:not(:disabled), #pauseMenu .pause-btn:focus-visible { border-color: #5b8cff; }
  #pauseMenu .pause-btn:disabled { opacity: 0.45; cursor: not-allowed; }
  #pauseMenu .pause-btn.primary { background: #5b8cff; border-color: #5b8cff; color: #fff; }
  #pauseMenu .pause-note { min-height: 20px; margin-top: 14px; font-size: 13px; color: #a9b0bd; }
  #mouseHint {
    position: fixed; left: 50%; bottom: 28px; transform: translateX(-50%); z-index: 20;
    padding: 9px 18px; border-radius: 999px; background: rgba(15, 19, 28, 0.78); color: #e8eaf0;
    font: 14px system-ui, sans-serif; pointer-events: none;
  }
  #mouseHint[hidden] { display: none; }
`;

function addStyle() {
  if (document.getElementById('gameOverlayStyle')) return;
  const style = document.createElement('style');
  style.id = 'gameOverlayStyle';
  style.textContent = STYLE;
  document.head.appendChild(style);
}

/**
 * @param {{onResume: () => void, onSettings: () => void, onSave: () => Promise<boolean>, onQuit: () => void}} options
 * @returns {{show: () => void, hide: () => void, isOpen: () => boolean, setNote: (text: string) => void}}
 */
export function createPauseMenu({ onResume, onSettings, onSave, onQuit }) {
  addStyle();
  const root = document.createElement('div');
  root.id = 'pauseMenu';
  root.hidden = true;
  root.innerHTML = `
    <div class="pause-card">
      <h2></h2>
      <button class="pause-btn primary" type="button" data-action="resume"></button>
      <button class="pause-btn" type="button" data-action="settings"></button>
      <button class="pause-btn" type="button" data-action="save"></button>
      <button class="pause-btn" type="button" data-action="quit"></button>
      <div class="pause-note" aria-live="polite"></div>
    </div>`;
  root.querySelector('h2').textContent = t('pause.title');
  root.querySelector('[data-action="resume"]').textContent = t('pause.resume');
  root.querySelector('[data-action="settings"]').textContent = t('pause.settings');
  root.querySelector('[data-action="save"]').textContent = t('pause.save_game');
  root.querySelector('[data-action="quit"]').textContent = t('pause.quit_home');
  document.body.appendChild(root);

  const resumeBtn = root.querySelector('[data-action="resume"]');
  const saveBtn = root.querySelector('[data-action="save"]');
  const note = root.querySelector('.pause-note');
  resumeBtn.addEventListener('click', onResume);
  root.querySelector('[data-action="settings"]').addEventListener('click', onSettings);
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    note.textContent = t('pause.saving');
    const saved = await onSave();
    note.textContent = saved ? t('pause.saved') : t('pause.save_failed');
    saveBtn.disabled = false;
  });
  root.querySelector('[data-action="quit"]').addEventListener('click', onQuit);

  return {
    show() {
      note.textContent = '';
      root.hidden = false;
      resumeBtn.focus();
    },
    hide() {
      root.hidden = true;
    },
    isOpen: () => !root.hidden,
    setNote(text) {
      note.textContent = text;
    },
  };
}

/** @returns {{show: () => void, hide: () => void}} */
export function createMouseHint(text) {
  addStyle();
  const hint = document.createElement('div');
  hint.id = 'mouseHint';
  hint.hidden = true;
  hint.textContent = text;
  document.body.appendChild(hint);
  return {
    show() { hint.hidden = false; },
    hide() { hint.hidden = true; },
  };
}
