// The loading screen of the game: a progress bar driven by weighted loading steps, an optional screenshot behind
// it (shown whole at its own proportions; the rest of the screen is filled with a blurred copy of it), and tips that
// change every few seconds. With a screenshot the title, the bar and the tips sit along the bottom of the screen;
// without one they are centered.
//
// setStep(id, fraction, label): fraction 0..1 of one step; the bar shows the weighted sum of all steps and never
//   moves backward. A step id that is not in `steps` is ignored.
// finish(onDone): fills the bar, fades the screen out and removes it, then calls onDone.
// fail(message): stops the bar and shows the message.

const TIP_INTERVAL_MS = 5500;
const TIP_FADE_MS = 300;
const FINISH_HOLD_MS = 350;
const FADE_OUT_MS = 350;

const { t, i18n } = window;

// The share of the bar each loading step covers; they add up to 1.
const DEFAULT_STEPS = { avatar: 0.03, clips: 0.17, house: 0.65, prepare: 0.15 };

const STYLE = `
  #loadingScreen {
    position: fixed; inset: 0; z-index: 30; display: flex; align-items: center; justify-content: center;
    overflow: hidden; background: #0f131c; color: #e8eaf0; font-family: system-ui, sans-serif; text-align: center;
    transition: opacity ${FADE_OUT_MS}ms ease;
  }
  #loadingScreen.has-shot { align-items: flex-end; }
  #loadingScreen.leaving { opacity: 0; }
  #loadingScreen .loading-shot, #loadingScreen .loading-shot-fill {
    position: absolute; inset: 0; width: 100%; height: 100%;
  }
  #loadingScreen .loading-shot { object-fit: contain; }
  #loadingScreen .loading-shot-fill { object-fit: cover; transform: scale(1.15); filter: blur(30px); }
  #loadingScreen .loading-shot[hidden], #loadingScreen .loading-shot-fill[hidden] { display: none; }
  #loadingScreen .loading-shade {
    position: absolute; inset: 0;
    background: linear-gradient(to top, rgba(15, 19, 28, 0.96) 0%, rgba(15, 19, 28, 0.6) 40%, rgba(15, 19, 28, 0.12) 100%);
  }
  #loadingScreen .loading-inner { position: relative; width: min(1400px, 88vw); padding-bottom: 6vh; }
  #loadingScreen .loading-title { margin: 0 0 14px; font-size: 24px; font-weight: 600; }
  #loadingScreen .loading-bar {
    height: 12px; border-radius: 999px; background: rgba(255, 255, 255, 0.16); overflow: hidden;
  }
  #loadingScreen .loading-fill {
    height: 100%; width: 0; border-radius: 999px; background: #5b8cff; transition: width 0.25s ease;
  }
  #loadingScreen .loading-status { margin: 10px 0 0; color: #c3c9d6; font-size: 14px; min-height: 18px; }
  #loadingScreen .loading-status.error { color: #ff8a8a; }
  #loadingScreen .loading-tip {
    margin: 22px 0 0; color: #e1e5ee; font-size: 16px; min-height: 44px; transition: opacity ${TIP_FADE_MS}ms ease;
  }
  #loadingScreen .loading-tip.fading { opacity: 0; }
`;

export function createLoadingScreen({ tips = [], steps = DEFAULT_STEPS, screenshotUrl = null } = {}) {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);

  const root = document.createElement('div');
  root.id = 'loadingScreen';
  root.innerHTML = `
    <img class="loading-shot-fill" alt="" hidden>
    <img class="loading-shot" alt="" hidden>
    <div class="loading-shade"></div>
    <div class="loading-inner">
      <h2 class="loading-title"></h2>
      <div class="loading-bar"><div class="loading-fill"></div></div>
      <p class="loading-status"></p>
      <p class="loading-tip"></p>
    </div>`;
  document.body.appendChild(root);

  const shot = root.querySelector('.loading-shot');
  const shotFill = root.querySelector('.loading-shot-fill');
  const title = root.querySelector('.loading-title');
  title.textContent = t('loading.title');
  const fill = root.querySelector('.loading-fill');
  const status = root.querySelector('.loading-status');
  const tipEl = root.querySelector('.loading-tip');

  if (screenshotUrl) {
    shot.addEventListener('load', () => {
      shot.hidden = false;
      shotFill.hidden = false;
      root.classList.add('has-shot');
    });
    shotFill.src = screenshotUrl;
    shot.src = screenshotUrl;
  }

  const fractions = {};
  let tipIndex = -1;
  let tipTimer = null;

  function showNextTip() {
    if (tips.length === 0) return;
    tipIndex = (tipIndex + 1) % tips.length;
    tipEl.classList.add('fading');
    setTimeout(() => {
      tipEl.textContent = tips[tipIndex];
      tipEl.classList.remove('fading');
    }, TIP_FADE_MS);
  }

  if (tips.length > 0) {
    tipIndex = Math.floor(Math.random() * tips.length) - 1;
    showNextTip();
    tipTimer = setInterval(showNextTip, TIP_INTERVAL_MS);
  }

  function render(total) {
    const percent = Math.min(100, Math.round(total * 100));
    fill.style.width = `${percent}%`;
    title.textContent = percent >= 100 ? t('loading.ready') : t('loading.title_percent', { percent: i18n.formatPercent(percent / 100) });
  }

  function setStep(id, fraction, label) {
    if (!(id in steps)) return;
    fractions[id] = Math.max(fractions[id] || 0, Math.min(1, Math.max(0, fraction)));
    let total = 0;
    for (const [stepId, weight] of Object.entries(steps)) total += weight * (fractions[stepId] || 0);
    render(Math.min(total, 0.99));
    if (label) status.textContent = label;
  }

  function stopTips() {
    if (tipTimer !== null) clearInterval(tipTimer);
    tipTimer = null;
  }

  function finish(onDone) {
    stopTips();
    render(1);
    status.textContent = '';
    setTimeout(() => {
      root.classList.add('leaving');
      setTimeout(() => {
        root.remove();
        style.remove();
        if (onDone) onDone();
      }, FADE_OUT_MS);
    }, FINISH_HOLD_MS);
  }

  function fail(message) {
    stopTips();
    status.textContent = message;
    status.classList.add('error');
  }

  return { setStep, finish, fail };
}
