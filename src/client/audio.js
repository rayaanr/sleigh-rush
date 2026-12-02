// All sound is synthesized with WebAudio: no files to download.
let ctx = null, master, musicBus, sfxBus, noiseBuf;
let wind, windF, windG, hiss, hissG, started = false, muted = false;
let bellTimer = 0;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

try { muted = localStorage.getItem('sr-muted') === '1'; } catch (e) { /* storage unavailable */ }

function makeNoise() {
  const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
function noiseSrc() { const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; return s; }

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain(); master.gain.value = muted ? 0 : 0.9;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
  master.connect(comp).connect(ctx.destination);
  musicBus = ctx.createGain(); musicBus.gain.value = 0.16; musicBus.connect(master);
  sfxBus = ctx.createGain(); sfxBus.gain.value = 0.85; sfxBus.connect(master);
  noiseBuf = makeNoise();
  // wind: band-passed noise that rises with speed
  wind = noiseSrc(); windF = ctx.createBiquadFilter(); windF.type = 'bandpass'; windF.Q.value = 0.7; windF.frequency.value = 500;
  windG = ctx.createGain(); windG.gain.value = 0;
  wind.connect(windF).connect(windG).connect(sfxBus); wind.start();
  // runners hissing on snow
  hiss = noiseSrc(); const hf = ctx.createBiquadFilter(); hf.type = 'highpass'; hf.frequency.value = 2600;
  hissG = ctx.createGain(); hissG.gain.value = 0;
  hiss.connect(hf).connect(hissG).connect(sfxBus); hiss.start();
  started = true;
  startMusic();
}

export function setMuted(m) {
  muted = m;
  try { localStorage.setItem('sr-muted', m ? '1' : '0'); } catch (e) { /* ignore */ }
  if (master) master.gain.setTargetAtTime(m ? 0 : 0.9, ctx.currentTime, 0.05);
}
export const isMuted = () => muted;

// ------------------------------------------------------------ one-shot helpers
function env(g, t, a, peak, d) { peak = Math.max(peak, 0.0002); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
function tone(freq, type, t, dur, vol, bus = sfxBus, glideTo) {
  if (vol < 0.002) return;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + dur);
  env(g, t, 0.005, vol, dur);
  o.connect(g).connect(bus); o.start(t); o.stop(t + dur + 0.05);
}
function noiseHit(t, dur, vol, type, f0, f1, q = 1) {
  if (vol < 0.002) return;
  const s = ctx.createBufferSource(); s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t);
  if (f1) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain(); env(g, t, 0.004, vol, dur);
  s.connect(f).connect(g).connect(sfxBus); s.start(t, Math.random()); s.stop(t + dur + 0.05);
}
// a small sleigh bell: inharmonic partials, quick decay
function bell(t, vol, base) {
  if (vol < 0.002) return;
  for (const [r, a] of [[1, 1], [2.76, 0.5], [5.4, 0.25], [8.93, 0.12]]) {
    if (base * r > 15000) continue;            // above hearing, only adds harshness
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.value = base * r;
    env(g, t, 0.002, vol * a, 0.16 + 0.1 / r);
    o.connect(g).connect(sfxBus); o.start(t); o.stop(t + 0.4);
  }
}

// ------------------------------------------------------------ game sounds
export const sfx = {
  throw(v = 1) { if (!started) return; const t = ctx.currentTime; noiseHit(t, 0.28, 0.35 * v, 'bandpass', 700, 3200, 1.5); },
  hit(v = 1) {
    if (!started) return; const t = ctx.currentTime;
    noiseHit(t, 0.22, 0.6 * v, 'lowpass', 1800, 300); tone(150, 'sine', t, 0.18, 0.5 * v, sfxBus, 60);
  },
  crash(v = 1) {
    if (!started) return; const t = ctx.currentTime;
    tone(90, 'sine', t, 0.35, 0.9 * v, sfxBus, 40); noiseHit(t, 0.4, 0.7 * v, 'lowpass', 1200, 200);
  },
  smash(v = 1) { if (!started) return; const t = ctx.currentTime; noiseHit(t, 0.5, 0.7 * v, 'lowpass', 3000, 300, 0.7); tone(110, 'sine', t, 0.25, 0.4 * v, sfxBus, 55); },
  bump(v = 1) { if (!started) return; const t = ctx.currentTime; tone(120, 'triangle', t, 0.12, 0.5 * v, sfxBus, 70); noiseHit(t, 0.1, 0.25 * v, 'lowpass', 900); },
  scrape(v = 1) { if (!started) return; const t = ctx.currentTime; noiseHit(t, 0.25, 0.35 * v, 'bandpass', 2500, 1200, 4); },
  land(v = 1) { if (!started) return; const t = ctx.currentTime; tone(80, 'sine', t, 0.22, 0.8 * v, sfxBus, 45); noiseHit(t, 0.25, 0.4 * v, 'lowpass', 800); },
  pickup() { if (!started) return; const t = ctx.currentTime; [1318, 1760].forEach((f, i) => tone(f, 'triangle', t + i * 0.07, 0.18, 0.14)); },
  boost() {
    if (!started) return; const t = ctx.currentTime;
    noiseHit(t, 0.5, 0.25, 'bandpass', 500, 3000, 2);
  },
  pop() { if (!started) return; const t = ctx.currentTime; noiseHit(t, 0.35, 0.12, 'lowpass', 1400, 300); },
  beep(hi) { if (!started) return; const t = ctx.currentTime; tone(hi ? 880 : 440, 'triangle', t, hi ? 0.4 : 0.15, 0.2); },
  finish(win) {
    if (!started) return; const t = ctx.currentTime;
    const notes = win ? [523, 659, 784, 1047, 784, 1047] : [523, 659, 784, 1047];
    notes.forEach((f, i) => tone(f, 'triangle', t + i * 0.12, 0.3, 0.16));
  },
};

// continuous sounds follow the player's sleigh
export function updateAudio(dt, { speed = 0, slip = 0, air = false, racing = false, menu = false } = {}) {
  if (!started) return;
  const t = ctx.currentTime;
  const k = clamp(speed / 50, 0, 1);
  windG.gain.setTargetAtTime(menu ? 0 : 0.02 + k * 0.07, t, 0.3);
  windF.frequency.setTargetAtTime(350 + k * 1100, t, 0.2);
  hissG.gain.setTargetAtTime(0, t, 0.1);
  musicBus.gain.setTargetAtTime(menu ? 0.14 : 0.16, t, 0.5);
}

// ------------------------------------------------------------ music: Jingle Bells (James Lord Pierpont, 1857, public domain)
const N = { C3: 130.81, D3: 146.83, E3: 164.81, F3: 174.61, G3: 196, A3: 220, B3: 246.94, C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392, A4: 440, B4: 493.88, C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99 };
// [note, beats]
const MELODY = [
  ['E5', 1], ['E5', 1], ['E5', 2], ['E5', 1], ['E5', 1], ['E5', 2], ['E5', 1], ['G5', 1], ['C5', 1.5], ['D5', 0.5], ['E5', 4],
  ['F5', 1], ['F5', 1], ['F5', 1.5], ['F5', 0.5], ['F5', 1], ['E5', 1], ['E5', 1], ['E5', 0.5], ['E5', 0.5], ['E5', 1], ['D5', 1], ['D5', 1], ['E5', 1], ['D5', 2], ['G5', 2],
  ['E5', 1], ['E5', 1], ['E5', 2], ['E5', 1], ['E5', 1], ['E5', 2], ['E5', 1], ['G5', 1], ['C5', 1.5], ['D5', 0.5], ['E5', 4],
  ['F5', 1], ['F5', 1], ['F5', 1], ['F5', 1], ['F5', 1], ['E5', 1], ['E5', 1], ['E5', 0.5], ['E5', 0.5], ['G5', 1], ['G5', 1], ['F5', 1], ['D5', 1], ['C5', 4],
];
const BASS = ['C3', 'C3', 'C3', 'C3', 'F3', 'C3', 'D3', 'G3', 'C3', 'C3', 'C3', 'C3', 'F3', 'C3', 'G3', 'C3'];
const FIFTH = { C3: 'G3', F3: 'C4', D3: 'A3', G3: 'D4' };
const BPM = 168, BEAT = 60 / BPM;
let musicTimer, nextTime = 0, mi = 0, beatPos = 0, barBeat = 0;
function startMusic() {
  nextTime = ctx.currentTime + 0.3; mi = 0; beatPos = 0; barBeat = 0;
  let nextBeat = nextTime;
  clearInterval(musicTimer);
  musicTimer = setInterval(() => {
    if (!ctx) return;
    const horizon = ctx.currentTime + 0.15;
    // melody
    while (nextTime < horizon) {
      const [n, b] = MELODY[mi];
      const d = b * BEAT;
      tone(N[n], 'triangle', nextTime, Math.min(d * 0.85, 0.5), 0.12, musicBus);
      nextTime += d; mi = (mi + 1) % MELODY.length;
    }
    // bass (oom-pah) + light drums on the beat grid
    while (nextBeat < horizon) {
      const bar = Math.floor(barBeat / 4) % BASS.length, inBar = barBeat % 4;
      const root = BASS[bar], note = inBar % 2 === 0 ? root : FIFTH[root];
      tone(N[note], 'sine', nextBeat, BEAT * 0.6, 0.1, musicBus);
      nextBeat += BEAT; barBeat++;
    }
  }, 30);
}
export function suspendAudio(on) { if (!ctx) return; if (on) ctx.suspend(); else ctx.resume(); }
