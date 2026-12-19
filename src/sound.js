import { useSyncExternalStore } from 'react';

// Sesler dosyadan değil, Web Audio ile anında üretilir: indirme yok, dış kaynak yok.
// Ses tercihi misafir tercihi olarak çerezde tutulur (7 günde bir yenilenir).
const KEY = 'okey_ses';
let muted = typeof document !== 'undefined' && document.cookie.includes(`${KEY}=0`);
const listeners = new Set();

function saveMuted() {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${KEY}=${muted ? 0 : 1}; Max-Age=${7 * 24 * 3600}; Path=/; SameSite=Lax${secure}`;
}
if (typeof document !== 'undefined' && document.cookie.includes(`${KEY}=`)) saveMuted();

export function toggleMuted() {
  muted = !muted;
  saveMuted();
  listeners.forEach((f) => f());
  if (!muted) sfx.pop();
}
export const useMuted = () => useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, () => muted);

let ctx = null;
let master = null;
let noiseBuf = null;

// Tarayıcılar sesi ancak kullanıcı bir yere dokunduktan sonra açar.
function audio() {
  if (muted) return null;
  if (!ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    ctx = new C();
    master = ctx.createGain();
    master.gain.value = 0.55;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
if (typeof window !== 'undefined') addEventListener('pointerdown', () => { if (!muted) audio(); }, { once: true });

function noise(c) {
  if (!noiseBuf) {
    noiseBuf = c.createBuffer(1, Math.floor(c.sampleRate * 0.4), c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}

// Taşın ahşaba değmesi: süzülmüş kısa gürültü + alçak bir tok ses.
function knock(c, t, { freq = 2400, q = 3, dur = 0.05, gain = 0.5, body = 190 } = {}) {
  const src = c.createBufferSource();
  src.buffer = noise(c);
  const f = c.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq * (0.92 + Math.random() * 0.16);
  f.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f).connect(g).connect(master);
  src.start(t, Math.random() * 0.3);
  src.stop(t + dur + 0.02);
  if (body) tone(c, t, { freq: body, to: body * 0.6, dur: dur * 1.6, gain: gain * 0.5 });
}

function tone(c, t, { freq, to, dur = 0.15, gain = 0.2, type = 'sine' }) {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function slide(c, t, gain = 0.25) {
  const src = c.createBufferSource();
  src.buffer = noise(c);
  const f = c.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(900, t);
  f.frequency.exponentialRampToValueAtTime(3200, t + 0.12);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.03);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
  src.connect(f).connect(g).connect(master);
  src.start(t);
  src.stop(t + 0.2);
}

const play = (fn) => () => {
  const c = audio();
  if (c) fn(c, c.currentTime);
};

export const sfx = {
  pick: play((c, t) => knock(c, t, { freq: 3200, dur: 0.03, gain: 0.25, body: 0 })),
  place: play((c, t) => knock(c, t, { freq: 2200, dur: 0.05, gain: 0.45 })),
  deal: play((c, t) => knock(c, t, { freq: 2600, dur: 0.04, gain: 0.3, body: 220 })),
  discard: play((c, t) => knock(c, t, { freq: 1900, dur: 0.07, gain: 0.6, body: 160 })),
  draw: play((c, t) => { slide(c, t); knock(c, t + 0.13, { freq: 2500, dur: 0.04, gain: 0.3 }); }),
  other: play((c, t) => knock(c, t, { freq: 2000, dur: 0.05, gain: 0.22, body: 150 })),
  arrange: play((c, t) => { for (let i = 0; i < 6; i++) knock(c, t + i * 0.045, { freq: 2300 + i * 80, dur: 0.035, gain: 0.25, body: 0 }); }),
  turn: play((c, t) => { tone(c, t, { freq: 660, dur: 0.18, gain: 0.16 }); tone(c, t + 0.12, { freq: 880, dur: 0.28, gain: 0.16 }); }),
  tick: play((c, t) => tone(c, t, { freq: 1050, dur: 0.07, gain: 0.08, type: 'triangle' })),
  show: play((c, t) => [784, 988, 1175].forEach((f, i) => tone(c, t + i * 0.08, { freq: f, dur: 0.22, gain: 0.12 }))),
  win: play((c, t) => [523, 659, 784, 1047].forEach((f, i) => tone(c, t + i * 0.11, { freq: f, dur: i === 3 ? 0.6 : 0.2, gain: 0.16, type: 'triangle' }))),
  lose: play((c, t) => { tone(c, t, { freq: 440, to: 400, dur: 0.25, gain: 0.12 }); tone(c, t + 0.2, { freq: 349, to: 300, dur: 0.45, gain: 0.12 }); }),
  pop: play((c, t) => tone(c, t, { freq: 520, to: 980, dur: 0.09, gain: 0.12 })),
  // Okey yere atılınca kahkaha: iki sesin "ha-ha-ha"sı, ünlü için iki formant süzgeci, "h" için nefes.
  laugh: play((c, t) => {
    const voice = (start, base, count, gain) => {
      for (let k = 0; k < count; k++) {
        const at = start + k * (0.15 + Math.random() * 0.03);
        const pitch = base * (1 - k * 0.035) * (0.97 + Math.random() * 0.06);
        const len = 0.11 + Math.random() * 0.03;
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(pitch * 1.12, at);
        o.frequency.exponentialRampToValueAtTime(pitch * 0.9, at + len);
        const env = c.createGain();
        env.gain.setValueAtTime(0.0001, at);
        env.gain.exponentialRampToValueAtTime(gain, at + 0.02);
        env.gain.exponentialRampToValueAtTime(0.0001, at + len);
        for (const [f, q, g] of [[800, 6, 1], [1250, 8, 0.6], [2600, 10, 0.25]]) {
          const bp = c.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = f;
          bp.Q.value = q;
          const fg = c.createGain();
          fg.gain.value = g;
          o.connect(bp).connect(fg).connect(env);
        }
        env.connect(master);
        o.start(at);
        o.stop(at + len + 0.02);
        knock(c, at, { freq: 1600, q: 0.8, dur: 0.04, gain: gain * 0.5, body: 0 });
      }
    };
    voice(t, 260, 7, 0.55);
    voice(t + 0.07, 180, 6, 0.4);
  }),
  // Bitiş: taş dönerek uçar, ortaya çakılır, masa dağılır.
  whoosh: play((c, t) => {
    const src = c.createBufferSource();
    src.buffer = noise(c);
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 2.5;
    f.frequency.setValueAtTime(400, t);
    f.frequency.exponentialRampToValueAtTime(2600, t + 0.7);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.35, t + 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.76);
    src.connect(f).connect(g).connect(master);
    src.start(t);
    src.stop(t + 0.8);
  }),
  slam: play((c, t) => {
    tone(c, t, { freq: 140, to: 38, dur: 0.55, gain: 0.7 });
    knock(c, t, { freq: 1500, q: 1.2, dur: 0.12, gain: 0.9, body: 90 });
  }),
  scatter: play((c, t) => {
    for (let i = 0; i < 18; i++) knock(c, t + Math.random() * 0.9, { freq: 1800 + Math.random() * 1600, dur: 0.04, gain: 0.12 + Math.random() * 0.15, body: 0 });
  }),
};
