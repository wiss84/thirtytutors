// What the player sees of the tutor: a status line (connection and what is happening now), a line with the keys,
// short messages, the tutor's words as subtitles at the bottom of the screen, and a transcript panel that keeps
// everything the tutor said in this game and can be shown, hidden and scrolled.

const { t } = window;

// The status line of each connection state, headed by the tutor's name.
const connectionStates = (name) => ({
  idle: { text: t('tutor.status_idle', { name }), color: '#8a93a6' },
  connecting: { text: t('tutor.status_connecting', { name }), color: '#e0b34a' },
  ready: { text: t('tutor.status_ready', { name }), color: '#5cc17d' },
  unavailable: { text: t('tutor.status_unavailable', { name }), color: '#d9604c' },
  error: { text: t('tutor.status_error', { name }), color: '#d9604c' },
});
const MESSAGE_SECONDS = 4;
const ERROR_COLOR = '#ff8a7a';
// The transcript keeps this many answers; the oldest are dropped.
const TRANSCRIPT_MAX_ENTRIES = 200;
// New text keeps the transcript scrolled to its end when it was within this many pixels of the end.
const TRANSCRIPT_STICK_PX = 24;

// What the tutor says can be in any language, so an entry takes the direction of its own text.
function element(tag, css, text, { auto = false } = {}) {
  const node = document.createElement(tag);
  node.style.cssText = css;
  if (auto) node.dir = 'auto';
  if (text !== undefined) node.textContent = text;
  return node;
}

/** @param {object} options
 * @param {string} options.tutorName The name of the tutor, shown in the status line and the transcript title */
export function createTutorHud({ tutorName }) {
  const connection = connectionStates(tutorName);
  const aiNotice = t('tutor.ai_notice', { name: tutorName });
  const root = element('div', [
    'position:fixed', 'inset-inline-start:16px', 'top:16px', 'z-index:5', 'pointer-events:none', 'max-width:420px',
    'font:13px system-ui,sans-serif', 'color:#ede9e3', 'text-shadow:0 1px 3px rgba(0,0,0,0.6)',
    'display:flex', 'flex-direction:column', 'gap:4px',
  ].join(';'));
  const connectionLine = element('div', 'display:flex;align-items:center;gap:6px');
  const dot = element('span', 'width:8px;height:8px;border-radius:50%;background:#e0b34a');
  const connectionText = element('span', '', '');
  connectionLine.append(dot, connectionText);
  const activityLine = element('div', 'color:#ffdd00;min-height:16px');
  const hintLine = element('div', 'color:#a9b0bd');
  const aiNoticeLine = element('div', 'color:#7d8596;font-size:12px', aiNotice);
  const messageLine = element('div', 'min-height:16px');
  root.append(connectionLine, activityLine, hintLine, aiNoticeLine, messageLine);
  document.body.appendChild(root);

  const subtitle = element('div', [
    'position:fixed', 'left:50%', 'bottom:7%', 'transform:translateX(-50%)', 'z-index:5',
    'max-width:min(760px,80vw)', 'padding:8px 16px', 'border-radius:6px', 'text-align:center',
    'background:rgba(20,24,33,0.78)', 'border:1px solid #4c597a', 'color:#ede9e3',
    'font:16px/1.4 system-ui,sans-serif', 'pointer-events:none', 'display:none',
  ].join(';'), undefined, { auto: true });
  document.body.appendChild(subtitle);

  const transcript = element('div', [
    'position:fixed', 'inset-inline-start:16px', 'bottom:7%', 'z-index:5', 'width:min(360px,28vw)', 'max-height:45vh',
    'overflow-y:auto', 'box-sizing:border-box', 'padding:10px 14px', 'border-radius:6px',
    'background:rgba(20,24,33,0.82)', 'border:1px solid #4c597a', 'color:#ede9e3',
    'font:14px/1.45 system-ui,sans-serif', 'scrollbar-width:thin', 'pointer-events:none', 'display:none',
  ].join(';'));
  const transcriptTitle = element('div', 'font-weight:600;color:#a9b0bd;margin-bottom:8px', t('tutor.transcript_title', { name: tutorName }));
  const transcriptList = element('div', 'display:flex;flex-direction:column;gap:10px');
  transcript.append(transcriptTitle, transcriptList, element('div', 'margin-top:10px;font-size:12px;color:#7d8596', aiNotice));
  document.body.appendChild(transcript);
  let transcriptEntry = null;

  const transcriptAtEnd = () => transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight <= TRANSCRIPT_STICK_PX;

  function beginTranscriptEntry() {
    transcriptEntry = element('div', '', undefined, { auto: true });
    transcriptList.appendChild(transcriptEntry);
    while (transcriptList.children.length > TRANSCRIPT_MAX_ENTRIES) transcriptList.firstChild.remove();
  }

  function setTranscriptOpen(open) {
    transcript.style.display = open ? 'block' : 'none';
    if (open) transcript.scrollTop = transcript.scrollHeight;
  }

  let messageTimer = null;
  let subtitleTimer = null;

  return {
    setConnection(state) {
      const { text, color } = connection[state];
      connectionText.textContent = text;
      dot.style.background = color;
    },

    /** The line that says what is happening now ("Listening..."); null clears it. */
    setActivity(text) {
      activityLine.textContent = text || '';
    },

    /** The line that names the keys of the tutor. */
    setHint(text) {
      hintLine.textContent = text;
    },

    /** A short message under the status, gone after a few seconds. */
    flash(text, { error = false } = {}) {
      clearTimeout(messageTimer);
      messageLine.textContent = text;
      messageLine.style.color = error ? ERROR_COLOR : '#ede9e3';
      messageTimer = setTimeout(() => { messageLine.textContent = ''; }, MESSAGE_SECONDS * 1000);
    },

    setSubtitle(text) {
      clearTimeout(subtitleTimer);
      subtitle.textContent = text;
      subtitle.style.display = text ? 'block' : 'none';
    },

    appendSubtitle(text) {
      clearTimeout(subtitleTimer);
      subtitle.textContent += text;
      subtitle.style.display = 'block';
    },

    /** Hides the subtitle after `seconds`, unless it changes before. */
    hideSubtitleAfter(seconds) {
      clearTimeout(subtitleTimer);
      subtitleTimer = setTimeout(() => {
        subtitle.style.display = 'none';
        subtitle.textContent = '';
      }, seconds * 1000);
    },

    /** Starts the transcript entry of a new answer of the tutor. */
    beginTranscriptEntry,

    /** Adds text to the transcript entry of the answer in progress. */
    appendTranscript(text) {
      if (!transcriptEntry) beginTranscriptEntry();
      const followEnd = transcriptAtEnd();
      transcriptEntry.textContent += text;
      if (followEnd) transcript.scrollTop = transcript.scrollHeight;
    },

    /** Puts the answers of earlier sessions (oldest first) before the entries of this one. */
    loadTranscript(answers) {
      const room = Math.max(0, TRANSCRIPT_MAX_ENTRIES - transcriptList.children.length);
      transcriptList.prepend(...answers.slice(Math.max(0, answers.length - room)).map((text) => element('div', '', text, { auto: true })));
    },

    toggleTranscript() {
      setTranscriptOpen(transcript.style.display === 'none');
    },

    get transcriptOpen() {
      return transcript.style.display !== 'none';
    },

    /** Scrolls the transcript by `deltaY` pixels (down when positive). */
    scrollTranscript(deltaY) {
      transcript.scrollTop += deltaY;
    },
  };
}
