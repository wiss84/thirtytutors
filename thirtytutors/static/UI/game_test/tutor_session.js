// The game's connection to the tutor's live session: the websocket route the learning page uses (/ws/session),
// opened with the conversation of the saved game. It sends the player's turns (microphone audio) and item
// queries, hands what the tutor sends back to the handlers, and reconnects the way the learning page does: a
// plain drop is retried after a short wait, a failure the server classified (no network, quota used up) is
// retried after a wait that grows up to a cap.
//
// The session is not opened with the game: ensureReady() opens it when the player first talks to the tutor. When
// the player stays silent for a while Google ends the session; the server then sends `session_idle` and closes the
// connection, and nothing reconnects until the next ensureReady().
//
// handlers: onState('idle' | 'connecting' | 'ready' | 'unavailable' | 'error'), onSessionStatus(message),
// onAudio(base64), onTranscript(text), onTurnComplete(), onWaitingLong(active), onError(message, kind), onClosed().

import { clientLog } from './client_log.js';

const SHORT_RETRY_MS = 2000;
const SHORT_RETRY_ATTEMPTS = 2;
const BACKOFF_START_MS = 3000;
const BACKOFF_CAP_MS = 30000;
const CONNECT_REPORT_MS = 5000;
// How long ensureReady waits for the session before it gives up.
const READY_TIMEOUT_MS = 20000;

export function createTutorSession({ profileId, profileName, conversationId, handlers }) {
  let socket = null;
  let retryTimer = null;
  let backoffMs = BACKOFF_START_MS;
  let failures = 0;
  let failureKind = null;
  let ready = false;
  let stopped = true;
  let idle = false;
  let onlineListenerAdded = false;
  // Callbacks of ensureReady calls that wait for the session: each gets true when it is ready, false when it is not available.
  const readyWaiters = new Set();

  const isOpen = () => socket !== null && socket.readyState === WebSocket.OPEN;
  const send = (message) => {
    if (isOpen()) socket.send(JSON.stringify(message));
  };

  function settleWaiters(value) {
    for (const settle of [...readyWaiters]) settle(value);
  }

  function handle(message) {
    switch (message.type) {
      case 'audio':
        handlers.onAudio(message.data);
        break;
      case 'transcript_out':
        handlers.onTranscript(message.text);
        break;
      case 'turn_complete':
        handlers.onTurnComplete();
        break;
      case 'session_status':
        ready = !message.unavailable;
        if (ready) {
          failureKind = null;
          backoffMs = BACKOFF_START_MS;
          failures = 0;
        }
        handlers.onSessionStatus(message);
        handlers.onState(ready ? 'ready' : 'unavailable');
        settleWaiters(ready);
        break;
      case 'session_idle':
        idle = true;
        ready = false;
        if (socket) {
          socket.manualClose = true;
          socket.close();
        }
        handlers.onState('idle');
        break;
      case 'waiting_long':
        handlers.onWaitingLong(Boolean(message.active));
        break;
      case 'error':
        failureKind = message.kind === 'network' || message.kind === 'rate_limit' ? message.kind : null;
        handlers.onError(message.message, message.kind);
        break;
      default:
        break;
    }
  }

  function scheduleRetry() {
    failures += 1;
    if (failureKind || failures > SHORT_RETRY_ATTEMPTS) {
      retryTimer = setTimeout(connect, backoffMs);
      backoffMs = Math.min(backoffMs * 2, BACKOFF_CAP_MS);
      if (failureKind === 'network' && !onlineListenerAdded) {
        onlineListenerAdded = true;
        window.addEventListener('online', () => {
          if (stopped || idle) return;
          clearTimeout(retryTimer);
          connect();
        });
      }
    } else {
      retryTimer = setTimeout(connect, SHORT_RETRY_MS);
    }
  }

  function connect() {
    stopped = false;
    idle = false;
    clearTimeout(retryTimer);
    if (socket) {
      socket.manualClose = true;
      socket.close();
    }
    ready = false;
    handlers.onState('connecting');
    const current = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/session`);
    current.manualClose = false;
    socket = current;
    const connectTimer = setTimeout(() => {
      if (current === socket && current.readyState === WebSocket.CONNECTING) {
        clientLog('warn', `the tutor connection has waited ${CONNECT_REPORT_MS / 1000} s to open`);
      }
    }, CONNECT_REPORT_MS);
    current.onopen = () => {
      clearTimeout(connectTimer);
      if (current !== socket) return;
      current.send(JSON.stringify({
        type: 'init',
        profile_id: profileId,
        profile_name: profileName,
        conversation_id: conversationId,
      }));
    };
    current.onmessage = (event) => {
      if (current === socket) handle(JSON.parse(event.data));
    };
    current.onerror = () => {
      if (current !== socket) return;
      clientLog('error', 'the tutor connection reported an error');
      handlers.onState('error');
    };
    current.onclose = (event) => {
      clearTimeout(connectTimer);
      if (current !== socket) return;
      ready = false;
      const expected = current.manualClose || stopped || idle;
      if (!expected) clientLog('warn', `the tutor connection closed (code ${event.code}); retrying`);
      handlers.onClosed();
      if (expected) return;
      handlers.onState('error');
      scheduleRetry();
    };
  }

  // Whether a connection is being opened right now: the websocket is opening, or open and waiting for the server's
  // first status.
  const connecting = () => socket !== null && !idle && !stopped
    && (socket.readyState === WebSocket.CONNECTING || (socket.readyState === WebSocket.OPEN && !ready));

  return {
    connect,
    /** Closes the connection for good; the server then ends the session and summarises it. */
    close() {
      stopped = true;
      clearTimeout(retryTimer);
      settleWaiters(false);
      if (socket) {
        socket.manualClose = true;
        socket.close();
      }
    },
    /** Whether the tutor's session is connected and available. */
    get ready() { return ready && isOpen(); },
    /**
     * Opens the session when it is not open (the first use, or after it went idle) and resolves to true once it is
     * ready; false when it is not available or does not become ready within READY_TIMEOUT_MS.
     */
    ensureReady() {
      if (ready && isOpen()) return Promise.resolve(true);
      return new Promise((resolve) => {
        const timer = setTimeout(() => settle(false), READY_TIMEOUT_MS);
        function settle(value) {
          clearTimeout(timer);
          readyWaiters.delete(settle);
          resolve(value);
        }
        readyWaiters.add(settle);
        if (!connecting()) connect();
      });
    },
    startTurn: () => send({ type: 'start_turn' }),
    sendAudio: (base64) => send({ type: 'audio_chunk', data: base64 }),
    endTurn: () => send({ type: 'turn_complete' }),
    /** Tells the tutor which item the player asked about: {item, room?, hint?}. */
    sendItemQuery: (fields) => send({ type: 'item_query', ...fields }),
  };
}
