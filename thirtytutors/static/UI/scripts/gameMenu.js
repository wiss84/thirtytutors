// ThirtyTutors - game world menu (/game-world?profile_id=<id>), reached from
// "ThirtyTutors Game World" in a profile's detail modal. New Game goes to
// the avatar-select page in its game mode, Continue (enabled when the
// profile has at least one saved game) to the saved games, Settings to the
// game settings, Credits to the credits, Quit returns to the home page.

const profileId = new URLSearchParams(window.location.search).get('profile_id');

const subtitle = document.getElementById('gameMenuSubtitle');
const startBtn = document.getElementById('gameStartBtn');
const continueBtn = document.getElementById('gameContinueBtn');
const settingsBtn = document.getElementById('gameSettingsBtn');
const creditsBtn = document.getElementById('gameCreditsBtn');
const quitBtn = document.getElementById('gameQuitBtn');

startBtn.addEventListener('click', () => {
  window.location.href = `/avatar-select?mode=game&profile_id=${encodeURIComponent(profileId)}`;
});

continueBtn.addEventListener('click', () => {
  window.location.href = `/game-world/saves?profile_id=${encodeURIComponent(profileId)}`;
});

settingsBtn.addEventListener('click', () => {
  window.location.href = `/game-world/settings?profile_id=${encodeURIComponent(profileId)}`;
});

creditsBtn.addEventListener('click', () => {
  window.location.href = `/game-world/credits?profile_id=${encodeURIComponent(profileId)}`;
});

quitBtn.addEventListener('click', () => {
  window.location.href = '/landing';
});

async function init() {
  if (!profileId) {
    window.location.replace('/profiles');
    return;
  }
  const profileRes = await fetch(`/api/profiles/${encodeURIComponent(profileId)}`);
  if (!profileRes.ok) {
    window.location.replace('/profiles');
    return;
  }
  const profile = await profileRes.json();
  subtitle.textContent = t('game_menu.playing_as', { name: profile.name });

  const savesRes = await fetch(`/api/profiles/${encodeURIComponent(profileId)}/game-saves`);
  const saves = savesRes.ok ? (await savesRes.json()).saves || [] : [];
  continueBtn.disabled = saves.length === 0;
  continueBtn.title = saves.length === 0 ? t('game_menu.no_saves_tooltip') : '';
}

init();
