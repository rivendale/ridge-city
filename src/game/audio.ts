type Bus = {
  ctx: AudioContext;
  master: GainNode;
  compressor: DynamicsCompressorNode | null;
  sfx: GainNode;
  music: GainNode;
  onStateChange?: () => void;
};

let bus: Bus | null = null;
let muted = true;
let musicOn = false;
let musicTimer = 0;
let musicOsc: OscillatorNode[] = [];
let engine: { osc: OscillatorNode; gain: GainNode; filter: BiquadFilterNode } | null = null;
let siren: { a: OscillatorNode; b: OscillatorNode; g: GainNode } | null = null;
let radioIndex = 0;
let iOSUnlocked = false;
const STATIONS = ["RIDGE FM", "DOCKS AM", "WEST 91"];

type NavigatorWithAudioSession = Navigator & {
  audioSession?: { type?: string };
};

export function configureAudioSession(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as NavigatorWithAudioSession;
  if (!nav.audioSession) return false;
  try {
    nav.audioSession.type = "playback";
    return nav.audioSession.type === "playback";
  } catch {
    return false;
  }
}

export function isAudioNeedsResume(state: AudioContextState | "interrupted" | string): boolean {
  return state === "suspended" || state === "interrupted";
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

function pokeSilentBuffer(ctx: AudioContext) {
  if (iOSUnlocked) return;
  try {
    const buf = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0);
    iOSUnlocked = true;
  } catch {
    /* ignore in restricted environments */
  }
}

export function unlockAudio() {
  configureAudioSession();
  const Ctx = getAudioContextConstructor();
  if (!Ctx) return null;
  if (!bus) {
    const ctx = new Ctx({ latencyHint: "interactive" });
    const master = ctx.createGain();
    const sfx = ctx.createGain();
    const music = ctx.createGain();
    const compressor =
      typeof ctx.createDynamicsCompressor === "function" ? ctx.createDynamicsCompressor() : null;
    if (compressor) {
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.14;
    }
    master.gain.value = muted ? 0 : 0.7;
    sfx.gain.value = 0.9;
    music.gain.value = musicOn && !muted ? 0.22 : 0;
    sfx.connect(master);
    music.connect(master);
    if (compressor) {
      master.connect(compressor);
      compressor.connect(ctx.destination);
    } else {
      master.connect(ctx.destination);
    }
    const onStateChange = () => {
      if (!muted && bus && isAudioNeedsResume(bus.ctx.state)) {
        void bus.ctx.resume().catch(() => {});
      }
    };
    ctx.addEventListener?.("statechange", onStateChange);
    bus = { ctx, master, compressor, sfx, music, onStateChange };
  }
  pokeSilentBuffer(bus.ctx);
  if (isAudioNeedsResume(bus.ctx.state)) {
    void bus.ctx.resume().catch(() => {});
  }
  return bus;
}

export function setMuted(m: boolean) {
  muted = m;
  if (!bus) return;
  bus.master.gain.setTargetAtTime(m ? 0 : 0.7, bus.ctx.currentTime, 0.03);
}

export function setMusicOn(on: boolean) {
  musicOn = on;
  if (!bus) return;
  bus.music.gain.setTargetAtTime(on && !muted ? 0.22 : 0, bus.ctx.currentTime, 0.05);
}

export function radioName() {
  return STATIONS[radioIndex];
}

export function cycleRadio() {
  radioIndex = (radioIndex + 1) % STATIONS.length;
  stopMusic();
  return STATIONS[radioIndex];
}

function beep(freq: number, dur: number, type: OscillatorType, gain: number, delay = 0, endFreq?: number) {
  if (!bus) return;
  const t = bus.ctx.currentTime + delay;
  const o = bus.ctx.createOscillator();
  const g = bus.ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g);
  g.connect(bus.sfx);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export function sfx(kind: string) {
  if (!bus || muted) return;
  const r = () => 0.92 + Math.random() * 0.16;
  switch (kind) {
    case "boost":
      beep(95, 0.55, "sawtooth", 0.065, 0, 960);
      beep(190, 0.46, "triangle", 0.12, 0.04, 1600);
      break;
    case "near":
      beep(1568, 0.14, "triangle", 0.11);
      beep(2349, 0.1, "sine", 0.06, 0.025);
      break;
    case "cheat":
      [523, 659, 784].forEach((hz, i) => beep(hz, 0.3, "triangle", 0.15, i * 0.08));
      break;
    case "confetti":
      beep(392, 0.21, "square", 0.07, 0, 523);
      beep(587, 0.34, "square", 0.075, 0.13, 330);
      break;
    case "jack":
      beep(140 * r(), 0.12, "square", 0.12);
      beep(90, 0.18, "sawtooth", 0.08);
      break;
    case "cash":
      beep(880, 0.08, "triangle", 0.1);
      beep(1320, 0.12, "triangle", 0.08);
      break;
    case "alarm":
      beep(740, 0.18, "square", 0.09);
      beep(520, 0.22, "square", 0.07);
      break;
    case "bust":
      beep(110, 0.4, "sawtooth", 0.16);
      beep(70, 0.5, "sine", 0.12);
      break;
    case "hit":
      beep(70 * r(), 0.08, "square", 0.1);
      break;
    case "horn":
      beep(310, 0.28, "square", 0.14);
      beep(390, 0.28, "square", 0.08);
      break;
    case "remote_horn":
      beep(295, 0.18, "triangle", 0.07);
      beep(370, 0.18, "triangle", 0.05, 0.02);
      break;
    case "stunt":
      beep(160, 0.28, "sawtooth", 0.08, 0, 740);
      beep(523, 0.14, "triangle", 0.1, 0.05);
      beep(784, 0.2, "triangle", 0.1, 0.12);
      break;
    case "checkpoint":
      beep(1046, 0.09, "triangle", 0.11);
      beep(1318, 0.14, "triangle", 0.09, 0.07);
      break;
    case "heat":
      beep(440, 0.12, "sawtooth", 0.09, 0, 620);
      beep(660, 0.16, "square", 0.08, 0.11, 880);
      break;
    case "spray":
      beep(400, 0.3, "sawtooth", 0.06);
      break;
    case "job":
      beep(520, 0.1, "triangle", 0.1);
      beep(780, 0.16, "triangle", 0.08);
      break;
    case "click":
      beep(240, 0.04, "square", 0.05);
      break;
    default:
      beep(200, 0.06, "triangle", 0.05);
  }
}

export function startEngineLoop() {
  if (!bus || engine) return;
  const osc = bus.ctx.createOscillator();
  const gain = bus.ctx.createGain();
  const filter = bus.ctx.createBiquadFilter();
  osc.type = "sawtooth";
  osc.frequency.value = 40;
  filter.type = "lowpass";
  filter.frequency.value = 400;
  gain.gain.value = 0;
  osc.connect(filter);
  filter.connect(gain);
  gain.connect(bus.sfx);
  osc.start();
  engine = { osc, gain, filter };
}

export function updateEngine(speed: number, max: number, inCar: boolean) {
  if (!bus || !engine) return;
  const t = bus.ctx.currentTime;
  if (!inCar) {
    engine.gain.gain.setTargetAtTime(0, t, 0.05);
    return;
  }
  const n = Math.min(1, Math.abs(speed) / Math.max(80, max));
  engine.osc.frequency.setTargetAtTime(42 + n * 140, t, 0.05);
  engine.filter.frequency.setTargetAtTime(280 + n * 900, t, 0.05);
  engine.gain.gain.setTargetAtTime(0.015 + n * 0.05, t, 0.05);
}

export function setSiren(on: boolean) {
  if (!bus) return;
  if (on && !siren) {
    const a = bus.ctx.createOscillator();
    const b = bus.ctx.createOscillator();
    const g = bus.ctx.createGain();
    a.type = "sine";
    b.type = "sine";
    a.frequency.value = 680;
    b.frequency.value = 860;
    g.gain.value = 0.035;
    a.connect(g);
    b.connect(g);
    g.connect(bus.sfx);
    a.start();
    b.start();
    siren = { a, b, g };
  }
  if (!on && siren) {
    try {
      siren.a.stop();
      siren.b.stop();
    } catch {
      /* already stopped */
    }
    siren = null;
  }
}

export function tickSiren(now: number, rate = 1) {
  if (!bus || !siren) return;
  const speed = Math.max(0.5, Math.min(2.4, rate));
  const wob = Math.sin((now * speed) / 180) > 0;
  siren.a.frequency.setTargetAtTime(wob ? 720 : 560, bus.ctx.currentTime, 0.04);
  siren.b.frequency.setTargetAtTime(wob ? 920 : 740, bus.ctx.currentTime, 0.04);
}

function stopMusic() {
  for (const o of musicOsc) {
    try {
      o.stop();
    } catch {
      /* ok */
    }
  }
  musicOsc = [];
}

export function tickMusic(dt: number) {
  if (!bus) return;
  musicTimer -= dt;
  if (musicTimer > 0) return;
  stopMusic();
  const t = bus.ctx.currentTime;
  const root = [110, 98, 146][radioIndex];
  const scale = radioIndex === 1 ? [0, 3, 5, 7, 10] : [0, 2, 3, 7, 8];
  const notes = 4 + (radioIndex % 3);
  for (let i = 0; i < notes; i++) {
    const o = bus.ctx.createOscillator();
    const g = bus.ctx.createGain();
    o.type = radioIndex === 2 ? "square" : "triangle";
    const n = scale[(i * 2 + radioIndex) % scale.length];
    o.frequency.value = root * Math.pow(2, n / 12);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.04, t + 0.04 + i * 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6 + i * 0.2);
    o.connect(g);
    g.connect(bus.music);
    o.start(t + i * 0.14);
    o.stop(t + 2.1 + i * 0.2);
    musicOsc.push(o);
  }
  musicTimer = 2.4 + radioIndex * 0.3;
}

export function resumeAudio() {
  if (bus && isAudioNeedsResume(bus.ctx.state)) {
    configureAudioSession();
    pokeSilentBuffer(bus.ctx);
    void bus.ctx.resume().catch(() => {});
  }
}

export function installAudioUnlock(shouldUnlock: () => boolean, onUnlocked?: () => void) {
  if (typeof window === "undefined") return () => {};
  const trigger = () => {
    if (!shouldUnlock()) return;
    const b = unlockAudio();
    if (b) {
      resumeAudio();
      onUnlocked?.();
    }
  };
  const onVisible = () => {
    if (typeof document !== "undefined" && document.hidden) return;
    if (shouldUnlock()) resumeAudio();
  };
  window.addEventListener("pointerup", trigger, { passive: true });
  window.addEventListener("touchend", trigger, { passive: true });
  window.addEventListener("keydown", trigger, { passive: true });
  window.addEventListener("pageshow", onVisible, { passive: true });
  document?.addEventListener("visibilitychange", onVisible);
  return () => {
    window.removeEventListener("pointerup", trigger);
    window.removeEventListener("touchend", trigger);
    window.removeEventListener("keydown", trigger);
    window.removeEventListener("pageshow", onVisible);
    document?.removeEventListener("visibilitychange", onVisible);
  };
}

export function getAudioDiagnostics() {
  return {
    initialized: bus !== null,
    state: bus?.ctx.state ?? "uninitialized",
    hasCompressor: bus?.compressor != null,
    iOSUnlocked,
    muted,
    musicOn,
  };
}

export function destroyAudio() {
  setSiren(false);
  stopMusic();
  if (engine) {
    try {
      engine.osc.stop();
    } catch {
      /* ok */
    }
    engine = null;
  }
  if (bus) {
    if (bus.onStateChange) bus.ctx.removeEventListener?.("statechange", bus.onStateChange);
    void bus.ctx.close();
    bus = null;
  }
  iOSUnlocked = false;
}
