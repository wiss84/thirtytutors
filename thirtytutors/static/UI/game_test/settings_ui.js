// The game's settings screen, used by the app's settings page and by the in-game menu.
//
// mountSettings(container, { onClose, onSaved }) fills the container with the screen: the Controls and Graphics
// tabs, and Back / Save buttons. Changes stay in the screen until Save is pressed; Back with unsaved changes asks
// first. onSaved({ controls, graphics }) runs after the settings were stored, onClose() when Back is accepted.
//
// Controls: a row per action with a primary and an alternate key. Click a key, press the new key; ESC cancels,
// Backspace or Delete empties the slot. The mouse actions (the Mouse group) take a mouse button instead: click the
// slot, then click the button to use (the left, middle and right buttons and the side buttons). The rules (blocked
// keys, conflicts, swapping, essential actions) are those of controls.js. A refused key and a key that another
// action already uses are explained in red right under the key that was changed; for a clash, Swap and Cancel are
// shown there as well.
//
// Graphics: Auto (the game measures this computer on the next game and picks the quality), Low, Medium or High
// (presets of graphics.js).

import {
  ACTIONS, defaultBindings, keyLabel, resetAction, sanitizeBindings, setBinding,
} from './controls.js';
import { PRESETS, defaultGraphics, sanitizeGraphics } from './graphics.js';

const { t } = window;

// The group ids of controls.js, in the order they are listed.
const GROUPS = ['movement', 'interaction', 'mouse', 'camera', 'driving'];

const BACK_ARROW_SVG = '<svg class="mirror-rtl" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg>';

// How long the settings screen waits for the saved settings before it shows the defaults.
const FETCH_TIMEOUT_MS = 5000;

// The graphics choices: 'auto' and the presets of graphics.js. Their names and descriptions are the messages
// game_settings.graphics_<key> / graphics.<key> and game_settings.graphics_<key>_text.
const GRAPHICS_OPTIONS = ['auto', ...Object.keys(PRESETS)];

const STYLE = `
  .gs-root { max-width: 760px; margin: 0 auto; color: var(--text, #e8eaf0); font-family: var(--font-body, system-ui, sans-serif); }
  .gs-root h2 { margin: 0 0 14px; font-size: 1.5rem; font-family: var(--font-display, inherit); }
  .gs-header { display: flex; align-items: center; gap: 12px; margin: 0 0 14px; }
  .gs-root .gs-header h2 { margin: 0; }
  .gs-back-icon {
    flex: none; width: 38px; height: 38px; padding: 0; display: inline-flex; align-items: center; justify-content: center;
    border-radius: 999px; border: 1px solid var(--border, #343c50); background: var(--panel, #1b2130); color: inherit; cursor: pointer;
  }
  .gs-back-icon:hover, .gs-back-icon:focus-visible { border-color: var(--accent, #5b8cff); }
  .gs-back-icon svg { width: 20px; height: 20px; }
  [dir="rtl"] .gs-back-icon .mirror-rtl { transform: scaleX(-1); }
  .gs-tabs { display: flex; gap: 8px; margin-bottom: 16px; }
  .gs-tab {
    padding: 8px 18px; border-radius: 999px; border: 1px solid var(--border, #343c50);
    background: var(--panel, #1b2130); color: inherit; font-size: 0.9rem; cursor: pointer;
  }
  .gs-tab.active { border-color: var(--accent, #5b8cff); }
  .gs-table { width: 100%; border-collapse: collapse; }
  .gs-table th { text-align: start; font-size: 0.75rem; font-weight: 600;
    color: var(--text-muted, #a9b0bd); padding: 6px 8px; }
  html[data-script="latin"] .gs-table th, html[data-script="cyrillic"] .gs-table th, html[data-script="greek"] .gs-table th {
    text-transform: uppercase; letter-spacing: 0.06em; }
  .gs-table td { padding: 6px 8px; border-top: 1px solid var(--border, #343c50); vertical-align: top; }
  .gs-group td { padding-top: 18px; border-top: 0; font-weight: 700; color: var(--accent, #5b8cff); }
  .gs-key {
    min-width: 108px; padding: 7px 12px; border-radius: 8px; border: 1px solid var(--border, #343c50);
    background: var(--panel, #1b2130); color: inherit; font-size: 0.9rem; cursor: pointer; text-align: center;
  }
  .gs-key:hover, .gs-key:focus-visible { border-color: var(--accent, #5b8cff); }
  .gs-key.capturing { border-color: var(--accent, #5b8cff); background: var(--accent-soft, #26334f); }
  .gs-key.empty { color: var(--text-muted, #a9b0bd); font-style: italic; }
  .gs-key.required-empty { color: #ff8a8a; }
  .gs-key.has-notice { border-color: #ff6b6b; }
  .gs-note { margin-top: 5px; max-width: 210px; color: #ff6b6b; font-size: 0.78rem; line-height: 1.3; }
  .gs-note-actions { display: flex; gap: 6px; margin-top: 6px; }
  .gs-note-btn {
    padding: 4px 12px; border-radius: 8px; border: 1px solid #ff6b6b; background: transparent;
    color: #ff6b6b; font-size: 0.78rem; cursor: pointer;
  }
  .gs-note-btn:hover { background: #ff6b6b; color: #fff; }
  .gs-reset {
    padding: 6px 10px; border-radius: 8px; border: 1px solid var(--border, #343c50); background: transparent;
    color: var(--text-muted, #a9b0bd); font-size: 0.8rem; cursor: pointer;
  }
  .gs-reset:hover { color: inherit; border-color: var(--accent, #5b8cff); }
  .gs-option {
    display: block; width: 100%; margin-bottom: 10px; padding: 14px 16px; text-align: start; cursor: pointer;
    border-radius: 12px; border: 1px solid var(--border, #343c50); background: var(--panel, #1b2130); color: inherit;
  }
  .gs-option:hover, .gs-option:focus-visible { border-color: var(--accent, #5b8cff); }
  .gs-option.selected { border-color: var(--accent, #5b8cff); background: var(--accent-soft, #26334f); }
  .gs-option-title { font-weight: 600; font-size: 0.98rem; }
  .gs-option-text { margin-top: 4px; font-size: 0.82rem; color: var(--text-muted, #a9b0bd); line-height: 1.4; }
  .gs-detect { margin-top: 8px; }
  .gs-graphics-note { margin: 14px 0 0; font-size: 0.82rem; color: var(--text-muted, #a9b0bd); }
  .gs-message { min-height: 22px; margin: 14px 0 0; font-size: 0.88rem; color: #ff6b6b; }
  .gs-footer { display: flex; align-items: center; gap: 10px; margin-top: 22px; }
  .gs-footer .gs-spacer { flex: 1; }
  .gs-btn {
    padding: 10px 22px; border-radius: 10px; border: 1px solid var(--border, #343c50);
    background: var(--panel, #1b2130); color: inherit; font-size: 0.95rem; cursor: pointer;
  }
  .gs-btn.primary { background: var(--accent, #5b8cff); border-color: var(--accent, #5b8cff); color: #fff; }
  .gs-btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .gs-saved { color: #7fd69a; font-size: 0.88rem; }
`;

function addStyle() {
  if (document.getElementById('settingsUiStyle')) return;
  const style = document.createElement('style');
  style.id = 'settingsUiStyle';
  style.textContent = STYLE;
  document.head.appendChild(style);
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function fetchSaved() {
  try {
    const res = await fetch('/api/game-settings', { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (res.ok) {
      const settings = await res.json();
      return { bindings: sanitizeBindings(settings.controls), graphics: sanitizeGraphics(settings.graphics), failed: false };
    }
  } catch (e) { /* the defaults are shown */ }
  return { bindings: defaultBindings(), graphics: defaultGraphics(), failed: true };
}

function actionLabel(id) {
  return t(`controls.action.${id}`);
}

/**
 * @param {HTMLElement} container
 * @param {{onClose?: () => void, onSaved?: (settings: {controls: object, graphics: object}) => void}} [options]
 */
export async function mountSettings(container, { onClose = () => {}, onSaved = () => {} } = {}) {
  addStyle();
  // Shown until the saved settings arrive, so that waiting for a slow server is never an empty screen with no way out.
  let leftWhileLoading = false;
  const waiting = element('div', 'gs-root');
  const waitingBack = element('button', 'gs-btn', t('common.back'));
  waitingBack.type = 'button';
  waitingBack.addEventListener('click', () => {
    leftWhileLoading = true;
    onClose();
  });
  waiting.append(element('h2', '', t('game_settings.title')), element('p', '', t('game_settings.loading')), waitingBack);
  container.replaceChildren(waiting);
  const loaded = await fetchSaved();
  if (leftWhileLoading) return;
  let saved = { bindings: loaded.bindings, graphics: loaded.graphics };
  let bindings = JSON.parse(JSON.stringify(saved.bindings));
  let graphics = JSON.parse(JSON.stringify(saved.graphics));
  let activeTab = 'controls';
  let capturing = null; // { actionId, slot, stop }
  // What is shown under one key: { actionId, slot, text, code? }; with a code it is a clash that waits for Swap or Cancel.
  let notice = null;

  const root = element('div', 'gs-root');
  const topBackBtn = element('button', 'gs-back-icon');
  topBackBtn.type = 'button';
  topBackBtn.title = t('common.back');
  topBackBtn.setAttribute('aria-label', t('common.back'));
  topBackBtn.innerHTML = BACK_ARROW_SVG;
  const header = element('div', 'gs-header');
  header.append(topBackBtn, element('h2', '', t('game_settings.title')));
  root.appendChild(header);
  if (loaded.failed) {
    root.appendChild(element('p', 'gs-message', t('game_settings.load_failed')));
  }
  const tabs = element('div', 'gs-tabs');
  const controlsTab = element('button', 'gs-tab active', t('game_settings.tab_controls'));
  controlsTab.type = 'button';
  const graphicsTab = element('button', 'gs-tab', t('game_settings.tab_graphics'));
  graphicsTab.type = 'button';
  tabs.append(controlsTab, graphicsTab);
  root.appendChild(tabs);

  const tabHost = element('div');
  const message = element('p', 'gs-message');
  const footer = element('div', 'gs-footer');
  const backBtn = element('button', 'gs-btn', t('common.back'));
  backBtn.type = 'button';
  const resetAllBtn = element('button', 'gs-btn', t('game_settings.reset_all'));
  resetAllBtn.type = 'button';
  const savedNote = element('span', 'gs-saved');
  const saveBtn = element('button', 'gs-btn primary', t('common.save'));
  saveBtn.type = 'button';
  footer.append(backBtn, resetAllBtn, element('span', 'gs-spacer'), savedNote, saveBtn);
  root.append(tabHost, message, footer);
  container.replaceChildren(root);

  const isDirty = () => JSON.stringify(bindings) !== JSON.stringify(saved.bindings)
    || JSON.stringify(graphics) !== JSON.stringify(saved.graphics);

  function stopCapture() {
    if (capturing) capturing.stop();
    capturing = null;
  }

  function refresh() {
    saveBtn.disabled = !isDirty();
    if (isDirty()) savedNote.textContent = '';
    controlsTab.classList.remove('active');
    graphicsTab.classList.remove('active');
    (activeTab === 'controls' ? controlsTab : graphicsTab).classList.add('active');
    resetAllBtn.hidden = activeTab !== 'controls';
    if (activeTab === 'controls') renderTable();
    else renderGraphics();
  }

  function showTab(tab) {
    stopCapture();
    notice = null;
    message.textContent = '';
    activeTab = tab;
    refresh();
  }

  controlsTab.addEventListener('click', () => showTab('controls'));
  graphicsTab.addEventListener('click', () => showTab('graphics'));

  function renderNote(cell, action, slot) {
    const text = element('div', 'gs-note', notice.text);
    cell.appendChild(text);
    if (notice.code === undefined) return;
    const actions = element('div', 'gs-note-actions');
    const swapBtn = element('button', 'gs-note-btn', t('game_settings.swap'));
    swapBtn.type = 'button';
    swapBtn.addEventListener('click', () => apply(action.id, slot, notice.code, true));
    const cancelBtn = element('button', 'gs-note-btn', t('common.cancel'));
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', () => {
      notice = null;
      refresh();
    });
    actions.append(swapBtn, cancelBtn);
    cell.appendChild(actions);
  }

  function renderTable() {
    const table = element('table', 'gs-table');
    const head = element('tr');
    [t('game_settings.col_action'), t('game_settings.col_key'), t('game_settings.col_alternate'), ''].forEach((text) => head.appendChild(element('th', '', text)));
    table.appendChild(head);
    for (const group of GROUPS) {
      const groupRow = element('tr', 'gs-group');
      const groupCell = element('td', '', t(`controls.group.${group}`));
      groupCell.colSpan = 4;
      groupRow.appendChild(groupCell);
      table.appendChild(groupRow);
      for (const action of ACTIONS.filter((item) => item.group === group)) {
        const row = element('tr');
        row.appendChild(element('td', '', actionLabel(action.id)));
        for (const slot of [0, 1]) {
          const cell = element('td');
          const code = bindings[action.id][slot];
          const button = element('button', 'gs-key', code ? keyLabel(code) : t('game_settings.not_set'));
          button.type = 'button';
          if (!code) button.classList.add(slot === 0 && action.required ? 'required-empty' : 'empty');
          if (capturing && capturing.actionId === action.id && capturing.slot === slot) {
            button.classList.add('capturing');
            button.textContent = action.type === 'mouse' ? t('game_settings.capture_mouse') : t('game_settings.capture_key');
          }
          const hasNotice = notice && notice.actionId === action.id && notice.slot === slot;
          if (hasNotice) button.classList.add('has-notice');
          button.addEventListener('click', () => startCapture(action.id, slot));
          cell.appendChild(button);
          if (hasNotice) renderNote(cell, action, slot);
          row.appendChild(cell);
        }
        const resetCell = element('td');
        const resetBtn = element('button', 'gs-reset', t('game_settings.reset'));
        resetBtn.type = 'button';
        resetBtn.addEventListener('click', () => {
          stopCapture();
          notice = null;
          bindings = resetAction(bindings, action.id);
          refresh();
        });
        resetCell.appendChild(resetBtn);
        row.appendChild(resetCell);
        table.appendChild(row);
      }
    }
    tabHost.replaceChildren(table);
  }

  function autoText() {
    if (graphics.detected) return t('game_settings.graphics_auto_detected', { preset: t(`graphics.${graphics.detected}`) });
    return t('game_settings.graphics_auto_pending');
  }

  function renderGraphics() {
    const panel = element('div');
    for (const key of GRAPHICS_OPTIONS) {
      const button = element('button', 'gs-option');
      button.type = 'button';
      if (graphics.preset === key) button.classList.add('selected');
      button.appendChild(element('div', 'gs-option-title', key === 'auto' ? t('game_settings.graphics_auto') : t(`graphics.${key}`)));
      button.appendChild(element('div', 'gs-option-text', key === 'auto' ? autoText() : t(`game_settings.graphics_${key}_text`)));
      button.addEventListener('click', () => {
        graphics.preset = key;
        refresh();
      });
      panel.appendChild(button);
    }
    if (graphics.preset === 'auto' && graphics.detected) {
      const detectBtn = element('button', 'gs-btn gs-detect', t('game_settings.graphics_detect_again'));
      detectBtn.type = 'button';
      detectBtn.addEventListener('click', () => {
        graphics.detected = null;
        refresh();
      });
      panel.appendChild(detectBtn);
    }
    panel.appendChild(element('p', 'gs-graphics-note', t('game_settings.graphics_note')));
    tabHost.replaceChildren(panel);
  }

  function startCapture(actionId, slot) {
    stopCapture();
    notice = null;
    message.textContent = '';
    const wantsMouse = ACTIONS.find((item) => item.id === actionId).type === 'mouse';
    const onKey = (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      stopCapture();
      if (event.code === 'Escape') {
        refresh();
        return;
      }
      const code = event.code === 'Backspace' || event.code === 'Delete' ? null : event.code;
      apply(actionId, slot, code, false);
    };
    const swallow = (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const onMouse = (event) => {
      if (event.button > 4) return;
      swallow(event);
      stopCapture();
      // The click or menu that follows this press must not reach what is under the pointer (Save, Back...).
      window.addEventListener('click', swallow, true);
      window.addEventListener('contextmenu', swallow, true);
      window.addEventListener('mouseup', () => setTimeout(() => {
        window.removeEventListener('click', swallow, true);
        window.removeEventListener('contextmenu', swallow, true);
      }, 0), { once: true, capture: true });
      apply(actionId, slot, `Mouse${event.button}`, false);
    };
    window.addEventListener('keydown', onKey, true);
    if (wantsMouse) {
      window.addEventListener('mousedown', onMouse, true);
      window.addEventListener('contextmenu', swallow, true);
    }
    capturing = {
      actionId,
      slot,
      stop: () => {
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('mousedown', onMouse, true);
        window.removeEventListener('contextmenu', swallow, true);
      },
    };
    refresh();
  }

  function apply(actionId, slot, code, swap) {
    const result = setBinding(bindings, actionId, slot, code, { swap });
    const note = (text, extra = {}) => ({ actionId, slot, text, ...extra });
    switch (result.status) {
      case 'ok':
        bindings = result.bindings;
        notice = null;
        break;
      case 'blocked':
        notice = note(ACTIONS.find((item) => item.id === actionId).type === 'mouse'
          ? t('game_settings.notice_blocked_mouse', { key: keyLabel(code) })
          : t('game_settings.notice_blocked_key', { key: keyLabel(code) }));
        break;
      case 'required':
        notice = note(result.other
          ? t('game_settings.notice_required_other', { action: actionLabel(result.other.id) })
          : t('game_settings.notice_required_self', { action: actionLabel(actionId) }));
        break;
      case 'chain':
        notice = note(t('game_settings.notice_chain', { action: actionLabel(result.other.id) }));
        break;
      case 'conflict':
        notice = note(t('game_settings.notice_conflict', { key: keyLabel(code), action: actionLabel(result.other.id) }), { code });
        break;
      default:
        break;
    }
    refresh();
  }

  resetAllBtn.addEventListener('click', () => {
    stopCapture();
    notice = null;
    message.textContent = '';
    bindings = defaultBindings();
    refresh();
  });

  saveBtn.addEventListener('click', async () => {
    stopCapture();
    notice = null;
    saveBtn.disabled = true;
    try {
      const res = await fetch('/api/game-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ controls: bindings, graphics }),
      });
      if (!res.ok) throw new Error('save failed');
      saved = { bindings: JSON.parse(JSON.stringify(bindings)), graphics: JSON.parse(JSON.stringify(graphics)) };
      message.textContent = '';
      refresh();
      savedNote.textContent = t('game_settings.saved');
      onSaved({ controls: bindings, graphics });
    } catch (e) {
      console.error(e);
      message.textContent = t('game_settings.save_failed');
      saveBtn.disabled = false;
    }
  });

  function goBack() {
    stopCapture();
    if (isDirty() && !confirm(t('game_settings.discard_changes'))) return;
    onClose();
  }
  backBtn.addEventListener('click', goBack);
  topBackBtn.addEventListener('click', goBack);

  refresh();
}
