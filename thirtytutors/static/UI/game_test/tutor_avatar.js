// The mouth of the game character while the tutor speaks. Lip-sync is the learning page's own: the tutor's voice
// runs through a HeadAudio node, whose viseme values move the avatar's mouth (it is called from the TalkingHead
// update hook, which runs inside head.animate()).

import { HeadAudio } from '/vendor/headaudio/modules/headaudio.mjs';

// Visemes change faster than TalkingHead's default smoothing follows, so their speed limits are raised, and
// their values get a small amplitude boost.
const MOUTH_BOOST = 1.5;
const VISEME_ACC = 0.15;
const VISEME_MAXV = 15;

/**
 * @param {{head: object, audioContext: AudioContext}} options `head` is the character's TalkingHead; the
 *   audio context is the one the tutor's voice plays in.
 * @returns {Promise<{lipSyncInput: AudioNode}>} The node the tutor's voice must be connected to
 */
export async function createTutorAvatar({ head, audioContext }) {
  await audioContext.audioWorklet.addModule('/vendor/headaudio/modules/headworklet.mjs');
  const headAudio = new HeadAudio(audioContext, {
    processorOptions: {},
    parameterData: { vadGateActiveDb: -40, vadGateInactiveDb: -60 },
  });
  await headAudio.loadModel('/vendor/headaudio/dist/model-en-mixed.bin');
  headAudio.onvalue = (key, value) => {
    head.setValue(key, key.startsWith('viseme_') && key !== 'viseme_sil' ? Math.min(1, value * MOUTH_BOOST) : value);
  };
  head.opt.update = headAudio.update.bind(headAudio);

  for (const name of [...head.visemeNames.map((viseme) => `viseme_${viseme}`), 'jawOpen']) {
    const entry = head.mtAvatar[name];
    if (!entry) continue;
    entry.acc = VISEME_ACC / 1000;
    entry.maxv = VISEME_MAXV / 1000;
  }

  return { lipSyncInput: headAudio };
}
