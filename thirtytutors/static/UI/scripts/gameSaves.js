// ThirtyTutors - saved games (/game-world/saves?profile_id=<id>), reached from
// Continue on the game menu. One row per game of the profile, the most
// recently played first: "<language> - <tutor>", with the last played time
// and the play time. Each row has a delete button.

const profileId = new URLSearchParams(window.location.search).get('profile_id');

const subtitle = document.getElementById('gameMenuSubtitle');
const list = document.getElementById('gameSavesList');
const backBtns = [document.getElementById('gameSavesBackBtn'), document.getElementById('gameSavesBackTopBtn')];

let tutorNames = new Map();

function goBack() {
  window.location.href = `/game-world?profile_id=${encodeURIComponent(profileId)}`;
}
backBtns.forEach((btn) => btn.addEventListener('click', goBack));

function describeSave(save) {
  const lastPlayed = save.last_played ? i18n.formatDateTime(save.last_played) : '';
  return t('game_saves.last_played', { time: lastPlayed, duration: i18n.formatDuration(save.play_seconds) });
}

function renderSaves(saves) {
  list.innerHTML = '';
  if (saves.length === 0) {
    subtitle.textContent = t('game_saves.none');
    return;
  }
  subtitle.textContent = t('game_saves.pick');
  saves.forEach((save) => {
    const row = document.createElement('div');
    row.className = 'game-save-row';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'game-menu-btn game-save-open';
    const tutor = tutorNames.get(save.voice_name) || save.voice_name;
    openBtn.textContent = t('game_saves.row_title', { language: save.target_language, tutor });
    const detail = document.createElement('small');
    detail.textContent = describeSave(save);
    openBtn.appendChild(detail);
    openBtn.addEventListener('click', () => {
      window.location.href = `/game-test-scene?room=house&mode=app&profile_id=${encodeURIComponent(profileId)}&slot_id=${encodeURIComponent(save.slot_id)}`;
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'game-save-delete';
    deleteBtn.title = t('game_saves.delete');
    deleteBtn.setAttribute('aria-label', t('game_saves.delete'));
    deleteBtn.textContent = '\u00d7';
    deleteBtn.addEventListener('click', async () => {
      if (!confirm(t('game_saves.confirm_delete', { title: openBtn.firstChild.textContent }))) return;
      await fetch(`/api/profiles/${encodeURIComponent(profileId)}/game-saves/${encodeURIComponent(save.slot_id)}`, { method: 'DELETE' });
      await loadSaves();
    });

    row.appendChild(openBtn);
    row.appendChild(deleteBtn);
    list.appendChild(row);
  });
}

async function loadSaves() {
  const res = await fetch(`/api/profiles/${encodeURIComponent(profileId)}/game-saves`);
  if (!res.ok) {
    window.location.replace('/profiles');
    return;
  }
  renderSaves((await res.json()).saves || []);
}

async function init() {
  if (!profileId) {
    window.location.replace('/profiles');
    return;
  }
  try {
    const voicesRes = await fetch('/api/voices');
    const voices = (await voicesRes.json()).voices || [];
    tutorNames = new Map(voices.map((v) => [v.name, v.alias || v.name]));
  } catch (e) { /* rows fall back to the voice name */ }
  await loadSaves();
}

init();
