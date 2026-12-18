// Debug aids of the character, switched on from the browser console (window.__spikeDebug,
// window.__legDebug, window.__postureDebug).
import * as THREE from "three";

// How far a bone of `clip` has turned away from its first frame, in degrees, every half second.
export function legDebugClipProfile(clip, name) {
  const track = clip.tracks.find((t) => t.name === `${name}.quaternion`);
  if (!track) return 'no track';
  const interpolant = track.createInterpolant();
  const first = new THREE.Quaternion().fromArray(interpolant.evaluate(track.times[0]));
  const turned = new THREE.Quaternion();
  const angles = [];
  for (let t = 0; t <= clip.duration; t += 0.5) {
    turned.fromArray(interpolant.evaluate(t));
    angles.push(THREE.MathUtils.radToDeg(first.angleTo(turned)).toFixed(1));
  }
  return angles.join(' ');
}

// `shared` holds the state and functions of loadCharacter that this module reaches (see character.js);
// the functions returned are added to it.
export function installDebug(shared) {
  // Debug aid (window.__postureDebug = true): prints one summary line per
  // second of how much the Hips, the character's root, the hands and the
  // feet moved, which animations were blending, and the largest floor lift.
  const postureStats = { frames: 0 };

  function recordPostureStats(shift, lift, lookup) {
    const s = postureStats;
    s.lookup = lookup;
    const track = (key, v) => {
      s[key] = s[key] || { min: v.clone(), max: v.clone() };
      s[key].min.min(v);
      s[key].max.max(v);
    };
    track('root', shared.head.armature.position);
    track('hips', shared.hipsWorld);
    for (const name of ['LeftHand', 'RightHand', 'LeftFoot', 'RightFoot']) {
      const bone = shared.head.armature.getObjectByName(name);
      if (bone) track(name, bone.getWorldPosition(shared.boneWorld));
    }
    s.maxLift = Math.max(s.maxLift || 0, lift);
    s.maxShift = Math.max(s.maxShift || 0, shift.length());
    for (const [n, a] of Object.entries(shared.locomotionActions)) {
      if (a.getEffectiveWeight() > 0.01) (s.actions = s.actions || {})[n] = a.getEffectiveWeight();
    }
    if (++s.frames < 60) return;
    const span = (key) => s[key] ? s[key].max.clone().sub(s[key].min).toArray().map(v => v.toFixed(3)).join(',') : '-';
    console.log(`[posture-stats] ${shared.posture.state} root=${span('root')} hips=${span('hips')} ` +
      `LHand=${span('LeftHand')} RHand=${span('RightHand')} LFoot=${span('LeftFoot')} RFoot=${span('RightFoot')} ` +
      `maxShift=${s.maxShift.toFixed(3)} maxLift=${s.maxLift.toFixed(3)} actions=${JSON.stringify(s.actions || {})} ` +
      `lookup=${JSON.stringify(s.lookup)}`);
    for (const key of Object.keys(s)) delete s[key];
    s.frames = 0;
  }

  // Debug aid (window.__spikeDebug = true, then stand still and wait for the glitch): prints a line
  // whenever the body jumps between two frames or the idle clip starts over, with the numbers that
  // show which part moved, and once the bones whose last frame differs most from their first.
  const spikeDebug = {
    armature: new THREE.Quaternion(), hips: new THREE.Quaternion(), position: new THREE.Vector3(),
    idleTime: 0, ready: false, logged: 0, seamPrinted: false,
  };

  const spikeDebugPosition = new THREE.Vector3();

  function spikeDebugFrame() {
    const idle = shared.locomotionActions.idle;
    const hipsBone = shared.head.armature.getObjectByName('Hips');
    if (idle && !spikeDebug.seamPrinted) {
      spikeDebug.seamPrinted = true;
      const clip = idle.getClip();
      const first = new THREE.Quaternion();
      const last = new THREE.Quaternion();
      const gaps = clip.tracks.filter((t) => t.name.endsWith('.quaternion')).map((track) => {
        const interpolant = track.createInterpolant();
        first.fromArray(interpolant.evaluate(track.times[0]));
        last.fromArray(interpolant.evaluate(track.times[track.times.length - 1]));
        return { name: track.name, degrees: THREE.MathUtils.radToDeg(first.angleTo(last)), keys: track.times.length };
      }).sort((a, b) => b.degrees - a.degrees).slice(0, 4);
      console.log(`[spike] idle clip ${clip.duration.toFixed(2)} s, last frame vs first frame, biggest differences: ` +
        gaps.map((g) => `${g.name} ${g.degrees.toFixed(1)} deg (${g.keys} keys)`).join(', '));
    }
    hipsBone.getWorldPosition(spikeDebugPosition);
    const armatureTurn = THREE.MathUtils.radToDeg(spikeDebug.armature.angleTo(shared.head.armature.quaternion));
    const hipsTurn = THREE.MathUtils.radToDeg(spikeDebug.hips.angleTo(hipsBone.quaternion));
    const hipsMove = spikeDebug.position.distanceTo(spikeDebugPosition);
    const looped = Boolean(idle) && idle.time < spikeDebug.idleTime;
    if (spikeDebug.ready && spikeDebug.logged < 40 && (armatureTurn > 5 || hipsTurn > 15 || hipsMove > 0.12 || looped)) {
      spikeDebug.logged++;
      console.log(
        `[spike] ${looped ? 'idle clip started over; ' : ''}state ${shared.currentStateName}/${shared.posture.state}, ` +
        `idle time ${idle?.time.toFixed(2)} (was ${spikeDebug.idleTime.toFixed(2)}), idle weight ${idle?.getEffectiveWeight().toFixed(2)}; ` +
        `this frame: armature turned ${armatureTurn.toFixed(1)} deg, Hips turned ${hipsTurn.toFixed(1)} deg, ` +
        `Hips moved ${(hipsMove * 100).toFixed(1)} cm, Hips height ${spikeDebugPosition.y.toFixed(2)} m`
      );
    }
    spikeDebug.armature.copy(shared.head.armature.quaternion);
    spikeDebug.hips.copy(hipsBone.quaternion);
    spikeDebug.position.copy(spikeDebugPosition);
    spikeDebug.idleTime = idle ? idle.time : 0;
    spikeDebug.ready = true;
  }

  // Debug aid (window.__legDebug = true, then stand still): for LEG_DEBUG_SECONDS compares each
  // leg bone of the idle character with what the idle clip says it should be, and with what
  // head.animate() left in it just before the mixer ran, then prints one summary.
  const LEG_DEBUG_BONES = ['Hips', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot'];

  const LEG_DEBUG_SECONDS = 20;

  const LEG_DEBUG_SLICE = 0.5;

  const LEG_DEBUG_MIN_DEGREES = 0.5;

  let legDebugRun = null;

  const legDebugQuat = new THREE.Quaternion();

  const legDebugQuatPoint = new THREE.Vector3();

  function legDebugSnapshot() {
    return LEG_DEBUG_BONES.map((name) => shared.head.armature.getObjectByName(name).quaternion.clone());
  }

  function legDebugRecord(afterHead, dt) {
    const idle = shared.locomotionActions.idle;
    if (!idle || shared.currentStateName !== 'idle' || shared.posture.state !== 'standing' || idle.getEffectiveWeight() < 0.99) {
      legDebugRun = null;
      return;
    }
    if (!legDebugRun) {
      legDebugRun = {
        time: 0, frames: 0, wallStart: performance.now(), slice: 0, sliceMax: 0, slices: [], footBox: new THREE.Box3(), foot: [], hipsBox: new THREE.Box3(), hips: [], times: [],
        bones: LEG_DEBUG_BONES.map(() => ({ differs: 0, mixerWrote: 0, headShows: 0, maxDegrees: 0 })),
      };
    }
    const run = legDebugRun;
    const final = legDebugSnapshot();
    run.frames++;
    run.time += dt;
    run.slice += dt;
    LEG_DEBUG_BONES.forEach((name, i) => {
      const track = idle.getClip().tracks.find((t) => t.name === `${name}.quaternion`);
      if (!track) return;
      const [x, y, z, w] = track.createInterpolant().evaluate(idle.time);
      const degrees = THREE.MathUtils.radToDeg(final[i].angleTo(legDebugQuat.set(x, y, z, w)));
      const wrote = !final[i].equals(afterHead[i]);
      const stats = run.bones[i];
      if (wrote) stats.mixerWrote++;
      if (degrees > LEG_DEBUG_MIN_DEGREES) {
        stats.differs++;
        if (!wrote) stats.headShows++;
      }
      stats.maxDegrees = Math.max(stats.maxDegrees, degrees);
      run.sliceMax = Math.max(run.sliceMax, degrees);
    });
    run.footBox.expandByPoint(shared.head.armature.getObjectByName('LeftFoot').getWorldPosition(legDebugQuatPoint).sub(shared.head.armature.position));
    run.hipsBox.expandByPoint(shared.head.armature.getObjectByName('Hips').getWorldPosition(legDebugQuatPoint).sub(shared.head.armature.position));
    if (run.slice >= LEG_DEBUG_SLICE) {
      const hipsSize = run.hipsBox.getSize(legDebugQuatPoint);
      run.hips.push(Number((Math.max(hipsSize.x, hipsSize.z) * 100).toFixed(1)));
      run.hipsBox.makeEmpty();
      run.times.push(Number(idle.time.toFixed(1)));
      const footSize = run.footBox.getSize(legDebugQuatPoint);
      run.foot.push(Number((Math.max(footSize.x, footSize.z) * 100).toFixed(1)));
      run.footBox.makeEmpty();
      run.slices.push(Number(run.sliceMax.toFixed(1)));
      run.slice = 0;
      run.sliceMax = 0;
    }
    if (run.time < LEG_DEBUG_SECONDS) return;
    const lines = LEG_DEBUG_BONES.map((name, i) => {
      const s = run.bones[i];
      return `  ${name}: differs from the idle clip in ${s.differs} of ${run.frames} frames (max ${s.maxDegrees.toFixed(1)} deg); mixer wrote in ${s.mixerWrote}; differing frames where the mixer did not write: ${s.headShows}`;
    });
    console.log(
      `[leg-debug] ${LEG_DEBUG_SECONDS} s idle, ${run.frames} frames in ${((performance.now() - run.wallStart) / 1000).toFixed(1)} s of real time, idle clip ${idle.getClip().duration.toFixed(2)} s, ` +
      `TalkingHead pose "${shared.head.poseName}", pose animations queued: ${shared.head.animQueue.filter((a) => a.template.name === 'pose').length}\n` +
      `${lines.join('\n')}\nlargest bone deviation per ${LEG_DEBUG_SLICE} s (deg): ${run.slices.join(' ')}\n` +
      `left foot sideways movement per ${LEG_DEBUG_SLICE} s (cm): ${run.foot.join(' ')}\n` +
      `hips sideways movement per ${LEG_DEBUG_SLICE} s (cm): ${run.hips.join(' ')}\n` +
      `idle clip time at the end of each slice (s): ${run.times.join(' ')}\n` +
      `idle clip, turn away from the first frame every 0.5 s (deg):\n` +
      ['Hips', 'Spine', 'LeftUpLeg', 'LeftLeg', 'LeftFoot']
        .map((name) => `  ${name}: ${legDebugClipProfile(idle.getClip(), name)}`).join('\n') + '\n' +
      `idle clip Hips.position range per axis x y z (cm): ${[0, 1, 2].map((a) => {
        const values = idle.getClip().tracks.find((t) => t.name === 'Hips.position')?.values ?? [];
        let low = Infinity;
        let high = -Infinity;
        for (let i = a; i < values.length; i += 3) {
          low = Math.min(low, values[i]);
          high = Math.max(high, values[i]);
        }
        return ((high - low) * 100).toFixed(1);
      }).join(' ')}`
    );
    window.__legDebug = false;
    legDebugRun = null;
  }

  return { recordPostureStats, spikeDebugFrame, legDebugSnapshot, legDebugRecord };
}
