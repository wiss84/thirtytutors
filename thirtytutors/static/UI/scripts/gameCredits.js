// ThirtyTutors - credits page (/game-world/credits?profile_id=<id>), reached from Credits on the game menu.
// Shows the sections of credited assets that the server reads from the asset bundle's credits.json (see
// game_credits.py); the notice above them and the labels are the page's own, translated texts. Addresses are shown as
// text, so the page never navigates away.

const profileId = new URLSearchParams(window.location.search).get('profile_id');

const noticeEl = document.getElementById('gameCreditsNotice');
const listEl = document.getElementById('gameCreditsList');
const backBtns = [document.getElementById('gameCreditsBackBtn'), document.getElementById('gameCreditsBackTopBtn')];

function goBack() {
  window.location.href = profileId ? `/game-world?profile_id=${encodeURIComponent(profileId)}` : '/landing';
}
backBtns.forEach((btn) => btn.addEventListener('click', goBack));

function addLine(parent, label, value) {
  if (!value) return;
  const line = document.createElement('div');
  line.className = 'credit-line';
  line.textContent = t('game_credits.line', { label, value });
  parent.appendChild(line);
}

function renderEntry(entry) {
  const box = document.createElement('div');
  box.className = 'credit-entry';
  const title = document.createElement('div');
  title.className = 'credit-title';
  title.textContent = entry.title;
  box.appendChild(title);
  addLine(box, t('game_credits.creator'), entry.author);
  addLine(box, t('game_credits.source'), entry.source);
  addLine(box, t('game_credits.license'), entry.license_url ? `${entry.license} (${entry.license_url})` : entry.license);
  addLine(box, t('game_credits.note'), entry.note);
  return box;
}

function renderCredits(credits) {
  listEl.replaceChildren();
  for (const section of credits.sections || []) {
    const heading = document.createElement('h2');
    heading.className = 'credit-section';
    heading.textContent = section.name;
    listEl.appendChild(heading);
    for (const entry of section.entries || []) listEl.appendChild(renderEntry(entry));
  }
}

async function init() {
  try {
    const res = await fetch('/api/game-credits');
    if (!res.ok) throw new Error('not available');
    renderCredits(await res.json());
  } catch (e) {
    noticeEl.textContent = t('game_credits.unavailable');
  }
}

init();
