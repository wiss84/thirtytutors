// The tutor of the game world: the live session, the tutor's voice, the face of the character and what the player
// sees (see the tutor_*.js modules), tied to the two things the player can do: hold the talk key and speak, and
// press the ask key to have the tutor explain the picked object.
//
// An answer to a spoken turn or an item query is "in progress" from the moment it is asked for until the
// tutor's last word has been played. While the answer to an item query is in progress the player cannot act (the
// scene reads `locked`): the character turns to face the camera and, when the answer is over, turns back to where
// it was facing. The lock always ends: with the answer, on an error or a lost connection, when no answer starts
// within START_TIMEOUT_MS, when the tutor falls silent for SILENCE_END_MS, and ANSWER_MAX_MS after it first spoke at the latest.
//
// The session is not open while the player has not talked to the tutor: the first press of the talk or the ask key
// opens it (session.ensureReady), and what the player says or asks meanwhile waits and is sent as soon as the
// session is ready. When the player stays silent for a while the server ends the session again.

import { createTutorSession } from './tutor_session.js';
import { createTutorAudio } from './tutor_audio.js';
import { createTutorAvatar } from './tutor_avatar.js';
import { createTutorHud } from './tutor_hud.js';
import { lookupLabel } from './label_lookup.js';
import { fixLabels } from './label_fixes.js';

const LABELS_URL = '/game_test/labels.json';
// The server gives up on a reply after 45 s (it then reports an error, which also ends the answer), so no answer is
// abandoned here before the server has abandoned it.
const START_TIMEOUT_MS = 50000;
const SILENCE_END_MS = 4000;
const ANSWER_MAX_MS = 60000;
const MIN_FACE_DISTANCE = 0.5;
const SUBTITLE_LINGER_SECONDS = 5;

const { t } = window;

const micErrorMessage = (error) => {
  if (error && error.message === 'mic-permission-timeout') return t('tutor.mic_timeout');
  if (error && error.name === 'NotAllowedError') return t('tutor.mic_blocked');
  if (error && error.name === 'NotFoundError') return t('tutor.mic_not_found');
  return t('tutor.mic_failed');
};

// The name the label tool keys an object's label by: a vehicle's own name, the piece name of a piece placed in the
// placement mode, otherwise the object's name in the scene.
function sceneNameOf(target) {
  if (target.kind === 'vehicle') return target.vehicle.name;
  const { node } = target;
  return node.userData.placedId !== undefined ? node.userData.piece : node.name;
}

// The English name of each object the player can ask about, by the object's name in the scene.
async function loadLabels() {
  try {
    const response = await fetch(LABELS_URL);
    const data = await response.json();
    return fixLabels(data.labels || {});
  } catch (error) {
    console.error('[tutor] the object names could not be read', error);
    return {};
  }
}

/**
 * @param {object} options
 * @param {string} options.profileId
 * @param {string} options.profileName
 * @param {string} options.tutorName The tutor's name, as the player sees it in the messages and the status line
 * @param {string} options.conversationId The conversation of the saved game (slot.conversation_id)
 * @param {string} options.slotId The save slot of the game; the earlier answers of the tutor are loaded from it
 * @param {string | null} options.micDeviceId The microphone chosen in the profile
 * @param {object} options.character The controller loadCharacter returns
 * @param {THREE.Camera} options.camera
 * @param {{target: object | null, clear: () => void}} options.picker What the player has picked (picking.js)
 * @param {(actionId: string) => string} options.keyLabel The player's key for an action, for the hints
 * @param {boolean} [options.debug] Adds technical details (such as an object's scene name) to the messages
 */
export async function createTutor({ profileId, profileName, tutorName, conversationId, slotId, micDeviceId, character, camera, picker, keyLabel, debug = false }) {
  const labels = await loadLabels();
  const hud = createTutorHud({ tutorName });
  const noNameMessage = t('tutor.no_name', { name: tutorName });
  const connectFailedMessage = t('tutor.connect_failed', { name: tutorName });
  const waitMessage = t('tutor.wait_to_finish', { name: tutorName });
  const audio = createTutorAudio({ micDeviceId });
  try {
    const avatar = await createTutorAvatar({ head: character.head, audioContext: audio.context });
    audio.addSink(avatar.lipSyncInput);
  } catch (error) {
    console.error('[tutor] the lip-sync could not start', error);
  }
  // Opening the microphone takes seconds the first time. When the player has already allowed it, it is opened now, so
  // the first press does not wait; otherwise it is opened at the first press, when the system's permission question
  // has a reason the player understands.
  audio.micPermission().then((state) => {
    if (state !== 'granted') return;
    audio.prepareMic().catch((error) => {
      console.error('[tutor] the microphone could not be opened', error);
    });
  });

  let recording = false;
  // The spoken turn that is being recorded or waits for the session: { live, queued, released }. `live` is whether the
  // session has been told about it; until then what the microphone hears is kept in `queued`.
  let turn = null;
  let talkWasHeld = false;
  // The answer in progress: { kind: 'turn' | 'item', startedAt, started, complete, lastSoundAt, waiting }; `waiting` is
  // true while an item query waits for the session to open.
  let answering = null;
  let savedFacing = null;
  let freshSubtitle = true;

  function refreshHints() {
    hud.setHint(t('tutor.hint', {
      talk: keyLabel('talkToTutor'), ask: keyLabel('askAboutItem'), transcript: keyLabel('tutorTranscript'), name: tutorName,
    }));
  }

  const turnToCamera = () => {
    if (character.posture !== 'standing') return;
    const position = character.head.armature.position;
    if (Math.hypot(camera.position.x - position.x, camera.position.z - position.z) < MIN_FACE_DISTANCE) return;
    character.faceToward(camera.position.x, camera.position.z);
  };

  function restoreFacing() {
    if (savedFacing === null) return;
    if (character.posture === 'standing') {
      const position = character.head.armature.position;
      character.faceToward(position.x + Math.sin(savedFacing), position.z + Math.cos(savedFacing));
    }
    savedFacing = null;
  }

  // Whether the character can be turned toward the camera while the player talks: a standing character on the
  // ground (the posture is 'standing' for a swimmer and for one on a ladder too).
  const canTurnForTalk = () => character.posture === 'standing' && !character.swimming && !character.onLadder;

  // While a spoken turn is in progress (the player speaks, then the tutor answers) the character faces the camera and
  // goes back to its facing when the turn ends. A player who walks meanwhile steers the character: it stops turning
  // and keeps the direction it is walking in.
  function faceCameraForTalk(moving) {
    const talking = turn !== null || (answering !== null && answering.kind === 'turn');
    if (!talking) {
      if (savedFacing !== null && answering === null) restoreFacing();
      return;
    }
    if (moving) {
      savedFacing = null;
      return;
    }
    if (!canTurnForTalk()) return;
    if (savedFacing === null) savedFacing = character.facing;
    turnToCamera();
  }

  function beginAnswer(kind) {
    answering = { kind, startedAt: performance.now(), started: false, complete: false, lastSoundAt: 0, firstSoundAt: 0, waiting: false };
    freshSubtitle = true;
    hud.setActivity(kind === 'item' ? t('tutor.answering', { name: tutorName }) : t('tutor.waiting', { name: tutorName }));
    if (kind === 'item' && character.posture === 'standing') savedFacing = character.facing;
  }

  function endAnswer(message = null, isError = false) {
    const finished = answering;
    answering = null;
    if (finished) restoreFacing();
    hud.setActivity(null);
    if (message) hud.flash(message, { error: isError });
    hud.hideSubtitleAfter(SUBTITLE_LINGER_SECONDS);
  }

  function noteSound() {
    if (!answering) return;
    const now = performance.now();
    if (!answering.started) {
      answering.started = true;
      answering.firstSoundAt = now;
      console.info(`[tutor] the ${answering.kind} answer started after ${Math.round(now - answering.startedAt)} ms`);
    }
    answering.complete = false;
    answering.lastSoundAt = now;
  }

  const session = createTutorSession({
    profileId,
    profileName,
    conversationId,
    handlers: {
      onState: (state) => {
        hud.setConnection(state);
        if (state === 'ready') refreshHints();
      },
      onSessionStatus: () => audio.resetClock(),
      onAudio: (data) => {
        noteSound();
        audio.playChunk(data);
      },
      onTranscript: (text) => {
        noteSound();
        if (freshSubtitle) {
          hud.setSubtitle('');
          hud.beginTranscriptEntry();
          freshSubtitle = false;
        }
        hud.appendSubtitle(text);
        hud.appendTranscript(text);
      },
      onTurnComplete: () => {
        if (answering) answering.complete = true;
        freshSubtitle = true;
      },
      onWaitingLong: (active) => {
        if (answering) hud.setActivity(active ? t('tutor.taking_longer', { name: tutorName }) : t('tutor.waiting', { name: tutorName }));
      },
      onError: (message, kind) => {
        console.error('[tutor] error from the server', kind, message);
        hud.flash(kind ? message : t('tutor.reconnecting', { name: tutorName }), { error: true });
        dropWaitingTurn();
        if (answering) endAnswer();
      },
      onClosed: () => {
        if (recording && turn && turn.live) {
          recording = false;
          turn = null;
          audio.stopCapture();
          hud.setActivity(null);
          hud.flash(t('tutor.lost_unsent'), { error: true });
        }
        if (answering && !answering.waiting) endAnswer(t('tutor.lost'), true);
      },
    },
  });

  async function startTalking() {
    if (answering || turn || audio.playing) {
      hud.flash(waitMessage);
      return;
    }
    hud.setActivity(t('tutor.opening_mic'));
    try {
      await audio.prepareMic();
    } catch (error) {
      console.error('[tutor] the microphone could not be opened', error);
      hud.setActivity(null);
      hud.flash(micErrorMessage(error), { error: true });
      return;
    }
    if (!talkWasHeld || recording || turn || answering || audio.playing) {
      hud.setActivity(null);
      return;
    }
    recording = true;
    const current = { live: session.ready, queued: [], released: false };
    turn = current;
    if (current.live) session.startTurn();
    audio.startCapture((chunk) => (current.live ? session.sendAudio(chunk) : current.queued.push(chunk)));
    hud.setActivity(t('tutor.listening'));
    if (!current.live) sendQueuedTurn(current);
  }

  // Opens the session for a turn that was started before it was ready, then sends what was said meanwhile.
  async function sendQueuedTurn(current) {
    const ready = await session.ensureReady();
    if (turn !== current) return;
    if (!ready) {
      dropWaitingTurn();
      hud.flash(connectFailedMessage, { error: true });
      return;
    }
    session.startTurn();
    for (const chunk of current.queued) session.sendAudio(chunk);
    current.queued = [];
    current.live = true;
    if (current.released) finishTurn();
  }

  function finishTurn() {
    turn = null;
    session.endTurn();
    beginAnswer('turn');
  }

  // Drops a spoken turn the session was never told about.
  function dropWaitingTurn() {
    if (!turn || turn.live) return;
    turn = null;
    if (recording) {
      recording = false;
      audio.stopCapture();
    }
    hud.setActivity(null);
  }

  function stopTalking() {
    if (!recording) return;
    recording = false;
    audio.stopCapture();
    if (turn.live) {
      finishTurn();
    } else {
      turn.released = true;
      hud.setActivity(t('tutor.connecting_to', { name: tutorName }));
    }
  }

  // Puts what the tutor said in earlier sessions of this game at the top of the transcript.
  async function loadEarlierAnswers() {
    if (!slotId) return;
    try {
      const response = await fetch(`/api/profiles/${encodeURIComponent(profileId)}/game-saves/${encodeURIComponent(slotId)}/transcript`);
      if (!response.ok) throw new Error(`status ${response.status}`);
      hud.loadTranscript((await response.json()).answers);
    } catch (error) {
      console.error('[tutor] the earlier answers could not be loaded', error);
    }
  }

  hud.setConnection('idle');
  refreshHints();
  loadEarlierAnswers();
  window.addEventListener('beforeunload', () => session.close());

  return {
    close() {
      session.close();
      audio.close();
    },

    /**
     * Whether the player cannot act. True while an item query is answered, and while a spoken turn is on: from the
     * moment the player talks until the tutor's answer has ended; the time between the end of the player's speech and
     * the first sound of the answer is not part of it, so a tutor that does not answer cannot hold the player. Never
     * true in a vehicle or in the water, where the controls must stay.
     */
    get locked() {
      if (answering !== null && answering.kind === 'item') return true;
      const speaking = turn !== null || (answering !== null && answering.kind === 'turn' && answering.started);
      return speaking && character.posture !== 'driving' && !character.swimming;
    },

    /** Shows or hides the transcript of what the tutor said in this game. */
    toggleTranscript: () => hud.toggleTranscript(),
    get transcriptOpen() { return hud.transcriptOpen; },
    /** Scrolls the open transcript by `deltaY` pixels (down when positive). */
    scrollTranscript: (deltaY) => hud.scrollTranscript(deltaY),

    refreshHints,

    /** The ask key: the tutor explains the picked object. */
    askAboutPicked() {
      if (answering || recording || turn || audio.playing) {
        hud.flash(waitMessage);
        return;
      }
      const target = picker.target;
      if (!target) {
        hud.flash(t('tutor.pick_first'));
        return;
      }
      const sceneName = sceneNameOf(target);
      const name = lookupLabel(labels, sceneName);
      if (!name) {
        console.warn('[tutor] no name for the object', sceneName);
        hud.flash(debug ? `${noNameMessage} (${sceneName})` : noNameMessage);
        return;
      }
      picker.clear();
      beginAnswer('item');
      if (session.ready) {
        session.sendItemQuery({ item: name });
        return;
      }
      const current = answering;
      current.waiting = true;
      hud.setActivity(t('tutor.connecting_to', { name: tutorName }));
      session.ensureReady().then((ready) => {
        if (answering !== current) return;
        if (!ready) {
          endAnswer(connectFailedMessage, true);
          return;
        }
        current.waiting = false;
        current.startedAt = performance.now();
        hud.setActivity(t('tutor.answering', { name: tutorName }));
        session.sendItemQuery({ item: name });
      });
    },

    /** Call every frame; `talkHeld` is whether the talk key is down, `moving` whether the player steers the character. */
    update(talkHeld, moving = false) {
      audio.resumeIfSuspended();
      if (talkHeld && !talkWasHeld) {
        talkWasHeld = true;
        startTalking();
      } else if (!talkHeld && talkWasHeld) {
        talkWasHeld = false;
        stopTalking();
      }
      faceCameraForTalk(moving);
      if (!answering) return;
      if (answering.kind === 'item') turnToCamera();
      const now = performance.now();
      if (answering.complete && answering.started && !audio.playing) endAnswer();
      else if (!answering.started && now - answering.startedAt > START_TIMEOUT_MS) endAnswer(t('tutor.no_answer', { name: tutorName }), true);
      else if (answering.started && !audio.playing && now - answering.lastSoundAt > SILENCE_END_MS) endAnswer();
      else if (answering.started && now - answering.firstSoundAt > ANSWER_MAX_MS) endAnswer();
    },
  };
}
