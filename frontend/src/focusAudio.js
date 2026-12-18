// Sound for the focus room, generated with the Web Audio API: an end-of-
// session chime and a few background soundscapes. Nothing is downloaded,
// so there are no audio files to ship, cache or license, and it works
// offline. Browsers only allow audio after a user gesture; every entry
// point here is called from a click (Start, the sound button), and the
// shared context is resumed on each call.

let ctx = null;

function audio() {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  if (!ctx) ctx = new Ctor();
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  return ctx;
}

// Unlocks audio during a user gesture so a chime that fires later (when
// the planned time is up) is allowed to play.
export function primeAudio() {
  audio();
}

// A soft two-note bell: sine partials with a fast attack and a long
// decay. `kind` "end" rises (done), "break" falls (break's over).
export function playChime(kind = "end") {
  const ac = audio();
  if (!ac) return;
  const notes = kind === "break" ? [784, 587.33] : [587.33, 880];
  const t0 = ac.currentTime + 0.02;
  notes.forEach((freq, i) => {
    const start = t0 + i * 0.32;
    for (const [mult, gain] of [
      [1, 0.22],
      [2.01, 0.06],
      [3.02, 0.025],
    ]) {
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = "sine";
      osc.frequency.value = freq * mult;
      g.gain.setValueAtTime(0, start);
      g.gain.linearRampToValueAtTime(gain, start + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 2.4);
      osc.connect(g).connect(ac.destination);
      osc.start(start);
      osc.stop(start + 2.5);
    }
  });
}

export const SOUNDSCAPES = [
  { id: "off", label: "Sound off" },
  { id: "rain", label: "Rain" },
  { id: "brown", label: "Deep noise" },
  { id: "waves", label: "Waves" },
];

// Two seconds of noise, looped. Brown noise (integrated white noise) is
// the warm, low rumble most people find easiest to work to.
function noiseBuffer(ac, color) {
  const length = ac.sampleRate * 2;
  const buffer = ac.createBuffer(2, length, ac.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      if (color === "brown") {
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.5;
      } else {
        data[i] = white;
      }
    }
  }
  return buffer;
}

let current = null; // { id, nodes: [], master }

export function currentSoundscape() {
  return current?.id || "off";
}

export function stopSoundscape() {
  if (!current) return;
  const { master, nodes } = current;
  current = null;
  const ac = audio();
  if (!ac) return;
  const t = ac.currentTime;
  master.gain.cancelScheduledValues(t);
  master.gain.setValueAtTime(master.gain.value, t);
  master.gain.linearRampToValueAtTime(0, t + 0.8);
  setTimeout(() => {
    for (const n of nodes) {
      try {
        n.stop?.();
        n.disconnect();
      } catch {
        // already stopped
      }
    }
    master.disconnect();
  }, 900);
}

export function startSoundscape(id) {
  stopSoundscape();
  if (!id || id === "off") return;
  const ac = audio();
  if (!ac) return;
  const master = ac.createGain();
  master.gain.value = 0;
  master.connect(ac.destination);
  const nodes = [];

  const source = ac.createBufferSource();
  source.buffer = noiseBuffer(ac, id === "brown" ? "brown" : "white");
  source.loop = true;
  nodes.push(source);

  let target = 0.35;
  if (id === "rain") {
    // Rain: band-limited white noise, plus a slow random swell.
    const hp = ac.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 400;
    const lp = ac.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 6000;
    source.connect(hp).connect(lp).connect(master);
    target = 0.16;
  } else if (id === "brown") {
    const lp = ac.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 900;
    source.connect(lp).connect(master);
    target = 0.5;
  } else if (id === "waves") {
    // Waves: low-passed noise whose loudness and brightness rise and fall
    // on a slow ~9 second cycle.
    const lp = ac.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 700;
    const swell = ac.createGain();
    swell.gain.value = 0.5;
    const lfo = ac.createOscillator();
    lfo.frequency.value = 0.11;
    const lfoDepth = ac.createGain();
    lfoDepth.gain.value = 0.45;
    const lfoFreq = ac.createGain();
    lfoFreq.gain.value = 500;
    lfo.connect(lfoDepth).connect(swell.gain);
    lfo.connect(lfoFreq).connect(lp.frequency);
    source.connect(lp).connect(swell).connect(master);
    lfo.start();
    nodes.push(lfo);
    target = 0.4;
  }
  source.start();
  master.gain.linearRampToValueAtTime(target, ac.currentTime + 1.5);
  current = { id, nodes, master };
}

// Keeps the screen on while the focus room is open, re-acquiring the lock
// when the page becomes visible again (browsers release it whenever the
// tab is hidden). A no-op where the Screen Wake Lock API is missing.
export function createWakeLock() {
  let sentinel = null;
  let wanted = false;
  async function acquire() {
    if (!wanted || sentinel || typeof navigator === "undefined" || !navigator.wakeLock) return;
    try {
      sentinel = await navigator.wakeLock.request("screen");
      sentinel.addEventListener?.("release", () => {
        sentinel = null;
      });
    } catch {
      sentinel = null; // denied (battery saver, unsupported context)
    }
  }
  function onVisible() {
    if (document.visibilityState === "visible") acquire();
  }
  return {
    on() {
      if (wanted) return;
      wanted = true;
      document.addEventListener("visibilitychange", onVisible);
      acquire();
    },
    off() {
      wanted = false;
      document.removeEventListener("visibilitychange", onVisible);
      sentinel?.release?.().catch(() => {});
      sentinel = null;
    },
  };
}
