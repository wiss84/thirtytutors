// The tutor's voice in the game: playback of the audio the live session sends (24 kHz, 16-bit mono, as
// base64 chunks) and capture of the player's microphone for push-to-talk (16 kHz, 16-bit mono chunks of
// about 40 ms).
//
// Playback chunks are scheduled one after the other on the audio clock, each with a short fade at both
// edges so the joins do not click. Nodes added with addSink (the lip-sync analyser) receive the same audio
// as the speakers. The microphone is opened once, on the first press, and stays open; startCapture and
// stopCapture only decide whether what it hears is sent.

const PLAYBACK_RATE = 24000;
const CAPTURE_RATE = 16000;
const CHUNK_SAMPLES = 640;
const EDGE_FADE_S = 0.002;
const MIC_TIMEOUT_MS = 12000;

function base64ToFloat32(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 32768;
  return float32;
}

function float32ToBase64(float32) {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const sample = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = sample < 0 ? sample * 32768 : sample * 32767;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/**
 * @param {{micDeviceId?: string | null}} options The microphone chosen in the profile; the default one when empty
 */
export function createTutorAudio({ micDeviceId = null } = {}) {
  const playbackContext = new AudioContext({ sampleRate: PLAYBACK_RATE });
  const sinks = [];
  let nextPlaybackTime = 0;

  let micPromise = null;
  let micStream = null;
  let micContext = null;
  let capturing = false;
  let onChunk = null;
  let pending = [];
  let pendingSamples = 0;

  function flush(all) {
    while (pendingSamples >= CHUNK_SAMPLES || (all && pendingSamples > 0)) {
      const combined = new Float32Array(pendingSamples);
      let offset = 0;
      for (const piece of pending) {
        combined.set(piece, offset);
        offset += piece.length;
      }
      const take = all ? pendingSamples : CHUNK_SAMPLES;
      const rest = combined.slice(take);
      onChunk(float32ToBase64(combined.slice(0, take)));
      pending = rest.length ? [rest] : [];
      pendingSamples = rest.length;
      if (all) break;
    }
  }

  function openMic() {
    if (micPromise) return micPromise;
    micPromise = (async () => {
      micContext = new AudioContext({ sampleRate: CAPTURE_RATE });
      const constraints = micDeviceId ? { audio: { deviceId: { exact: micDeviceId } } } : { audio: true };
      micStream = await Promise.race([
        navigator.mediaDevices.getUserMedia(constraints),
        new Promise((_, reject) => setTimeout(() => reject(new Error('mic-permission-timeout')), MIC_TIMEOUT_MS)),
      ]);
      await micContext.audioWorklet.addModule('/pcm-processor.js');
      const source = micContext.createMediaStreamSource(micStream);
      const worklet = new AudioWorkletNode(micContext, 'pcm-capture-processor');
      worklet.port.onmessage = (event) => {
        if (!capturing) return;
        pending.push(event.data);
        pendingSamples += event.data.length;
        flush(false);
      };
      source.connect(worklet);
    })();
    micPromise.catch(() => { micPromise = null; });
    return micPromise;
  }

  return {
    /** The context the tutor's voice plays in (lip-sync nodes must be created in it). */
    get context() { return playbackContext; },

    /** Connects a node (the lip-sync analyser) to the tutor's voice, in addition to the speakers. */
    addSink(node) {
      sinks.push(node);
    },

    /** Plays one chunk of the tutor's voice right after the previous one. */
    playChunk(base64) {
      const samples = base64ToFloat32(base64);
      const buffer = playbackContext.createBuffer(1, samples.length, PLAYBACK_RATE);
      buffer.copyToChannel(samples, 0);
      const source = playbackContext.createBufferSource();
      source.buffer = buffer;
      const gain = playbackContext.createGain();
      source.connect(gain);
      for (const sink of sinks) gain.connect(sink);
      gain.connect(playbackContext.destination);
      const startAt = Math.max(nextPlaybackTime, playbackContext.currentTime);
      const fade = Math.min(EDGE_FADE_S, buffer.duration / 2);
      gain.gain.setValueAtTime(0, startAt);
      gain.gain.linearRampToValueAtTime(1, startAt + fade);
      gain.gain.setValueAtTime(1, startAt + buffer.duration - fade);
      gain.gain.linearRampToValueAtTime(0, startAt + buffer.duration);
      source.start(startAt);
      nextPlaybackTime = startAt + buffer.duration;
    },

    /** Whether the tutor's voice is still playing (or queued). */
    get playing() { return playbackContext.currentTime < nextPlaybackTime; },

    /** Starts the next chunk now instead of after what was queued; called when a new session replaces the old one. */
    resetClock() {
      nextPlaybackTime = playbackContext.currentTime;
    },

    /** Browsers keep an audio context suspended until the page has had a click; call this from the render loop. */
    resumeIfSuspended() {
      if (playbackContext.state === 'suspended') playbackContext.resume().catch(() => {});
      if (micContext && micContext.state === 'suspended') micContext.resume().catch(() => {});
    },

    /** The browser's state of the microphone permission ('granted', 'denied' or 'prompt'); 'unknown' when it cannot be asked. */
    async micPermission() {
      try {
        return (await navigator.permissions.query({ name: 'microphone' })).state;
      } catch (error) {
        return 'unknown';
      }
    },

    /** Opens the microphone (once). Rejects with Error('mic-permission-timeout') when the system never answers. */
    prepareMic: openMic,

    /** Sends the microphone audio to `callback` as base64 chunks until stopCapture; the microphone must be prepared. */
    startCapture(callback) {
      onChunk = callback;
      pending = [];
      pendingSamples = 0;
      capturing = true;
    },

    /** Sends what is left of the audio and stops. */
    stopCapture() {
      if (!capturing) return;
      capturing = false;
      flush(true);
    },

    get capturing() { return capturing; },

    /** Releases the microphone and the audio contexts. */
    close() {
      capturing = false;
      if (micStream) micStream.getTracks().forEach((track) => track.stop());
      if (micContext) micContext.close();
      playbackContext.close();
    },
  };
}
